'use strict';

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hslToCss(h, s, l) {
  return `hsl(${h.toFixed(0)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

function makeSvg(imageBuffer, detection, solution) {
  const { W, H, rowCenters, colCenters, colors, grid } = detection;
  const spacing = Math.min(
    colCenters.length > 1 ? (colCenters[colCenters.length - 1] - colCenters[0]) / (colCenters.length - 1) : 18,
    rowCenters.length > 1 ? (rowCenters[rowCenters.length - 1] - rowCenters[0]) / (rowCenters.length - 1) : 18
  );
  const outlineWidth = Math.max(6, spacing * 0.24);
  const lineWidth = Math.max(3.5, spacing * 0.14);
  const base64 = imageBuffer.toString('base64');

  const colorById = new Map(colors.map(c => [c.id, c]));
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  parts.push(`<image href="data:image/png;base64,${base64}" x="0" y="0" width="${W}" height="${H}"/>`);

  // Soft dark outline under each path keeps the colored strokes readable on
  // both the dark cells and the bright endpoint glows.
  for (let k = 0; k < solution.paths.length; k++) {
    const color = colorById.get(solution.colorKeys[k]);
    const pts = solution.paths[k]
      .map(([r, c]) => `${colCenters[c].toFixed(2)},${rowCenters[r].toFixed(2)}`)
      .join(' ');
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="#09141c" stroke-width="${outlineWidth.toFixed(
        2
      )}" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`
    );
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${color.css}" stroke-width="${lineWidth.toFixed(
        2
      )}" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }

  // Small rings around endpoints make start/end unambiguous after the lines
  // cover the original dots.
  for (let k = 0; k < solution.paths.length; k++) {
    const color = colorById.get(solution.colorKeys[k]);
    const ends = [solution.paths[k][0], solution.paths[k][solution.paths[k].length - 1]];
    for (const [r, c] of ends) {
      parts.push(
        `<circle cx="${colCenters[c].toFixed(2)}" cy="${rowCenters[r].toFixed(
          2
        )}" r="${(spacing * 0.085).toFixed(2)}" fill="none" stroke="#ffffff" stroke-width="1.4" opacity="0.85"/>`
      );
    }
  }

  parts.push('</svg>');
  return parts.join('\n');
}

function makeEmptySvg(detection, solution) {
  // Used by --grid mode (no screenshot): draw a clean board.
  const { rows, cols, colors } = detection;
  const cell = 52;
  const pad = 26;
  const W = cols * cell + pad * 2;
  const H = rows * cell + pad * 2;
  const colorById = new Map(colors.map(c => [c.id, c]));
  const cx = (c) => pad + c * cell + cell / 2;
  const cy = (r) => pad + r * cell + cell / 2;
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  parts.push(`<rect width="${W}" height="${H}" fill="#111b25"/>`);
  parts.push(`<rect x="${pad}" y="${pad}" width="${cols * cell}" height="${rows * cell}" rx="8" fill="#1b2733" stroke="#35485a"/>`);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      parts.push(`<circle cx="${cx(c)}" cy="${cy(r)}" r="5" fill="#536475"/>`);
    }
  }
  for (let k = 0; k < solution.paths.length; k++) {
    const color = colorById.get(solution.colorKeys[k]);
    const pts = solution.paths[k].map(([r, c]) => `${cx(c)},${cy(r)}`).join(' ');
    parts.push(`<polyline points="${pts}" fill="none" stroke="#09141c" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(`<polyline points="${pts}" fill="none" stroke="${color.css}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  parts.push('</svg>');
  return parts.join('\n');
}

module.exports = { makeSvg, makeEmptySvg, hslToCss, escapeXml };
