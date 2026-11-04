'use strict';

/**
 * Numberlink / 解阵 solver.
 *
 * Model: every color has exactly two endpoint cells. Each color's cells must
 * form one simple path between its endpoints, and every grid cell must be used
 * exactly once.
 *
 * Search: grow all paths from one endpoint at a time. A move extends the current
 * head into an unoccupied neighbour. The other endpoint is reserved, so a path
 * can only enter it as its final move. Branching is reduced with:
 *   - MRV: extend the color with the fewest legal moves first
 *   - flood-fill pruning: no unoccupied cell may become unreachable
 *   - target pruning: every unfinished color must still be able to reach its end
 */

function solveNumberlink(grid, options = {}) {
  const H = grid.length;
  const W = grid[0].length;
  const N = H * W;
  const maxNodes = options.maxNodes ?? 5_000_000;
  const maxMs = options.maxMs ?? 10_000;

  const id = (r, c) => r * W + c;
  const nbrs = new Array(N);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const out = [];
      if (r > 0) out.push(id(r - 1, c));
      if (r + 1 < H) out.push(id(r + 1, c));
      if (c > 0) out.push(id(r, c - 1));
      if (c + 1 < W) out.push(id(r, c + 1));
      nbrs[id(r, c)] = out;
    }
  }

  // Collect endpoints. Color ids in the grid may be sparse; remap them.
  const endpointsByColor = new Map();
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const v = grid[r][c];
      if (v == null || v < 0) continue;
      if (!endpointsByColor.has(v)) endpointsByColor.set(v, []);
      endpointsByColor.get(v).push(id(r, c));
    }
  }

  const colorKeys = [];
  for (const [key, cells] of endpointsByColor) {
    if (cells.length !== 2) {
      return { ok: false, error: `颜色 ${key} 有 ${cells.length} 个端点（应为 2 个）` };
    }
    colorKeys.push(key);
  }
  if (colorKeys.length === 0) return { ok: false, error: '没有找到任何端点' };

  const K = colorKeys.length;
  const starts = new Int32Array(K);
  const ends = new Int32Array(K);
  for (let k = 0; k < K; k++) {
    const [a, b] = endpointsByColor.get(colorKeys[k]);
    starts[k] = a;
    ends[k] = b;
  }

  // Some puzzles are much easier when a particular color is grown from the
  // other endpoint. Callers can run a few orientations and keep the best one.
  const startMask = options.startMask ?? 0;
  for (let k = 0; k < K; k++) {
    if (startMask & (1 << k)) {
      const t = starts[k];
      starts[k] = ends[k];
      ends[k] = t;
    }
  }

  const owner = new Int16Array(N).fill(-1);
  for (let k = 0; k < K; k++) {
    owner[starts[k]] = k;
    owner[ends[k]] = k;
  }

  const head = new Int32Array(starts);
  const done = new Uint8Array(K);
  const pathCells = Array.from({ length: K }, (_, k) => [starts[k]]);
  const visitedStamp = new Int32Array(N).fill(-1);
  let stamp = 0;
  let nodes = 0;
  let solution = null;
  const startedAt = Date.now();

  function legalMoves(k) {
    const h = head[k];
    const end = ends[k];
    const moves = [];
    for (const n of nbrs[h]) {
      if (n === end) moves.push(n);
      else if (owner[n] === -1) moves.push(n);
    }
    return moves;
  }

  function reachableFrom(k, mark) {
    // Mark all free cells reachable from color k's head.
    const q = [head[k]];
    mark[head[k]] = stamp;
    for (let qi = 0; qi < q.length; qi++) {
      for (const v of nbrs[q[qi]]) {
        if (mark[v] !== stamp && owner[v] === -1) {
          mark[v] = stamp;
          q.push(v);
        }
      }
    }
  }

  function canReachEnd(k, mark) {
    // The target is occupied, so it is enough that one of its neighbours is
    // reachable from the head (or the head is already adjacent to it).
    const end = ends[k];
    if (nbrs[head[k]].includes(end)) return true;
    for (const v of nbrs[end]) {
      if (mark[v] === stamp) return true;
    }
    return false;
  }

  function prune() {
    // 1. Every unfinished color must have at least one move and still be able
    //    to reach its own target.
    for (let k = 0; k < K; k++) {
      if (done[k]) continue;
      const moves = legalMoves(k);
      if (moves.length === 0) return false;
      stamp++;
      const mark = visitedStamp;
      reachableFrom(k, mark);
      if (!canReachEnd(k, mark)) return false;
    }

    // 2. Every free cell must be reachable from at least one active head.
    stamp++;
    const mark = visitedStamp;
    const q = [];
    for (let k = 0; k < K; k++) {
      if (done[k]) continue;
      if (mark[head[k]] !== stamp) {
        mark[head[k]] = stamp;
        q.push(head[k]);
      }
    }
    for (let qi = 0; qi < q.length; qi++) {
      for (const v of nbrs[q[qi]]) {
        if (mark[v] !== stamp && owner[v] === -1) {
          mark[v] = stamp;
          q.push(v);
        }
      }
    }
    for (let i = 0; i < N; i++) {
      if (owner[i] === -1 && mark[i] !== stamp) return false;
    }
    return true;
  }

  function search() {
    nodes++;
    if (nodes > maxNodes) throw new Error('搜索节点超过上限');
    if ((nodes & 1023) === 0 && Date.now() - startedAt > maxMs) {
      throw new Error('搜索超时');
    }

    let bestK = -1;
    let bestMoves = null;
    for (let k = 0; k < K; k++) {
      if (done[k]) continue;
      const moves = legalMoves(k);
      if (moves.length === 0) return false;
      if (bestMoves === null || moves.length < bestMoves.length) {
        bestK = k;
        bestMoves = moves;
      }
    }

    if (bestK === -1) {
      for (let i = 0; i < N; i++) if (owner[i] === -1) return false;
      solution = pathCells.map(p => p.map(cell => [Math.floor(cell / W), cell % W]));
      return true;
    }

    // Try ordinary moves first, the closing move last. Delaying the close often
    // lets a path cover cells that would otherwise be stranded.
    const k = bestK;
    const finish = bestMoves.includes(ends[k]);
    const ordinary = bestMoves.filter(n => n !== ends[k]);
    const ordered = finish ? [...ordinary, ends[k]] : ordinary;

    for (const n of ordered) {
      const oldHead = head[k];
      if (n === ends[k]) {
        done[k] = 1;
        head[k] = n;
        pathCells[k].push(n);
        if (prune() && search()) return true;
        pathCells[k].pop();
        head[k] = oldHead;
        done[k] = 0;
      } else {
        owner[n] = k;
        head[k] = n;
        pathCells[k].push(n);
        if (prune() && search()) return true;
        pathCells[k].pop();
        head[k] = oldHead;
        owner[n] = -1;
      }
    }
    return false;
  }

  try {
    const ok = search();
    if (!ok) return { ok: false, error: '无解（或搜索耗尽）', nodes, ms: Date.now() - startedAt };

    // Defensive check: the search should already guarantee this, but verifying
    // the emitted paths catches accidental regressions immediately.
    const covered = new Uint8Array(N);
    for (let k = 0; k < K; k++) {
      const p = solution[k];
      const start = starts[k];
      const end = ends[k];
      if (p[0][0] * W + p[0][1] !== start || p[p.length - 1][0] * W + p[p.length - 1][1] !== end) {
        return { ok: false, error: '内部校验失败：路径端点不匹配', nodes, ms: Date.now() - startedAt };
      }
      for (let i = 0; i < p.length; i++) {
        const cell = p[i][0] * W + p[i][1];
        if (covered[cell]) {
          return { ok: false, error: '内部校验失败：格子重复', nodes, ms: Date.now() - startedAt };
        }
        covered[cell] = 1;
        if (i > 0) {
          const prev = p[i - 1][0] * W + p[i - 1][1];
          if (!nbrs[prev].includes(cell)) {
            return { ok: false, error: '内部校验失败：路径不连续', nodes, ms: Date.now() - startedAt };
          }
        }
      }
    }
    for (let i = 0; i < N; i++) {
      if (!covered[i]) {
        return { ok: false, error: '内部校验失败：有格子未覆盖', nodes, ms: Date.now() - startedAt };
      }
    }

    return {
      ok: true,
      paths: solution,
      colorKeys,
      nodes,
      ms: Date.now() - startedAt,
      cells: N,
    };
  } catch (err) {
    return { ok: false, error: err.message, nodes, ms: Date.now() - startedAt };
  }
}

function pathScore(result) {
  const lens = result.paths.map((p) => p.length);
  const maxLen = Math.max(...lens);
  const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
  const variance = lens.reduce((a, b) => a + (b - avg) * (b - avg), 0) / lens.length;
  return maxLen * 10000 + variance;
}

/**
 * Try several endpoint orientations and keep the most balanced solution.
 * This is cheap on normal 7x7 boards (usually < 50 ms total) and avoids
 * answers where one color snakes through 80% of the board while others are
 * one-cell links.
 */
function solveBalanced(grid, options = {}) {
  const first = solveNumberlink(grid, { ...options, startMask: 0 });
  if (!first.ok) return first;
  const K = first.colorKeys.length;
  if (K > 6) return first;

  const masks = [];
  for (let m = 0; m < 1 << K; m++) masks.push(m);
  const totalBudget = options.maxMs ?? 10000;
  const perRun = Math.max(300, Math.floor(totalBudget / masks.length));

  let best = first;
  let bestScore = pathScore(first);
  let totalMs = first.ms;
  let totalNodes = first.nodes;

  for (let i = 1; i < masks.length; i++) {
    const r = solveNumberlink(grid, { ...options, maxMs: perRun, startMask: masks[i] });
    if (!r.ok) continue;
    totalMs += r.ms;
    totalNodes += r.nodes;
    const score = pathScore(r);
    if (score < bestScore) {
      best = r;
      bestScore = score;
    }
  }

  return {
    ...best,
    nodes: totalNodes,
    ms: totalMs,
    orientations: masks.length,
  };
}

module.exports = { solveNumberlink, solveBalanced };
