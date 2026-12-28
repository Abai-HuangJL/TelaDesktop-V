from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from app.config import SettingsStore
from app.events import EventBus
from app.llm_common import ChatResult, LlmError
from app.prompts import PromptService


class FakeCloud:
    def __init__(self, answers: list[str]) -> None:
        self.answers = list(answers)
        self.calls: list[dict[str, Any]] = []

    def configured(self) -> bool:
        return True

    def public(self) -> dict:
        return {"baseUrl": "https://example/v1", "model": "m", "keySet": True, "envKey": False}

    def chat(self, messages, **kwargs) -> ChatResult:
        self.calls.append({"messages": messages, **kwargs})
        content = self.answers.pop(0) if self.answers else "{}"
        return ChatResult(content, "m", "stop", 1, {})


class _Secrets:
    def llm_api_key(self) -> str:
        return "sk-test"


def _service(tmp_path: Path, answers: list[str], *, provider: str = "cloud") -> tuple[PromptService, FakeCloud]:
    settings = SettingsStore(tmp_path / "config" / "settings.json")
    settings.update(
        {
            "promptAssistant": {
                "provider": provider,
                "cloud": {"baseUrl": "https://example/v1", "model": "m", "maxTokens": 4096, "timeoutS": 180},
            }
        }
    )
    cloud = FakeCloud(answers)
    service = PromptService(settings, _Secrets(), EventBus(), cloud=cloud, local=None, cache_dir=tmp_path / "cache")
    return service, cloud


def _outline() -> str:
    return json.dumps(
        {
            "logline": "一句话",
            "episodes": [
                {"index": 1, "function": "钩子", "opening3s": "开场", "hooks": [], "paywall": "", "endState": "", "synopsis": ""}
            ],
            "spaceProposal": {"furniture": [], "positions": [], "directions": [], "doors": []},
        },
        ensure_ascii=False,
    )


def test_director_stage_outline_round_trip(tmp_path: Path) -> None:
    service, cloud = _service(tmp_path, [_outline()])
    result = service.generate_director_stage(
        {"stage": "outline", "project": {"title": "凶宅", "inputs": {"idea": "一句话"}, "g0": {"aspect": "9:16"}}}
    )
    assert result["stage"] == "outline"
    assert result["requestId"].startswith("dr-")
    assert result["data"]["logline"] == "一句话"
    assert result["defects"] == []
    assert cloud.calls[0]["max_tokens"] == 8192
    assert cloud.calls[0]["temperature"] == 0.5
    assert cloud.calls[0]["timeout"] == 300.0


def test_director_stage_repairs_bad_json(tmp_path: Path) -> None:
    service, cloud = _service(tmp_path, ["not json", _outline()])
    result = service.generate_director_stage(
        {"stage": "outline", "project": {"title": "凶宅", "g0": {"aspect": "9:16"}}}
    )
    assert result["data"]["logline"] == "一句话"
    assert len(cloud.calls) == 2
    assert "JSON" in cloud.calls[1]["messages"][-1]["content"]


def test_director_stage_rejects_busy_lock(tmp_path: Path) -> None:
    service, _ = _service(tmp_path, [])
    service._lock.acquire()
    try:
        with pytest.raises(LlmError) as caught:
            service.generate_director_stage({"stage": "outline", "project": {}})
        assert caught.value.code == "LLM_BUSY"
    finally:
        service._lock.release()


def test_director_stage_rejects_unknown_stage(tmp_path: Path) -> None:
    service, _ = _service(tmp_path, [])
    with pytest.raises(LlmError) as caught:
        service.generate_director_stage({"stage": "nope", "project": {}})
    assert caught.value.code == "DIRECTOR_STAGE_INVALID"


def test_busy_property_reflects_active_request(tmp_path: Path) -> None:
    service, _ = _service(tmp_path, [])
    assert service.busy is False
    service._active_id = "dr-x"
    assert service.busy is True
    service._active_id = ""
    assert service.busy is False
