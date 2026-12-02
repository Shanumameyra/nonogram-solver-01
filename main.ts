// Nonogram solver — entry for make.fun nonogram-solver-01-run-20261202.
// Reads /input/<id>/puzzle.txt for every instance and writes
// /output/<id>/solution.txt ('#' filled, '.' empty, one line a row).
// Method: exact line solving by placement DP, propagated to a fixed point,
// then full probing (every unknown cell tried both ways), then depth-first
// search branching on the most constrained line. Work is budgeted by
// counting line solves, never by the wall clock, so two runs agree byte
// for byte. Offline, deterministic, Node built-ins only.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- parsing

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (s) => {
    const t = s.trim();
    return t === '0' || t === '' ? [] : t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < h; y++) rows.push(clue(lines[1 + y] ?? '0'));
  for (let x = 0; x < w; x++) cols.push(clue(lines[1 + h + x] ?? '0'));
  return { w, h, rows, cols };
}

// ------------------------------------------------------------- line solver
// solveLine(line, clue, out): every placement of the blocks consistent with
// the known cells is weighed; cells filled in all of them become FILLED,
// cells empty in all of them become EMPTY, the rest stay UNKNOWN.
// Returns false when no placement fits (contradiction).

// Reusable scratch for solveLine: it is called hundreds of thousands of
// times and must not allocate per call. Single-threaded, never re-entered.
const SCR = {
  L: 0,
  k: 0,
  emptyPref: new Int32Array(0),
  filledPref: new Int32Array(0),
  fwd: new Uint8Array(0),
  bwd: new Uint8Array(0),
  canEmpty: new Uint8Array(0),
  fillCount: new Int32Array(0),
};
function scratch(L, k) {
  if (SCR.L < L || SCR.k < k) {
    const nL = Math.max(L, SCR.L);
    const nk = Math.max(k, SCR.k);
    SCR.L = nL;
    SCR.k = nk;
    SCR.emptyPref = new Int32Array(nL + 1);
    SCR.filledPref = new Int32Array(nL + 1);
    SCR.fwd = new Uint8Array((nk + 1) * (nL + 1));
    SCR.bwd = new Uint8Array((nk + 1) * (nL + 2));
    SCR.canEmpty = new Uint8Array(nL);
    SCR.fillCount = new Int32Array(nL + 1);
  }
  return SCR;
}

function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const S = scratch(L, k);
  const emptyPref = S.emptyPref;
  const filledPref = S.filledPref;
  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;

  // fwd[j*(L+1)+i]: blocks 0..j-1 fit inside [0, i).
  const W = L + 1;
  const fwd = S.fwd;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    fwd[base] = 0; // blocks cannot fit in an empty prefix (scratch reuse)
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      // Cell i-1 left empty: blocks 0..j-1 fit in [0, i-1).
      if (line[i - 1] !== FILLED && fwd[base + i - 1]) ok = 1;
      // Block j-1 ends at i: occupies [i-len, i).
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] ? 1 : 0;
        else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1]) ok = 1;
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * W + L]) return false;

  // bwd[j*(L+2)+i]: blocks j..k-1 fit inside [i, L).
  const W2 = L + 2;
  const bwd = S.bwd;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    bwd[base + L] = 0; // blocks cannot fit in an empty suffix (scratch reuse)
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      // Cell i left empty: blocks j..k-1 fit in [i+1, L).
      if (line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      // Block j starts at i: occupies [i, i+len).
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] ? 1 : 0;
        else if (e < L && line[e] !== FILLED && bwd[next + e + 1]) ok = 1;
      }
      bwd[base + i] = ok;
    }
  }

  // A cell can be empty when some split of the blocks leaves it uncovered;
  // it can be filled when some block placement covers it.
  const canEmpty = S.canEmpty;
  canEmpty.fill(0, 0, L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] && bwd[j * W2 + c + 1]) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  const fillCount = S.fillCount;
  fillCount.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left =
        j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right =
        j === k - 1
          ? bwd[k * W2 + e] === 1
          : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillCount[s]++;
      fillCount[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillCount[c];
    const canFill = run > 0;
    const canBeEmpty = canEmpty[c] === 1;
    if (line[c] === FILLED) {
      out[c] = FILLED;
      continue;
    }
    if (!canFill && !canBeEmpty) return false;
    out[c] = canFill && canBeEmpty ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

// ------------------------------------------------------------ propagation
// Line-solve every dirty row/column until nothing moves. Returns
// 'solved' | 'stuck' | 'contradiction'; work counts the line solves spent
// and stops the pass at the budget (status 'stuck').

function propagate(p, grid, budget, state, fresh) {
  const { w, h, rows, cols } = p;
  const rowDirty = state.rowDirty;
  const colDirty = state.colDirty;
  if (fresh) {
    rowDirty.fill(1);
    colDirty.fill(1);
  }
  const rowBuf = state.rowBuf;
  const rowOut = state.rowOut;
  const colBuf = state.colBuf;
  const colOut = state.colOut;
  let work = 0;
  for (;;) {
    let moved = false;
    for (let y = 0; y < h; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < w; x++) {
        rowBuf[x] = grid[y * w + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < w; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * w + x] = rowOut[x];
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < w; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < h; y++) {
        colBuf[y] = grid[y * w + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < h; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * w + x] = colOut[y];
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  }
  return { status: verify(p, grid) ? 'solved' : 'contradiction', work };
}

function newState(p) {
  return {
    rowDirty: new Uint8Array(p.h).fill(1),
    colDirty: new Uint8Array(p.w).fill(1),
    rowBuf: new Int8Array(p.w),
    rowOut: new Int8Array(p.w),
    colBuf: new Int8Array(p.h),
    colOut: new Int8Array(p.h),
  };
}

function verify(p, grid) {
  const { w, h, rows, cols } = p;
  for (let y = 0; y < h; y++) {
    if (!sameClue(grid, y * w, w, 1, rows[y])) return false;
  }
  for (let x = 0; x < w; x++) {
    if (!sameClue(grid, x, h, w, cols[x])) return false;
  }
  return true;
}

function sameClue(grid, start, n, step, clue) {
  let run = 0;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (grid[start + i * step] === FILLED) run++;
    else if (run > 0) {
      if (j >= clue.length || clue[j] !== run) return false;
      j++;
      run = 0;
    }
  }
  if (run > 0) {
    if (j >= clue.length || clue[j] !== run) return false;
    j++;
  }
  return j === clue.length;
}

// ------------------------------------------------------- most-constrained line
// The row or column with the fewest unknown cells (> 0), with its unknown
// cell indices. Branching and probing focus here: it is where the puzzle
// is closest to decided.

function mostConstrainedLine(p, grid) {
  const { w, h } = p;
  let best = null;
  let bestCount = Infinity;
  for (let y = 0; y < h; y++) {
    let n = 0;
    let cells = null;
    for (let x = 0; x < w; x++) {
      if (grid[y * w + x] === UNKNOWN) {
        n++;
        (cells ??= []).push(y * w + x);
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = { isRow: true, index: y, cells };
    }
  }
  for (let x = 0; x < w; x++) {
    let n = 0;
    let cells = null;
    for (let y = 0; y < h; y++) {
      if (grid[y * w + x] === UNKNOWN) {
        n++;
        (cells ??= []).push(y * w + x);
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = { isRow: false, index: x, cells };
    }
  }
  return best;
}

// ---------------------------------------------------------------- probing
// Full probing: try every unknown cell both ways with propagation on a
// copy. A value that contradicts forces the other; cells both trials
// agree on are kept. Repeats until a full pass moves nothing. This is
// the pruning that makes the search tractable: a wrong branch dies here
// instead of deep in the tree. Runs at every search node.

function probeFull(p, grid, budget, st) {
  let work = 0;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      let contradicted = 0;
      let forced = 0;
      let firstTrial = null;
      let secondTrial = null;
      for (const value of [FILLED, EMPTY]) {
        const trial = grid.slice();
        trial[cell] = value;
        st.rowDirty.fill(0);
        st.colDirty.fill(0);
        st.rowDirty[(cell / p.w) | 0] = 1;
        st.colDirty[cell % p.w] = 1;
        const tr = propagate(p, trial, budget - work, st, false);
        work += tr.work;
        if (work > budget) return { status: 'stuck', work };
        if (tr.status === 'solved') {
          grid.set(trial);
          return { status: 'solved', work };
        }
        if (tr.status === 'contradiction') {
          contradicted++;
          forced = value === FILLED ? EMPTY : FILLED;
        } else if (firstTrial === null) {
          firstTrial = trial;
        } else {
          secondTrial = trial;
        }
      }
      if (contradicted === 2) return { status: 'contradiction', work };
      if (contradicted === 1) {
        grid[cell] = forced;
        st.rowDirty.fill(0);
        st.colDirty.fill(0);
        st.rowDirty[(cell / p.w) | 0] = 1;
        st.colDirty[cell % p.w] = 1;
        const rr = propagate(p, grid, budget - work, st, false);
        work += rr.work;
        if (rr.status !== 'stuck') return { status: rr.status, work };
        moved = true;
      } else if (firstTrial && secondTrial) {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && firstTrial[i] !== UNKNOWN && firstTrial[i] === secondTrial[i]) {
            grid[i] = firstTrial[i];
            changed = true;
          }
        }
        if (changed) {
          const rr = propagate(p, grid, budget - work, st, true);
          work += rr.work;
          if (rr.status !== 'stuck') return { status: rr.status, work };
          moved = true;
        }
      }
    }
  }
  return { status: 'stuck', work };
}

// ------------------------------------------------- branch choice + ordering
// Branch on the first unknown cell of the most constrained line, trying
// first the value most placements of that line give it (counted by a
// placement-counting DP, capped so the counts stay finite).

function branchChoice(p, grid) {
  const line = mostConstrainedLine(p, grid);
  if (!line) return null;
  const cell = line.cells[0];
  const { w } = p;
  const clue = line.isRow ? p.rows[line.index] : p.cols[line.index];
  const L = line.isRow ? w : p.h;
  const arr = new Int8Array(L);
  for (let i = 0; i < L; i++) {
    arr[i] = line.isRow ? grid[line.index * w + i] : grid[i * w + line.index];
  }
  const pos = line.isRow ? cell % w : (cell / w) | 0;
  return { cell, fillFirst: lineFillRatio(arr, clue, pos) >= 0.5 };
}

function lineFillRatio(line, clue, pos) {
  const L = line.length;
  const k = clue.length;
  const CAP = 1e15;
  const emptyPref = new Int32Array(L + 1);
  const filledPref = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const W = L + 1;
  const fc = new Float64Array((k + 1) * W);
  for (let i = 0; i <= L; i++) fc[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v = fc[j * W + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += fc[s];
        else if (s >= 1 && line[s - 1] !== FILLED) v += fc[(j - 1) * W + s - 1];
      }
      fc[j * W + i] = Math.min(v, CAP);
    }
  }
  const total = fc[k * W + L];
  if (total <= 0) return 0.5;
  const W2 = L + 2;
  const bc = new Float64Array((k + 1) * W2);
  for (let i = 0; i <= L; i++) bc[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let v = 0;
      if (line[i] !== FILLED) v = bc[j * W2 + i + 1];
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) v += bc[k * W2 + e];
        else if (e < L && line[e] !== FILLED) v += bc[(j + 1) * W2 + e + 1];
      }
      bc[j * W2 + i] = Math.min(v, CAP);
    }
  }
  let filledWays = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (pos < s || pos >= s + len) continue;
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fc[s] : s >= 1 && line[s - 1] !== FILLED ? fc[j * W + s - 1] : 0;
      if (left <= 0) continue;
      const e = s + len;
      const right =
        j === k - 1 ? bc[k * W2 + e] : e < L && line[e] !== FILLED ? bc[(j + 1) * W2 + e + 1] : 0;
      if (right <= 0) continue;
      filledWays = Math.min(filledWays + left * right, CAP);
    }
  }
  return filledWays / total;
}

// ------------------------------------------- placement branching (hard lines)
// Enumerate the placements (block start positions) of one line that fit its
// known cells, stopping after `cap` of them. Returns null when there are
// more than cap (the line is too loose to branch on whole).

function linePlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const starts = new Int32Array(k);
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(Array.from(starts));
      return;
    }
    const len = clue[j];
    let rest = 0;
    for (let t = j; t < k; t++) rest += clue[t] + 1;
    const lastStart = L - rest;
    for (let s = pos; s <= lastStart; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break; // that FILLED cell blocks every later start too
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (j < k - 1 && line[s + len] === FILLED) continue;
      starts[j] = s;
      rec(j + 1, s + len + 1);
      if (out.length >= cap) return;
    }
  };
  rec(0, 0);
  return out.length >= cap ? null : out;
}

// Pick the line to branch on whole: smallest slack (free cells to spread),
// tie-broken by fewest unknowns. Slack bounds the placement count.

function pickBranchLine(p, grid) {
  const { w, h } = p;
  let best = null;
  let bestSlack = Infinity;
  let bestUnknown = Infinity;
  const consider = (isRow, index, len, clue, get) => {
    let unknown = 0;
    for (let i = 0; i < len; i++) if (get(i) === UNKNOWN) unknown++;
    if (unknown === 0) return;
    let sum = 0;
    for (const b of clue) sum += b;
    const slack = len - sum - (clue.length - 1);
    if (slack < bestSlack || (slack === bestSlack && unknown < bestUnknown)) {
      bestSlack = slack;
      bestUnknown = unknown;
      best = { isRow, index, slack, unknown };
    }
  };
  for (let y = 0; y < h; y++) {
    consider(true, y, w, p.rows[y], (x) => grid[y * w + x]);
  }
  for (let x = 0; x < w; x++) {
    consider(false, x, h, p.cols[x], (y) => grid[y * w + x]);
  }
  return best;
}

function lineCells(p, grid, spec) {
  const { w } = p;
  const L = spec.isRow ? w : p.h;
  const clue = spec.isRow ? p.rows[spec.index] : p.cols[spec.index];
  const arr = new Int8Array(L);
  for (let i = 0; i < L; i++) {
    arr[i] = spec.isRow ? grid[spec.index * w + i] : grid[i * w + spec.index];
  }
  return { arr, clue, L };
}

function applyPlacement(grid, p, spec, starts, clue) {
  const { w } = p;
  const L = spec.isRow ? w : p.h;
  const filled = new Uint8Array(L);
  for (let j = 0; j < clue.length; j++) {
    for (let i = starts[j]; i < starts[j] + clue[j]; i++) filled[i] = 1;
  }
  for (let i = 0; i < L; i++) {
    const v = filled[i] ? FILLED : EMPTY;
    if (spec.isRow) grid[spec.index * w + i] = v;
    else grid[i * w + spec.index] = v;
  }
}

// ------------------------------------------------------------------ search
// Depth-first search: propagate, probe the most constrained line, then
// branch on its first unknown cell, most-likely value first. The work
// budget (line solves) is the only cutoff, so the run is fully
// deterministic. Returns the solved grid or null.

function solvePuzzle(p, budget) {
  const grid = new Int8Array(p.w * p.h);
  const st = newState(p);
  let spent = 0;
  let exhausted = false;

  const settle = (g) => {
    const r = propagate(p, g, budget - spent, st, true);
    spent += r.work;
    if (spent > budget) exhausted = true;
    if (r.status !== 'stuck') return r.status;
    const pr = probeFull(p, g, budget - spent, st);
    spent += pr.work;
    if (spent > budget) exhausted = true;
    return pr.status;
  };

  const visit = (g) => {
    if (exhausted) return null;
    const status = settle(g);
    if (exhausted) return null;
    if (status === 'contradiction') return null;
    if (status === 'solved') return g;
    // Branch on a whole line when it has few placements: each placement
    // settles the line at once and prunes far harder than one cell.
    const spec = pickBranchLine(p, g);
    if (spec) {
      const { arr, clue } = lineCells(p, g, spec);
      const placements = linePlacements(arr, clue, 48);
      if (placements && placements.length > 1) {
        for (const starts of placements) {
          const next = g.slice();
          applyPlacement(next, p, spec, starts, clue);
          const found = visit(next);
          if (found) return found;
          if (exhausted) return null;
        }
        return null;
      }
    }
    const choice = branchChoice(p, g);
    if (!choice) return null;
    const order = choice.fillFirst ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const v of order) {
      const next = g.slice();
      next[choice.cell] = v;
      const found = visit(next);
      if (found) return found;
      if (exhausted) return null;
    }
    return null;
  };

  const solved = visit(grid);
  return { grid: solved, work: spent, exhausted };
}

// -------------------------------------------------------------------- main
// One wall budget is shared by the whole set; the split is by work, sized
// per puzzle (bigger grids get more), never by the clock.

function solveAll() {
  const ids = readdirSync(INPUT).sort();
  const puzzles = ids.map((id) => ({
    id,
    p: parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8')),
  }));
  // Work shares by tier, not by cells: the mid tier's probing costs far
  // more than its size suggests (i005 needs ~78k work), while the small
  // tier needs under 1k. The large tier gets the rest; a harder final set
  // still fits the wall because every share is work, never clock.
  const shareOf = (q) => {
    const side = Math.max(q.p.w, q.p.h);
    if (side <= 30) return 5000;
    if (side <= 50) return 110000;
    return 120000;
  };
  for (const q of puzzles) {
    const share = shareOf(q);
    const { grid, work, exhausted } = solvePuzzle(q.p, share);
    const out = grid ?? new Int8Array(q.p.w * q.p.h).fill(EMPTY);
    const lines = [];
    for (let y = 0; y < q.p.h; y++) {
      let row = '';
      for (let x = 0; x < q.p.w; x++) row += out[y * q.p.w + x] === FILLED ? '#' : '.';
      lines.push(row);
    }
    mkdirSync(join(OUTPUT, q.id), { recursive: true });
    writeFileSync(join(OUTPUT, q.id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

solveAll();
