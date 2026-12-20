"""Release artifact envelope, shared by the runner sender and VPS verifier.
This module is data-only: no networking, filesystem, or command execution.
"""
import base64
import hashlib
import json
import re
from dataclasses import dataclass

SHA = re.compile(rb"[0-9a-f]{40}")
TOKEN = re.compile(rb"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
LIMITS = (32_768, 8_192, 131_072)
MAX_FRAME = 8_192 + 100 + sum(4*((n+2)//3) for n in LIMITS)
IMAGE_NAMES = {"admin","api","api-migrate","pdf-render-worker","storefront","web"}
EVIDENCE_FILES = ["ci.yml", "production-audit.yml", "android-ci.yml", "codeql"]
CHECKSUM_LINE = re.compile(rb"([0-9a-f]{64})  (manifest\.json|[A-Za-z0-9_-]+\.cdx\.json)")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
OPS = {"probe-v1","deploy-v1"}

def expect(condition, message):
    if not condition:
        raise ValueError(message)

def canonical_b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")

def decode_field(data, limit):
    expect(1 <= len(data) <= (4*((limit+2)//3)), "encoded field size")
    raw=base64.b64decode(data + b"="*((-len(data))%4), altchars=b"-_", validate=True)
    expect(1 <= len(raw) <= limit and canonical_b64(raw) == data, "noncanonical field")
    return raw

def unique_json(raw):
    def pairs(xs):
        result={}
        for k,v in xs:
            expect(k not in result, "duplicate JSON key")
            result[k]=v
        return result
    def constant(_):
        raise ValueError("nonfinite JSON value")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=constant)

@dataclass(frozen=True)
class Release:
    sha: str
    manifest: bytes
    sums: bytes
    bundle: bytes
    def fields(self):
        return (self.manifest,self.sums,self.bundle)
    def inspect_manifest(self):
        obj=unique_json(self.manifest)
        expect(type(obj) is dict and set(obj)=={"schema","sha","images","evidence"}, "manifest shape")
        expect(type(obj["schema"]) is int and obj["schema"]==1 and obj["sha"]==self.sha,"manifest identity")
        images=obj["images"]
        expect(type(images) is dict and set(images)==IMAGE_NAMES, "image set")
        expect(all(isinstance(x,str) and DIGEST.fullmatch(x) for x in images.values()),"image digest")
        evidence=obj["evidence"]
        expect(type(evidence) is list and len(evidence)==len(EVIDENCE_FILES),"evidence list")
        ids=set()
        for row,file in zip(evidence,EVIDENCE_FILES):
            expect(type(row) is dict and set(row)=={"file","id","attempt"} and row["file"]==file,"evidence shape")
            expect(all(type(row[k]) is int and 0<row[k]<2**53 for k in ("id","attempt")),"evidence identity")
            expect(row["id"] not in ids, "repeated evidence");ids.add(row["id"])
        return obj
    def inspect_sums(self):
        expect(self.sums.endswith(b"\n"), "sums terminal newline")
        found = {}
        for line in self.sums.split(b"\n")[:-1]:
            m=CHECKSUM_LINE.fullmatch(line)
            expect(m is not None, "sum format")
            digest,name=m.groups()
            expect(name not in found, "sum duplicate file")
            found[name]=digest
        expect(found.get(b"manifest.json")==hashlib.sha256(self.manifest).hexdigest().encode(),"manifest hash")
        return found
    def audience(self, op):
        expect(op in OPS and isinstance(self.sha,str) and SHA.fullmatch(self.sha.encode("ascii")), "unknown operation or sha")
        for value,limit in zip(self.fields(),LIMITS):
            expect(isinstance(value,bytes) and 1<=len(value)<=limit,"release field size")
        digests="".join(hashlib.sha256(field).hexdigest() for field in self.fields())
        return "urn:iraniyaragh:protected-release:v1:"+op+":"+self.sha+":"+hashlib.sha256(digests.encode("ascii")).hexdigest()

def encode(op, token, release):
    release.audience(op)
    expect(isinstance(token,bytes) and len(token)<=8192 and TOKEN.fullmatch(token),"invalid credential wire format")
    frame=b"\n".join((b"iy-release-frame-v1",op.encode("ascii"),token,release.sha.encode("ascii"),*(canonical_b64(x) for x in release.fields()),b""))
    expect(len(frame)<=MAX_FRAME,"frame limit")
    return frame

def parse(frame, expected_op):
    expect(isinstance(frame,bytes) and len(frame)<=MAX_FRAME, "frame size")
    lines=frame.split(b"\n")
    expect(len(lines)==8 and lines[0]==b"iy-release-frame-v1" and lines[-1]==b"", "frame syntax")
    expect(expected_op in OPS and lines[1]==expected_op.encode("ascii"),"operation")
    expect(len(lines[2])<=8192 and TOKEN.fullmatch(lines[2]),"invalid credential wire format")
    expect(SHA.fullmatch(lines[3]),"invalid release sha")
    fields=[decode_field(line,limit) for line,limit in zip(lines[4:7],LIMITS)]
    release=Release(lines[3].decode("ascii"),*fields)
    return lines[2],release
