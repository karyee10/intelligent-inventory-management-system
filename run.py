"""Start the whole system with one command: the backend and the frontend.

    .venv/bin/python run.py
"""

import os
import signal
import socket
import subprocess
import shutil
import sys
import threading
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND, FRONTEND = ROOT / "backend", ROOT / "frontend"
BACKEND_PORT, FRONTEND_PORT = 8000, 5173
FRONTEND_URL = f"http://localhost:{FRONTEND_PORT}"
STARTUP_FAILED = "Application startup failed"
backend_failed = threading.Event()


def venv_python() -> Path:
    """This project's own Python, whatever environment the terminal has on."""
    for candidate in (ROOT / ".venv/bin/python", ROOT / ".venv/Scripts/python.exe"):
        if candidate.exists():
            return candidate
    sys.exit(
        "This project's Python environment is missing (.venv).\n"
        "Create it once with:\n"
        "  python3 -m venv .venv\n"
        "  .venv/bin/pip install -r backend/requirements.txt"
    )


def find_npm() -> Path | None:
    """npm, even when the shell has not been set up to find it."""
    found = shutil.which("npm")
    if found:
        return Path(found)
    candidates = sorted(
        (Path.home() / ".nvm/versions/node").glob("*/bin/npm"),
        key=lambda path: [int(part) for part in path.parts[-3].lstrip("v").split(".") if part.isdigit()],
        reverse=True,
    )
    candidates += [Path("/opt/homebrew/bin/npm"), Path("/usr/local/bin/npm"), Path("C:/Program Files/nodejs/npm.cmd")]
    return next((path for path in candidates if path.exists()), None)


def in_use(port: int) -> bool:
    """Whether the port is taken, including by a server left behind that no longer answers."""
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            return True
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", port))
        except OSError:
            return True
    return False


def stop(process: subprocess.Popen, force: bool = False) -> None:
    """Stop a server and everything it started."""
    if os.name == "nt":
        process.kill() if force else process.terminate()
        return
    try:
        os.killpg(process.pid, signal.SIGKILL if force else signal.SIGTERM)
    except ProcessLookupError:
        pass


def stream(process: subprocess.Popen, label: str) -> None:
    """Print one server's output with its name in front of every line."""
    for line in process.stdout:
        print(f"[{label}] {line.rstrip()}", flush=True)
        if label == "backend" and STARTUP_FAILED in line:
            backend_failed.set()


def open_when_ready() -> None:
    """Open the browser once the frontend answers, and not before."""
    for _ in range(60):
        if in_use(FRONTEND_PORT):
            webbrowser.open(FRONTEND_URL)
            return
        time.sleep(0.5)


def stop_on_signal(*_args) -> None:
    """A closed window or a "stop" from the editor stops both servers too."""
    raise KeyboardInterrupt


def main() -> int:
    signal.signal(signal.SIGTERM, stop_on_signal)
    python = venv_python()
    npm = find_npm()
    if npm is None:
        sys.exit(
            "Node.js could not be found. Install it from https://nodejs.org, or if it is installed\n"
            "through nvm, run this in a Mac Terminal once:  nvm alias default node"
        )
    if not (FRONTEND / "node_modules").exists():
        sys.exit(f"The frontend's packages are missing. Run this once:\n  cd {FRONTEND}\n  npm install")

    for port, what, hint in (
        (BACKEND_PORT, "backend", "Another backend is already running, perhaps from another project."),
        (FRONTEND_PORT, "frontend", "The frontend is already running in another window."),
    ):
        if in_use(port):
            sys.exit(f"Port {port} is already in use, so the {what} cannot start.\n{hint}\nStop it, or close that window, and try again.")

    print(f"Starting IIMS. Backend on :{BACKEND_PORT}, frontend on {FRONTEND_URL}. Press Ctrl+C to stop both.\n", flush=True)

    environment = {**os.environ, "PATH": f"{npm.parent}{os.pathsep}{os.environ.get('PATH', '')}"}

    common = dict(stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, env=environment)
    if os.name != "nt":
        common["start_new_session"] = True

    servers = [
        ("backend", subprocess.Popen(
            [str(python), "-m", "uvicorn", "app.main:app", "--reload", "--port", str(BACKEND_PORT)],
            cwd=BACKEND, **common)),
        ("frontend", subprocess.Popen([str(npm), "run", "dev"], cwd=FRONTEND, **common)),
    ]
    for label, process in servers:
        threading.Thread(target=stream, args=(process, label), daemon=True).start()
    threading.Thread(target=open_when_ready, daemon=True).start()

    try:
        while True:
            for label, process in servers:
                failed = label == "backend" and backend_failed.is_set()
                if process.poll() is not None or failed:
                    reason = "could not start" if failed else f"stopped on its own (exit code {process.returncode})"
                    print(f"\nThe {label} {reason}. Stopping the other one.", flush=True)
                    if label == "backend":
                        print(
                            "If the error above ends in ServerSelectionTimeoutError, MongoDB Atlas refused this network:\n"
                            "add your current IP in Atlas under Network Access > IP Access List, wait until it is Active, then start again.",
                            flush=True,
                        )
                    raise KeyboardInterrupt
            time.sleep(0.4)
    except KeyboardInterrupt:
        print("\nStopping…", flush=True)
    finally:
        for _, process in servers:
            stop(process)
        for _, process in servers:
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                stop(process, force=True)
        print("Both stopped.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
