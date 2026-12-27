import os
import stat

import pytest

from fmc_agent.store import ensure_private_dir, file_mode, read_json, read_json_dict, write_private_json


def test_write_creates_private_dir_and_file(tmp_path):
    target = tmp_path / "fmc" / "agent.json"
    written = write_private_json(target, {"token": "fmc_secret_1234", "agent_id": "a-1"})
    assert written == target
    assert file_mode(target) == 0o600
    assert stat.S_IMODE(os.stat(target.parent).st_mode) == 0o700
    assert read_json_dict(target) == {"agent_id": "a-1", "token": "fmc_secret_1234"}


def test_mode_0600_even_with_permissive_umask(tmp_path):
    old = os.umask(0o000)
    try:
        target = tmp_path / "loose" / "agent.json"
        write_private_json(target, {"a": 1})
        assert file_mode(target) == 0o600
        assert file_mode(target.parent) == 0o700
    finally:
        os.umask(old)


def test_overwrite_fixes_loose_permissions_and_leaves_no_temp_files(tmp_path):
    target = tmp_path / "cfg" / "agent.json"
    write_private_json(target, {"version": 1, "token": "fmc_first_token_1234"})
    os.chmod(target, 0o644)
    write_private_json(target, {"version": 2, "token": "fmc_second_token_5678"})
    assert file_mode(target) == 0o600
    assert read_json(target) == {"version": 2, "token": "fmc_second_token_5678"}
    leftovers = [name for name in os.listdir(str(target.parent)) if name.startswith(".tmp-")]
    assert leftovers == []
    assert os.listdir(str(target.parent)) == ["agent.json"]


def test_read_json_dict_rejects_non_objects(tmp_path):
    target = tmp_path / "list.json"
    write_private_json(target, [1, 2, 3])
    with pytest.raises(ValueError):
        read_json_dict(target)
    assert read_json(target) == [1, 2, 3]


def test_ensure_private_dir_is_idempotent(tmp_path):
    first = ensure_private_dir(tmp_path / "state")
    assert stat.S_IMODE(os.stat(first).st_mode) == 0o700
    second = ensure_private_dir(first)
    assert second == first


def test_missing_file_raises_file_not_found(tmp_path):
    with pytest.raises(FileNotFoundError):
        read_json(tmp_path / "absent.json")
