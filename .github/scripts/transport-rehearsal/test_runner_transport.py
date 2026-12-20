from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from zipfile import ZipFile
from urllib.parse import parse_qs,urlsplit
from runner_transport import audience_url,deliver
from release_frame import parse

BASE="https://pipelines-test.actions.githubusercontent.com/Token?api-version=2.0"
def deny(fn):
    try:
        fn()
    except (ValueError,OSError):
        return
    raise AssertionError("unexpected success")

for url in (BASE+"&audience=bad", BASE+"&Audience=bad",
            BASE.replace("https:","http:"),BASE.replace(".com",".com.example.org"),
            BASE.replace("pipelines-test","third-party@pipelines-test"),
            BASE.replace(".com/",".com:8443/"),BASE+"#fragment"):
    deny(lambda: audience_url(url,"urn:test"))
assert parse_qs(urlsplit(audience_url(BASE,"urn:test:1")).query)["audience"]==["urn:test:1"]
token=b"synthetic.token.bytes"
with TemporaryDirectory() as d:
    p=Path(d)
    with ZipFile("iraniyaragh-release-12aeb38.zip") as z:
        for n in ("manifest.json","SHA256SUMS","signature.json"):
            (p / n).write_bytes(z.read(n))
    sha="12aeb38e0b244a5414847b227a424cdcfdb7f28e"
    env={"GITHUB_REPOSITORY":"Hordekiller/Iraniyaragh","GITHUB_REF":"refs/heads/main",
         "GITHUB_EVENT_NAME":"workflow_dispatch","RUNNER_ENVIRONMENT":"github-hosted",
         "SHA":sha,"GITHUB_SHA":sha,"VPS_HOST":"vps.example.invalid","VPS_USER":"iy-deploy",
         "VPS_SSH_KEY":"fake key","VPS_KNOWN_HOSTS":"fake known key","RUNNER_TEMP":d}
    seen=[]
    def issue(e,a):
        seen.append(a)
        return token
    def invoke(args,input,env,**kwargs):
        assert args[-1]=="iy-release-probe-v1" and args[-2]=="iy-deploy@vps.example.invalid"
        assert not any(token.decode() in a or "fake key" in a for a in args)
        assert set(env)=={"PATH","LC_ALL","HOME"} and "-oStrictHostKeyChecking=yes" in args
        for n in ("id","known"):
            assert (Path(env["HOME"])/n).stat().st_mode & 0o777==0o600
        tok, release=parse(input,"probe-v1")
        assert tok==token and release.sha==sha and seen[-1]==release.audience("probe-v1")
        return SimpleNamespace(returncode=0)
    assert deliver("probe-v1",p,env,issue=issue,invoke=invoke)
    for k,value in (("GITHUB_REF","refs/heads/test"),("SHA","1"*40),("VPS_USER","root"),
                    ("VPS_HOST","-oProxyCommand=bad"),("RUNNER_ENVIRONMENT","self-hosted")):
        deny(lambda: deliver("probe-v1",p,dict(env, **{k:value}),issue=issue,invoke=invoke))
    assert len(seen)==1 and len(list(p.iterdir()))==3
print("RUNNER_TRANSPORT_FIXTURE_PASS: exact release, fixed SSH command, protected credentials, twelve refusals")
