"""Lightweight JSON file persistence for runtime state across local server restarts."""

import json
import logging
import os
import threading
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_LOCK = threading.Lock()
_STATE_DIR = Path(__file__).resolve().parents[2] / ".local_state"


def _is_test_mode() -> bool:
    return bool(os.environ.get("PYTEST_CURRENT_TEST"))


def load_json_state(name: str) -> Any | None:
    """Load persisted JSON state by name; returns None in tests or if absent."""
    if _is_test_mode():
        return None
    path = _STATE_DIR / f"{name}.json"
    with _LOCK:
        if not path.exists():
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            logger.warning("Failed to load local state %s: %s", name, type(exc).__name__)
            return None


def save_json_state(name: str, data: Any) -> None:
    """Atomically save JSON-serializable state; skipped during pytest runs."""
    if _is_test_mode():
        return
    with _LOCK:
        try:
            _STATE_DIR.mkdir(parents=True, exist_ok=True)
            target = _STATE_DIR / f"{name}.json"
            tmp = _STATE_DIR / f"{name}.json.tmp"
            tmp.write_text(json.dumps(data, default=str), encoding="utf-8")
            os.replace(tmp, target)
        except Exception as exc:
            logger.warning("Failed to save local state %s: %s", name, type(exc).__name__)
