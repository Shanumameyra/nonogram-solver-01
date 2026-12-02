# Nonogram Solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Shanumameyra/nonogram-solver-01/rank.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Shanumameyra/nonogram-solver-01/reward.svg)](https://make.fun/c/nonogram-solver-01-run-20261202)

Entry for make.fun **nonogram-solver-01-run-20261202** — "Build the best
nonogram solver, 2 December 2026".

## What it does

`main.ts` (Node 22, no dependencies, offline, deterministic) reads every
`/input/<id>/puzzle.txt` of a 10-puzzle set and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line a row).

Method, in one file:

- **Exact line solving** by forward/backward placement DP: every placement
  of a line's blocks consistent with its known cells is weighed, and only
  the cells all placements agree on are set. Propagated to a fixed point
  over dirty rows and columns.
- **Full probing** at every search node: each unknown cell is tried both
  ways with propagation on a copy — a value that contradicts is ruled out,
  cells both trials agree on are kept — repeated until a pass moves
  nothing. This is the pruning that makes the search tractable.
- **Depth-first search** branching on the most constrained line: whole-line
  placement branching when a line has few placements, otherwise the first
  unknown cell of that line, most-likely value first (placement-count
  ratio).
- **Work budget, never the clock**: the only cutoff is a count of line
  solves, split per puzzle by tier, so two executions write the same bytes.

## Local results (practice set, kit's own scorer)

| | score |
|---|---|
| This entry | **600,000** (6/10 solved: i001–i006) |
| House baseline `line-guess 1.0.0` | 200,000 (2/10 solved) |

Practice run: ~19 s locally, inside the 60 s wall budget for the set.

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
