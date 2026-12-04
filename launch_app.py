#!/usr/bin/env python3
"""
VeritasEstate — Self-Healing One-Click Local Launcher (FastAPI + React/Vite)

Automatically verifies and installs all missing Python and Node.js dependencies
first, then launches both the FastAPI backend and React/Vite frontend.

Place this file in the project root (next to `apps/`) and run:
    python launch_app.py

Optional flags:
    --no-browser    Skip automatically opening the browser
    --install       Force reinstalling all backend and frontend dependencies
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
API_DIR = ROOT_DIR / "apps" / "api"
WEB_DIR = ROOT_DIR / "apps" / "web"
IS_WINDOWS = os.name == "nt"

API_URL = "http://127.0.0.1:8000"
WEB_URL = "http://127.0.0.1:5173"

REQUIRED_PYTHON_MODULES = [
    "fastapi",
    "uvicorn",
    "pydantic",
    "pydantic_settings",
    "jwt",
    "httpx",
    "pytest",
    "pytest_asyncio",
    "ruff",
    "mypy",
]


def sha256_files(paths: list[Path]) -> str:
    h = hashlib.sha256()
    for path in paths:
        if path.exists():
            h.update(path.read_bytes())
    return h.hexdigest()


def venv_python() -> Path:
    if IS_WINDOWS:
        return API_DIR / ".venv" / "Scripts" / "python.exe"
    return API_DIR / ".venv" / "bin" / "python"


def ensure_node_and_npm() -> str:
    npm_cmd = shutil.which("npm.cmd" if IS_WINDOWS else "npm") or shutil.which("npm")
    if npm_cmd:
        return npm_cmd

    print("[DEPS] Node.js / npm not found. Attempting automatic installation...")
    if IS_WINDOWS and shutil.which("winget"):
        subprocess.run(
            [
                "winget",
                "install",
                "--id",
                "OpenJS.NodeJS.LTS",
                "--accept-source-agreements",
                "--accept-package-agreements",
                "-e",
            ],
            check=False,
        )
        # Refresh PATH for newly installed Node.js on Windows
        default_node_dir = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "nodejs"
        if default_node_dir.exists():
            os.environ["PATH"] = f"{default_node_dir};{os.environ.get('PATH', '')}"
        npm_cmd = shutil.which("npm.cmd") or shutil.which("npm")
    elif sys.platform == "darwin" and shutil.which("brew"):
        subprocess.run(["brew", "install", "node"], check=False)
        npm_cmd = shutil.which("npm")

    if not npm_cmd:
        sys.exit(
            "[ERROR] Node.js / npm is required and could not be auto-installed. "
            "Install Node.js 22+ LTS from https://nodejs.org and re-run `python launch_app.py`."
        )
    return npm_cmd


def ensure_env_file() -> None:
    env_file = ROOT_DIR / ".env"
    example_file = ROOT_DIR / ".env.example"
    if not env_file.exists() and example_file.exists():
        shutil.copyfile(example_file, env_file)
        print("[SETUP] Created .env from .env.example (update Supabase keys if needed).")


def check_python_modules(py_exe: Path) -> list[str]:
    script = (
        "import importlib.util, json, sys; "
        f"mods = {REQUIRED_PYTHON_MODULES!r}; "
        "missing = [m for m in mods if importlib.util.find_spec(m) is None]; "
        "print(json.dumps(missing))"
    )
    res = subprocess.run([str(py_exe), "-c", script], capture_output=True, text=True)
    if res.returncode != 0:
        return list(REQUIRED_PYTHON_MODULES)
    try:
        return json.loads(res.stdout.strip())
    except json.JSONDecodeError:
        return list(REQUIRED_PYTHON_MODULES)


def ensure_backend_ready(force_install: bool) -> Path:
    print("[DEPS] Checking backend Python environment & packages...")
    venv_dir = API_DIR / ".venv"
    py = venv_python()

    # Detect broken/stale virtual environments (e.g., pointing to a moved/deleted Python)
    venv_healthy = False
    if py.exists():
        try:
            probe = subprocess.run(
                [str(py), "--version"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            venv_healthy = probe.returncode == 0
        except OSError:
            venv_healthy = False

    if not venv_healthy:
        if venv_dir.exists():
            print("[DEPS] Existing apps/api/.venv points to a missing Python. Recreating it ...")
            shutil.rmtree(venv_dir, ignore_errors=True)
        else:
            print("[DEPS] Creating virtual environment at apps/api/.venv ...")
        subprocess.run([sys.executable, "-m", "venv", "--clear", str(venv_dir)], check=True)

    # Ensure pip exists inside the virtual environment
    pip_check = subprocess.run(
        [str(py), "-m", "pip", "--version"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if pip_check.returncode != 0:
        print("[DEPS] Bootstrapping pip inside apps/api/.venv ...")
        subprocess.run([str(py), "-m", "ensurepip", "--upgrade"], check=True)

    req_file = API_DIR / "requirements.txt"
    stamp_file = API_DIR / ".venv" / ".requirements.sha256"
    current_hash = sha256_files([req_file])
    missing = check_python_modules(py)
    hash_changed = not stamp_file.exists() or stamp_file.read_text(encoding="utf-8").strip() != current_hash

    if force_install or missing or hash_changed:
        if missing:
            print(f"[DEPS] Missing Python packages detected: {', '.join(missing)}")
        print("[DEPS] Installing backend dependencies from apps/api/requirements.txt ...")
        subprocess.run(
            [str(py), "-m", "pip", "install", "--upgrade", "pip"],
            cwd=str(API_DIR),
            check=False,
        )
        subprocess.run(
            [str(py), "-m", "pip", "install", "-r", "requirements.txt"],
            cwd=str(API_DIR),
            check=True,
        )
        stamp_file.write_text(current_hash, encoding="utf-8")
        print("[DEPS] Backend dependencies are up to date.")
    else:
        print("[DEPS] Backend dependencies verified.")

    return py


def missing_npm_packages() -> list[str]:
    pkg_json = WEB_DIR / "package.json"
    node_modules = WEB_DIR / "node_modules"
    if not node_modules.exists():
        return ["node_modules"]
    if not pkg_json.exists():
        return []
    data = json.loads(pkg_json.read_text(encoding="utf-8"))
    all_deps = list(data.get("dependencies", {}).keys()) + list(data.get("devDependencies", {}).keys())
    return [pkg for pkg in all_deps if not (node_modules / Path(*pkg.split("/"))).exists()]


def ensure_frontend_ready(npm_cmd: str, force_install: bool) -> None:
    print("[DEPS] Checking frontend Node.js packages...")
    node_modules = WEB_DIR / "node_modules"
    stamp_file = node_modules / ".deps.sha256"
    current_hash = sha256_files([WEB_DIR / "package.json", WEB_DIR / "package-lock.json"])
    missing = missing_npm_packages()
    hash_changed = not stamp_file.exists() or stamp_file.read_text(encoding="utf-8").strip() != current_hash

    if force_install or missing or hash_changed:
        if missing:
            preview = ", ".join(missing[:6]) + ("..." if len(missing) > 6 else "")
            print(f"[DEPS] Missing frontend packages detected: {preview}")
        if (WEB_DIR / "package-lock.json").exists():
            print("[DEPS] Running `npm ci` in apps/web ...")
            res = subprocess.run([npm_cmd, "ci"], cwd=str(WEB_DIR))
            if res.returncode != 0:
                print("[DEPS] `npm ci` failed; falling back to `npm install` ...")
                subprocess.run([npm_cmd, "install"], cwd=str(WEB_DIR), check=True)
        else:
            print("[DEPS] Running `npm install` in apps/web ...")
            subprocess.run([npm_cmd, "install"], cwd=str(WEB_DIR), check=True)

        node_modules.mkdir(parents=True, exist_ok=True)
        stamp_file.write_text(current_hash, encoding="utf-8")
        print("[DEPS] Frontend dependencies are up to date.")
    else:
        print("[DEPS] Frontend dependencies verified.")


def stream_output(proc: subprocess.Popen[str], prefix: str) -> None:
    if not proc.stdout:
        return
    for line in iter(proc.stdout.readline, ""):
        if not line:
            break
        print(f"[{prefix}] {line}", end="", flush=True)


def wait_for_url(url: str, timeout_seconds: int = 30) -> bool:
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5):
                return True
        except Exception:
            time.sleep(0.5)
    return False


def wait_and_open_browser(url: str) -> None:
    wait_for_url(url, timeout_seconds=30)
    webbrowser.open(url)


def terminate_process(proc: subprocess.Popen[str]) -> None:
    if proc.poll() is not None:
        return
    try:
        if IS_WINDOWS:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
    except Exception:
        proc.terminate()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Verify/install all dependencies first, then launch VeritasEstate locally."
    )
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open browser.")
    parser.add_argument("--install", action="store_true", help="Force reinstall all dependencies.")
    args = parser.parse_args()

    if sys.version_info < (3, 10):
        sys.exit(f"[ERROR] Python 3.10+ is required (detected {sys.version.split()[0]}).")

    if not API_DIR.exists() or not WEB_DIR.exists():
        sys.exit(
            "[ERROR] Could not find apps/api and apps/web. "
            "Place launch_app.py in the VeritasEstate project root."
        )

    # Phase 1: Ensure environment & all dependencies are satisfied first
    ensure_env_file()
    npm_cmd = ensure_node_and_npm()
    py_exe = ensure_backend_ready(args.install)
    ensure_frontend_ready(npm_cmd, args.install)

    # Phase 2: Launch backend and frontend servers
    popen_kwargs: dict[str, object] = {
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "bufsize": 1,
    }
    if not IS_WINDOWS:
        popen_kwargs["start_new_session"] = True

    print(
        f"\nAll dependencies ready. Launching VeritasEstate:\n"
        f"  API -> {API_URL}\n"
        f"  Web -> {WEB_URL}\n"
        f"Press Ctrl+C to stop both services.\n"
    )

    api_proc = subprocess.Popen(
        [
            str(py_exe),
            "-m",
            "uvicorn",
            "app.main:app",
            "--reload",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
        ],
        cwd=str(API_DIR),
        **popen_kwargs,  # type: ignore[arg-type]
    )
    web_proc = subprocess.Popen(
        [npm_cmd, "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173"],
        cwd=str(WEB_DIR),
        **popen_kwargs,  # type: ignore[arg-type]
    )

    for proc, label in ((api_proc, "API"), (web_proc, "WEB")):
        threading.Thread(target=stream_output, args=(proc, label), daemon=True).start()

    if not args.no_browser:
        threading.Thread(target=wait_and_open_browser, args=(WEB_URL,), daemon=True).start()

    try:
        while True:
            if api_proc.poll() is not None:
                print(f"\n[API] Exited with code {api_proc.returncode}.")
                break
            if web_proc.poll() is not None:
                print(f"\n[WEB] Exited with code {web_proc.returncode}.")
                break
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n[LAUNCHER] Shutting down VeritasEstate services ...")
    finally:
        terminate_process(web_proc)
        terminate_process(api_proc)
        print("[LAUNCHER] All services stopped.")


if __name__ == "__main__":
    main()