"""CLI pairing preflight: never consume a single-use code into an unwritable output path."""

from __future__ import annotations

import httpx
import pytest
import respx

from fmc_agent.config import ConfigError
from fmc_cli.enroll import pair_agent

API = "http://pair-preflight.test:4100"


@respx.mock
def test_unwritable_or_directory_output_fails_before_claim(tmp_path):
    target_dir = tmp_path / "already-a-directory.json"
    target_dir.mkdir()
    route = respx.post(API + "/api/mc/enrollment-codes/claim").mock(
        return_value=httpx.Response(200, json={"token": "fmc_secret", "agent_id": "a1"})
    )
    with pytest.raises(ConfigError):
        pair_agent(code="fpair_1234567890abcdef", api_url=API, output_path=str(target_dir))
    assert route.call_count == 0, "code was consumed before validating output destination"


@respx.mock
def test_valid_preflight_still_claims_once(tmp_path):
    out = tmp_path / "sub" / "agent.json"
    route = respx.post(API + "/api/mc/enrollment-codes/claim").mock(
        return_value=httpx.Response(200, json={"token": "fmc_secret", "agent_id": "a2"})
    )
    res = pair_agent(code="fpair_1234567890abcdef", api_url=API, output_path=str(out))
    assert route.call_count == 1 and res.agent_id == "a2" and out.exists()
