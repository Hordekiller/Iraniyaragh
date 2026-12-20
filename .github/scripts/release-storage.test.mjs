import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("release storage checks every store and refuses unknown capacity", () => {
  execFileSync("bash", ["-c", `
    set -euo pipefail
    source scripts/deploy/release-space.sh
    docker() { echo /tmp; }
    df() { echo header; echo "dev 1 1 $free 1% path"; }
    free=10485760
    unset MIN_FREE_KIB
    release_space test / 2> /dev/null
    free=10485759
    if release_space test / 2> /dev/null; then exit 1; fi
    df() { echo header; if [[ $3 == /tmp ]]; then echo "dev 1 1 2 1% path"; else echo "dev 1 1 20000000 1% path"; fi; }
    if release_space test / 2> /dev/null; then exit 1; fi
    df() { return 1; }
    if release_space test / 2> /dev/null; then exit 1; fi
    docker() { return 1; }
    if release_space test / 2> /dev/null; then exit 1; fi
  `]);
});

test("retention requires an exact locked plan and two newer intact pairs", () => {
  execFileSync("python3", ["-I", "-c", String.raw`
import fcntl, hashlib, json, os, shutil, subprocess, tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    repo = Path(tmp)
    script = repo / "scripts/deploy/backup-retention.py"
    script.parent.mkdir(parents=True)
    shutil.copyfile("scripts/deploy/backup-retention.py", script)
    infra = repo / "infrastructure/docker"
    root = infra / "backups"
    root.mkdir(parents=True, mode=0o700)
    def run(*args, ok=True):
        p = subprocess.run(["python3", "-I", script, *args], capture_output=True,
                           env={"PATH": os.environ["PATH"]})
        assert (p.returncode == 0) == ok, (p.stdout, p.stderr)
        return p.stdout.split()[-1] if ok else None
    def line(path):
        return hashlib.sha256(path.read_bytes()).hexdigest() + "  " + str(path.relative_to(root)) + "\n"
    def pair(i):
        stamp = f"2020010{i}T000000Z"
        dump = root / ("iranyaragh-" + stamp + ".dump")
        dump.write_bytes(b"test")
        Path(str(dump)+".sha256").write_text(line(dump))
        folder = root / ("iranyaragh-objects-" + stamp)
        media = folder / "objects/a/b"
        media.parent.mkdir(parents=True)
        media.write_bytes(b"x")
        manifest = folder / "manifest.json"
        manifest.write_text(json.dumps(dict(version=2, bucket="test", objects=[
            dict(key="a/b", bytes=1, sha256=hashlib.sha256(b"x").hexdigest())])))
        marker = Path(str(dump)+".verified")
        marker.write_text(line(dump)+line(manifest))
        os.utime(marker, (1600000000, 1600000000))
        return dump, media, marker
    first, second, third = [pair(i) for i in range(1,4)]
    log = root / "keep.log"
    log.write_text("preserve")
    token = run()
    assert first[0].exists()
    run("--apply", "wrong", ok=False)
    for lock in (infra / ".operation.lock", root / ".backup.lock"):
        with lock.open("r") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            run("--apply", token, ok=False)
    interrupted = root / "iranyaragh-20200105T000000Z.dump"
    interrupted.touch()
    run("--apply", token, ok=False)
    interrupted.unlink()
    third[0].write_bytes(b"bad")
    run(ok=False)
    third[0].write_bytes(b"test")
    third[1].write_bytes(b"y")
    run(ok=False)
    third[1].write_bytes(b"x")
    run("--apply", token, ok=False)
    extra = first[1].parent / "extra"
    extra.touch()
    run(ok=False)
    extra.unlink()
    extra.symlink_to(log)
    run(ok=False)
    extra.unlink()
    os.link(log, extra)
    run(ok=False)
    extra.unlink()
    assert first[0].exists()
    legacy = pair(4)
    legacy[2].write_bytes(b"")
    os.utime(first[2], None)
    run("--apply", run(), ok=False)
    os.utime(first[2], (1600000000,1600000000))
    run("--apply", run())
    assert not any(p.exists() for p in first)
    assert all(p.exists() for p in second + third + legacy)
    assert log.read_text() == "preserve"
    run("--apply", run(), ok=False)
`]);
});

test("backup publishes a seal only after successful isolated verification", () => {
  execFileSync("bash", ["-c", `
    set -euo pipefail
    root=$(mktemp -d)
    trap 'rm -rf -- "$root"' EXIT
    scripts=$root/scripts/deploy
    infra=$root/infrastructure/docker
    mkdir -p "$scripts" "$infra"
    cp scripts/deploy/{backup-postgres,release-space}.sh "$scripts/"
    printf 'IMAGE_TAG=%040d\\nPOSTGRES_USER=test\\nPOSTGRES_DB=test\\n' 1 > "$infra/.env.staging"
    cat > "$scripts/backup-image.sh" <<'EOF'
backup_identity() { echo "cid image"; }
backup_api() { mkdir "$OBJECTS/objects"; echo '{"version":2,"bucket":"test","objects":[]}' > "$OBJECTS/manifest.json"; }
chown() { :; }
docker() {
  case "$*" in
    info*) echo /tmp ;;
    *pg_dump*) echo fixture ;;
    *object-store*) echo '{"Health":"healthy"}' ;;
    *) exit 1 ;;
  esac
}
EOF
    printf '#!/bin/bash\\ntest "$VERIFY" = yes\\n' > "$scripts/verify-backup.sh"
    chmod +x "$scripts/verify-backup.sh"
    export MIN_FREE_KIB=1
    unset ENV_FILE
    if VERIFY=no BACKUP_DIR="$infra/bad" bash "$scripts/backup-postgres.sh"; then exit 1; fi
    test -z "$(find "$infra/bad" -name '*.verified')"
    VERIFY=yes BACKUP_DIR="$infra/good" bash "$scripts/backup-postgres.sh"
    cd "$infra/good"
    test "$(wc -l < ./*.verified)" = 2
    sha256sum -c ./*.verified
  `]);
});
