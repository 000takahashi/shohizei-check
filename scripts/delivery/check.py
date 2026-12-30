"""PR-only comparison of a fixed public tree. No writes, network or approval."""
import json
import re
import sys
from pathlib import Path
from guard import scan

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def unique(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate JSON key")
        obj[key] = value
    return obj


def invalid_number(_):
    raise ValueError("non-finite JSON number")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique,
                      parse_constant=invalid_number)


def verify(root, policy):
    if not isinstance(policy, dict) or set(policy) != {"static", "weekly"}:
        raise ValueError("invalid manifest")
    expected = policy["static"]
    if not isinstance(expected, dict) or "index.html" not in expected or "_headers" not in expected:
        raise ValueError("missing required files")
    if not all(isinstance(v, str) and re.fullmatch("[0-9a-f]{64}", v) for v in expected.values()):
        raise ValueError("invalid digest")
    weekly = policy["weekly"]
    dynamic = "data/latest.json"
    if type(weekly) is not bool or dynamic in expected:
        raise ValueError("invalid weekly policy")
    exceptions = ["_headers"] + ([dynamic] if weekly else [])
    # Only explicitly pinned static assets receive these extra extensions.
    exceptions.extend(name for name in expected if Path(name).suffix.lower() in
                      {'.ico', '.jpg', '.jpeg', '.woff2', '.json'})
    current = scan(root, "web", exceptions)["files"]
    required = set(expected) | ({dynamic} if weekly else set())
    if required != set(current):
        raise ValueError(f"file list mismatch: added {len(set(current)-required)}, missing {len(required-set(current))}")
    if any(flags for _, _, flags in current.values()):
        raise ValueError("restricted file or content")
    for name, digest in expected.items():
        if current[name][1] != digest:
            raise ValueError(f"static content changed: {ascii(name)}")
    if weekly:
        from weekly import validate
        validate(load(root / dynamic))
    return len(current)


if __name__ == "__main__":
    try:
        count = verify(ROOT / "site", load(HERE / "public.json"))
    except Exception as exc:
        # Do not print payloads or credentials from unexpected files.
        reason = str(exc) if type(exc) is ValueError else type(exc).__name__
        print("STOP:", ascii(reason)[:180])
        sys.exit(1)
    print("Public files checked:", count)
