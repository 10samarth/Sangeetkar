"""Reserve the library before the launcher installs dependencies or builds."""

import errno
import fcntl
import json
import os
import socket
import sys
from contextlib import closing, contextmanager
from http.client import HTTPConnection, HTTPException

from .storage import DATA, ROOT

LOCK_PATH = DATA / ".studio.lock"
LOCK_ENV = "SANGEETKAR_LOCK_FD"
HOST = "127.0.0.1"


@contextmanager
def lock_library():
    DATA.mkdir(parents=True, exist_ok=True)
    inherited = os.environ.pop(LOCK_ENV, None)
    if inherited is None:
        lock = LOCK_PATH.open("a+")
    else:
        fd = int(inherited)
        if not os.path.samestat(os.fstat(fd), LOCK_PATH.stat()):
            raise RuntimeError("The startup lock does not match this song library.")
        os.set_inheritable(fd, False)
        lock = os.fdopen(fd, "a+")
    with lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if inherited is None:
            lock.truncate(0)
        yield lock


def existing_port(requested_port):
    try:
        port = int(LOCK_PATH.read_text())
        if 1 <= port <= 65535:
            return port
    except (OSError, ValueError):
        pass

    # Older servers left the lock file empty. Identify the app on the requested port.
    try:
        with closing(HTTPConnection(HOST, requested_port, timeout=1)) as connection:
            connection.request("GET", "/openapi.json")
            with connection.getresponse() as response:
                if response.status != 200:
                    return None
                schema = json.loads(response.read(65536))
        info = schema.get("info") if isinstance(schema, dict) else None
        if isinstance(info, dict) and info.get("title") == "Sangeetkar":
            return requested_port
    except (OSError, ValueError, HTTPException):
        pass
    return None


def main():
    try:
        port = int(sys.argv[1])
        if not 1 <= port <= 65535:
            raise ValueError
    except (IndexError, ValueError):
        print("Set SANGEETKAR_PORT to an integer from 1 to 65535.", file=sys.stderr)
        return 1

    try:
        with lock_library() as lock:
            with socket.socket() as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    probe.bind((HOST, port))
                except OSError as exc:
                    if exc.errno != errno.EADDRINUSE:
                        raise
                    print(f"Port {port} is already in use. Choose another port with SANGEETKAR_PORT.", file=sys.stderr)
                    return 1

            lock.seek(0)
            lock.truncate()
            lock.write(f"{port}\n")
            lock.flush()
            os.set_inheritable(lock.fileno(), True)
            os.environ[LOCK_ENV] = str(lock.fileno())
            script = str(ROOT / "start.sh")
            os.execv(script, [script])
    except BlockingIOError:
        running_port = existing_port(port)
        if running_port is None:
            print("This song library is already open in another Sangeetkar instance.")
        else:
            print(f"Sangeetkar is already running or starting at http://{HOST}:{running_port}")
        return 0
    except OSError as exc:
        print(f"Could not start Sangeetkar. {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
