// Sudoku generátor: egyértelmű megoldású feladványok, a böngészőben.
(function (root) {
  'use strict';
  const CLUES = { konnyu: 40, kozepes: 32, nehez: 26 };
  const boxOf = i => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3);
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  // Megszámolja a megoldásokat (legfeljebb limit-ig). Bitmaszk + legszűkebb mező.
  function solve(grid, limit, random) {
    const g = grid.slice(), rows = Array(9).fill(0), cols = Array(9).fill(0), boxes = Array(9).fill(0);
    for (let i = 0; i < 81; i++) if (g[i]) {
      const b = 1 << g[i], r = Math.floor(i / 9), c = i % 9, x = boxOf(i);
      if ((rows[r] | cols[c] | boxes[x]) & b) return { count: 0, first: null };
      rows[r] |= b; cols[c] |= b; boxes[x] |= b;
    }
    let count = 0, first = null;
    (function step() {
      let best = -1, bestMask = 0, bestN = 10;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        const m = ~(rows[Math.floor(i / 9)] | cols[i % 9] | boxes[boxOf(i)]) & 0x3fe;
        let n = 0; for (let v = m; v; v &= v - 1) n++;
        if (n < bestN) { best = i; bestMask = m; bestN = n; if (n < 2) break; }
      }
      if (best < 0) { count++; if (!first) first = g.slice(); return; }
      const vals = []; for (let d = 1; d <= 9; d++) if (bestMask & (1 << d)) vals.push(d);
      if (random) shuffle(vals);
      const r = Math.floor(best / 9), c = best % 9, x = boxOf(best);
      for (const d of vals) {
        const b = 1 << d;
        g[best] = d; rows[r] |= b; cols[c] |= b; boxes[x] |= b;
        step();
        g[best] = 0; rows[r] &= ~b; cols[c] &= ~b; boxes[x] &= ~b;
        if (count >= limit) return;
      }
    })();
    return { count, first };
  }
  function dig(solution, target) {
    const p = solution.slice(); let clues = 81;
    for (const i of shuffle([...Array(81).keys()])) {
      if (clues <= target) break;
      const keep = p[i]; p[i] = 0;
      if (solve(p, 2).count !== 1) p[i] = keep; else clues--;
    }
    return { puzzle: p, clues };
  }
  function generate(diff) {
    const target = CLUES[diff] || CLUES.kozepes;
    let best = null;
    for (let t = 0; t < 8; t++) {
      const solution = solve(Array(81).fill(0), 1, true).first;
      const d = dig(solution, target);
      if (!best || d.clues < best.clues) best = { puzzle: d.puzzle, solution, clues: d.clues };
      if (best.clues <= target) break;
    }
    return best;
  }
  const api = { generate, solve, CLUES };
  if (typeof module !== 'undefined') module.exports = api; else root.Sudoku = api;
})(this);
