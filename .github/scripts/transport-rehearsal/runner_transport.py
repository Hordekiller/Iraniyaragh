"""GitHub-hosted release transport, no production invocation by this fixture."""
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

from release_frame import Release, LIMITS, encode, unique_json

REPO = "Hordekiller/Iraniyaragh"
HOST = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\Z")
COMMANDS = {"probe-v1": "iy-release-probe-v1", "deploy-v1": "iy-release-deploy-v1"}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def audience_url(raw, audience):
    u = urlsplit(raw)
    host = u.hostname or ""
    if (u.scheme != "https" or not HOST.fullmatch(host) or u.username is not None
        or u.password is not None or u.port not in (443, None) or u.fragment
        or not (host == "token.actions.githubusercontent.com" or host.endswith(".actions.githubusercontent.com"))
        or not u.path.startswith("/") or len(raw) > 4000):
        raise ValueError("unexpected GitHub token endpoint")
    q = parse_qsl(u.query, keep_blank_values=True, max_num_fields=16)
    if any(k.lower() == "audience" for k, _ in q):
        raise ValueError("unexpected GitHub token audience")
    return urlunsplit(u._replace(query=urlencode([*q, ("audience", audience)])))

def git_credential(env, audience):
    target = audience_url(env["ACTIONS_ID_TOKEN_REQUEST_URL"], audience)
    authorization = env["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]
    if not re.fullmatch(r"[!-~]{30,16384}", authorization):
        raise ValueError("invalid GitHub request credential")
    req = Request(target, headers={"Authorization": "Bearer " + authorization, "Accept": "application/json"})
    with build_opener(ProxyHandler({}), NoRedirect()).open(req, timeout=8) as response:
        if response.status != 200 or response.geturl() != target:
            raise OSError("GitHub token unavailable")
        raw = response.read(16385)
    if len(raw) > 16384:
        raise ValueError("unexpected token response")
    credential = unique_json(raw)["value"]
    return credential.encode("ascii")

def read_release(directory, sha):
    fields = []
    for name, max_size in zip(("manifest.json", "SHA256SUMS", "signature.json"), LIMITS):
        flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
        import stat
        with os.fdopen(os.open(directory / name, flags), "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                raise ValueError("release field not regular")
            fields.append(f.read(max_size + 1))
    return Release(sha,*fields)

def deliver(op, directory, env, *, issue=git_credential, invoke=subprocess.run):
    if op not in COMMANDS or (env.get("GITHUB_REPOSITORY"), env.get("GITHUB_REF"),
       env.get("GITHUB_EVENT_NAME"), env.get("RUNNER_ENVIRONMENT")) != (
       REPO, "refs/heads/main", "workflow_dispatch", "github-hosted"):
        raise ValueError("unexpected workflow invocation")
    if env.get("SHA") != env.get("GITHUB_SHA"):
        raise ValueError("release is not the selected workflow revision")
    host = env["VPS_HOST"]
    if not HOST.fullmatch(host) or env.get("VPS_USER") != "iy-deploy":
        raise ValueError("unexpected deployment destination")
    key, known = env["VPS_SSH_KEY"], env["VPS_KNOWN_HOSTS"]
    if not key or not known or len(key) > 16384 or len(known) > 16384:
        raise ValueError("missing or oversized SSH authentication inputs")
    release = read_release(directory, env["SHA"])
    audience = release.audience(op)
    release.inspect_manifest()
    release.inspect_sums()
    with tempfile.TemporaryDirectory(prefix="iy-transport-", dir=env["RUNNER_TEMP"]) as d:
        for name,value in (("id",key),("known",known)):
            fd = os.open(d + "/" + name, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd,"w",encoding="utf-8") as f:
                f.write(value.rstrip("\n") + "\n")
        args = ["/usr/bin/ssh", "-F", "/dev/null", "-T", "-a", "-x",
            "-oBatchMode=yes", "-oConnectTimeout=15", "-oIdentitiesOnly=yes",
            "-oStrictHostKeyChecking=yes", "-oGlobalKnownHostsFile=/dev/null",
            "-oUpdateHostKeys=no", "-oClearAllForwardings=yes", "-oRequestTTY=no",
            "-oPasswordAuthentication=no", "-oKbdInteractiveAuthentication=no",
            "-oIdentityAgent=none", "-oProxyCommand=none", "-oProxyJump=none",
            "-oServerAliveInterval=20", "-oServerAliveCountMax=3",
            "-oUserKnownHostsFile=" + d + "/known", "-i", d + "/id",
            "iy-deploy@" + host, COMMANDS[op]]
        frame = encode(op, issue(env,audience),release)
        # SSH receives only the release frame. Never surface child output or
        # CalledProcessError.input, and never retry an uncertain release.
        result = invoke(args, input=frame, env={"PATH":"/usr/bin:/bin","LC_ALL":"C","HOME":d},
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4800, check=False)
    return result.returncode == 0
