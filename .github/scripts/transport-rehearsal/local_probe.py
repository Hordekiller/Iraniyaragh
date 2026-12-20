"""One-request AF_UNIX ingress fixture. Can never invoke a live deployment."""
import socket
import struct
import time
from release_frame import MAX_FRAME, parse

OK = b"VERIFIED_PROBE_ONLY\n"
DENIED = b"REQUEST_REFUSED\n"

def peer_uid(conn):
    if conn.family != socket.AF_UNIX or conn.type & socket.SOCK_STREAM != socket.SOCK_STREAM:
        raise ValueError("unexpected socket")
    pid, uid, gid = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,struct.calcsize("3i")))
    if pid <= 0 or uid < 0:
        raise ValueError("unverified local peer")
    return uid

def receive_bounded(conn, seconds):
    end = time.monotonic() + seconds
    data = bytearray()
    while len(data) <= MAX_FRAME:
        remaining = end - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("release input deadline")
        conn.settimeout(remaining)
        block = conn.recv(min(16384, MAX_FRAME + 1 - len(data)))
        if not block:
            return bytes(data)
        data += block
    raise ValueError("oversized release frame")

def serve_probe(conn, allowed_uid, verify_probe, *, seconds=10):
    answer = DENIED
    try:
        # Fixed account, no UID or operation inferred from the request.
        if peer_uid(conn) != allowed_uid:
            raise ValueError("unexpected caller")
        data = receive_bounded(conn, seconds)
        parse(data, "probe-v1")
        if verify_probe(data) is not True:
            raise ValueError("probe not verified")
        answer = OK
    except Exception:
        # Never reflect token, input bytes, URLs, or process details.
        pass
    try:
        conn.settimeout(1)
        conn.sendall(answer)
    except OSError:
        pass
    return answer == OK
