import { filteredProject } from '@/domain/project/filteredProject';
import { useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '@/store/useProjectStore';
import { useFilterStore } from '@/store/useFilterStore';
import JSZip from 'jszip';
import { structuresToCSV } from '@/export/csvExport';
import { downloadBlob } from '@/export/exportFileNames';
import { buildExportFilename, buildSeedsFile } from '@/export/poscarExport';
import { getStructureFieldValue } from '@/domain/structure/dynamicFields';
import { matchesActiveFilter, toSortableNumber } from './filterLogic';
import { FilterExportPanel } from './components/FilterExportPanel';
import { FilterPreviewTable } from './components/FilterPreviewTable';
import { FilterEditor, useFilterFields } from './FilterEditor';
// ── 主组件 ────────────────────────────────────────────────────
export function FilterPage() {
  const { t } = useTranslation();
  const structures = useProjectStore((s) => s.structures);
  const systemInfo = useProjectStore((s) => s.systemInfo);
  const elements = systemInfo?.elements ?? [];

  const tagStates       = useFilterStore((s) => s.filterTagStates);
  const setTagStates    = useFilterStore((s) => s.setFilterTagStates);
  const exportFormat    = useFilterStore((s) => s.filterExportFormat);
  const setExportFormat = useFilterStore((s) => s.setFilterExportFormat);
  const nameParts          = useFilterStore((s) => s.filterNameParts);
  const setNameParts       = useFilterStore((s) => s.setFilterNameParts);
  const customNameParts    = useFilterStore((s) => s.filterCustomNameParts);
  const setCustomNameParts = useFilterStore((s) => s.setFilterCustomNameParts);
  const sortKey            = useFilterStore((s) => s.filterSortKey);
  const setSortKey      = useFilterStore((s) => s.setFilterSortKey);
  const sortReverse     = useFilterStore((s) => s.filterSortReverse);
  const setSortReverse  = useFilterStore((s) => s.setFilterSortReverse);

  const secondObjPrefix = 'Obj';

  const { hasPareto, hasML, hasFingerprint, numericFields } = useFilterFields(structures, systemInfo);
  // 条件组 — 接入 FilterStore
  const groups    = useFilterStore((s) => s.filterConditionGroups);
  const setGroups = useFilterStore((s) => s.setFilterConditionGroups);

  // 过滤逻辑：组间 OR，组内 AND
  const filteredStructures = useMemo(() => {
    return structures.filter((structure) => matchesActiveFilter(structure, elements, groups, tagStates));
  }, [structures, tagStates, groups, elements]);

  // 排序
  const sortedStructures = useMemo(() => {
    const sorted = [...filteredStructures].sort((a, b) => {
      const av = getStructureFieldValue(a, sortKey);
      const bv = getStructureFieldValue(b, sortKey);
      return toSortableNumber(av) - toSortableNumber(bv);
    });
    return sortReverse ? sorted.reverse() : sorted;
  }, [filteredStructures, sortKey, sortReverse]);

  const needsGeometry = exportFormat === 'zip' || exportFormat === 'seeds';
  const exportStructures = useMemo(() =>
    needsGeometry ? sortedStructures.filter(structure => Boolean(structure.poscarData)) : sortedStructures,
  [needsGeometry, sortedStructures]);
  const firstExportStructure = exportStructures[0];
  const previewName = firstExportStructure ? buildExportFilename(0, firstExportStructure, nameParts,
    String(exportStructures.length).length, secondObjPrefix, customNameParts) : '';

  // 导出
  const handleExport = useCallback(async () => {
    if (exportStructures.length === 0) return;
    const padding = String(exportStructures.length).length;
    if (exportFormat === 'zip') {
      const zip = new JSZip();
      exportStructures.forEach((s, i) => {
        const filename = buildExportFilename(i, s, nameParts, padding, secondObjPrefix, customNameParts);
        const stem = filename.slice(0, -'.vasp'.length);
        let uniqueName = filename;
        let suffix = 1;
        while (zip.file(uniqueName)) {
          uniqueName = `${stem}-${suffix}.vasp`;
          suffix++;
        }
        zip.file(uniqueName, s.poscarData!);
      });
      downloadBlob(await zip.generateAsync({ type: 'blob' }), `uspex-structures-${exportStructures.length}.zip`);
    } else if (exportFormat === 'seeds') {
      downloadBlob(new Blob([buildSeedsFile(exportStructures)], { type: 'text/plain' }), 'seeds.txt');
    } else if (exportFormat === 'csv') {
      downloadBlob(new Blob([structuresToCSV(exportStructures, { hasPareto, hasML, hasFingerprint })], { type: 'text/csv' }), 'structures.csv');
    } else if (exportFormat === 'json') {
      const project = filteredProject(useProjectStore.getState().exportProjectFile(), exportStructures);
      downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), `uspex-project-${systemInfo?.elements.join('-') ?? 'data'}.json`);
    }
  }, [exportStructures, exportFormat, nameParts, customNameParts, secondObjPrefix, hasPareto, hasML, hasFingerprint, systemInfo]);

  const toggleNamePart = (part: number) => {
    setNameParts(nameParts.includes(part) ? nameParts.filter((p) => p !== part) : [...nameParts, part].sort());
  };

  return (
    <div className="fade-in">
      <h1 style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>{t('filter.title')}</h1>

      <div className="filter-layout">
        {/* ── 左：筛选条件 ── */}
        <div className="card">
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>{t('filter.conditions')}</h3>

          <FilterEditor {...{groups, setGroups, tagStates, setTagStates, numericFields}} />

          {/* 匹配结果 */}
          <div role="status" style={{
            padding: 10, borderRadius: 6, fontSize: 13, fontWeight: 600,
            background: filteredStructures.length > 0 ? 'rgba(22,163,74,0.1)' : 'rgba(220,38,38,0.1)',
            color: filteredStructures.length > 0 ? 'var(--color-success)' : 'var(--color-danger)',
          }}>
            {filteredStructures.length > 0
              ? t('filter.matchCount', { count: filteredStructures.length })
              : t('filter.noMatch')}
          </div>
        </div>

        <FilterExportPanel
          t={t}
          exportFormat={exportFormat}
          setExportFormat={setExportFormat}
          nameParts={nameParts}
          customNameParts={customNameParts}
          setCustomNameParts={setCustomNameParts}
          numericFields={numericFields}
          sortKey={sortKey}
          sortReverse={sortReverse}
          previewName={previewName}
          exportCount={exportStructures.length}
          missingGeometryCount={filteredStructures.length - exportStructures.length}
          toggleNamePart={toggleNamePart}
          setSortKey={setSortKey}
          setSortReverse={setSortReverse}
          handleExport={handleExport}
        />
      </div>

      <FilterPreviewTable sortedStructures={sortedStructures} groups={groups} showGeometry={needsGeometry} t={t} />
    </div>
  );
}
