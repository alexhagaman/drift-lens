const EPS = 1e-4;

export function parseCsvRows(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const vals = line.split(",");
    return Object.fromEntries(headers.map((h, i) => [h, (vals[i] ?? "").trim()]));
  });
}

function isMissing(val) {
  return val === null || val === undefined || val === "" || val.toLowerCase() === "null" || val.toLowerCase() === "nan";
}

function psiFromShares(baseShares, prodShares) {
  let psi = 0;
  for (let i = 0; i < baseShares.length; i++) {
    const b = Math.max(baseShares[i], EPS);
    const p = Math.max(prodShares[i], EPS);
    psi += (p - b) * Math.log(p / b);
  }
  return Math.max(0, psi);
}

function ksStatistic(a, b) {
  if (!a.length || !b.length) return 0;
  const sA = [...a].sort((x, y) => x - y);
  const sB = [...b].sort((x, y) => x - y);
  let i = 0, j = 0, maxDiff = 0;
  while (i < sA.length && j < sB.length) {
    const v = Math.min(sA[i], sB[j]);
    while (i < sA.length && sA[i] === v) i++;
    while (j < sB.length && sB[j] === v) j++;
    const diff = Math.abs(i / sA.length - j / sB.length);
    if (diff > maxDiff) maxDiff = diff;
  }
  return maxDiff;
}

export function computeFeatureDrift(baseRows, prodRows, bins = 8) {
  const columns = Array.from(
    new Set([...Object.keys(baseRows[0] ?? {}), ...Object.keys(prodRows[0] ?? {})])
  );

  return columns.map((col) => {
    const baseRaw = baseRows.map((r) => r[col] ?? "");
    const prodRaw = prodRows.map((r) => r[col] ?? "");

    const baseNull = baseRaw.filter(isMissing).length / (baseRaw.length || 1);
    const prodNull = prodRaw.filter(isMissing).length / (prodRaw.length || 1);
    const nullDelta = (prodNull - baseNull) * 100;

    const baseValid = baseRaw.filter((v) => !isMissing(v));
    const prodValid = prodRaw.filter((v) => !isMissing(v));
    const allValid = [...baseValid, ...prodValid];
    const numeric = allValid.length > 0 && allValid.every((v) => Number.isFinite(Number(v)));

    let psi = 0;
    let stat = 0;
    let statLabel = "KS";
    let chartBins = [];

    if (numeric) {
      const bNums = baseValid.map(Number);
      const pNums = prodValid.map(Number);
      const minV = Math.min(...bNums, ...pNums);
      const maxV = Math.max(...bNums, ...pNums);
      const span = maxV - minV || 1;
      const bCounts = new Array(bins).fill(0);
      const pCounts = new Array(bins).fill(0);

      for (const x of bNums) bCounts[Math.min(bins - 1, Math.floor(((x - minV) / span) * bins))] += 1;
      for (const x of pNums) pCounts[Math.min(bins - 1, Math.floor(((x - minV) / span) * bins))] += 1;

      const bShares = bCounts.map((c) => c / (bNums.length || 1));
      const pShares = pCounts.map((c) => c / (pNums.length || 1));
      psi = psiFromShares(bShares, pShares);
      stat = ksStatistic(bNums, pNums);
      chartBins = bShares.map((b, i) => ({
        label: (minV + (span * (i + 0.5)) / bins).toFixed(span >= 10 ? 0 : 2),
        base: b,
        prod: pShares[i],
      }));
    } else {
      statLabel = "TVD";
      const cats = Array.from(new Set(allValid));
      const bCounts = Object.fromEntries(cats.map((c) => [c, 0]));
      const pCounts = Object.fromEntries(cats.map((c) => [c, 0]));
      for (const v of baseValid) bCounts[v] += 1;
      for (const v of prodValid) pCounts[v] += 1;

      const bShares = cats.map((c) => bCounts[c] / (baseValid.length || 1));
      const pShares = cats.map((c) => pCounts[c] / (prodValid.length || 1));
      psi = psiFromShares(bShares, pShares);
      stat = 0.5 * bShares.reduce((s, b, i) => s + Math.abs(b - pShares[i]), 0);
      chartBins = cats.map((c, i) => ({ label: c, base: bShares[i], prod: pShares[i] }));
    }

    const status = psi >= 0.2 || Math.abs(nullDelta) >= 15
      ? "DRIFT"
      : psi >= 0.1 || Math.abs(nullDelta) >= 5
        ? "WARN"
        : "OK";

    return {
      col,
      kind: numeric ? "numeric" : "categorical",
      psi,
      stat,
      statLabel,
      nullDelta,
      baseNullPct: baseNull * 100,
      prodNullPct: prodNull * 100,
      status,
      chartBins,
    };
  });
}
