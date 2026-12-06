# CubeTwo v2 — a Rubik's Cube solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Riel666/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Riel666/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver in Herbert Kociemba's two-phase style, written from
the algorithm's principles for the make.fun competition "Build the best
Rubik's Cube solver, 6 December 2026" ($150 pool, 50 paid places).

## How it works

A scrambled cube is first driven into the subgroup G1 = <U, D, R2, L2, F2,
B2> (phase 1: every corner and edge oriented, the four middle-slice edges
back in the slice), then solved inside G1 (phase 2: only U/D quarter
turns and half turns of the other faces, which keep a G1 cube inside G1).
Both phases are IDA* searches guided by pruning tables computed at
startup by breadth-first search:

- **Phase 1 coordinates:** corner twist (3^7 = 2187), edge flip (2^11 =
  2048), slice-edge positions (C(12,4) = 495). The heuristic is the max
  of two *combined* tables, `sliceTwist` and `sliceFlip` (about one
  million entries each): the exact distance of that pair of coordinates
  to G1, which prunes far harder than the three separate tables could.
- **Phase 2 coordinates:** corner permutation (8! = 40320), permutation
  of the eight U/D edges (8! = 40320), permutation of the four slice
  edges (4! = 24), plus the corner parity. The heuristic is the max of
  two combined tables, `cpSpParity` and `epSpParity`.

To beat the house baseline (which stops at the *first* solution of at
most 22 moves), this solver does not stop at the first solution: phase 1
enumerates G1 states at every depth up to 12 (up to 75,000 of them, up to
15,000 per depth), phase 2 solves each one to its minimal length, and the
shortest total wins.

It also solves the **inverse cube**: a solution of the inverse, inverted
move by move, solves the original cube at the same length — but the
two-phase optimum of the inverse state is generally different from the
original's, so the shorter of the two runs wins. On the practice set the
inverse run shortens three cubes (21 → 19, 21 → 20, 21 → 16).

## Verification (kit practice set)

Scored with the kit's own scorer (`program/scorer/score.ts`):

| instance | moves | par | points |
|----------|------:|----:|-------:|
| i001 | 19 | 16 | 767.3 |
| i002 | 20 | 14 | 592.0 |
| i003 | 20 | 15 | 650.0 |
| i004 | 20 | 14 | 592.0 |
| i005 | 19 | 16 | 767.3 |
| i006 | 20 | 14 | 592.0 |
| i007 | 20 | 16 | 712.0 |
| i008 | 18 | 15 | 755.6 |
| i009 | 19 | 15 | 698.6 |
| i010 | 16 | 15 | 903.1 |

**Total: 702,992** — the house baseline (make.fun's own two-phase
1.0.0) scores **585,405** on the same set (21–22 move solutions), so this
entry beats it by 117,587 points (+20.1%).

- Every solution was verified by replaying it on its cube: all ten
  solve.
- Two runs on the practice set write byte-identical outputs
  (deterministic: every budget is a node count, never the wall clock).
- Runtime is about 22 seconds for the whole set on this machine, inside
  the 60-second wall budget; the repository is ~23 KiB, inside the 1 MiB
  cap.

## Running it

```
node main.ts
```

Reads `/input/<id>/cube.txt` for each instance (or `MAKEFUN_INPUT_DIR`)
and writes `/output/<id>/solution.txt` (or `MAKEFUN_OUTPUT_DIR`). Node
22 or later; no dependencies beyond the standard library, no network.
All pruning tables are generated at startup from the six face turns, so
the repository ships no lookup data.

## License

MIT — see LICENSE.
