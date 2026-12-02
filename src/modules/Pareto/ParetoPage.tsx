import { ChartFilter, useChartFilter } from '@/modules/Filter/ChartFilter';
import { matchesActiveFilter } from '@/modules/Filter/filterLogic';
import { useMemo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';
import { useChartSettingsStore } from '@/store/useChartSettingsStore';
import { useThemeStore } from '@/theme/themeStore';
import { useMarkStore } from '@/store/useMarkStore';
import { formulaToHtml } from '@/parsers/compositionUtils';
import { parseEaIds } from '@/lib/parseEaIds';
import { MarkPanel } from '@/components/MarkPanel/MarkPanel';
import { CHART_FONT } from '@/lib/constants';
import { getPlotlyTheme } from '@/theme/plotThemeAdapter';
import { ExportDataButton } from '@/components/ExportDataButton';
import { downloadWideCsv } from '@/lib/exportCsv';
import { PlotFrame } from '@/charts/shared/PlotFrame';
import { useStructurePointClick } from '@/charts/shared/useStructurePointClick';
import { fitnessValue } from '@/domain/structure/fitness';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PlotlyData = any;

export function ParetoPage() {
  const { t } = useTranslation();
  const openViewer      = useUIStore((s) => s.openViewer);
  const markActiveTags  = useMarkStore((s) => s.markActiveTags);
  const markEaInput     = useMarkStore((s) => s.markEaInput);
  const allTags         = useProjectStore((s) => s.tags);
  const structures      = useProjectStore((s) => s.structures);
  const systemInfo      = useProjectStore((s) => s.systemInfo);
  const theme           = useThemeStore((s) => s.theme);
  const plotTheme       = useMemo(() => getPlotlyTheme(theme), [theme]);

  const isMulti = systemInfo?.optimizationType === 'multi';
  const objName = systemInfo?.secondObjectiveName || 'Second Objective';
  const paretoKey = objName !== 'Second Objective' ? `${objName}-Pareto_ranking` : null;

  const labels = systemInfo?.paretoObjectives;
  const xLabel = labels?.[0] ?? 'Fitness';
  const zLabel = labels?.[2];
  type Point = typeof structures[number];
  const valueX = (s: Point) => labels ? s.extraProps?.[xLabel + '-Pareto_ranking'] : fitnessValue(s);
  const valueZ = (s: Point) => zLabel ? s.extraProps?.[zLabel + '-Pareto_ranking'] : undefined;
  const coords = (points: Point[]) => ({
    x: points.map(valueX),
    y: points.map(s => s.extraProps?.[paretoKey!]),
    ...(zLabel ? { z: points.map(valueZ) } : {}),
    type: zLabel ? 'scatter3d' : 'scatter',
  });

  // Get available front numbers
  const frontNumbers = useMemo(() => {
    const fronts = new Set<number>();
    structures.forEach((s) => {
      if (s.paretoFront >= 0) fronts.add(s.paretoFront);
    });
    return Array.from(fronts).sort((a, b) => a - b);
  }, [structures]);

  // 从 ChartSettingsStore 读取 Pareto 页面状态，切换页面后不会丢失
  const selectedFrontsArr    = useChartSettingsStore((s) => s.paretoSelectedFronts);
  const setSelectedFrontsArr = useChartSettingsStore((s) => s.setParetoSelectedFronts);
  const showLines            = useChartSettingsStore((s) => s.paretoShowLines);
  const setShowLines         = useChartSettingsStore((s) => s.setParetoShowLines);

  // ChartSettingsStore 里存的是普通数组（因为 Set 无法被 JSON 序列化存到 localStorage）
  // 这里把数组转回 Set，方便后面用 .has() 判断
  const selectedFronts = new Set(selectedFrontsArr);
  const selectionInitialized = useChartSettingsStore(s => s.paretoSelectionInitialized);

  // 把 Set 转回数组再存进 ChartSettingsStore 的辅助函数
  const setSelectedFronts = (next: Set<number>) => {
    setSelectedFrontsArr(Array.from(next));
  };

  // 数据加载后，如果还没有选中任何前沿，默认选前 3 个
  useEffect(() => {
    if (!selectionInitialized && selectedFrontsArr.length === 0 && frontNumbers.length > 0) {
      setSelectedFrontsArr(frontNumbers.slice(0, 3));
    }
  }, [frontNumbers, selectionInitialized, selectedFrontsArr, setSelectedFrontsArr]);

  const toggleFront = (n: number) => {
    const next = new Set(selectedFronts);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    setSelectedFronts(next);
  };

  const getStructureHoverText = (s: typeof structures[number]) => {
    const objectiveValue = paretoKey != null ? s.extraProps?.[paretoKey] : undefined;

    return (
      `EA${s.id}: ${formulaToHtml(s.formula)}<br>` +
      `${xLabel}: ${valueX(s)?.toFixed(4) ?? '—'}<br>` +
      `${objName}: ${typeof objectiveValue === 'number' ? objectiveValue.toFixed(3) : '—'}<br>` +
      (zLabel ? `${zLabel}: ${valueZ(s)}<br>` : '') +
      `SG: ${s.spaceGroup} | Origin: ${s.origin}`
    );
  };

  const candidates = structures.filter(s => selectedFronts.has(s.paretoFront)
    && Number.isFinite(valueX(s)) && (!zLabel || Number.isFinite(valueZ(s))) && paretoKey != null && Number.isFinite(s.extraProps?.[paretoKey]));
  const { groups, tagStates, mode } = useChartFilter('pareto');
  const active = groups.some(g => g.conditions.length) || Object.keys(tagStates).length > 0;
  const matches = active ? candidates.filter(s => matchesActiveFilter(s, systemInfo?.elements ?? [], groups, tagStates)) : [];
  const matchedIds = new Set(matches.map(s => s.id));
  const visibleStructures = mode === 'exclude' && active ? candidates.filter(s => !matchedIds.has(s.id)) : candidates;
  const traces: PlotlyData[] = [];

  if (paretoKey != null) {
    for (const front of frontNumbers) {
      if (!selectedFronts.has(front)) continue;

      const pts = visibleStructures
        .filter((s) => s.paretoFront === front && s.extraProps?.[paretoKey] != null)
        .sort((a, b) => (valueX(a) ?? 0) - (valueX(b) ?? 0));

      const color = plotTheme.frontColors[(front - 1) % plotTheme.frontColors.length];

      traces.push({
        ...coords(pts),
        mode: showLines && !zLabel ? ('markers+lines' as const) : ('markers' as const),
        name: `Front ${front}`,
        marker: { color, size: mode === 'highlight' && active ? pts.map(s => matchedIds.has(s.id) ? 15 : 8) : 8 },
        line: showLines ? { color, width: 1.5, dash: 'dot' } : undefined,
        text: pts.map(getStructureHoverText),
        hoverinfo: 'text' as const,
        customdata: pts.map((s) => s.id),
      });
    }
  }

  // --- Mark overlay traces ---
  if (paretoKey != null) {
    const allParetoVisible = visibleStructures.filter(
      (s) => s.paretoFront >= 0 && s.extraProps?.[paretoKey] != null,
    );

    for (const tagId of markActiveTags) {
      const tagDef = allTags.find((tg) => tg.id === tagId);
      if (!tagDef) continue;
      const tagged = allParetoVisible.filter((s) => s.tags.includes(tagId));
      if (tagged.length === 0) continue;
      traces.push({
        ...coords(tagged),
        mode: 'markers',
        name: `★ ${t(tagDef.nameKey)}`,
        marker: { symbol: 'star', size: 14, color: tagDef.color, line: { width: 1, color: 'white' } },
        text: tagged.map(getStructureHoverText),
        hoverinfo: 'text',
        customdata: tagged.map((s) => s.id),
        showlegend: true,
      });
    }

    const eaIds = parseEaIds(markEaInput);
    if (eaIds.size > 0) {
      const eaMarked = allParetoVisible.filter((s) => eaIds.has(s.id));
      if (eaMarked.length > 0) {
        traces.push({
          ...coords(eaMarked),
          mode: 'markers',
          name: t('mark.eaSearchName'),
          marker: { symbol: 'star', size: 14, color: '#FFD700', line: { width: 1, color: 'white' } },
          text: eaMarked.map(getStructureHoverText),
          hoverinfo: 'text',
          customdata: eaMarked.map((s) => s.id),
          showlegend: true,
        });
      }
    }
  }

  const axisStyle = {
    tickfont: { size: 11, color: getPlotlyTheme(theme).tickColor },
    gridcolor: getPlotlyTheme(theme).gridColor,
    zerolinecolor: getPlotlyTheme(theme).zerolineColor,
    linecolor: getPlotlyTheme(theme).lineColor,
  };

  const titleFont = { size: 13, color: getPlotlyTheme(theme).axisTitleColor };
  const pt = getPlotlyTheme(theme);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const layout: any = {
    font: CHART_FONT,
    title: { text: `${systemInfo?.elements.join('-')} ${t('pareto.title')}`, font: { size: 15, color: pt.titleColor } },
    xaxis: { title: { text: labels ? xLabel : t('pareto.xAxis'), font: titleFont }, ...axisStyle },
    yaxis: { title: { text: objName, font: titleFont }, ...axisStyle },
    scene: zLabel ? {
      xaxis: { title: { text: xLabel } }, yaxis: { title: { text: objName } }, zaxis: { title: { text: zLabel } },
    } : undefined,
    hovermode: 'closest' as const,
    showlegend: true,
    legend: {
      bgcolor: theme === 'dark' ? 'rgba(24, 24, 37, 0.86)' : 'rgba(255,255,255,0.4)',
      bordercolor: theme === 'dark' ? '#313244' : '#e2e8f0',
      font: { size: 11, color: pt.legendColor },
    },
    margin: { t: 50, l: 60, b: 60 },
    plot_bgcolor: pt.plotBg,
    paper_bgcolor: pt.paperBg,
  };

  const structurePointClick = useStructurePointClick({
    traces,
    onStructureClick: openViewer,
  });

  if (!isMulti) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)' }}>
        {t('pareto.singleObjectiveHint')}
      </div>
    );
  }

  function handleExport() {
    if (paretoKey == null) return;
    const selectedSorted = frontNumbers.filter((n) => selectedFronts.has(n));
    const series = selectedSorted.map((front) => {
      const pts = visibleStructures
        .filter((s) => s.paretoFront === front && s.extraProps?.[paretoKey] != null)
        .sort((a, b) => (valueX(a) ?? 0) - (valueX(b) ?? 0))
        .map((s) => ({
          [xLabel]: valueX(s)!,
          ...(zLabel ? { [zLabel]: valueZ(s)! } : {}),
          [objName]: s.extraProps![paretoKey],
          'EA_ID': s.id,
          'Formula': s.formula,
          'SpaceGroup': s.spaceGroup,
          'Origin': s.origin,
        }));
      return {
        label: `Front${front}`,
        points: pts,
        xKey: xLabel,
        yKey: objName,
        metaKeys: [...(zLabel ? [zLabel] : []), 'EA_ID', 'Formula', 'SpaceGroup', 'Origin'],
      };
    });
    const frontTag = selectedSorted.join('-');
    downloadWideCsv(`${systemInfo?.elements.join('-')}_pareto_front${frontTag}`, series);
  }

  return (
    <div className="fade-in">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{t('pareto.title')}</h1>
        <ExportDataButton onClick={handleExport} />
      </div>

      <ChartFilter page="pareto" matched={matches.length} total={candidates.length} />
      <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
        <PlotFrame
          data={structurePointClick.plotTraces}
          layout={layout}
          style={{ width: '100%', height: 550 }}
          boundaryStyle={{ width: '100%', height: 550 }}
          boundaryHandlers={structurePointClick.boundaryHandlers}
          hoverTooltip={structurePointClick.hoverTooltip}
          {...structurePointClick.plotHandlers}
        />
      </div>

      <MarkPanel visibleStructures={visibleStructures} />

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
            {t('pareto.selectFronts')}:
          </span>

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {frontNumbers.map((n) => (
              <button
                key={n}
                className={`btn btn-sm ${selectedFronts.has(n) ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => toggleFront(n)}
                style={selectedFronts.has(n)
                  ? {
                      background: plotTheme.frontColors[(n - 1) % plotTheme.frontColors.length],
                      color: theme === 'dark' ? 'var(--color-primary-contrast)' : '#fff',
                    }
                  : {}}
              >
                Front {n}
              </button>
            ))}
          </div>

          {!zLabel && <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--color-text-secondary)' }}>
            <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} />
            {t('pareto.connectLine')}
          </label>}
        </div>
      </div>
    </div>
  );
}
