// Nonogram solver: exact line solving (forward/backward DP) to a fixed point,
// single-cell probing, and deterministic depth-first search. Pure and
// deterministic: work is budgeted by line solves and search nodes counted,
// never by the clock, so two runs write identical bytes.
//
// Strategy by size: puzzles up to 2500 cells get line solving + full probing
// at every search node (that cracks the small and mid sizes); the 60-70-side
// random dense puzzles are not crackable by this search in the time available,
// so they get line solving + plain cell branching under a hard node cap and
// fail fast, keeping the whole 10-puzzle set well inside the 60 s wall.
//
// Usage: node main.ts, reading $MAKEFUN_INPUT_DIR (default /input) and writing
// $MAKEFUN_OUTPUT_DIR (default /output). Each instance <id>/puzzle.txt is
// "<width> <height>", then one line of block lengths per row, then per column
// (an empty clue is "0"). The answer <id>/solution.txt is '#' filled / '.'
// empty, one line per row.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Solver state for one puzzle: reusable scratch buffers, so the hot line
// solver allocates nothing per call.
// ---------------------------------------------------------------------------
function makeSolver(puzzle) {
  const { width: W, height: H, rows, cols } = puzzle;
  const maxLen = Math.max(W, H);
  let maxBlocks = 0;
  for (const c of [...rows, ...cols]) if (c.length > maxBlocks) maxBlocks = c.length;
  const stride = maxLen + 1;
  return {
    W, H, rows, cols,
    emptyBefore: new Int32Array(maxLen + 1),
    filledBefore: new Int32Array(maxLen + 1),
    fwd: new Uint8Array((maxBlocks + 1) * stride),
    bwd: new Uint8Array((maxBlocks + 1) * stride),
    canEmpty: new Uint8Array(maxLen),
    canFill: new Uint8Array(maxLen),
    rowBuf: new Int8Array(W),
    rowOut: new Int8Array(W),
    colBuf: new Int8Array(H),
    colOut: new Int8Array(H),
    rowDirty: new Uint8Array(H),
    colDirty: new Uint8Array(W),
    work: 0,
    nodes: 0,
    budget: 0,
    maxNodes: 0,
  };
}

// One line solved exactly: every placement of the clue's blocks that fits the
// known cells is weighed; a cell is set only when all placements agree.
// Returns false on contradiction. `out` receives the solved line.
function solveLine(S, line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const { emptyBefore, filledBefore, fwd, bwd, canEmpty, canFill } = S;
  // The scratch tables are reused across calls: zero them first, because the
  // recurrences read entries they never write (e.g. bwd[j][L] for j < k,
  // which must be 0: no blocks fit in an empty suffix).
  fwd.fill(0);
  bwd.fill(0);
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const stride = L + 1;

  // fwd[j * stride + i]: blocks 0..j-1 fit inside [0, i).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * stride;
    const prev = (j - 1) * stride;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * stride + L] !== 1) return false;

  // bwd[j * stride + i]: blocks j..k-1 fit inside [i, L).
  for (let i = 0; i <= L; i++) bwd[k * stride + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * stride;
    const next = (j + 1) * stride;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * stride + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    canFill[c] = 0;
    if (line[c] === FILLED) {
      canFill[c] = 1;
      continue;
    }
    for (let j = 0; j <= k; j++) {
      if (fwd[j * stride + c] === 1 && bwd[j * stride + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0
        ? fwd[s] === 1
        : s >= 1 && line[s - 1] !== FILLED && fwd[j * stride + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1
        ? bwd[k * stride + e] === 1
        : e < L && line[e] !== FILLED && bwd[(j + 1) * stride + e + 1] === 1;
      if (!right) continue;
      for (let c = s; c < e; c++) canFill[c] = 1;
    }
  }
  for (let c = 0; c < L; c++) {
    const f = canFill[c] === 1;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Whole-grid line solving to a fixed point, `grid` changed in place. Only
// lines marked dirty in `rowDirty`/`colDirty` are (re)solved.
// Returns 'solved' | 'stuck' | 'contradiction'.
function lineSolve(S, grid, rowDirty, colDirty) {
  const { W, H, rows, cols, rowBuf, rowOut, colBuf, colOut } = S;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++S.work > S.budget) return 'stuck';
      if (!solveLine(S, rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++S.work > S.budget) return 'stuck';
      if (!solveLine(S, colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verifyGrid(S, grid) ? 'solved' : 'contradiction';
}

// Whether a full grid satisfies every clue.
function verifyGrid(S, grid) {
  const { W, H, rows, cols } = S;
  const clueOf = (cells) => {
    const out = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = new Int8Array(H);
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(clueOf(col), cols[x])) return false;
  }
  return true;
}

function resetDirty(S) {
  S.rowDirty.fill(1);
  S.colDirty.fill(1);
}

// Line solving on a copy with one cell set, starting from only the dirty
// crossing lines. Returns the copy's grid and status.
function trial(S, grid, cell, value) {
  const { W, H } = S;
  const g = grid.slice();
  g[cell] = value;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  rowDirty[(cell / W) | 0] = 1;
  colDirty[cell % W] = 1;
  const status = lineSolve(S, g, rowDirty, colDirty);
  return { grid: g, status };
}

// Probing: line solve, then try every unknown cell both ways. A value that
// contradicts is ruled out; cells both trials agree on are set. Repeats
// until a full pass moves nothing. Mutates `grid` in place.
function probe(S, grid) {
  resetDirty(S);
  let status = lineSolve(S, grid, S.rowDirty, S.colDirty);
  if (status !== 'stuck' || S.work > S.budget) return status;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (S.work > S.budget) return 'stuck';
      const a = trial(S, grid, cell, FILLED);
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      const b = trial(S, grid, cell, EMPTY);
      if (S.work > S.budget) return 'stuck';
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          resetDirty(S);
          const r = lineSolve(S, grid, S.rowDirty, S.colDirty);
          if (r !== 'stuck') return r;
        }
      }
      if (changed) moved = true;
    }
  }
  return 'stuck';
}

// The branch cell: the first unknown cell of the row or column with the
// fewest unknown cells left.
function branchCell(S, grid) {
  const { W, H } = S;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Depth-first search. Settles each node (line solving, plus probing for
// puzzles up to 2500 cells), branches on the most constrained line's first
// unknown cell, FILLED first. Returns the solved grid or null.
// ---------------------------------------------------------------------------
function solvePuzzle(puzzle) {
  const { width: W, height: H } = puzzle;
  const cells = W * H;
  const S = makeSolver(puzzle);
  const small = cells <= 2500;
  S.budget = small ? 300000 : 15000;
  S.maxNodes = small ? 50000 : 1500;

  const settle = (grid) => {
    if (!small) {
      resetDirty(S);
      return lineSolve(S, grid, S.rowDirty, S.colDirty);
    }
    return probe(S, grid);
  };

  const visit = (grid) => {
    if (S.work > S.budget || S.nodes > S.maxNodes) return null;
    S.nodes++;
    const status = settle(grid);
    if (S.work > S.budget || status === 'contradiction') return null;
    if (status === 'solved') return grid;
    const cell = branchCell(S, grid);
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const found = visit(g);
      if (found) return found;
      if (S.work > S.budget || S.nodes > S.maxNodes) return null;
    }
    return null;
  };

  return visit(new Int8Array(cells));
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (s) => {
    const t = (s ?? '').trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const out = [];
  for (let y = 0; y < H; y++) {
    let line = '';
    for (let x = 0; x < W; x++) line += grid[y * W + x] === FILLED ? '#' : '.';
    out.push(line);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const solved = solvePuzzle(puzzle);
  // A budget-exhausted puzzle still gets a well-formed answer (unknowns
  // empty); it scores 0 but counts as answered.
  const grid = solved ?? new Int8Array(puzzle.width * puzzle.height);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
