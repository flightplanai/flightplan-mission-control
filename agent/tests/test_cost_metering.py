"""Unit tests for model cost metering in HttpModelHandler."""
from __future__ import annotations

import json
import math

import httpx
import pytest

from fmc_agent.config import AgentConfig, HandlerConfig, ModelConfig
from fmc_agent.handlers import (
    HttpModelHandler,
    _MODEL_PRICING_CACHE,
    build_handler,
)


@pytest.fixture(autouse=True)
def _clear_pricing_cache():
    _MODEL_PRICING_CACHE.clear()
    yield
    _MODEL_PRICING_CACHE.clear()


def _chat_body(tokens_in=1000, tokens_out=500, extra=None):
    body = {
        "choices": [{"message": {"role": "assistant", "content": "Hello <ds_safety>secret</ds_safety>world"}}],
        "usage": {"prompt_tokens": tokens_in, "completion_tokens": tokens_out},
    }
    if extra:
        body.update(extra)
    return body


def _assert_valid_cost(result):
    assert isinstance(result.usage, dict)
    assert "cost_usd" in result.usage
    cost = result.usage["cost_usd"]
    assert isinstance(cost, float)
    assert math.isfinite(cost) and cost >= 0.0
    return cost


def test_config_price_override_wins_and_exact_math():
    calls = []

    def responder(request):
        calls.append(request)
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200, json={"data": [{"id": "m", "pricing": {"prompt": "9", "completion": "9"}}]}
            )
        return httpx.Response(
            200,
            json=_chat_body(2000, 500, extra={"cost": 99.0}),
            headers={"x-litellm-response-cost": "55.0"},
        )

    model = ModelConfig(
        base_url="https://cfg.test/v1",
        api_key="test-model-key",
        model="m",
        input_price_per_m=2.5,
        output_price_per_m=10.0,
    )
    handler = HttpModelHandler(model, transport=httpx.MockTransport(responder))
    try:
        result = handler.handle_message({"body": "hi"}, AgentConfig())
        # (2000 * 2.5 + 500 * 10.0) / 1e6 = 10000 / 1e6 = 0.01
        assert _assert_valid_cost(result) == pytest.approx(0.01)
        assert result.text == "Hello  world"  # existing sanitizer untouched
        # Config override never calls /models.
        assert len(calls) == 1
        assert calls[0].url.path == "/v1/chat/completions"
    finally:
        handler.close()


def test_config_price_partial_input_only():
    model = ModelConfig(
        base_url="https://cfg2.test/v1", model="m", input_price_per_m=3.0, output_price_per_m=0.0
    )
    handler = HttpModelHandler(
        model,
        transport=httpx.MockTransport(
            lambda r: httpx.Response(200, json=_chat_body(1000, 400))
        ),
    )
    try:
        result = handler.handle_task({"title": "t"}, AgentConfig())
        assert _assert_valid_cost(result) == pytest.approx(0.003)
    finally:
        handler.close()


def test_litellm_header_cost_and_original_fallback_and_priority():
    calls = []

    def responder(request):
        calls.append(request)
        if request.url.path.endswith("/models"):
            return httpx.Response(500)
        return httpx.Response(
            200,
            json=_chat_body(extra={"usage": {"cost": 12.0}, "cost_usd": 34.0}),
            headers={
                "x-litellm-response-cost": "0.1234",
                "x-litellm-response-cost-original": "0.5678",
            },
        )

    handler = HttpModelHandler(
        ModelConfig(base_url="https://hdr.test/v1", model="m"),
        transport=httpx.MockTransport(responder),
    )
    try:
        result = handler.handle_message({"body": "hi"}, AgentConfig())
        assert _assert_valid_cost(result) == 0.1234
        assert len(calls) == 1  # header wins, /models never consulted
    finally:
        handler.close()

    def orig_only(request):
        return httpx.Response(
            200,
            json=_chat_body(),
            headers={"x-litellm-response-cost-original": "0.0042"},
        )

    handler2 = HttpModelHandler(
        ModelConfig(base_url="https://hdr-orig.test/v1", model="m"),
        transport=httpx.MockTransport(orig_only),
    )
    try:
        assert _assert_valid_cost(handler2.handle_task({"title": "t"}, AgentConfig())) == 0.0042
    finally:
        handler2.close()


@pytest.mark.parametrize(
    "extra,expected",
    [
        ({"usage": {"prompt_tokens": 10, "completion_tokens": 5, "cost": 0.25}}, 0.25),
        ({"usage": {"cost_usd": 0.75}}, 0.75),
        ({"cost": 1.5}, 1.5),
        ({"cost_usd": 2.25}, 2.25),
    ],
)
def test_json_cost_fields(extra, expected):
    body = _chat_body()
    body.pop("usage", None)
    for key, value in extra.items():
        if key == "usage":
            body["usage"] = value
        else:
            body[key] = value
    if "usage" not in body:
        body["usage"] = {"prompt_tokens": 3, "completion_tokens": 2}

    handler = HttpModelHandler(
        ModelConfig(base_url="https://json-cost.test/v1", model="m"),
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json=body)),
    )
    try:
        result = handler.handle_message({"body": "hi"}, AgentConfig())
        assert _assert_valid_cost(result) == expected
    finally:
        handler.close()


def test_models_pricing_lookup_cached_once_and_exact_cost():
    catalog_calls = []

    def responder(request):
        if request.url.path == "/v1/models":
            catalog_calls.append(request)
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "other", "pricing": {"prompt": "0.5", "completion": "0.5"}},
                        {
                            "id": "priced-model",
                            "pricing": {"prompt": "0.00001", "completion": "0.00003"},
                        },
                    ]
                },
            )
        return httpx.Response(200, json=_chat_body(1000, 2000))

    handler = HttpModelHandler(
        ModelConfig(
            base_url="https://catalog.test/v1/",
            api_key="test-model-key",
            model="priced-model",
            timeout=30.0,
        ),
        transport=httpx.MockTransport(responder),
    )
    try:
        r1 = handler.handle_message({"body": "one"}, AgentConfig())
        r2 = handler.handle_task({"title": "two"}, AgentConfig())
        # 1000 * 0.00001 + 2000 * 0.00003 = 0.01 + 0.06 = 0.07
        assert _assert_valid_cost(r1) == pytest.approx(0.07)
        assert _assert_valid_cost(r2) == pytest.approx(0.07)
        assert len(catalog_calls) == 1
        assert catalog_calls[0].headers.get("authorization") == "Bearer test-model-key"
        # Fresh usage dicts: mutating one result never affects another.
        r1.usage["cost_usd"] = 999.0
        assert r2.usage["cost_usd"] == pytest.approx(0.07)
    finally:
        handler.close()


def test_models_per_token_top_level_pricing_fields():
    def responder(request):
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": "m",
                            "input_cost_per_token": 2e-6,
                            "output_cost_per_token": 6e-6,
                        }
                    ]
                },
            )
        return httpx.Response(200, json=_chat_body(500_000, 100_000))

    handler = HttpModelHandler(
        ModelConfig(base_url="https://per-token.test/v1/chat/completions", model="m"),
        transport=httpx.MockTransport(responder),
    )
    try:
        result = handler.handle_message({"body": "hi"}, AgentConfig())
        assert _assert_valid_cost(result) == pytest.approx(1.6)
    finally:
        handler.close()


def test_models_500_and_timeout_still_succeed_with_zero_cost():
    for mode in ("500", "timeout"):
        def responder(request, _mode=mode):
            if request.url.path.endswith("/models"):
                if _mode == "500":
                    return httpx.Response(500, text="upstream boom «redacted:sk-…»")
                raise httpx.ReadTimeout("timed out", request=request)
            return httpx.Response(200, json=_chat_body(100, 50))

        model_cfg = ModelConfig(
            base_url="https://fail-%s.test/v1" % mode,
            api_key="test-model-key",
            model="m",
            timeout=2.0,
        )
        handler = HttpModelHandler(model_cfg, transport=httpx.MockTransport(responder))
        try:
            result = handler.handle_message({"body": "hi"}, AgentConfig())
            assert result.text == "Hello  world"  # existing sanitizer untouched
            assert _assert_valid_cost(result) == 0.0
        finally:
            handler.close()


def test_invalid_header_and_json_cost_values_become_zero():
    for raw in ("nan", "NaN", "inf", "-inf", "-0.5", "-3", "not-a-number"):
        handler = HttpModelHandler(
            ModelConfig(base_url="https://bad-hdr-%s.test/v1" % raw.replace("/", "_"), model="m"),
            transport=httpx.MockTransport(
                lambda r, _raw=raw: httpx.Response(
                    200, json=_chat_body(), headers={"x-litellm-response-cost": _raw}
                )
            ),
        )
        try:
            assert _assert_valid_cost(handler.handle_message({"body": "hi"}, AgentConfig())) == 0.0
        finally:
            handler.close()

    for idx, bad_val in enumerate((float("nan"), float("inf"), -1.0, "oops", True)):
        raw_json = json.dumps(_chat_body(extra={"cost": bad_val}))
        handler = HttpModelHandler(
            ModelConfig(base_url="https://bad-json.test/v1", model="m%d" % idx),
            transport=httpx.MockTransport(
                lambda r, _raw=raw_json: httpx.Response(
                    200, content=_raw.encode("utf-8"), headers={"content-type": "application/json"}
                )
            ),
        )
        try:
            result = handler.handle_message({"body": "hi"}, AgentConfig())
            cost = result.usage["cost_usd"]
            assert math.isfinite(cost) and cost >= 0.0
            assert cost == 0.0
        finally:
            handler.close()


def test_both_handle_message_and_handle_task_include_cost_usd():
    def responder(request):
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200, json={"data": [{"id": "m", "pricing": {"prompt": "0", "completion": "0"}}]}
            )
        return httpx.Response(200, json=_chat_body(12, 8))

    config = AgentConfig(handler=HandlerConfig(type="http"))
    handler = HttpModelHandler(
        ModelConfig(base_url="https://both.test/v1", model="m"),
        transport=httpx.MockTransport(responder),
    )
    try:
        msg_res = handler.handle_message({"body": "hi"}, config)
        task_res = handler.handle_task({"title": "do"}, config)
        assert _assert_valid_cost(msg_res) == 0.0
        assert _assert_valid_cost(task_res) == 0.0
    finally:
        handler.close()


def test_build_handler_http_includes_cost_and_forwards_to_runtime_usage():
    from fmc_agent.runtime import AgentRuntime

    def responder(request):
        return httpx.Response(
            200,
            json=_chat_body(10, 20),
            headers={"x-litellm-response-cost": "0.0045"},
        )

    cfg = AgentConfig(
        handler=HandlerConfig(type="http"),
        model=ModelConfig(base_url="https://runtime-cost.test/v1", model="m"),
    )
    handler = build_handler(cfg, transport=httpx.MockTransport(responder))
    assert isinstance(handler, HttpModelHandler)
    captured = {}

    class _Client:
        def post_usage_event(self, payload):
            captured.update(payload)
            return {}

        def close(self):
            return None

    runtime = AgentRuntime(cfg, client=_Client(), handler=handler)
    try:
        result = handler.handle_message({"body": "hi"}, cfg)
        assert _assert_valid_cost(result) == 0.0045
        runtime._post_usage(result.usage, {"id": "m1", "project_id": "p1"})
        assert captured.get("cost_usd") == 0.0045
    finally:
        handler.close()
