import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '@/store/useProjectStore';
import { useFilterStore } from '@/store/useFilterStore';
import type { UnifiedConditionGroup } from '@/types/structure';
import { FilterEditor, useFilterFields } from './FilterEditor';

type Page = 'hull' | 'pareto' | 'explorer';
type Settings = {
  mode: 'off' | 'highlight' | 'exclude' | 'dim' | 'hide';
  groups: UnifiedConditionGroup[];
  tagStates: Record<string, 'include' | 'exclude'>;
};
const empty: Settings = { mode: 'highlight', groups: [], tagStates: {} };
const useFilters = create<Record<Page, Settings>>(() => ({ pareto: empty, explorer: empty, hull: empty }));
useProjectStore.subscribe((next, prev) => {
  if (next.projectId !== prev.projectId) useFilters.setState({ pareto: empty, explorer: empty, hull: empty });
});
export function useChartFilter(page: Page) {
  return useFilters(s => s[page]);
}
function setChartFilter(page: Page, patch: Partial<Settings>) {
  useFilters.setState(s => ({ [page]: { ...s[page], ...patch } }));
}
export function ChartFilter({ page, matched, total, children }: { page: Page; matched: number; total: number; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const settings = useChartFilter(page);
  const structures = useProjectStore(s => s.structures);
  const system = useProjectStore(s => s.systemInfo);
  const { numericFields } = useFilterFields(structures, system);
  const update = (patch: Partial<Settings>) => setChartFilter(page, patch);
  const modeLabel = { off: 'explorer.filterOff', highlight: 'explorer.filterHighlight', exclude: 'chart.exclude', dim: 'explorer.filterDim', hide: 'explorer.filterHide' } as const;
  return <details className="card" style={{marginBottom: 12}}>
    <summary style={{cursor: 'pointer'}}>{t('chart.filter')} · {t(modeLabel[settings.mode])} · {t('explorer.filterMatched', { matched, total })}</summary>
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, margin: '10px 0' }}>
    <label>{t('explorer.filterEffect')} <select aria-label={t('explorer.filterEffect')} value={settings.mode}
      onChange={e => update({ mode: e.target.value as Settings['mode'] })}>
      <option value="off">{t('explorer.filterOff')}</option>
      <option value="highlight">{t('explorer.filterHighlight')}</option>
      <option value="exclude">{t('chart.exclude')}</option>
      {page === 'explorer' && <option value="dim">{t('explorer.filterDim')}</option>}
      {page === 'explorer' && <option value="hide">{t('explorer.filterHide')}</option>}
    </select></label>
    {children}
    <button className="btn btn-secondary" onClick={() => {
      const source = useFilterStore.getState();
      update({ groups: source.filterConditionGroups, tagStates: source.filterTagStates });
    }}>{t('chart.copyFilter')}</button>
    </div>
    <FilterEditor {...settings} setGroups={groups => update({groups})} setTagStates={tagStates => update({tagStates})} numericFields={numericFields}/>
  </details>;
}
