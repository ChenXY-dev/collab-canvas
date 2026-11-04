'use strict';

const { PNG } = require('pngjs');

function otsu(values) {
  const hist = new Array(256).fill(0);
  for (const v of values) hist[Math.max(0, Math.min(255, v))]++;
  const total = values.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

function cluster1D(items, getValue, tol) {
  const sorted = [...items].sort((a, b) => getValue(a) - getValue(b));
  const clusters = [];
  for (const item of sorted) {
    const v = getValue(item);
    let target = null;
    for (let i = clusters.length - 1; i >= 0; i--) {
      if (Math.abs(v - clusters[i].mean) <= tol) {
        target = clusters[i];
        break;
      }
      if (v - clusters[i].mean > tol) break;
    }
    if (target) {
      target.items.push(item);
      target.sum += v;
      target.mean = target.sum / target.items.length;
    } else {
      clusters.push({ items: [item], sum: v, mean: v });
    }
  }
  return clusters;
}

function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: mx === 0 ? 0 : d / mx, v: mx };
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function hsvToCss(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * Detect dots and endpoints from a screenshot of the game board.
 * The image is expected to contain the dark board with a square dot lattice.
 * Returns rows/cols, lattice centers, color grid, and display colors.
 */
function detectPuzzle(buffer) {
  let png;
  try {
    png = PNG.sync.read(buffer);
  } catch (err) {
    return { ok: false, error: `Cannot decode PNG: ${err.message}` };
  }
  const W = png.width;
  const H = png.height;
  const data = png.data;
  const N = W * H;

  const maxVals = new Uint8Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    maxVals[i] = Math.max(data[p], data[p + 1], data[p + 2]);
  }

  const sample = [];
  for (let y = (H * 0.05) | 0; y < H * 0.95; y += 2) {
    for (let x = (W * 0.05) | 0; x < W * 0.95; x += 2) {
      sample.push(maxVals[y * W + x]);
    }
  }
  const threshold = Math.max(70, Math.min(110, otsu(sample)));

  const mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (maxVals[i] > threshold) mask[i] = 1;
  }

  const seen = new Uint8Array(N);
  const candidates = [];
  const stack = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const start = y * W + x;
      if (!mask[start] || seen[start]) continue;
      stack.length = 0;
      stack.push(start);
      seen[start] = 1;
      let area = 0;
      let sx = 0;
      let sy = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      while (stack.length) {
        const q = stack.pop();
        const qx = q % W;
        const qy = (q / W) | 0;
        area++;
        sx += qx;
        sy += qy;
        if (qx < minX) minX = qx;
        if (qx > maxX) maxX = qx;
        if (qy < minY) minY = qy;
        if (qy > maxY) maxY = qy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = qx + dx;
            const ny = qy + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const ni = ny * W + nx;
            if (mask[ni] && !seen[ni]) {
              seen[ni] = 1;
              stack.push(ni);
            }
          }
        }
      }
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const aspect = bw / bh;
      const fill = area / (bw * bh);
      if (
        area >= 12 &&
        area <= 900 &&
        bw >= 5 &&
        bh >= 5 &&
        bw <= 34 &&
        bh <= 34 &&
        aspect >= 0.4 &&
        aspect <= 2.5 &&
        fill >= 0.22
      ) {
        candidates.push({ cx: sx / area, cy: sy / area, area, bw, bh });
      }
    }
  }

  if (candidates.length < 12) {
    return {
      ok: false,
      error: `Only ${candidates.length} round blobs found; screenshot may be too dark or cropped`,
      W,
      H,
      threshold,
    };
  }

  const tol = Math.max(5, Math.min(9, Math.min(W, H) * 0.014));

  // Ignore isolated UI blobs (map icon, cursor, etc.) that would otherwise
  // break the run of equally spaced dot rows.
  const yClusters = cluster1D(candidates, (c) => c.cy, tol).filter((c) => c.items.length >= 3);
  let bestRows = null;
  let bestScore = -1;
  for (let i = 0; i < yClusters.length; i++) {
    for (let j = i + 3; j < yClusters.length; j++) {
      const rows = yClusters.slice(i, j + 1);
      if (rows.some((r) => r.items.length < 3)) continue;
      const means = rows.map((r) => r.mean);
      const gaps = [];
      for (let t = 1; t < means.length; t++) gaps.push(means[t] - means[t - 1]);
      const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      if (avg < 8) continue;
      const maxDev = Math.max(...gaps.map((g) => Math.abs(g - avg)));
      if (maxDev > avg * 0.18) continue;
      const score = rows.length * 1000 + rows.reduce((a, r) => a + r.items.length, 0);
      if (score > bestScore) {
        bestScore = score;
        bestRows = rows;
      }
    }
  }

  if (!bestRows) {
    return { ok: false, error: 'Could not detect the row lattice; crop may be incomplete', W, H, threshold };
  }

  const rowItems = bestRows.map((r) => r.items);
  const rowsCount = rowItems.length;
  const allInRows = rowItems.flat();

  const xClusters = cluster1D(allInRows, (c) => c.cx, tol);
  const colCandidates = xClusters
    .map((c) => {
      const rowSet = new Set();
      for (const item of c.items) {
        let best = -1;
        let bestD = Infinity;
        for (let r = 0; r < rowsCount; r++) {
          const d = Math.abs(item.cy - bestRows[r].mean);
          if (d < bestD) {
            bestD = d;
            best = r;
          }
        }
        if (best >= 0 && bestD <= tol * 1.5) rowSet.add(best);
      }
      return { ...c, coverage: rowSet.size };
    })
    .filter((c) => c.coverage >= Math.max(3, Math.ceil(rowsCount * 0.7)));

  if (colCandidates.length < 3) {
    return {
      ok: false,
      error: `Only ${colCandidates.length} columns found; crop may be incomplete`,
      W,
      H,
      threshold,
    };
  }

  const colsCount = colCandidates.length;
  const rowCenters = bestRows.map((r) => r.mean);
  const colCenters = colCandidates.map((c) => c.mean);

  const cellCandidates = Array.from({ length: rowsCount }, () => Array(colsCount).fill(null));
  for (let r = 0; r < rowsCount; r++) {
    for (let c = 0; c < colsCount; c++) {
      let best = null;
      let bestD = Infinity;
      for (const item of allInRows) {
        const dx = Math.abs(item.cx - colCenters[c]);
        const dy = Math.abs(item.cy - rowCenters[r]);
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = item;
        }
      }
      if (best && bestD <= tol * 1.8) cellCandidates[r][c] = best;
    }
  }

  const missing = cellCandidates.flat().filter((x) => !x).length;
  if (missing > 0) {
    return {
      ok: false,
      error: `${missing} lattice intersections have no dot; crop may be incomplete`,
      W,
      H,
      threshold,
      rows: rowsCount,
      cols: colsCount,
    };
  }

  const spacing = Math.min(
    colCenters.length > 1
      ? (colCenters[colCenters.length - 1] - colCenters[0]) / (colCenters.length - 1)
      : 10,
    rowCenters.length > 1
      ? (rowCenters[rowCenters.length - 1] - rowCenters[0]) / (rowCenters.length - 1)
      : 10
  );
  const ringOuter = Math.max(4, spacing * 0.3);
  const cellColors = [];

  for (let r = 0; r < rowsCount; r++) {
    cellColors[r] = [];
    for (let c = 0; c < colsCount; c++) {
      const center = cellCandidates[r][c];
      const cx = center.cx;
      const cy = center.cy;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      const radius = Math.ceil(ringOuter + 2);
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 < 4 || d2 > (ringOuter + 2) * (ringOuter + 2)) continue;
          const x = Math.round(cx + dx);
          const y = Math.round(cy + dy);
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const p = (y * W + x) * 4;
          const rr = data[p];
          const gg = data[p + 1];
          const bb = data[p + 2];
          if (Math.max(rr, gg, bb) > 120) {
            sr += rr;
            sg += gg;
            sb += bb;
            n++;
          }
        }
      }
      if (n < 4) {
        cellColors[r][c] = null;
        continue;
      }
      const rgb = [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
      const hsv = rgbToHsv(...rgb);
      // The colored glow around a small dot is averaged with its white core,
      // so saturation can drop to ~0.2 even for a clearly green/blue endpoint.
      // Gray dots never reach this branch (they have no bright ring pixels).
      cellColors[r][c] = hsv.s >= 0.14 && hsv.v >= 0.3 ? { rgb, hsv } : null;
    }
  }

  const colored = [];
  for (let r = 0; r < rowsCount; r++) {
    for (let c = 0; c < colsCount; c++) {
      const v = cellColors[r][c];
      if (v) colored.push({ r, c, ...v });
    }
  }
  if (colored.length < 4) {
    return { ok: false, error: 'Not enough colored endpoints found', W, H, threshold };
  }

  const hueClusters = [];
  for (const item of [...colored].sort((a, b) => a.hsv.h - b.hsv.h)) {
    let target = null;
    for (const cl of hueClusters) {
      if (hueDistance(item.hsv.h, cl.hue) <= 24) {
        target = cl;
        break;
      }
    }
    if (target) target.items.push(item);
    else hueClusters.push({ hue: item.hsv.h, items: [item] });
  }

  for (const cl of hueClusters) {
    const sin = cl.items.reduce((s, x) => s + Math.sin((x.hsv.h * Math.PI) / 180), 0);
    const cos = cl.items.reduce((s, x) => s + Math.cos((x.hsv.h * Math.PI) / 180), 0);
    cl.hue = ((Math.atan2(sin, cos) * 180) / Math.PI + 360) % 360;
  }

  const bad = hueClusters.filter((cl) => cl.items.length !== 2);
  if (bad.length) {
    return {
      ok: false,
      error: `Color grouping failed: ${bad
        .map((cl) => `hue ${cl.hue.toFixed(0)} has ${cl.items.length} dots`)
        .join(', ')}`,
      W,
      H,
      threshold,
      rows: rowsCount,
      cols: colsCount,
      rowCenters,
      colCenters,
      debug: colored.map((x) => ({
        r: x.r,
        c: x.c,
        hue: +x.hsv.h.toFixed(1),
        s: +x.hsv.s.toFixed(2),
        v: +x.hsv.v.toFixed(2),
        rgb: x.rgb,
      })),
    };
  }

  const grid = Array.from({ length: rowsCount }, () => Array(colsCount).fill(-1));
  const colors = hueClusters.map((cl, id) => {
    for (const item of cl.items) grid[item.r][item.c] = id;
    const avg = cl.items
      .reduce((a, x) => [a[0] + x.rgb[0], a[1] + x.rgb[1], a[2] + x.rgb[2]], [0, 0, 0])
      .map((v) => Math.round(v / cl.items.length));
    const hsv = rgbToHsv(...avg);
    const css = hsvToCss(hsv.h, Math.max(0.75, hsv.s), 0.68);
    return { id, hue: cl.hue, rgb: avg, css };
  });

  return {
    ok: true,
    W,
    H,
    rows: rowsCount,
    cols: colsCount,
    rowCenters,
    colCenters,
    grid,
    colors,
    threshold,
    candidates: candidates.length,
  };
}

module.exports = { detectPuzzle, rgbToHsv, hsvToCss };
