import { createContext } from 'react';
import type { PlotData } from '@/charts/shared/plotTypes';
import { phaseKey, type decompose } from '@/domain/hull/decomposition';

type Result = ReturnType<typeof decompose>;
export const DecompositionContext = createContext<Result>(null);

export function highlightMixture(data: PlotData, result: Result): PlotData {
  if (!result) return data;
  const target = phaseKey(result.target.structure);
  const products = result.products.map(p => phaseKey(p.structure));
  const wanted = new Set([target, ...products]);
  const hints = new Map<number, string>();
  const points = new Map<number, number[]>();
  for (const trace of data) {
    if (!Array.isArray(trace.customdata)) continue;
    trace.customdata.forEach((id, i) => {
      if (!wanted.has(id) || points.has(id)) return;
      const xyz = (trace.z ? ['x','y','z'] : ['x','y']).map(axis => (trace[axis] as number[])?.[i]);
      if (xyz.every(Number.isFinite)) {
        points.set(id, xyz);
        const text = trace.hovertext ?? trace.text;
        if (Array.isArray(text)) hints.set(id, text[i]);
      }
    });
  }
  if (!points.size) return data;
  const visible = products.filter(id => points.has(id));
  const selected = points.get(target);
  const dim = (selected ?? points.get(visible[0])!).length;
  const coords = (pts: number[][]) => ({
    type: dim === 3 ? 'scatter3d' : 'scatter', showlegend: false, hoverinfo: 'skip',
    x: pts.map(p => p[0]), y: pts.map(p => p[1]), ...(dim === 3 ? { z: pts.map(p => p[2]) } : {}),
  });
  const output = data.map(trace => trace.customdata && trace.marker
    ? { ...trace, marker: { ...trace.marker as object, opacity: 0.28 } } : trace);
  const blue = '#2585ee';
  for (let i = 0; i < visible.length; i++) {
    for (const other of visible.slice(i + 1)) {
      output.push({ ...coords([points.get(visible[i])!, points.get(other)!]), mode: 'lines', line: { color: blue, width: 3 } });
    }
  }
  if (selected && visible.length === products.length) {
    const foot = selected.map((_, axis) => result.products.reduce((sum, p, i) =>
      sum + p.plotWeight * points.get(products[i])![axis], 0));
    if (Math.abs(foot[dim - 1] - selected[dim - 1]) > 1e-8) {
      output.push({ ...coords([selected, foot]), mode: 'lines', line: { color: '#ed800b', width: 2, dash: 'dash' } });
    }
  }
  for (const id of [...visible, target]) {
    if (points.has(id)) output.push({ ...coords([points.get(id)!]), mode: 'markers', hoverinfo: 'text', hovertext: [hints.get(id)], customdata: [id],
      marker: { size: id === target ? 12 : 17, color: id === target ? '#ed800b' : blue, line: { width: 1, color: '#fff' } } });
  }
  return output;
}
