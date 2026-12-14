import { DecompositionContext, highlightMixture } from './decompositionOverlay';
import { createContext, useContext } from 'react';
import type { PlotData, PlotTrace } from '@/charts/shared/plotTypes';
import { ChartFilter } from '@/modules/Filter/ChartFilter';

export const HullFilterContext = createContext<{ mode: string; matches: Set<number> } | null>(null);

export function useHullFilter(source: PlotData) {
  const filter = useContext(HullFilterContext);
  const keep = (id: number) => filter?.mode !== 'exclude' || !filter.matches.has(id);
  const ids = new Set<number>();
  const traces = filter ? source.map(trace => {
    const keys = trace.customdata;
    if (!Array.isArray(keys)) return trace;
    keys.forEach(id => ids.add(id));
    if (!keys.some(id => filter.matches.has(id))) return trace;
    const marker = (trace.marker ?? {}) as Record<string, unknown>;
    if (filter.mode === 'highlight') {
      const size = keys.map((id, i) => Number((Array.isArray(marker.size) ? marker.size[i] : marker.size) ?? 7) + (filter.matches.has(id) ? 7 : 0));
      return { ...trace, marker: { ...marker, size } };
    }
    if (filter.mode !== 'exclude') return trace;
    const select = (value: unknown) => Array.isArray(value) ? value.filter((_, i) => keep(keys[i])) : value;
    const result: PlotTrace = { ...trace, marker: { ...marker, size: select(marker.size), color: select(marker.color) } };
    for (const field of ['x', 'y', 'z', 'customdata', 'text', 'hovertext']) result[field] = select(trace[field]);
    return result;
  }) : source;
  const panel = filter && <ChartFilter page="hull" matched={[...ids].filter(id => filter.matches.has(id)).length} total={ids.size} />;
  return { traces: highlightMixture(traces, useContext(DecompositionContext)), keep, panel };
}
