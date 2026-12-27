import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const rollback = fileURLToPath(new URL("./rollback.sh", import.meta.url));

// Run the real rollback shell script in an isolated Git repository. Docker is a
// non-mutating command recorder so no images, live host or database are touched.
for (const scenario of ["static", "renderer", "foreign", "unexpected", "overlay", "settings", "partial", "restarted", "wrong-image", "image-absent-false", "image-false-absent", "image-true-both", "image-absent-true", "image-true-absent", "image-false-true", "image-empty-false", "other-absent-false"]) {
  const renderer = scenario === "renderer";
  test(`rollback protects auxiliary services (${scenario})`, () => {
    const directory = mkdtempSync(join(tmpdir(), "iranyaragh-rollback-"));
    try {
      const infrastructure = join(directory, "infrastructure/docker");
      const scripts = join(directory, "scripts/deploy");
      const bin = join(directory, "bin");
      mkdirSync(infrastructure, { recursive: true });
      mkdirSync(scripts, { recursive: true });
      mkdirSync(bin);
      copyFileSync(rollback, join(scripts, "rollback.sh"));
      const guard = join(scripts, "release-topology.sh");
      copyFileSync(fileURLToPath(new URL("./release-topology.sh", import.meta.url)), guard);
      chmodSync(guard, 0o755);
      const panel = join(scripts, "panel-topology.sh");
      copyFileSync(fileURLToPath(new URL("./panel-topology.sh", import.meta.url)), panel);
      copyFileSync(fileURLToPath(new URL("./panel-inputs.sh", import.meta.url)), join(scripts, "panel-inputs.sh"));
      chmodSync(panel, 0o755);
      const git = (args) =>
        execFileSync("git", args, {
          cwd: directory,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        }).trim();
      git(["init", "--quiet"]);
      git(["config", "user.name", "Isolated Runtime Test"]);
      git(["config", "user.email", "runtime-test@example.invalid"]);
      const composeFile = join(infrastructure, "compose.staging.yml");
      const topology = (includeRenderer) =>
        `services:\n${["api", "media-worker", "pdf-render-worker", "admin", ...(includeRenderer ? ["storefront"] : []), "web"].map((name) => `  ${name}:\n    image: synthetic/${name}:test\n`).join("")}`;
      writeFileSync(composeFile, topology(renderer));
      git(["add", "."]);
      git(["commit", "--quiet", "-m", "Synthetic target release"]);
      const target = git(["rev-parse", "HEAD"]);
      // The current topology deliberately differs. It must never select images
      // that did not exist at the target commit or omit the target renderer.
      writeFileSync(composeFile, topology(!renderer));
      const environmentFile = join(infrastructure, ".env.staging");
      writeFileSync(
        environmentFile,
        `COMPOSE_PROJECT_NAME=isolated\nIMAGE_TAG=${"f".repeat(40)}\n`,
      );
      const recorder = join(directory, "commands.jsonl");
      writeFileSync(
        join(bin, "docker"),
        `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const scenario = process.env.SCENARIO;
const file = args[0] === 'compose' && args[args.indexOf('-f') + 1];
const services = file ? [...fs.readFileSync(file, 'utf8').matchAll(/^  ([a-z-]+):$/gm)].map(match => match[1]) : [];
const recorder = process.env.RUNTIME_RECORDER;
fs.appendFileSync(recorder, JSON.stringify({args, services, tag: process.env.IMAGE_TAG, remove: process.env.COMPOSE_REMOVE_ORPHANS}) + '\\n');
const api = 'a'.repeat(64), bale = 'b'.repeat(64), obsolete = 'c'.repeat(64);
if (args[0] === 'ps' && args.includes('label=com.docker.compose.service=api')) console.log(api);
else if (args[0] === 'ps') {
  console.log(api, bale);
  if(!fs.existsSync(recorder+'.removed')) console.log(obsolete);
}
if (args[0] === 'inspect') {
  const field = args[2], id = args.at(-1);
  if(field.includes('.Mounts')) console.log('[]');
  else if(field.includes('config_files')) console.log(process.env.ROOT + '/compose.staging.yml' + (scenario === 'overlay' ? ',/unknown.yml' : ''));
  else if(field.includes('Labels')) console.log(scenario === 'foreign' ? 'other' : 'isolated', id === api ? 'api' : id === bale ? (scenario === 'unexpected' ? 'unknown' : 'bale-support-worker') : 'storefront');
  else if(field.includes('.Config.Env')) {
    const env = ['SUPPORT_CHAT_ENABLED=' + (scenario === 'settings' ? 'false' : 'true')];
    const image = {'image-false-absent':'false','image-true-both':'true','image-true-absent':'true','image-false-true':'false','image-empty-false':''}[scenario];
    if (image !== undefined) env.push('SUPPORT_CHAT_IMAGE_ENABLED='+image);
    console.log(JSON.stringify(env));
  }
  else if(field.includes('.Config.Image')) console.log(scenario === 'wrong-image' ? 'unrelated' : 'ghcr.io/hordekiller/iranyaragh/storefront:'+'f'.repeat(40));
  else console.log('running start', scenario === 'restarted' && fs.existsSync(recorder+'.up') ? 1 : 0);
}
if(args.includes('config')) {
  if(args.includes('--services')) console.log(services.join('\\n'));
  else {
    const environment = {SUPPORT_CHAT_ENABLED:'true'};
    const image = {'image-absent-false':'false','image-true-both':'true','image-absent-true':'true','image-false-true':'true','image-empty-false':'false'}[scenario];
    if (image !== undefined) environment.SUPPORT_CHAT_IMAGE_ENABLED = image;
    if (scenario === 'other-absent-false') environment.SUPPORT_CHAT_BALE_TEXT_ENABLED = 'false';
    console.log(JSON.stringify({name:'isolated',services:{api:{environment}}}));
  }
}
if(args.includes('up')) {
  fs.writeFileSync(recorder+'.up','');
  if(scenario === 'partial') process.exit(17);
}
if(args[0] === 'rm') fs.writeFileSync(recorder+'.removed','');
if(file && args.includes('ps')) process.stdout.write('{"Health":"healthy","State":"running"}\\n');
`,
      );
      chmodSync(join(bin, "docker"), 0o755);
      const run = () => execFileSync("bash", [join(scripts, "rollback.sh"), target], {
        cwd: directory,
        timeout: 30000,
        stdio: ["ignore","pipe","pipe"],
        encoding: "utf8",
        env: {
          ...process.env,
          ENV_FILE: environmentFile,
          PATH: `${bin}:${process.env.PATH}`,
          ROOT: infrastructure,
          SCENARIO: scenario,
          RUNTIME_RECORDER: recorder,
        },
      });
      const success = renderer || ["static", "image-absent-false", "image-false-absent", "image-true-both"].includes(scenario);
      if (success) run();
      else if (scenario.startsWith("image-") || scenario === "other-absent-false") {
        assert.throws(run, error => {
          assert.match(error.stderr, /API Bale settings differ/);
          assert.doesNotMatch(error.stderr, /SUPPORT_CHAT_IMAGE_ENABLED|SUPPORT_CHAT_BALE_TEXT_ENABLED|fixture=only|true|false/);
          return true;
        });
      } else assert.throws(run);
      const calls = readFileSync(recorder, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.ok(calls.length >= (scenario === "overlay" ? 2 : 4));
      assert.ok(calls.every(c => !c.args.includes("migrate")));
      assert.ok(calls.every(c => c.remove === "false" && !c.args.includes("--remove-orphans")));
      const removals = calls.filter(c => c.args[0] === "rm");
      assert.deepEqual(removals.map(c => c.args), success && !renderer ? [["rm", "-f", "c".repeat(64)]] : []);
      if (!success) {
        const late = ["partial", "restarted"].includes(scenario);
        assert.equal(calls.some(c => c.args.includes("up")), late);
        assert.equal(calls.some(c => c.args.includes("pull")), late);
        assert.ok(readFileSync(environmentFile,"utf8").includes("f".repeat(40)));
        return;
      }
      for (const call of calls.filter(c => c.args[0] === "compose")) {
        assert.equal(call.tag, target);
        assert.equal(
          call.services.includes("storefront"),
          renderer,
          "every command uses target topology",
        );
        assert.ok(
          !call.args.includes("migrate"),
          "rollback must never run a schema migration",
        );
      }
      const up = calls.find((call) => call.args.includes("up"));
      assert.ok(up.args.includes("--no-deps"));
      assert.ok(up.args.includes("--pull") && up.args.includes("never"));
      assert.ok(!up.args.includes("bale-support-worker"));
      const pull = calls.find(c => c.args.includes("pull"));
      assert.deepEqual(pull.args.slice(pull.args.indexOf("pull") + 1), up.args.slice(up.args.indexOf("never") + 1));
      assert.equal(up.args.includes("storefront"), renderer);
      assert.ok(up.args.includes("pdf-render-worker"));
      const probes = calls
        .filter((call) => call.args[0] === "compose" && call.args.includes("ps"))
        .map((call) => call.args.at(-1));
      for (const service of [
        "api",
        "admin",
        "web",
        "media-worker",
        "pdf-render-worker",
        ...(renderer ? ["storefront"] : []),
      ])
        assert.ok(probes.includes(service));
      assert.match(
        readFileSync(environmentFile, "utf8"),
        new RegExp(`IMAGE_TAG=${target}`),
      );
      assert.ok(
        !readdirSync(infrastructure).some((name) =>
          name.startsWith(".compose.rollback."),
        ),
        "temporary topology removed",
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

// Exercise the SSH stdin entry point with a local-only Git fixture. The
// hosted Docker exercise separately checks the real role and image proofs.
test("remote rollback validates panel inputs before topology and backup", () => {
  const cwd = mkdtempSync(join(tmpdir(), "iy-remote-"));
  try {
    const infra = join(cwd, "infrastructure/docker");
    const scripts = join(cwd, "scripts/deploy");
    mkdirSync(join(infra, "releases"), { recursive: true });
    mkdirSync(scripts, { recursive: true });
    const git = (...args) =>
      execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", ".");
    writeFileSync(join(infra, "compose.staging.yml"), "services: {}\n");
    writeFileSync(
      join(cwd, ".git/info/exclude"),
      "infrastructure/docker/.operation.lock\ninfrastructure/docker/.env.staging\ninfrastructure/docker/releases/\n",
    );
    writeFileSync(
      join(scripts, "panel-inputs.sh"),
      `
reviewed_inputs() {
  echo inputs >> events
  [[ $1 == "$PWD/infrastructure/docker/.env.staging" && -f approved ]] || return 1
  export SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE="$PWD/synthetic"
}
`,
    );
    for (const name of ["release-topology", "backup-postgres", "rollback"]) {
      writeFileSync(
        join(scripts, name + ".sh"),
        `#!/bin/bash
set -eu
echo ${name} >> events
test "$SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE" = "$PWD/synthetic"
test -z "\${SUPPORT_CHAT_PROD_SECRET_HOST_FILE:-}"
echo "fingerprint -"
`,
        { mode: 0o755 },
      );
    }
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "fixture",
    );
    const sha = git("rev-parse", "HEAD");
    writeFileSync(join(infra, ".env.staging"), `IMAGE_TAG=${sha}\n`);
    const override = join(infra, "releases", sha + ".yml");
    writeFileSync(override, "{}\n");
    writeFileSync(override + ".deployed", "");
    const remote = readFileSync(
      new URL("./remote.sh", import.meta.url),
      "utf8",
    );
    const input = remote.replace("cd /opt/iranyaragh", 'cd "$PWD"');
    assert.ok(!input.includes("/opt/iranyaragh"));
    const run = () =>
      execFileSync("bash", ["-s", "--", "rollback", sha, "-"], {
        cwd,
        input,
        env: { PATH: process.env.PATH, HOME: cwd },
        stdio: "pipe",
      });
    assert.throws(run, /Unverified Bale role inputs/);
    assert.equal(readFileSync(join(cwd, "events"), "utf8"), "inputs\n");
    writeFileSync(join(cwd, "approved"), "");
    run();
    assert.equal(
      readFileSync(join(cwd, "events"), "utf8"),
      "inputs\ninputs\nrelease-topology\nbackup-postgres\nrollback\n",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
