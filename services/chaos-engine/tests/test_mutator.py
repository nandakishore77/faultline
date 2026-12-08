from app.mutator import generate_fuzz_cases


def test_generate_fuzz_cases_count_and_vectors():
    cases = generate_fuzz_cases({"item": "keyboard", "qty": 2, "price": 499})
    assert len(cases) == 12

    labels = [label for label, _ in cases]
    assert any(l.startswith("null:") for l in labels)
    assert any(l.startswith("empty_str:") for l in labels)
    assert any(l.startswith("huge_str:") for l in labels)
    assert any(l.startswith("unicode:") for l in labels)
    assert any(l.startswith("negative:") for l in labels)
    assert any(l.startswith("wrong_type:") for l in labels)
    assert "empty_object:{}" in labels


def test_generate_fuzz_cases_handles_empty_baseline():
    cases = generate_fuzz_cases(None)
    assert len(cases) == 12
