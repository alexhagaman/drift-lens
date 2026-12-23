from scripts.drift_metrics import compute_drift_report, psi_from_shares


def test_psi_zero_for_identical_distributions():
    assert psi_from_shares([0.5, 0.5], [0.5, 0.5]) == 0.0


def test_compute_drift_report_detects_shift_and_null_spike():
    base = [{"latency": "100", "tier": "free"}, {"latency": "110", "tier": "pro"}]
    prod = [{"latency": "300", "tier": ""}, {"latency": "320", "tier": "enterprise"}]
    report = {r["column"]: r for r in compute_drift_report(base, prod)}
    assert report["latency"]["status"] == "DRIFT"
    assert report["tier"]["null_delta_pct"] == 50.0
