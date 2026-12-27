"""Lead regression test: global memory context is injected on projectless direct chat."""

from __future__ import annotations

from typing import Any, cast

from fmc_agent.client import MissionControlClient
from fmc_agent.config import AgentConfig
from fmc_agent.handlers import HandlerResult
from fmc_agent.runtime import AgentRuntime



def test_global_memory_context_used_for_projectless_direct_chat():
    cfg = AgentConfig(name="gm")
    cfg.api_url = "http://mc.test"
    cfg.token = "tok"
    rt = AgentRuntime(cfg)
    # Directly verify cache key separation and None passthrough on the context getter
    calls = []

    def fake_getter(pid):
        calls.append(pid)
        return {"context_text": "FACTS:\n- Global rule"}

    rt.client = cast(MissionControlClient, cast(Any, type("C", (), {"get_memory_context": staticmethod(fake_getter)})()))
    out1 = rt._memory_context_for(None)
    out2 = rt._memory_context_for("")
    assert out1 == "FACTS:\n- Global rule" and out2 == out1
    assert calls == [None]  # cached on second call
    assert rt._with_memory_context({"body": "hi"})["memory_context"].startswith("FACTS:")
