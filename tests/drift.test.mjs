import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function loadModule(relPath) {
  const code = await readFile(new URL(relPath, import.meta.url), "utf8");
  return import(`data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`);
}

const { parseCsvRows, computeFeatureDrift } = await loadModule("../src/drift.js");

test("parseCsvRows parses trimmed rows, handles CRLF, and returns empty for insufficient lines", () => {
  const rows = parseCsvRows("latency_ms, plan_tier \r\n 120 , free \r\n\r\n 240 , pro \n");
  assert.deepEqual(rows, [
    { latency_ms: "120", plan_tier: "free" },
    { latency_ms: "240", plan_tier: "pro" },
  ]);
  assert.deepEqual(parseCsvRows("only_header"), []);
  assert.deepEqual(parseCsvRows(""), []);
});

test("computeFeatureDrift reports OK and zero shift for identical distributions", () => {
  const sample = [
    { latency: "100", tier: "free" },
    { latency: "120", tier: "pro" },
    { latency: "140", tier: "free" },
    { latency: "160", tier: "enterprise" },
  ];

  const report = Object.fromEntries(computeFeatureDrift(sample, sample).map((f) => [f.col, f]));
  assert.equal(report.latency.kind, "numeric");
  assert.equal(report.latency.statLabel, "KS");
  assert.equal(report.latency.psi, 0);
  assert.equal(report.latency.stat, 0);
  assert.equal(report.latency.nullDelta, 0);
  assert.equal(report.latency.status, "OK");

  assert.equal(report.tier.kind, "categorical");
  assert.equal(report.tier.statLabel, "TVD");
  assert.equal(report.tier.psi, 0);
  assert.equal(report.tier.stat, 0);
  assert.equal(report.tier.status, "OK");
});

test("computeFeatureDrift detects numeric covariate shift and respects custom bin count", () => {
  const base = [10, 12, 14, 16, 18, 20].map((v) => ({ x: String(v) }));
  const prod = [80, 82, 85, 88, 90, 95].map((v) => ({ x: String(v) }));

  const [feat] = computeFeatureDrift(base, prod, 5);
  assert.equal(feat.kind, "numeric");
  assert.equal(feat.chartBins.length, 5);
  assert.ok(feat.psi >= 0.2);
  assert.equal(feat.stat, 1);
  assert.equal(feat.status, "DRIFT");
});

test("computeFeatureDrift detects categorical shift and null spikes", () => {
  const base = [
    { tier: "free", extra_base: "1" },
    { tier: "free", extra_base: "2" },
    { tier: "pro", extra_base: "3" },
    { tier: "pro", extra_base: "4" },
  ];
  const prod = [
    { tier: "", extra_prod: "1" },
    { tier: "null", extra_prod: "2" },
    { tier: "NaN", extra_prod: "3" },
    { tier: "enterprise", extra_prod: "4" },
  ];

  const report = Object.fromEntries(computeFeatureDrift(base, prod).map((f) => [f.col, f]));
  assert.equal(report.tier.kind, "categorical");
  assert.equal(report.tier.statLabel, "TVD");
  assert.equal(report.tier.stat, 1);
  assert.equal(report.tier.baseNullPct, 0);
  assert.equal(report.tier.prodNullPct, 75);
  assert.equal(report.tier.nullDelta, 75);
  assert.equal(report.tier.status, "DRIFT");
  assert.ok("extra_base" in report && "extra_prod" in report);
});
