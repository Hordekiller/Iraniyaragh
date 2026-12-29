"""Report by default. Only retire a reviewed set of sealed, restore-tested pairs."""
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import time

ROOT = Path(__file__).resolve().parents[2] / "infrastructure/docker"
STAMP = r"[0-9]{8}T[0-9]{6}Z"
NAMES = re.compile(rf"iranyaragh-(?:objects-({STAMP})|({STAMP})\.dump(?:\.sha256|\.verified)?)")
DIR = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY


def require(ok):
    if not ok:
        raise ValueError("unsafe or incomplete backup")


def mount(fd):
    # st_dev alone cannot distinguish a same-filesystem bind mount.
    info = Path(f"/proc/self/fdinfo/{fd}").read_text()
    return re.search(r"^mnt_id:\s+(\d+)$", info, re.M)[1]


def lock(parent, name):
    fd = os.open(name, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    meta = os.fstat(fd)
    require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1 and mount(fd) == mount(parent))
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return fd  # held until process exit


def inventory(root, stamp):
    dump = f"iranyaragh-{stamp}.dump"
    folder = f"iranyaragh-objects-{stamp}"
    marker = dump + ".verified"
    manifest = folder + "/manifest.json"
    data = {}
    files = {}
    dirs = {}
    size = 0

    def visit(parent, name, path):
        nonlocal size
        meta = os.stat(name, dir_fd=parent, follow_symlinks=False)
        directory = stat.S_ISDIR(meta.st_mode)
        require(directory or stat.S_ISREG(meta.st_mode))
        flags = DIR if directory else os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
        fd = os.open(name, flags, dir_fd=parent)
        try:
            s = os.fstat(fd)
            require(mount(fd) == mount(root) and os.path.samestat(meta, s))
            identity = (s.st_dev, s.st_ino, s.st_ctime_ns, s.st_size)
            if directory:
                dirs[path] = identity
                for child in sorted(os.listdir(fd)):
                    visit(fd, child, path + "/" + child)
            else:
                require(s.st_nlink == 1)
                digest = hashlib.sha256()
                with os.fdopen(fd, "rb", closefd=False) as stream:
                    if path in (marker, dump + ".sha256", manifest):
                        require(s.st_size <= (64 * 1024**2 if path == manifest else 1024))
                        data[path] = stream.read()
                        digest.update(data[path])
                    else:
                        for chunk in iter(lambda: stream.read(1024**2), b""):
                            digest.update(chunk)
                require(os.fstat(fd).st_ctime_ns == s.st_ctime_ns)
                files[path] = (identity, digest.hexdigest())
                size += s.st_blocks * 512
        finally:
            os.close(fd)

    for name in (marker, dump, dump + ".sha256", folder):
        visit(root, name, name)
    checksum = f"{files[dump][1]}  {dump}\n".encode()
    require(files[dump][0][-1] > 0 and data[dump + ".sha256"] == checksum)
    require(data[marker] == checksum + f"{files[manifest][1]}  {manifest}\n".encode())
    doc = json.loads(data[manifest])
    require(doc["version"] == 2 and isinstance(doc["objects"], list) and doc["bucket"])
    expected = {marker, dump, dump + ".sha256", manifest}
    parents = {folder, folder + "/objects"}
    for item in doc["objects"]:
        parts = item["key"].split("/")
        require(all(p not in ("", ".", "..") for p in parts))
        path = folder + "/objects/" + item["key"]
        require(path not in expected and files[path][1] == item["sha256"])
        require(type(item["bytes"]) is int and files[path][0][-1] == item["bytes"])
        expected.add(path)
        parents.update(str(p) for p in Path(path).parents if str(p) != ".")
    require(expected == files.keys() and parents == dirs.keys())
    return files, dirs, size


def remove(root, pair):
    files, dirs, _ = pair
    # Unpublish verification first. Never recurse into an unlisted entry.
    for path in [*files, *reversed(dirs)]:
        parent = os.dup(root)
        try:
            *parts, name = path.split("/")
            for part in parts:
                child = os.open(part, DIR, dir_fd=parent)
                os.close(parent)
                parent = child
                require(mount(parent) == mount(root))
            meta = os.stat(name, dir_fd=parent, follow_symlinks=False)
            if path in files:
                require((meta.st_dev, meta.st_ino, meta.st_ctime_ns, meta.st_size) == files[path][0])
                os.unlink(name, dir_fd=parent)
            else:
                require((meta.st_dev, meta.st_ino) == dirs[path][:2])
                os.rmdir(name, dir_fd=parent)
        finally:
            os.close(parent)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", metavar="REPORT_SHA256")
    args = parser.parse_args()
    infra = os.open(ROOT, DIR)
    lock(infra, ".operation.lock")
    path = Path(os.environ.get("BACKUP_DIR", ROOT / "backups"))
    require(path.is_absolute() and path.resolve(strict=True) == path)
    root = os.open(path, DIR)
    meta = os.fstat(root)
    require(meta.st_uid == os.geteuid() and not meta.st_mode & 0o022)
    lock(root, ".backup.lock")
    days = int(os.environ.get("BACKUP_RETENTION_DAYS", "14"))
    require(days >= 0)
    cutoff = time.time() - (days + 1) * 86400
    stamps = sorted({m[1] or m[2] for n in os.listdir(root) if (m := NAMES.fullmatch(n))}, reverse=True)
    plan = {}
    retire = []
    blocked = False
    for stamp in stamps:
        marker = f"iranyaragh-{stamp}.dump.verified"
        try:
            date = dt.datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
            require(date.timestamp() <= time.time())
            info = os.stat(marker, dir_fd=root, follow_symlinks=False)
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == meta.st_uid)
            if info.st_size == 0:
                print(stamp, "legacy: always retained")
                continue
            pair = inventory(root, stamp)
            plan[stamp] = pair
            if len(plan) > 2 and max(date.timestamp(), info.st_mtime) < cutoff:
                retire.append(stamp)
            print(stamp, "eligible" if stamp in retire else "keep", pair[2], "allocated bytes")
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
            print(stamp, "incomplete or invalid: apply blocked")
            blocked = True
    require(not blocked)
    payload = [meta.st_dev, meta.st_ino, days, plan, retire]
    token = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    print("eligible bytes", sum(plan[k][2] for k in retire), "report", token, flush=True)
    if args.apply is not None:
        require(args.apply == token and retire)
        for stamp in reversed(retire):
            require(inventory(root, stamp) == plan[stamp])
            remove(root, plan[stamp])
            print(stamp, "retired", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        sys.exit("Retention stopped. Check locks, backup integrity and the current report.")
