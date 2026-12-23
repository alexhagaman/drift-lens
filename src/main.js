import { parseCsvRows, computeFeatureDrift } from "./drift.js";

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makePreset(kind) {
  const rng = seededRng(kind === "healthy" ? 7 : kind === "nullspike" ? 19 : 42);
  const gauss = (mean, std) => mean + std * (rng() + rng() + rng() - 1.5) * 1.15;
  const tiers = ["free", "pro", "enterprise"];
  const baseRows = [];
  const prodRows = [];

  for (let i = 0; i < 120; i++) {
    baseRows.push({
      latency_ms: Math.max(40, gauss(180, 45)).toFixed(0),
      token_count: Math.max(50, gauss(420, 110)).toFixed(0),
      score: Math.min(1, Math.max(0, gauss(0.78, 0.1))).toFixed(2),
      plan_tier: tiers[rng() < 0.55 ? 0 : rng() < 0.85 ? 1 : 2],
    });

    if (kind === "covariate") {
      prodRows.push({
        latency_ms: Math.max(40, gauss(290, 65)).toFixed(0),
        token_count: Math.max(50, gauss(640, 160)).toFixed(0),
        score: Math.min(1, Math.max(0, gauss(0.74, 0.12))).toFixed(2),
        plan_tier: tiers[rng() < 0.35 ? 0 : rng() < 0.72 ? 1 : 2],
      });
    } else if (kind === "nullspike") {
      prodRows.push({
        latency_ms: Math.max(40, gauss(185, 48)).toFixed(0),
        token_count: rng() < 0.32 ? "" : Math.max(50, gauss(430, 115)).toFixed(0),
        score: Math.min(1, Math.max(0, gauss(0.77, 0.1))).toFixed(2),
        plan_tier: rng() < 0.25 ? "null" : tiers[rng() < 0.55 ? 0 : rng() < 0.85 ? 1 : 2],
      });
    } else {
      prodRows.push({
        latency_ms: Math.max(40, gauss(184, 46)).toFixed(0),
        token_count: Math.max(50, gauss(428, 108)).toFixed(0),
        score: Math.min(1, Math.max(0, gauss(0.78, 0.1))).toFixed(2),
        plan_tier: tiers[rng() < 0.53 ? 0 : rng() < 0.84 ? 1 : 2],
      });
    }
  }
  return { baseRows, prodRows };
}

const els = {
  baseInput: document.getElementById("base-input"),
  prodInput: document.getElementById("prod-input"),
  preset: document.getElementById("preset-select"),
  scorecard: document.getElementById("scorecard"),
  tableView: document.getElementById("table-view"),
  chartTitle: document.getElementById("chart-title"),
  chartView: document.getElementById("chart-view"),
};

let dataset = makePreset("covariate");
let selectedCol = "latency_ms";

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function renderHistogramSvg(feat) {
  const w = 380, h = 210, pad = 28;
  const bins = feat.chartBins;
  const maxVal = Math.max(...bins.map((b) => Math.max(b.base, b.prod)), 0.05);
  const groupW = (w - 2 * pad) / (bins.length || 1);
  const barW = Math.max(4, groupW * 0.36);

  const rects = bins.map((b, i) => {
    const gx = pad + i * groupW + groupW * 0.1;
    const hB = (b.base / maxVal) * (h - 2 * pad);
    const hP = (b.prod / maxVal) * (h - 2 * pad);
    return `
      <rect x="${gx.toFixed(1)}" y="${(h - pad - hB).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(hB, 1).toFixed(1)}" fill="#00BCD4" opacity="0.88" />
      <rect x="${(gx + barW + 2).toFixed(1)}" y="${(h - pad - hP).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(hP, 1).toFixed(1)}" fill="#FF6633" opacity="0.88" />
      <text x="${(gx + barW).toFixed(1)}" y="${h - 9}" text-anchor="middle" fill="#C4C7C5" font-size="9">${escapeHtml(b.label.slice(0, 7))}</text>
    `;
  }).join("");

  return `
    <svg viewBox="0 0 ${w} ${h}" aria-label="Distribution comparison for ${escapeHtml(feat.col)}">
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#444746" />
      ${rects}
    </svg>
    <div class="legend">
      <span style="color:#00BCD4">■ Baseline (${dataset.baseRows.length} rows)</span>
      <span style="color:#FF6633">■ Production (${dataset.prodRows.length} rows)</span>
    </div>
    <div class="meta-note">
      PSI ${feat.psi.toFixed(3)} · ${feat.statLabel} ${feat.stat.toFixed(3)} · Nulls: ${feat.baseNullPct.toFixed(1)}% → ${feat.prodNullPct.toFixed(1)}%
    </div>
  `;
}

function render() {
  const features = computeFeatureDrift(dataset.baseRows, dataset.prodRows);
  const driftCount = features.filter((f) => f.status === "DRIFT").length;
  const warnCount = features.filter((f) => f.status === "WARN").length;
  const maxPsi = features.reduce((m, f) => Math.max(m, f.psi), 0);

  if (!features.some((f) => f.col === selectedCol)) selectedCol = features[0]?.col ?? "";
  const active = features.find((f) => f.col === selectedCol);

  els.scorecard.innerHTML = `
    <span>Features: <strong>${features.length}</strong></span>
    <span>Drifted: <strong class="${driftCount ? "status-DRIFT" : "status-OK"}">${driftCount}</strong></span>
    <span>Warnings: <strong class="${warnCount ? "status-WARN" : "status-OK"}">${warnCount}</strong></span>
    <span>Max PSI: <strong>${maxPsi.toFixed(3)}</strong></span>
  `;

  els.tableView.innerHTML = `
    <table>
      <thead><tr><th>Feature</th><th>PSI</th><th>KS / TVD</th><th>Null Δ</th><th>Status</th></tr></thead>
      <tbody>
        ${features.map((f) => `
          <tr class="feat-row${f.col === selectedCol ? " active" : ""}" data-col="${escapeHtml(f.col)}">
            <td class="mono">${escapeHtml(f.col)}</td>
            <td>${f.psi.toFixed(3)}</td>
            <td>${f.stat.toFixed(3)}</td>
            <td>${f.nullDelta >= 0 ? "+" : ""}${f.nullDelta.toFixed(1)}%</td>
            <td class="status-${f.status}">${f.status}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;

  if (active) {
    els.chartTitle.textContent = `Distribution Overlay: ${active.col} (${active.kind})`;
    els.chartView.innerHTML = renderHistogramSvg(active);
  }

  els.tableView.querySelectorAll(".feat-row").forEach((tr) => {
    tr.addEventListener("click", () => {
      selectedCol = tr.dataset.col;
      render();
    });
  });
}

els.preset.addEventListener("change", () => {
  dataset = makePreset(els.preset.value);
  render();
});
els.baseInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) { dataset.baseRows = parseCsvRows(await file.text()); render(); }
});
els.prodInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) { dataset.prodRows = parseCsvRows(await file.text()); render(); }
});

render();
