#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { detectPuzzle } = require('./lib/detect');
const { solveBalanced } = require('./lib/solver');
const { makeSvg, makeEmptySvg } = require('./lib/svg');

function usage() {
  console.log(`
用法：
  node solve.js <截图.png> [--out 答案.svg] [--max-ms 10000]
  node solve.js --grid "C....../B....../B....../A....../A....../D....../....D.C"

说明：
  - 截图模式会自动识别棋盘、端点颜色，求解并输出带线路的 SVG。
  - --grid 模式用 / 分隔行，字母表示颜色，. 表示空格；每个字母必须出现两次。
`);
}

function parseArgs(argv) {
  const out = { image: null, grid: null, out: null, maxMs: 10000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      usage();
      process.exit(0);
    } else if (a === '--grid') {
      out.grid = argv[++i];
    } else if (a.startsWith('--grid=')) {
      out.grid = a.slice('--grid='.length);
    } else if (a === '--out') {
      out.out = argv[++i];
    } else if (a.startsWith('--out=')) {
      out.out = a.slice('--out='.length);
    } else if (a === '--max-ms') {
      out.maxMs = Number(argv[++i]);
    } else if (a.startsWith('--max-ms=')) {
      out.maxMs = Number(a.slice('--max-ms='.length));
    } else if (!a.startsWith('-') && !out.image) {
      out.image = a;
    } else {
      throw new Error(`未知参数: ${a}`);
    }
  }
  return out;
}

function colorName(hue) {
  if (hue >= 330 || hue < 18) return '红';
  if (hue < 50) return '黄';
  if (hue < 75) return '橙';
  if (hue < 165) return '绿';
  if (hue < 255) return '蓝';
  return '紫';
}

function turnsOf(pathCells) {
  if (pathCells.length <= 2) return pathCells;
  const out = [pathCells[0]];
  for (let i = 1; i < pathCells.length - 1; i++) {
    const [r0, c0] = pathCells[i - 1];
    const [r1, c1] = pathCells[i];
    const [r2, c2] = pathCells[i + 1];
    const d1 = `${r1 - r0},${c1 - c0}`;
    const d2 = `${r2 - r1},${c2 - c1}`;
    if (d1 !== d2) out.push(pathCells[i]);
  }
  out.push(pathCells[pathCells.length - 1]);
  return out;
}

function fmtCell([r, c]) {
  return `(${r + 1},${c + 1})`;
}

function parseGrid(text) {
  const rows = text
    .trim()
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!rows.length) throw new Error('grid 为空');
  const cols = rows[0].length;
  if (rows.some((r) => r.length !== cols)) throw new Error('每行长度必须一致');

  const keyToId = new Map();
  const grid = Array.from({ length: rows.length }, () => Array(cols).fill(-1));
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = rows[r][c];
      if (ch === '.' || ch === ' ' || ch === '_') continue;
      if (!keyToId.has(ch)) keyToId.set(ch, keyToId.size);
      grid[r][c] = keyToId.get(ch);
    }
  }

  const hues = [210, 145, 40, 358, 275, 20, 95, 320];
  const colors = [...keyToId.keys()].map((key, id) => ({
    id,
    hue: hues[id % hues.length],
    css: `hsl(${hues[id % hues.length]} 85% 66%)`,
    key,
  }));
  return { rows: rows.length, cols, grid, colors, rowCenters: [], colCenters: [] };
}

function printResult(detection, solution, elapsed) {
  const colorById = new Map(detection.colors.map((c) => [c.id, c]));
  const idToKey = new Map();
  for (const color of detection.colors) {
    const key = color.key || String.fromCharCode(65 + color.id);
    idToKey.set(color.id, key);
  }

  console.log(`棋盘: ${detection.rows} x ${detection.cols}`);
  console.log('端点分布:');
  for (let r = 0; r < detection.rows; r++) {
    console.log('  ' + detection.grid[r].map((v) => (v < 0 ? '.' : idToKey.get(v))).join(''));
  }

  console.log(
    `\n求解: ${solution.nodes} 个搜索节点, ${solution.ms} ms（总耗时 ${elapsed} ms，尝试 ${
      solution.orientations || 1
    } 个起点方向）`
  );
  console.log('路线（括号内为第几行、第几列）:');
  for (let k = 0; k < solution.paths.length; k++) {
    const color = colorById.get(solution.colorKeys[k]);
    const name = color.key || colorName(color.hue);
    const turns = turnsOf(solution.paths[k]);
    console.log(`  ${name}(${solution.paths[k].length}格): ${turns.map(fmtCell).join(' -> ')}`);
  }
}

/**
 * Full desktop screenshots contain lots of UI. Try centered square crops first
 * (the puzzle window is normally centered), then the full frame. This mirrors
 * the browser version's detectBestRegion().
 */
function detectBestImage(imageBuffer) {
  const src = PNG.sync.read(imageBuffer);
  const base = Math.min(src.width, src.height);
  const attempts = [];
  for (const f of [0.38, 0.45, 0.6, 0.8]) {
    const s = Math.round(base * f);
    if (s < 180) continue;
    const x = Math.round((src.width - s) / 2);
    const y = Math.round((src.height - s) / 2);
    const crop = new PNG({ width: s, height: s });
    PNG.bitblt(src, crop, x, y, s, s, 0, 0);
    attempts.push({ w: s, h: s, buffer: PNG.sync.write(crop) });
  }
  attempts.push({ w: src.width, h: src.height, buffer: imageBuffer });

  let lastError = null;
  for (const a of attempts) {
    const det = detectPuzzle(a.buffer);
    if (!det.ok) {
      lastError = det;
      continue;
    }
    if (det.rows < 4 || det.cols < 4) continue;
    if (Math.abs(det.rows - det.cols) > 1) continue;

    const sx = det.colCenters.length > 1
      ? (det.colCenters[det.colCenters.length - 1] - det.colCenters[0]) / (det.colCenters.length - 1)
      : 0;
    const sy = det.rowCenters.length > 1
      ? (det.rowCenters[det.rowCenters.length - 1] - det.rowCenters[0]) / (det.rowCenters.length - 1)
      : 0;
    const spacing = Math.min(sx, sy);
    if (spacing < Math.max(14, Math.min(a.w, a.h) * 0.025)) continue;

    return { detection: det, buffer: a.buffer };
  }
  return { error: lastError ? lastError.error : '没有检测到完整的方形棋盘' };
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    usage();
    process.exit(1);
  }

  const t0 = Date.now();

  if (args.grid) {
    let detection;
    try {
      detection = parseGrid(args.grid);
    } catch (err) {
      console.error(`grid 解析失败: ${err.message}`);
      process.exit(1);
    }
    const solution = solveBalanced(detection.grid, { maxMs: args.maxMs });
    if (!solution.ok) {
      console.error(`求解失败: ${solution.error}`);
      process.exit(1);
    }
    const out = args.out || path.join(process.cwd(), '解阵答案.svg');
    fs.writeFileSync(out, makeEmptySvg(detection, solution), 'utf8');
    printResult(detection, solution, Date.now() - t0);
    console.log(`\n答案图: ${out}`);
    return;
  }

  if (!args.image) {
    usage();
    process.exit(1);
  }

  const imagePath = path.resolve(args.image);
  if (!fs.existsSync(imagePath)) {
    console.error(`找不到图片: ${imagePath}`);
    process.exit(1);
  }

  const imageBuffer = fs.readFileSync(imagePath);
  const found = detectBestImage(imageBuffer);
  if (!found.detection) {
    console.error(`识别失败: ${found.error}`);
    process.exit(1);
  }
  const detection = found.detection;

  const solution = solveBalanced(detection.grid, { maxMs: args.maxMs });
  if (!solution.ok) {
    console.error(`求解失败: ${solution.error}`);
    process.exit(1);
  }

  const out = args.out || path.join(process.cwd(), '解阵答案.svg');
  const svg = makeSvg(found.buffer, detection, solution);
  fs.writeFileSync(out, svg, 'utf8');

  printResult(detection, solution, Date.now() - t0);
  console.log(`\n答案图: ${out}`);
  console.log('用浏览器打开 SVG 即可查看。');
}

main();
