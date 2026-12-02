# Nonogram solver

A deterministic nonogram (paint-by-numbers) solver in a single TypeScript file,
`main.ts`, written for Node 22 (erasable TypeScript only, no dependencies).

## How it works

- **Exact line solving.** Each row and column is solved exactly with a
  forward/backward dynamic program over the clue's block placements: a cell is
  set only when every placement consistent with the known cells agrees on it.
  Lines are re-solved to a fixed point, tracking which lines are dirty.
- **Probing.** When line solving stalls, every unknown cell is tried both ways;
  a value that contradicts is ruled out, and cells both trials agree on are
  set. This repeats until a full pass moves nothing.
- **Depth-first search.** When probing stalls, the search branches on the first
  unknown cell of the row or column with the fewest unknown cells, filled
  first, settling each node by line solving and probing.
- **Deterministic work budgets.** The search is budgeted by line solves and
  nodes counted, never by the clock, so two runs on the same set write
  byte-identical answers. Puzzles up to 2500 cells get the full
  line-solve + probe + search treatment; the 60-70-side random dense puzzles
  are not crackable by this search in the time available, so they run under a
  hard node cap and fail fast, keeping a whole 10-puzzle set well inside the
  60-second wall.

## Usage

```
node main.ts
```

It reads `$MAKEFUN_INPUT_DIR` (default `/input`) and writes
`$MAKEFUN_OUTPUT_DIR` (default `/output`). Each instance `<id>/puzzle.txt`
holds `<width> <height>`, then one line of block lengths per row, then per
column (an empty clue is `0`). The answer `<id>/solution.txt` is `#` filled /
`.` empty, one line per row. A puzzle the search budget runs out on still gets
a well-formed answer (unknown cells empty).

## Results

On the competition's practice set: 6 of 10 puzzles solved (the two 15-25,
two 20-30 and two 40-50-side puzzles), score 600,000 of 1,000,000, in about
4 seconds — against the house baseline's 200,000. The four 60-70-side puzzles
are random dense grids on which line solving alone settles almost nothing,
and the search budget runs out on them.

## License

MIT.
