"""Thin, bounded wrapper around the local Docker CLI.

All functions degrade gracefully when Docker is not installed or the daemon is
not running. Commands are executed as argument lists (never through a shell).
"""

from __future__ import annotations

import shutil
import subprocess
from typing import List, Tuple

from .errors import HostingError

DOCKER_BINARY = "docker"


class DockerUnavailable(HostingError):
    status_code = 503


def docker_executable():
    return shutil.which(DOCKER_BINARY)


def docker_status(timeout: float = 4.0) -> Tuple[bool, str]:
    executable = docker_executable()
    if not executable:
        return False, "Docker is not available on this host."
    try:
        completed = subprocess.run(
            [executable, "info", "--format", "{{.ServerVersion}}"],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return False, "Docker daemon did not respond in time."
    except OSError:
        return False, "Docker is not available on this host."
    if completed.returncode != 0:
        return False, "Docker daemon is not reachable."
    return True, "Docker is available."


def run_docker(args: List[str], timeout: float = 10.0):
    executable = docker_executable()
    if not executable:
        raise DockerUnavailable(
            "Local Docker hosting is unavailable: Docker is not installed on this host."
        )
    try:
        return subprocess.run(
            [executable] + list(args),
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise DockerUnavailable("Local Docker hosting is unavailable: Docker timed out.")
    except OSError:
        raise DockerUnavailable(
            "Local Docker hosting is unavailable: Docker could not be started."
        )


def require_docker() -> None:
    available, message = docker_status()
    if not available:
        raise DockerUnavailable(
            "Local Docker hosting is unavailable: %s" % message
        )
