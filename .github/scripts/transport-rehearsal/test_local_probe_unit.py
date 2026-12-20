import os
import socket
import struct
from zipfile import ZipFile
from local_probe import serve_probe, OK, DENIED
from release_frame import Release, MAX_FRAME, encode, parse

class LocalConnection:
    family=socket.AF_UNIX
    type=socket.SOCK_STREAM
    def __init__(self,data,uid=None,stall=False):
        self.data,self.uid,self.stall,self.response=data,uid or os.getuid(),stall,None
    def getsockopt(self,*_): return struct.pack("3i",1,self.uid,1)
    def settimeout(self,t): assert t > 0
    def recv(self,n):
        if not self.data and self.stall: raise TimeoutError()
        chunk,self.data=self.data[:n],self.data[n:]
        return chunk
    def sendall(self,answer): self.response=answer

sha="12aeb38e0b244a5414847b227a424cdcfdb7f28e"
with ZipFile("iraniyaragh-release-12aeb38.zip") as z:
    r=Release(sha,*(z.read(n) for n in ("manifest.json","SHA256SUMS","signature.json")))
probe=encode("probe-v1",b"fixture.signature.input",r)
deploy=encode("deploy-v1",b"fixture.signature.input",r)
seen=[]
def verify(data):
    _,release=parse(data,"probe-v1")
    seen.append(release.sha)
    return True
cases=[(LocalConnection(probe),OK),
       (LocalConnection(deploy),DENIED),
       (LocalConnection(probe,os.getuid()+1),DENIED),
       (LocalConnection(b"x"*(MAX_FRAME+1)),DENIED),
       (LocalConnection(probe+b"unexpected"),DENIED),
       (LocalConnection(probe[:30],stall=True),DENIED),
       (LocalConnection(b""),DENIED)]
for conn,answer in cases:
    assert serve_probe(conn,os.getuid(),verify)==(answer==OK)
    assert conn.response==answer
assert seen==[sha]
print("PROBE_LOCAL_POLICY_UNIT_PASS: six refusals; socket calls simulated")
