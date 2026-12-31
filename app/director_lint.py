"""Director-side H3 lint: the blocking subset needed before a compile gate.

The full H1-H42 rule set lives in ``forest-laoli-h3/scripts/h3_lint.py`` and is
wired in P2.  This module implements the checks that must block a render:
section order, shot timestamps, duration range, English body, defined labels,
aspect, density, word budget, dialogue tags, freeze sentence, negative roots
and slot consistency.
"""

from __future__ import annotations

import re
from typing import Any

_FIELDS = (
    "subject_definitions",
    "summary",
    "retention_analysis",
    "detailed_description",
    "overall_soundscape",
    "non_diegetic_music",
)
_SHOT_RE = re.compile(r"\[Shot\s*(\d+)\]")
_TS_RE = re.compile(r"At\s+(\d{1,2}):(\d{2})\.(\d{3}),")
_TS_SEC_RE = re.compile(r"At\s+\d+(?:\.\d+)?s,")
_PICTURE_RE = re.compile(r"<Picture\s+(\d+)>")
_AUDIO_RE = re.compile(r"<Audio\s+(\d+)>")
_SUBJECT_RE = re.compile(r"<Subject\s+(\d+)>")
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_DIALOGUE_RE = re.compile(r"<d>")
_DIALOGUE_OPEN_RE = re.compile(r"<d>\s*\[[A-Za-z][A-Za-z -]*\]")
_NEGATIVE_ROOTS = (
    "no ",
    "not ",
    "never ",
    "without ",
    "don't",
    "doesn't",
    "isn't",
    "aren't",
    "nothing",
    "nobody",
    "nowhere",
    "avoid",
    "cannot",
    "can't",
    "won't",
)
_META_WORDS = (
    "the prompt",
    "this prompt",
    "the scene description",
    "this shot",
    "the camera instruction",
    "the viewer",
    "the audience",
)
_FREEZE_WORDS = ("still", "holds", "stays", "remains", "does not move", "freezes", "pause")
_ASPECTS = ("21:9", "16:9", "4:3", "1:1", "3:4", "9:16")


def _sections(text: str) -> dict[str, str]:
    found: dict[str, str] = {}
    current = ""
    buffer: list[str] = []
    for line in str(text or "").splitlines():
        stripped = line.strip()
        head = ""
        rest = ""
        for field in _FIELDS:
            prefix = f"{field}:"
            if stripped.startswith(prefix):
                head = field
                rest = stripped[len(prefix) :].strip()
                break
        if head:
            if current:
                found[current] = "\n".join(buffer).strip()
            current = head
            buffer = [rest] if rest else []
        elif current:
            buffer.append(line)
    if current:
        found[current] = "\n".join(buffer).strip()
    return found


def _issue(level: str, code: str, message: str, shot_index: int = 0) -> dict[str, Any]:
    return {"level": level, "code": code, "message": message, "shotIndex": shot_index}


def _words(text: str) -> int:
    return len([word for word in re.split(r"\s+", text or "") if word])


def lint_prompt(
    text: str,
    duration_s: float,
    labels: list[str] | None = None,
    audio_labels: list[str] | None = None,
) -> dict[str, Any]:
    """Lint one compiled Ref2VA prompt. Returns fails/warns/issues."""
    issues: list[dict[str, Any]] = []
    labels = labels or []
    sections = _sections(text)
    if list(sections.keys()) != list(_FIELDS):
        issues.append(_issue("block", "D_LINT_FIELDS", "六段式字段缺失或顺序不对"))
    body = sections.get("detailed_description", "")
    shot_numbers = [int(value) for value in _SHOT_RE.findall(body)]
    if shot_numbers[:1] != [1]:
        issues.append(_issue("block", "D_LINT_TIMESTAMP", "首镜必须是 [Shot 1]"))
    timestamps = [match for match in _TS_RE.finditer(body)]
    if timestamps:
        seconds = [int(m.group(1)) * 60 + int(m.group(2)) + int(m.group(3)) / 1000.0 for m in timestamps]
        if seconds != sorted(seconds) or any(value > duration_s for value in seconds):
            issues.append(_issue("block", "D_LINT_TIMESTAMP", "镜头时间戳必须递增且不超过段时长"))
    if _TS_SEC_RE.search(body):
        issues.append(_issue("block", "D_LINT_TIMESTAMP", "时间戳应写成 At MM:SS.mmm,"))
    first_marker = _SHOT_RE.search(body)
    if first_marker is not None:
        head = body[first_marker.end() : first_marker.end() + 40]
        if re.match(r"\s*At\s+\d{1,2}:\d{2}\.\d{3},", head):
            issues.append(_issue("block", "D_LINT_TIMESTAMP", "首镜不应带时间戳"))
    if not 4.0 <= float(duration_s or 0) <= 15.0:
        issues.append(_issue("block", "D_LINT_DURATION", f"段时长 {duration_s}s 不在 4–15 s"))
    cjk = len(_CJK_RE.findall(body))
    total = max(1, len(body))
    if cjk / total > 0.2:
        issues.append(_issue("block", "D_LINT_ENGLISH", "正文中文占比过高（台词应写在 <d> 内）"))
    defined = {int(value) for value in _SUBJECT_RE.findall(text)}
    if len(defined) > 9:
        issues.append(_issue("block", "D_LINT_LABEL", "Subject 定义数超过 9"))
    allowed_pictures = {int(label.split()[1].rstrip(">")) for label in labels if label.startswith("<Picture")}
    for value in {int(v) for v in _PICTURE_RE.findall(text)}:
        if allowed_pictures and value not in allowed_pictures:
            issues.append(_issue("block", "D_LINT_LABEL", f"引用了未提供的 <Picture {value}>"))
    for value in {int(v) for v in _SUBJECT_RE.findall(body)}:
        if value not in defined:
            issues.append(_issue("block", "D_LINT_LABEL", f"引用了未定义的 <Subject {value}>"))
    allowed_audio = {int(label.split()[1].rstrip(">")) for label in (audio_labels or []) if label.startswith("<Audio")}
    for value in {int(v) for v in _AUDIO_RE.findall(text)}:
        if allowed_audio and value not in allowed_audio:
            issues.append(_issue("block", "D_LINT_AUDIO", f"引用了未提供的 <Audio {value}>"))
    if _CJK_RE.search(body) and _DIALOGUE_RE.search(body):
        for match in re.finditer(r"<d>", body):
            if not _DIALOGUE_OPEN_RE.match(body, match.start()):
                issues.append(_issue("block", "D_LINT_DIALOGUE", "<d> 台词缺少 [Language] 标记"))
                break
    if _DIALOGUE_RE.search(body) and not _DIALOGUE_OPEN_RE.search(body):
        issues.append(_issue("block", "D_LINT_DIALOGUE", "台词缺少 <d>[Language] … </d> 标签"))
    if not any(word in body.lower() for word in _FREEZE_WORDS):
        issues.append(_issue("warn", "D_LINT_FREEZE", "末镜缺少维持/定格句"))
    markers = [match.start() for match in _SHOT_RE.finditer(body)]
    if markers:
        chunks = [
            body[markers[index] : (markers[index + 1] if index + 1 < len(markers) else len(body))]
            for index in range(len(markers))
        ]
    else:
        chunks = [body]
    word_counts = [_words(chunk) for chunk in chunks]
    longest = max(word_counts) if word_counts else 0
    if longest > 160:
        issues.append(_issue("block", "D_LINT_WORDS", f"单镜正文严重超长（{longest} 词 > 160）"))
    elif longest > 100:
        issues.append(_issue("warn", "D_LINT_WORDS", f"单镜正文偏长（{longest} 词 > 100；建议 ≤80）"))
    elif longest > 70:
        issues.append(_issue("warn", "D_LINT_WORDS", f"单镜正文偏长（{longest} 词 > 70）"))
    lowered = body.lower()
    for root in _NEGATIVE_ROOTS:
        if root in lowered:
            issues.append(_issue("warn", "D_LINT_ROOT", f"正文出现否定词根：{root.strip()}"))
            break
    for word in _META_WORDS:
        if word in lowered:
            issues.append(_issue("warn", "D_LINT_ROOT", f"正文出现元描述词：{word}"))
            break
    fails = [item for item in issues if item["level"] == "block"]
    warns = [item for item in issues if item["level"] == "warn"]
    return {"issues": issues, "fails": fails, "warns": warns}


def lint_project(project: dict[str, Any]) -> dict[str, Any]:
    """Lint every shot and check film-wide slot consistency."""
    from .director import shot_voice_assets

    items = [item for item in ((project.get("assets") or {}).get("items") or []) if isinstance(item, dict)]
    with_slot = sorted([item for item in items if item.get("slot")], key=lambda item: int(item["slot"]))
    labels = [f"<Picture {int(item['slot'])}>" for item in with_slot]
    aspect = str((project.get("g0") or {}).get("aspect") or "")
    issues: list[dict[str, Any]] = []
    if aspect not in _ASPECTS:
        issues.append(_issue("block", "D_LINT_ASPECT", f"全片画幅不合法：{aspect or '(空)'}"))
    expected_slots = [f"{int(item['slot']):02d}" for item in with_slot]
    for shot in project.get("shots") or []:
        if not isinstance(shot, dict):
            continue
        index = int(shot.get("index") or 0)
        text = str((shot.get("prompt") or {}).get("text") or "")
        audio_labels = [f"<Audio {index}>" for index in range(1, len(shot_voice_assets(project, shot)) + 1)]
        result = lint_prompt(text, float(shot.get("durationS") or 0), labels, audio_labels)
        for item in result["issues"]:
            item["shotIndex"] = index
            issues.append(item)
        for value in re.findall(r"<Picture\s+(\d+)>", text):
            slot = f"{int(value):02d}"
            if slot not in expected_slots:
                issues.append(_issue("block", "D_LINT_SLOT", f"<Picture {value}> 不在已挂图槽内", index))
        cuts = len([c for c in (shot.get("cuts") or []) if isinstance(c, dict)])
        if cuts and not 1 <= cuts <= 8:
            issues.append(_issue("warn", "D_LINT_DENSITY", f"段内镜数 {cuts} 超出 1–8", index))
    fails = [item for item in issues if item["level"] == "block"]
    warns = [item for item in issues if item["level"] == "warn"]
    return {"issues": issues, "fails": fails, "warns": warns}
