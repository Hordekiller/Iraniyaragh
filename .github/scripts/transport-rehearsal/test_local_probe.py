import os
import socket
import threading
import tempfile
from pathlib import Path
from zipfile import ZipFile
from local_probe import serve_probe, OK, DENIED
from release_frame import Release, MAX_FRAME, encode, parse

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
with tempfile.TemporaryDirectory() as d:
    name=str(Path(d)/"probe.sock")
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as server:
        server.bind(name)
        server.listen(1)
        def trial(frame, expected, uid=None, eof=True):
            def worker():
                conn,_=server.accept()
                with conn:
                    serve_probe(conn,os.getuid() if uid is None else uid,verify,seconds=.2)
            worker_thread=threading.Thread(target=worker)
            worker_thread.start()
            with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
                client.settimeout(2)
                client.connect(name)
                try:
                    client.sendall(frame)
                    if eof:
                        client.shutdown(socket.SHUT_WR)
                except BrokenPipeError:
                    pass
                try:
                    answer=client.recv(64)
                except ConnectionResetError:
                    answer=b""
            worker_thread.join(2)
            assert not worker_thread.is_alive()
            assert answer==expected or (uid is not None and expected==DENIED and answer==b"")
        trial(probe,OK)
        trial(deploy,DENIED)
        trial(probe,DENIED,uid=os.getuid()+1)
        trial(b"x"*(MAX_FRAME+1),DENIED)
        trial(probe+b"unexpected",DENIED)
        trial(probe[:30],DENIED,eof=False)
        trial(b"",DENIED)
assert seen==[sha]
print("LOCAL_SOCKET_PROBE_PASS: kernel-verified caller, exact artifact, six refusal cases, zero deployment actions")
