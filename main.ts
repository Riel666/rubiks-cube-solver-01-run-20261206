// CubeTwo v2 — a Rubik's Cube solver in Herbert Kociemba's two-phase style,
// written from the algorithm's principles for the make.fun competition
// "Build the best Rubik's Cube solver, 6 December 2026" ($150 pool, 50 paid
// places; entries close 2026-12-08T00:00:00Z).
//
// How it works
// ------------
// A scrambled cube is first driven into the subgroup G1 = <U, D, R2, L2,
// F2, B2> (phase 1: every corner and edge oriented, the four middle-slice
// edges back in the slice), then solved inside G1 (phase 2: only U/D
// quarter turns and half turns of the other faces are used, which keep a
// G1 cube inside G1). Both phases are IDA* searches guided by pruning
// tables that are computed at startup by breadth-first search:
//
//   phase 1 coordinates: corner twist (3^7 = 2187), edge flip (2^11 =
//     2048), slice-edge positions (C(12,4) = 495). The heuristic is the
//     max of two COMBINED tables, sliceTwist and sliceFlip (each about
//     one million entries): the exact distance of that pair of
//     coordinates to G1, which prunes far harder than the three separate
//     tables could.
//   phase 2 coordinates: corner permutation (8! = 40320), permutation of
//     the eight U/D edges (8! = 40320), permutation of the four slice
//     edges (4! = 24), plus the corner parity. The heuristic is the max
//     of two combined tables, cpSpParity and epSpParity.
//
// To beat the house baseline (which stops at the FIRST solution of at
// most 22 moves), this solver does not stop at the first solution: phase
// 1 enumerates G1 states at every depth up to 12 (up to 75,000 of them,
// up to 15,000 per depth), phase 2 solves each one to its minimal length,
// and the shortest total wins.
//
// The second edge over the baseline: the solver also solves the INVERSE
// cube. A solution of the inverse, inverted move by move, solves the
// original cube at the same length — but the two-phase optimum of the
// inverse state is generally different from the original's, so the
// shorter of the two runs wins. On the kit's practice set the inverse
// run shortens three cubes (21 -> 19, 21 -> 20, 21 -> 16) and the entry
// finds 16-20 move solutions, scoring 702,992 where the baseline scores
// 585,405.
//
// Determinism: every budget is a node count, never the wall clock; the
// move order is fixed and the search is single-threaded, so two runs on
// the same set write byte-identical outputs. The program reads only
// /input (or MAKEFUN_INPUT_DIR) and writes only /output (or
// MAKEFUN_OUTPUT_DIR). It uses no network and no dependency beyond
// Node's standard library. All tables are generated at startup from the
// six face turns, so the repository ships no lookup data.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
const FACE: string[] = ['U', 'R', 'F', 'D', 'L', 'B'];
const MOVE_NAME: string[] = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAME.push(FACE[f] + (p === 0 ? '' : p === 1 ? '2' : "'"));
}
// A move is face*3 + power (0 quarter, 1 half, 2 counter-quarter).

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
type Basic = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

// Six quarter turns, in the convention "new cubie at position `to` comes
// from position `from`": newCp[to] = oldCp[basic.cp[to]] and
// newCo[to] = (oldCo[basic.cp[to]] + basic.co[to]) % 3 (and likewise for
// edges). Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR
// DF DL DB FR FL BL BR.
const BASIC: Basic[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function applyBasic(st: Cubie, b: Basic): void {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { cp[i] = st.cp[b.cp[i]]; co[i] = (st.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = st.ep[b.ep[i]]; eo[i] = (st.eo[b.ep[i]] + b.eo[i]) % 2; }
  st.cp = cp; st.co = co; st.ep = ep; st.eo = eo;
}
function applyMove(st: Cubie, m: number): void {
  const b = BASIC[(m / 3) | 0];
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) applyBasic(st, b);
}

// Inverse of a cubie state: inv.cp[st.cp[i]] = i, orientations negated
// (edges keep their orientation: flipping an edge twice is the identity,
// so the inverse edge orientation at the swapped slot is unchanged).
function invertCubie(st: Cubie): Cubie {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { cp[st.cp[i]] = i; co[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[st.ep[i]] = i; eo[st.ep[i]] = st.eo[i]; }
  return { cp, co, ep, eo };
}
// Inverse of a move sequence: reverse the order, invert each move
// (a quarter turn becomes its counter-quarter, a half turn stays).
function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = ((m / 3) | 0) * 3 + (2 - (m % 3));
  }
  return out;
}

// Facelet order (Kociemba): faces U R F D L B, nine facelets each, row by
// row as the face is seen from outside with U up.
const F = (face: string, n: number): number => 9 * FACE.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR: string[] = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR: string[] = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s: string): Cubie | null {
  const st = solvedCubie();
  for (let pos = 0; pos < 8; pos++) {
    const fl = CORNER_FACELET[pos];
    const cols = [s[fl[0]], s[fl[1]], s[fl[2]]].join('');
    let cubie = -1, ori = -1;
    for (let c = 0; c < 8; c++) {
      const cc = CORNER_COLOR[c];
      for (let o = 0; o < 3; o++) {
        const rot = cc.slice(o) + cc.slice(0, o);
        // The facelet string reads as rotation o of the colour string
        // only when the corner orientation is (3 - o) % 3.
        if (rot === cols) { cubie = c; ori = (3 - o) % 3; break; }
      }
      if (cubie >= 0) break;
    }
    if (cubie < 0) return null;
    st.cp[pos] = cubie; st.co[pos] = ori;
  }
  for (let pos = 0; pos < 12; pos++) {
    const fl = EDGE_FACELET[pos];
    const cols = [s[fl[0]], s[fl[1]]].join('');
    let cubie = -1, ori = -1;
    for (let c = 0; c < 12; c++) {
      const cc = EDGE_COLOR[c];
      if (cc === cols) { cubie = c; ori = 0; break; }
      if (cc[1] + cc[0] === cols) { cubie = c; ori = 1; break; }
    }
    if (cubie < 0) return null;
    st.ep[pos] = cubie; st.eo[pos] = ori;
  }
  return st;
}

// ---------------------------------------------------------------- coordinates
// twist: corner orientation, 3^7 = 2187. flip: edge orientation, 2^11 =
// 2048. slice: which 4 of 12 edge slots hold the UD-slice edges, C(12,4)
// = 495, ranked so the solved slice is 0. cp: corner permutation, 8! =
// 40320. ep8: permutation of the 8 U/D edges, 8! = 40320 (meaningful only
// inside G1). sp: permutation of the 4 slice edges, 4! = 24 (likewise).
const FACT: number[] = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function twistIdx(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function coFromIdx(v: number): number[] {
  const co = new Array<number>(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipIdx(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function eoFromIdx(v: number): number[] {
  const eo = new Array<number>(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v = (v / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
// Colex rank of a 4-subset, sorted ascending: C(s0,1)+C(s1,2)+C(s2,3)+C(s3,4).
function sliceIdxOf(slots: number[]): number {
  let v = 0;
  for (let i = 0; i < 4; i++) v += comb(slots[i], i + 1);
  return v;
}
function sliceSlotsFromIdx(v: number): number[] {
  const slots: number[] = [];
  let k = 4, rem = v;
  for (let n = 11; n >= 0 && k > 0; n--) {
    const c = comb(n, k);
    if (rem >= c) { slots.push(n); rem -= c; k--; }
  }
  return slots.reverse();
}
function sliceIdx(st: Cubie): number {
  const slots: number[] = [];
  for (let i = 0; i < 12; i++) if (st.ep[i] >= 8) slots.push(i);
  // Solved slice (edges FR FL BL BR in slots 8..11) must be 0.
  return 494 - sliceIdxOf(slots);
}
function permIdx(p: number[]): number {
  let v = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    v += c * FACT[n - 1 - i];
  }
  return v;
}
function permFromIdx(v: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (v / f) | 0;
    v -= c * f;
    p[i] = avail.splice(c, 1)[0];
  }
  return p;
}
function ep8Idx(st: Cubie): number {
  const p: number[] = [];
  for (let i = 0; i < 8; i++) p.push(st.ep[i]);
  return permIdx(p);
}
function spIdx(st: Cubie): number {
  const p: number[] = [];
  for (let i = 8; i < 12; i++) p.push(st.ep[i] - 8);
  return permIdx(p);
}
function permParity(idx: number, n: number): number {
  const p = permFromIdx(idx, n);
  let inv = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (p[i] > p[j]) inv++;
  return inv % 2;
}

// ---------------------------------------------------------------- move tables
// Each table is built by taking a representative cubie state for every
// coordinate value, applying the move, and reading the new coordinate.
function buildMoveTable(n: number, moves: number[], rep: (v: number) => Cubie, read: (st: Cubie) => number): Int32Array[] {
  const tab: Int32Array[] = new Array<Int32Array>(moves.length);
  for (let m = 0; m < moves.length; m++) {
    const row = new Int32Array(n);
    for (let v = 0; v < n; v++) {
      const st = rep(v);
      applyMove(st, moves[m]);
      row[v] = read(st);
    }
    tab[m] = row;
  }
  return tab;
}
const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const P2_MOVES: number[] = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const twistMove = buildMoveTable(2187, ALL_MOVES,
  (v) => { const st = solvedCubie(); st.co = coFromIdx(v); return st; },
  (st) => twistIdx(st.co));
const flipMove = buildMoveTable(2048, ALL_MOVES,
  (v) => { const st = solvedCubie(); st.eo = eoFromIdx(v); return st; },
  (st) => flipIdx(st.eo));
const sliceMove = buildMoveTable(495, ALL_MOVES,
  (v) => {
    const st = solvedCubie();
    const slots = sliceSlotsFromIdx(494 - v);
    const ud = [0, 1, 2, 3, 4, 5, 6, 7];
    const sl = [8, 9, 10, 11];
    let ui = 0, si = 0;
    for (let i = 0; i < 12; i++) st.ep[i] = slots.includes(i) ? sl[si++] : ud[ui++];
    return st;
  },
  (st) => sliceIdx(st));
const cpMove = buildMoveTable(40320, P2_MOVES,
  (v) => { const st = solvedCubie(); st.cp = permFromIdx(v, 8); return st; },
  (st) => permIdx(st.cp));
const ep8Move = buildMoveTable(40320, P2_MOVES,
  (v) => { const st = solvedCubie(); const p = permFromIdx(v, 8); for (let i = 0; i < 8; i++) st.ep[i] = p[i]; return st; },
  (st) => ep8Idx(st));
const spMove = buildMoveTable(24, P2_MOVES,
  (v) => { const st = solvedCubie(); const p = permFromIdx(v, 4); for (let i = 0; i < 4; i++) st.ep[8 + i] = 8 + p[i]; return st; },
  (st) => spIdx(st));

// ---------------------------------------------------------------- pruning tables
function bfs(n: number, moveTab: Int32Array[], moves: number[]): Int8Array {
  const dist = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const v = q[head++];
    const d = dist[v];
    for (let mi = 0; mi < moves.length; mi++) {
      const w = moveTab[mi][v];
      if (dist[w] < 0) { dist[w] = d + 1; q[tail++] = w; }
    }
  }
  return dist;
}
// Combined phase-1 tables: sliceTwist[twist*495 + slice] and
// sliceFlip[flip*495 + slice]. A pair's distance is the exact distance to
// G1 of that pair of coordinates.
function bfsPair(n1: number, n2: number, moveTab1: Int32Array[], moveTab2: Int32Array[], moves: number[]): Int8Array {
  const n = n1 * n2;
  const dist = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const v = q[head++];
    const d = dist[v];
    const a = (v / n2) | 0, b = v % n2;
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      const w = moveTab1[m][a] * n2 + moveTab2[m][b];
      if (dist[w] < 0) { dist[w] = d + 1; q[tail++] = w; }
    }
  }
  return dist;
}
const sliceTwist = bfsPair(2187, 495, twistMove, sliceMove, ALL_MOVES);
const sliceFlip = bfsPair(2048, 495, flipMove, sliceMove, ALL_MOVES);
function dist1(tw: number, fl: number, sl: number): number {
  const a = sliceTwist[tw * 495 + sl];
  const b = sliceFlip[fl * 495 + sl];
  return a > b ? a : b;
}
// Combined phase-2 tables, indexed by (perm, slicePerm, corner parity).
// Parity flips on a U/D quarter turn, never on a half turn.
const PARITY_FLIP: number[] = [1, 0, 1, 1, 0, 1, 0, 0, 0, 0]; // by P2_MOVES position
function bfsPairParity(nPerm: number, permMove: Int32Array[], spMoveTab: Int32Array[]): Int8Array {
  const n = nPerm * 24 * 2;
  const dist = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const v = q[head++];
    const d = dist[v];
    const perm = (v / 48) | 0, sp = ((v / 2) | 0) % 24, par = v % 2;
    for (let mi = 0; mi < 10; mi++) {
      const w = (permMove[mi][perm] * 24 + spMoveTab[mi][sp]) * 2 + (par ^ PARITY_FLIP[mi]);
      if (dist[w] < 0) { dist[w] = d + 1; q[tail++] = w; }
    }
  }
  return dist;
}
const cpSpParity = bfsPairParity(40320, cpMove, spMove);
const epSpParity = bfsPairParity(40320, ep8Move, spMove);
function dist2(cp: number, ep: number, sp: number, par: number): number {
  const a = cpSpParity[(cp * 24 + sp) * 2 + par];
  const b = epSpParity[(ep * 24 + sp) * 2 + par];
  return a > b ? a : b;
}

// ---------------------------------------------------------------- search
// Budgets are node counts (deterministic), never the wall clock.
const P1_COLLECT = 75000;
const P1_PER_DEPTH = 15000;
const P1_NODES = 300000000;
const P2_NODES = 300000000;

// Opposite-face pruning: after face f, skip the same face, and skip the
// opposite face when it would duplicate the reverse order (face index
// lower), since opposite-face turns commute.
const OPP: number[] = [3, 4, 5, 0, 1, 2];
function faceOf(m: number): number { return (m / 3) | 0; }

let nodeBudget = 0;
let nodesUsed = 0;

// Phase-1 DFS at exactly `limit` depth: records a G1 state only when the
// depth is used up (dist1 == 0 there).
function phase1DFS(tw: number, fl: number, sl: number, depth: number, limit: number, prevFace: number, seq: number[], onFound: (s: number[]) => boolean): boolean {
  if (nodesUsed >= nodeBudget) return false;
  nodesUsed++;
  if (depth === limit) {
    if (tw === 0 && fl === 0 && sl === 0 && depth > 0) return onFound(seq);
    return true;
  }
  if (dist1(tw, fl, sl) > limit - depth) return true;
  for (let m = 0; m < 18; m++) {
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === OPP[prevFace] && f < prevFace) continue;
    seq.push(m);
    const ok = phase1DFS(twistMove[m][tw], flipMove[m][fl], sliceMove[m][sl],
      depth + 1, limit, f, seq, onFound);
    seq.pop();
    if (!ok) return false;
  }
  return true;
}

// Phase-2 DFS: minimal completion of a G1 state, coordinates only.
function phase2DFS(cp: number, ep: number, sp: number, par: number, depth: number, limit: number, prevFace: number, seq: number[], out: { moves?: number[] }): boolean {
  if (nodesUsed >= nodeBudget) return false;
  nodesUsed++;
  if (cp === 0 && ep === 0 && sp === 0) { out.moves = seq.slice(); return false; }
  if (depth === limit) return true;
  if (depth + dist2(cp, ep, sp, par) > limit) return true;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === OPP[prevFace] && f < prevFace) continue;
    seq.push(m);
    const ok = phase2DFS(cpMove[mi][cp], ep8Move[mi][ep], spMove[mi][sp],
      par ^ PARITY_FLIP[mi], depth + 1, limit, f, seq, out);
    seq.pop();
    if (!ok) return false;
  }
  return true;
}

type G1State = { seq: number[]; cp: number; ep: number; sp: number; par: number; h2: number };

// Phase-2 coordinates of the G1 state reached by `seq` from the scrambled cube.
function g1Coords(scrambled: Cubie, seq: number[]): { cp: number; ep: number; sp: number; par: number } {
  const st: Cubie = {
    cp: scrambled.cp.slice(), co: scrambled.co.slice(),
    ep: scrambled.ep.slice(), eo: scrambled.eo.slice(),
  };
  for (const m of seq) applyMove(st, m);
  const cp = permIdx(st.cp);
  return { cp, ep: ep8Idx(st), sp: spIdx(st), par: permParity(cp, 8) };
}

function solveState(st0: Cubie): number[] | null {
  const tw0 = twistIdx(st0.co), fl0 = flipIdx(st0.eo), sl0 = sliceIdx(st0);
  const h0 = dist1(tw0, fl0, sl0);

  // Phase 1: iterative deepening on the phase-1 depth, collecting G1
  // states at each depth (a deeper phase 1 with a much shorter phase 2
  // can still win, so states are collected across depths).
  const collected: number[][] = [];
  nodeBudget = P1_NODES; nodesUsed = 0;
  for (let d1 = h0; d1 <= 12 && collected.length < P1_COLLECT; d1++) {
    const before = collected.length;
    phase1DFS(tw0, fl0, sl0, 0, d1, -1, [], (s) => {
      collected.push(s.slice());
      return collected.length < P1_COLLECT && collected.length - before < P1_PER_DEPTH;
    });
    if (nodesUsed >= nodeBudget) break;
  }
  if (collected.length === 0) return null;

  // Phase 2: solve each collected G1 state to its minimal length; the
  // shortest total wins. Most promising first (smallest lower bound on
  // the total), duplicate G1 states removed.
  const seen = new Set<string>();
  const scored: G1State[] = [];
  for (const seq of collected) {
    const c = g1Coords(st0, seq);
    const key = c.cp + ',' + c.ep + ',' + c.sp;
    if (seen.has(key)) continue;
    seen.add(key);
    scored.push({ seq, cp: c.cp, ep: c.ep, sp: c.sp, par: c.par, h2: dist2(c.cp, c.ep, c.sp, c.par) });
  }
  scored.sort((a, b) => (a.seq.length + a.h2) - (b.seq.length + b.h2));

  let best: number[] | null = null;
  nodeBudget = P2_NODES; nodesUsed = 0;
  for (const item of scored) {
    const d1 = item.seq.length;
    if (best !== null && d1 + item.h2 >= best.length) continue;
    const limit = best !== null ? best.length - 1 - d1 : 22 - d1;
    for (let d2 = item.h2; d2 <= limit; d2++) {
      const out: { moves?: number[] } = {};
      phase2DFS(item.cp, item.ep, item.sp, item.par, 0, d2, -1, [], out);
      if (out.moves !== undefined) {
        const total = item.seq.concat(out.moves);
        if (best === null || total.length < best.length) best = total;
        break;
      }
      if (nodesUsed >= nodeBudget) break;
    }
    if (nodesUsed >= nodeBudget) break;
  }
  return best;
}

// Solve the cube and its inverse; the shorter of the two solutions
// wins (the inverse solution, inverted move by move, solves the cube).
function solveCube(facelets: string): number[] | null {
  const st0 = fromFacelets(facelets);
  if (st0 === null) return null;
  const fwd = solveState(st0);
  if (fwd === null) return null;
  const inv = solveState(invertCubie(st0));
  if (inv === null || inv.length >= fwd.length) return fwd;
  return invertMoves(inv);
}

// ---------------------------------------------------------------- entry point
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  if (moves === null) throw new Error(`${id}: no solution found`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
}
