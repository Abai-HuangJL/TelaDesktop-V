from __future__ import annotations

from app.director_lint import lint_project, lint_prompt


def _prompt(body: str = "[Shot 1] A man sits at a desk. He is still.") -> str:
    return (
        "subject_definitions:\n<Subject 1> is the man in Picture 1: short black hair.\n\n"
        "summary:\nreference generation — He sits.\n\n"
        "retention_analysis:\n<Subject 1> (image): fully_preserved.\n\n"
        f"detailed_description:\n{body}\n\n"
        "overall_soundscape:\nA clock ticks.\n\n"
        "non_diegetic_music:\nN/A"
    )


def _project() -> dict:
    return {
        "g0": {"aspect": "9:16"},
        "assets": {"items": [{"id": "a1", "slot": 1, "role": "character", "name": "顾深", "definition": "d", "textOnly": False}]},
        "shots": [
            {
                "index": 1,
                "title": "段1",
                "durationS": 8.0,
                "subjectIds": ["a1"],
                "anchorIds": [],
                "prompt": {"text": _prompt()},
            }
        ],
    }


def test_lint_clean_prompt_has_no_blockers() -> None:
    result = lint_project(_project())
    assert result["fails"] == []
    assert any(issue["code"] == "D_LINT_SLOT" for issue in result["issues"]) is False


def test_lint_reports_missing_field_and_bad_timestamp() -> None:
    text = _prompt("[Shot 1] one.\n[Shot 2] At 00:04.000, two.").replace("summary:\nreference generation — He sits.\n\n", "")
    result = lint_project({**_project(), "shots": [{**_project()["shots"][0], "prompt": {"text": text}}]})
    codes = {issue["code"] for issue in result["fails"]}
    assert "D_LINT_FIELDS" in codes
    assert lint_prompt("subject_definitions:\nx", 8.0, ["a1"])["fails"]


def test_lint_duration_and_language() -> None:
    short = lint_project({**_project(), "shots": [{**_project()["shots"][0], "durationS": 2.0}]})
    assert any(issue["code"] == "D_LINT_DURATION" for issue in short["fails"])
    chinese = lint_project(
        {**_project(), "shots": [{**_project()["shots"][0], "prompt": {"text": _prompt("[Shot 1] 一个男人坐在桌前，他不动。")}}]}
    )
    assert any(issue["code"] == "D_LINT_ENGLISH" for issue in chinese["fails"])


def test_lint_unknown_picture_is_blocker() -> None:
    text = _prompt("[Shot 1] A man sits at a desk. <Picture 3> holds.")
    result = lint_project({**_project(), "shots": [{**_project()["shots"][0], "prompt": {"text": text}}]})
    assert any(issue["code"] == "D_LINT_LABEL" for issue in result["fails"])


def test_lint_freeze_warning_and_aspect() -> None:
    text = _prompt("[Shot 1] A man sits at a desk and leaves.")
    result = lint_project({**_project(), "shots": [{**_project()["shots"][0], "prompt": {"text": text}}]})
    assert any(issue["code"] == "D_LINT_FREEZE" and issue["level"] == "warn" for issue in result["issues"])
