"""Unit tests ensuring provider safety/think wrappers never reach operator chat or tasks."""

from __future__ import annotations

import httpx
import pytest

from fmc_agent.config import ModelConfig
from fmc_agent.handlers import HandlerError, HttpModelHandler, _clean_model_text


def _handler_returning(content: str) -> HttpModelHandler:
    def transport_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 12, "completion_tokens": 9, "total_tokens": 21},
        })

    model = ModelConfig(provider="openai", base_url="http://model.local/v1", model="test-model", api_key="k")
    h = HttpModelHandler(model)
    h._client.close()
    h._client = httpx.Client(transport=httpx.MockTransport(transport_handler), timeout=10.0)
    return h


def test_ds_safety_block_and_chinese_moderation_text_stripped():
    leaked = (
        "Hello! Ready to help – what's on your mind?"
        "<ds_safety>[用户未成年]否\n[分类]其他\n[判定]模型仅输出简短问候，属于安全交流。\n[规则]无</ds_safety>Safe"
    )
    h = _handler_returning(leaked)
    cfg = ModelConfig()  # unused by handle_message except handler config passed below
    from fmc_agent.config import AgentConfig
    res = h.handle_message({"body": "hi"}, AgentConfig(name="a", token="t"))
    assert "ds_safety" not in res.text
    assert "[分类]" not in res.text and "用户未成年" not in res.text
    assert "Hello! Ready to help" in res.text
    assert res.usage and res.usage["tokens_in"] == 12


def test_think_block_stripped_and_normal_markdown_preserved():
    raw = "<think>Internal chain of thought with secret plans...</think>Here is the plan:\n\n- Step 1\n- Use `<div>` in HTML."
    clean = _clean_model_text(raw)
    assert "chain of thought" not in clean and "think" not in clean
    assert "Here is the plan:" in clean and "`<div>` in HTML" in clean


def test_pure_wrapper_response_raises_clean_handler_error():
    h = _handler_returning("<ds_safety>internal moderation only</ds_safety>")
    from fmc_agent.config import AgentConfig
    with pytest.raises(HandlerError):
        h.handle_message({"body": "ping"}, AgentConfig(name="a", token="t"))


def test_unclosed_ds_safety_block_truncated_safely():
    clean = _clean_model_text("Summary ready.<ds_safety>unclosed internal classification dump...")
    assert clean == "Summary ready."
