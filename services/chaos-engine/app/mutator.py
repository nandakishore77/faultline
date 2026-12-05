from copy import deepcopy
from typing import Any, Dict, List, Tuple


def generate_fuzz_cases(baseline_body: Dict[str, Any] | None) -> List[Tuple[str, Any]]:
    """
    Generate 12 realistic edge-case and malformed JSON mutations from a baseline body
    to catch unhandled 500 Internal Server Error crashes.
    """
    base = deepcopy(baseline_body) if isinstance(baseline_body, dict) and baseline_body else {
        "item": "keyboard",
        "qty": 1,
        "price": 499,
    }
    keys = list(base.keys())
    cases: List[Tuple[str, Any]] = []

    if keys:
        first_key = keys[0]
        # 1. Primary string/first field set to null
        m1 = deepcopy(base)
        m1[first_key] = None
        cases.append((f"null:{first_key}", m1))

        # 2. Empty string on first field
        m2 = deepcopy(base)
        m2[first_key] = ""
        cases.append((f"empty_str:{first_key}", m2))

        # 3. Huge string overflow (5,000 chars)
        m3 = deepcopy(base)
        m3[first_key] = "A" * 5000
        cases.append((f"huge_str:{first_key}", m3))

        # 4. Unicode / Emoji / Control char injection
        m4 = deepcopy(base)
        m4[first_key] = "🔥₹_Nanda_\u0000_🚀"
        cases.append((f"unicode:{first_key}", m4))

        # 5. Missing primary field
        m5 = deepcopy(base)
        m5.pop(first_key, None)
        cases.append((f"missing:{first_key}", m5))

    # Numeric field mutations
    num_keys = [k for k, v in base.items() if isinstance(v, (int, float)) and not isinstance(v, bool)]
    str_keys = [k for k, v in base.items() if isinstance(v, str)]

    target_num = num_keys[0] if num_keys else (keys[-1] if keys else "amount")
    m6 = deepcopy(base)
    m6[target_num] = -500
    cases.append((f"negative:{target_num}=-500", m6))

    m7 = deepcopy(base)
    m7[target_num] = 0
    cases.append((f"zero:{target_num}=0", m7))

    m8 = deepcopy(base)
    m8[target_num] = "not-a-number"
    cases.append((f"wrong_type:{target_num}=str", m8))

    m9 = deepcopy(base)
    m9[target_num] = None
    cases.append((f"null:{target_num}", m9))

    m10 = deepcopy(base)
    m10[target_num] = 999999999999999
    cases.append((f"extreme_num:{target_num}", m10))

    if str_keys and len(str_keys) > 0:
        sk = str_keys[0]
        m11 = deepcopy(base)
        m11[sk] = ["unexpected", "array"]
        cases.append((f"wrong_type:{sk}=array", m11))
    else:
        cases.append(("wrong_type:root_array", ["unexpected", "array"]))

    # 12. Completely empty JSON object
    cases.append(("empty_object:{}", {}))

    return cases[:12]
