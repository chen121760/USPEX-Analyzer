import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { DetailDrawer } from '@/components/Layout/detailDrawer';
import { PointInspection } from '@/charts/shared/pointInspection';
import { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FormulaDisplay } from '@/components/FormulaDisplay';
import { decompose, phaseKey } from '@/domain/hull/decomposition';
import { useUIStore } from '@/store/useUIStore';
import type { Structure, SystemInfo } from '@/types/structure';
import { DecompositionContext } from './decompositionOverlay';

const Crystal = lazy(() => import('@/components/StructureViewer/JSmolViewer').then(m => ({ default: m.JSmolViewer })));
const label = (s: Structure) => (s.groupName ? s.groupName + ' · ' : '') + 'EA' + s.id;

function reactionText(result: NonNullable<ReturnType<typeof decompose>>) {
  if (result.products.length !== 1) return result.reaction;
  const to = result.products[0];
  return result.target.formula + ' (' + label(result.target.structure) + ') → ' + to.formula + ' (' + label(to.structure) + ')';
}

type Props = {
  structures: Structure[];
  info: SystemInfo;
  workshop?: boolean;
  children: (select?: (s: Structure) => void) => ReactNode;
};

export function DecompositionView({ structures, info, workshop, children }: Props) {
  const { t } = useTranslation();
  const setDrawer = useContext(DetailDrawer);
  const viewer = useUIStore(s => s.viewerStructureId);
  const clear = useCallback(() => setSelection(null), []);
  const [selection, setSelection] = useState<Structure | null>(null);
  const [exclude, setExclude] = useState(false);
  const [highlight, setHighlight] = useState(true);
  const [copy, setCopy] = useState('');
  const selected = selection ? structures.find(s => s.id === selection.id &&
    (!workshop || s.groupId === selection.groupId)) : undefined;
  const lookup = useMemo(() => {
    const entries = new Map(structures.map(s => [phaseKey(s), s]));
    const cache = new Map<number, ReturnType<typeof decompose>>();
    function solve(s: Structure) {
      const key = phaseKey(s);
      if (!cache.has(key)) cache.set(key, decompose(s, structures, info));
      return cache.get(key) ?? null;
    }
    return { entries, solve };
  }, [structures, info]);
  const base = selected ? lookup.solve(selected) : null;
  const pinned = !!selected;
  useLayoutEffect(() => {
    if (!pinned || !setDrawer) return;
    setDrawer(() => clear);
    return () => setDrawer(null);
  }, [pinned, setDrawer, clear]);
  useEffect(() => {
    if (!pinned || viewer !== null) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) clear();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [pinned, viewer, clear]);
  const stable = base && base.delta <= 0;
  const result = useMemo(() => selected && stable && exclude
    ? decompose(selected, structures, info, true) : base, [selected, stable, exclude, structures, info, base]);
  if (info.compositionMode !== 'varcomp') return children();
  const select = (s: Structure) => { setSelection(s); setExclude(false); setHighlight(true); setCopy(''); };
  const inspect = (s: Structure) => {
    const ui = useUIStore.getState();
    if (workshop) ui.openWorkshopViewer(s);
    else ui.openViewer(s.id);
  };
  const preview = (id: number) => {
    const s = lookup.entries.get(id);
    if (!s) return [];
    const answer = lookup.solve(s);
    if (!answer) return [t('decomp.unavailable')];
    const metric = answer.delta > 0 ? t('decomp.above') : t('decomp.margin');
    return [metric + ' ' + (Math.abs(answer.delta) * 1000).toFixed(3) + ' meV/atom',
      (answer.delta <= 0 ? t('decomp.competition') + ' · ' : '') + reactionText(answer)];
  };
  const open = (id: number) => {
    const s = lookup.entries.get(id);
    if (s) inspect(s);
  };
  const transition = result?.products.length === 1 ? result.products[0] : null;
  const reaction = result ? reactionText(result) : '';
  return <>
    <PointInspection.Provider value={{ preview, clear, open }}>
      <DecompositionContext.Provider value={highlight ? result : null}>
        {children(select)}
      </DecompositionContext.Provider>
    </PointInspection.Provider>
    {selected && createPortal(
      <aside className="decomp-info" aria-label={t('decomp.title')}>
        <header>
          <strong>{label(selected)} · <FormulaDisplay formula={selected.formula} /></strong>
          <button type="button" className="btn btn-ghost btn-sm" aria-label={t('btn.close')} onClick={clear}><X size={17} /></button>
        </header>
        {selected.poscarData && viewer === null && <Suspense fallback={<div style={{ height: 170 }} />}>
          <Crystal poscarText={selected.poscarData} height={170} script="set showUnitCellDetails false; spacefill 22%; wireframe 0.1; zoom 90;" />
        </Suspense>}
        {selected.poscarData && <button className="btn btn-outline btn-sm" onClick={() => inspect(selected)}>{t('decomp.open')}</button>}
        {base && <div>{t('decomp.above')} <strong>{(1000 * Math.max(0, base.delta)).toFixed(3)} meV/atom</strong></div>}
        {stable && <label><input type="checkbox" checked={exclude} onChange={e => { setExclude(e.target.checked); setCopy(''); }} /> {t('decomp.exclude')}</label>}
        {result ? <>
          {stable && <div>{t('decomp.margin')} <strong>{(-1000 * result.delta).toFixed(3)} meV/atom</strong></div>}
          <b>{t(stable ? 'decomp.competition' : result.products.length === 1 ? 'decomp.transition' : 'decomp.title')}</b>
          <div className="decomp-reaction">
            {transition ? <>
              <FormulaDisplay formula={result.target.formula} /> ({label(result.target.structure)}) →{' '}
              <FormulaDisplay formula={transition.formula} /> ({label(transition.structure)})
            </> : result.reaction.split(/([A-Z][a-z]?\d*)/).map((part, i) =>
              i % 2 ? <FormulaDisplay key={i} formula={part} /> : part)}
          </div>
          {result.degenerate && <small>{t('decomp.multiple')}</small>}
          <small>{t('decomp.products')}</small>
          {result.products.map(p => <button className="btn btn-outline btn-sm" key={phaseKey(p.structure)}
            onClick={() => inspect(p.structure)}>
            {label(p.structure)} <FormulaDisplay formula={p.formula} /> {p.structure.spaceGroup > 0 && 'SG ' + p.structure.spaceGroup}
            <strong>{(100 * p.weight).toFixed(2)}%</strong>
          </button>)}
          <label><input type="checkbox" checked={highlight} onChange={e => setHighlight(e.target.checked)} /> {t('decomp.highlight')}</label>
          <button className="btn btn-outline btn-sm" onClick={async () => {
            try { await navigator.clipboard.writeText(reaction); setCopy(t('decomp.copied')); }
            catch { setCopy(t('decomp.manual')); }
          }}>{copy || t('decomp.copy')}</button>
        </> : <div>{t('decomp.unavailable')}</div>}
        <small>{t('decomp.source')}</small>
      </aside>, document.body)}
  </>;
}
