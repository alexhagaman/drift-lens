import argparse
from collections import Counter
from collections.abc import Sequence
import csv
import json
import math
from pathlib import Path
from typing import Any

EPS = 1e-4


def psi_from_shares(
    base_shares: Sequence[float], prod_shares: Sequence[float]
) -> float:
    """Calculate Population Stability Index (PSI) between aligned share lists."""
    total = 0.0
    for b, p in zip(base_shares, prod_shares):
        bs = max(float(b), EPS)
        ps = max(float(p), EPS)
        total += (ps - bs) * math.log(ps / bs)
    return round(max(0.0, total), 6)


def _is_missing(val: Any) -> bool:
    s = str(val or "").strip().lower()
    return s in {"", "null", "none", "nan"}


def compute_drift_report(
    base_rows: Sequence[dict[str, Any]],
    prod_rows: Sequence[dict[str, Any]],
    bins: int = 8,
) -> list[dict[str, Any]]:
    """Compute per-feature PSI, null-rate delta, and drift status."""
    columns = sorted(
        {
            *(base_rows[0].keys() if base_rows else ()),
            *(prod_rows[0].keys() if prod_rows else ()),
        }
    )
    report: list[dict[str, Any]] = []

    for col in columns:
        b_raw = [r.get(col, "") for r in base_rows]
        p_raw = [r.get(col, "") for r in prod_rows]
        b_null = sum(1 for v in b_raw if _is_missing(v)) / max(len(b_raw), 1)
        p_null = sum(1 for v in p_raw if _is_missing(v)) / max(len(p_raw), 1)
        null_delta = round((p_null - b_null) * 100.0, 2)

        b_valid = [str(v).strip() for v in b_raw if not _is_missing(v)]
        p_valid = [str(v).strip() for v in p_raw if not _is_missing(v)]

        try:
            b_nums = [float(v) for v in b_valid]
            p_nums = [float(v) for v in p_valid]
            all_nums = b_nums + p_nums
            if all_nums:
                min_v, max_v = min(all_nums), max(all_nums)
                span = (max_v - min_v) or 1.0
                b_counts = [0] * bins
                p_counts = [0] * bins
                for x in b_nums:
                    b_counts[min(bins - 1, int(((x - min_v) / span) * bins))] += 1
                for x in p_nums:
                    p_counts[min(bins - 1, int(((x - min_v) / span) * bins))] += 1
                b_shares = [c / max(len(b_nums), 1) for c in b_counts]
                p_shares = [c / max(len(p_nums), 1) for c in p_counts]
                psi = psi_from_shares(b_shares, p_shares)
            else:
                psi = 0.0
            kind = "numeric"
        except ValueError:
            cats = sorted(set(b_valid) | set(p_valid))
            b_counter = Counter(b_valid)
            p_counter = Counter(p_valid)
            b_shares = [b_counter[c] / max(len(b_valid), 1) for c in cats]
            p_shares = [p_counter[c] / max(len(p_valid), 1) for c in cats]
            psi = psi_from_shares(b_shares, p_shares)
            kind = "categorical"

        status = (
            "DRIFT"
            if psi >= 0.2 or abs(null_delta) >= 15.0
            else ("WARN" if psi >= 0.1 or abs(null_delta) >= 5.0 else "OK")
        )
        report.append(
            {
                "column": col,
                "kind": kind,
                "psi": psi,
                "null_delta_pct": null_delta,
                "status": status,
            }
        )

    return report


def _load_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compute baseline vs. prod drift.")
    parser.add_argument("baseline", type=Path, help="Baseline CSV file")
    parser.add_argument("production", type=Path, help="Production CSV file")
    args = parser.parse_args(argv)

    report = compute_drift_report(_load_csv(args.baseline), _load_csv(args.production))
    print(json.dumps(report, indent=2))
    return 1 if any(r["status"] == "DRIFT" for r in report) else 0


if __name__ == "__main__":
    raise SystemExit(main())
