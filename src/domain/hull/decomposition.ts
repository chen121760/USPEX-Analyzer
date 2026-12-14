import { buildFormula, componentAmountsFromComposition, reducedComposition, totalAtoms } from '@/parsers/compositionUtils';
import type { Structure, SystemInfo } from '@/types/structure';

export const phaseKey = (s: Structure & { _mergeSeq?: number }) => s._mergeSeq ?? s.id;
type Phase = {
  structure: Structure;
  counts: number[];
  formula: string;
  fractions: number[];
  h: number;
  blocksPerAtom: number;
};

function phase(structure: Structure, info: SystemInfo): Phase | null {
  const { composition: c, enthalpyTotal: energy } = structure;
  const n = totalAtoms(c);
  if (c.length !== info.elements.length || !c.every(v => Number.isSafeInteger(v) && v >= 0)
    || !Number.isSafeInteger(n) || !n || !Number.isFinite(energy) || energy > 900) return null;
  const amounts = info.compositionBasis && info.compositionBasis.length >= 2
    ? componentAmountsFromComposition(c, info.compositionBasis) : c;
  if (!amounts || !totalAtoms(amounts)) return null;
  const counts = reducedComposition(c);
  return { structure, counts, formula: buildFormula(counts, info.elements), h: energy / n,
    fractions: c.map(v => v / n), blocksPerAtom: totalAtoms(amounts) / n };
}

// Primal simplex. Element fractions sum to one, so the balance equations
// also normalize the mixture. Lexicographic objectives avoid a big-M penalty:
// remove artificial atoms, minimize enthalpy, then test for alternate optima.
function mixture(target: Phase, phases: Phase[], avoid?: Set<Phase>) {
  const m = target.fractions.length, n = phases.length;
  const rows = target.fractions.map((_, i) => [
    ...phases.map(p => p.fractions[i]), ...target.fractions.map((_, j) => +(i === j)),
  ]);
  const rhs = [...target.fractions];
  const basis = rows.map((_, i) => n + i);
  const costs = [
    [...phases.map(() => 0), ...rows.map(() => 1)],
    [...phases.map(p => p.h), ...rows.map(() => 0)],
    [...phases.map(p => Number(avoid?.has(p) ?? false)), ...rows.map(() => 0)],
  ];
  const eps = 1e-10;
  for (let step = 0; step < 10 * (n + m); step++) {
    let enter = -1;
    // Bland's rule also handles zero-weight basic variables on edges.
    for (let j = 0; j < n + m; j++) {
      if (basis.includes(j)) continue;
      for (const cost of costs) {
        const reduced = cost[j] - basis.reduce((sum, b, i) => sum + cost[b] * rows[i][j], 0);
        if (Math.abs(reduced) <= eps) continue;
        if (reduced < 0) enter = j;
        break;
      }
      if (enter !== -1) break;
    }
    if (enter === -1) {
      if (basis.some((j, i) => j >= n && rhs[i] > eps)) return null;
      return basis.flatMap((j, i) => j < n && rhs[i] > eps ? [{ phase: phases[j], weight: rhs[i] }] : []);
    }
    let leave = -1, ratio = Infinity;
    for (let i = 0; i < m; i++) {
      if (rows[i][enter] <= eps) continue;
      const r = rhs[i] / rows[i][enter];
      if (r < ratio - eps || (Math.abs(r - ratio) <= eps && basis[i] < basis[leave])) {
        leave = i;
        ratio = r;
      }
    }
    if (leave < 0) return null;
    basis[leave] = enter;
    const pivot = rows[leave][enter];
    rhs[leave] /= pivot;
    for (let j = 0; j < n + m; j++) rows[leave][j] /= pivot;
    for (let i = 0; i < m; i++) {
      if (i === leave) continue;
      const factor = rows[i][enter];
      rhs[i] -= factor * rhs[leave];
      for (let j = 0; j < n + m; j++) rows[i][j] -= factor * rows[leave][j];
    }
  }
  return null;
}

function gcd(a: bigint, b: bigint): bigint {
  return b ? gcd(b, a % b) : a < 0n ? -a : a;
}

// Solve products * coefficients = target in reduced formula units using
// integer elimination. Verify every element, including redundant rows.
function balance(target: Phase, products: Phase[]) {
  const n = products.length;
  const matrix = target.counts.map((v, i) => [...products.map(p => BigInt(p.counts[i])), BigInt(v)]);
  for (let j = 0; j < n; j++) {
    const pivot = matrix.findIndex((row, i) => i >= j && row[j] !== 0n);
    if (pivot < 0) return null;
    [matrix[j], matrix[pivot]] = [matrix[pivot], matrix[j]];
    for (let i = 0; i < matrix.length; i++) {
      if (i === j || !matrix[i][j]) continue;
      const row = matrix[i].map((v, k) => v * matrix[j][j] - matrix[j][k] * matrix[i][j]);
      const divisor = row.reduce(gcd, 0n) || 1n;
      matrix[i] = row.map(v => v / divisor);
    }
  }
  if (matrix.slice(n).some(row => row[n])) return null;
  const scale = products.reduce((s, _, i) => s * gcd(matrix[i][i], 0n), 1n);
  const values = [scale, ...products.map((_, i) => scale * matrix[i][n] / matrix[i][i])];
  const divisor = values.reduce(gcd);
  return values.every(v => v > 0n) ? values.map(v => String(v / divisor)) : null;
}

export function decompose(selected: Structure, structures: readonly Structure[], info: SystemInfo, excludeComposition = false) {
  const target = phase(selected, info);
  if (!target || info.compositionMode !== 'varcomp') return null;
  const phases: Phase[] = [];
  for (const s of structures) {
    if (phaseKey(s) === phaseKey(selected)) continue;
    const p = phase(s, info);
    if (!p || p.counts.some((v, i) => v && !target.counts[i])) continue;
    if (excludeComposition && p.counts.every((v, i) => v === target.counts[i])) continue;
    phases.push(p);
  }
  phases.sort((a, b) => phaseKey(a.structure) - phaseKey(b.structure));
  const solution = mixture(target, phases);
  if (!solution?.length) return null;
  const support = solution.map(p => p.phase);
  const coefficients = balance(target, support);
  if (!coefficients) return null;
  const alternative = mixture(target, phases, new Set(support));
  const degenerate = alternative?.some(p => !support.includes(p.phase)) ?? false;
  const delta = target.h - solution.reduce((sum, p) => sum + p.weight * p.phase.h, 0);
  // Equal-energy polymorphs may have no plotted Fitness. Prefer the
  // on-chart representative only after solving, never to set the energy.
  const products = solution.map(({ phase: original, weight }, i) => {
    const phase = original.structure.fitness === 0 ? original : phases.find(p =>
      p.structure.fitness === 0 && Math.abs(p.h - original.h) < 1e-12 &&
      p.counts.every((v, j) => v === original.counts[j])) ?? original;
    return {
      ...phase, weight, coefficient: coefficients[i + 1],
      plotWeight: weight * phase.blocksPerAtom / target.blocksPerAtom,
    };
  });
  const term = (c: string, p: Phase) => (c === '1' ? '' : c) + p.formula;
  const reaction = term(coefficients[0], target) + ' → ' + products.map(p => term(p.coefficient, p)).join(' + ');
  return { target, products, reaction, degenerate, delta: Math.abs(delta) < 1e-9 ? 0 : delta };
}
