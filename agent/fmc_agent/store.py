"""Private (0600) JSON storage helpers for tokens and config files."""
from __future__ import annotations

import json
import os
import stat
import tempfile
from pathlib import Path
from typing import Any, Dict, Union

PathLike = Union[str, Path]


def ensure_private_dir(path: PathLike) -> Path:
    """Create ``path`` (and parents) if needed; chmod 0700 when newly created."""
    directory = Path(path).expanduser()
    existed = directory.exists()
    directory.mkdir(parents=True, exist_ok=True)
    if not existed:
        try:
            os.chmod(directory, 0o700)
        except OSError:
            pass
    return directory


def write_private_json(path: PathLike, data: Any) -> Path:
    """Atomically write ``data`` as JSON with file mode 0600 (dir 0700 if new)."""
    target = Path(path).expanduser()
    parent = ensure_private_dir(target.parent)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=str(parent))
    try:
        os.chmod(tmp_name, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, sort_keys=True)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, target)
        os.chmod(target, 0o600)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return target


def read_json(path: PathLike) -> Any:
    with open(Path(path).expanduser(), "r", encoding="utf-8") as fh:
        return json.load(fh)


def read_json_dict(path: PathLike) -> Dict[str, Any]:
    data = read_json(path)
    if not isinstance(data, dict):
        raise ValueError("%s must contain a JSON object" % path)
    return data


def file_mode(path: PathLike) -> int:
    """Return the permission bits of ``path`` (e.g. ``0o600``)."""
    return stat.S_IMODE(os.stat(Path(path).expanduser()).st_mode)
