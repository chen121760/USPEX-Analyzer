import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '@/store/useProjectStore';
import { ML_FIELD_KEYS, ML_FIELD_I18N } from '@/lib/constants';
import { collectDynamicFieldKeys } from '@/domain/structure/dynamicFields';
import { hasMLProperties } from '@/domain/structure/mlProperties';
import type { Structure, SystemInfo, UnifiedCondition, NumericOperator, CompOperator, UnifiedConditionGroup } from '@/types/structure';
import {
  DataTableFilterBuilder,
  type FilterKind,
  type TextFilterField,
  type TextFilterOperator,
} from '@/modules/DataTable/components/DataTableFilterBuilder';
import { UnifiedTagFilter } from '@/components/filters/UnifiedTagFilter';

export function useFilterFields(structures: Structure[], systemInfo: SystemInfo | null) {
  // 动态数值字段列表（根据实际数据判断）
  const isVarcomp     = systemInfo?.compositionMode === 'varcomp';
  const hasPareto      = systemInfo?.optimizationType === 'multi';
  const hasML          = hasMLProperties(structures);
  const hasFingerprint = structures.some((s) => s.qEntropy > 0);

  const extraPropKeys = useMemo(() => collectDynamicFieldKeys(structures), [structures]);

  const numericFields = useMemo(() => {
    const base = ['fitness', 'enthalpy', 'enthalpyTotal', 'volume', 'density', 'spaceGroup', 'generation'];
    if (isVarcomp)      base.push('eForm', 'eHullRecons');
    if (hasPareto)      base.push('paretoFront');
    if (hasML)          base.push(...ML_FIELD_KEYS);
    if (hasFingerprint) base.push('qEntropy', 'aOrder', 'sOrder');
    base.push(...extraPropKeys);
    return base;
  }, [isVarcomp, hasPareto, hasML, hasFingerprint, extraPropKeys]);

  return { hasPareto, hasML, hasFingerprint, numericFields };
}

type Tags = Record<string, 'include' | 'exclude'>;
export function FilterEditor({ groups, setGroups, tagStates, setTagStates, numericFields }: {
  groups: UnifiedConditionGroup[]; setGroups: (groups: UnifiedConditionGroup[]) => void;
  tagStates: Tags; setTagStates: (tags: Tags) => void; numericFields: string[];
}) {
  const { t } = useTranslation();
  const { structures, tags, systemInfo } = useProjectStore();
  const elements = systemInfo?.elements ?? [];
  // 当前追加目标组 ID（null = 追加到最后一组，或新建）
  const [targetGroupId, setTargetGroupId] = useState<string | null>(null);

  // 条件构建器的临时状态
  const [condKind, setCondKind] = useState<FilterKind>('numeric');
  const [numField, setNumField] = useState(() => numericFields[0]);
  const [numOp, setNumOp] = useState<NumericOperator>('lte');
  const [numVal, setNumVal] = useState('');
  const [textField, setTextField] = useState<TextFilterField>('formula');
  const [textOp, setTextOp] = useState<TextFilterOperator>('contains');
  const [textInput, setTextInput] = useState('');
  const [nComp, setNComp] = useState<1 | 2 | 3 | 4>(2);
  const [elemEl, setElemEl] = useState('');
  const [elemOp, setElemOp] = useState<CompOperator>('>');
  const [elemVal, setElemVal] = useState('');

  const textFilterColumns = useMemo(() => [
    { key: 'formula' as const, label: t('col.formula') },
    { key: 'origin' as const, label: t('col.origin') },
  ], [t]);
  const textColumnOptions = useMemo(() => ({
    formula: [...new Set(structures.map((structure) => structure.formula))].sort(),
    origin: [...new Set(structures.map((structure) => structure.origin))].sort(),
  }), [structures]);
  const numericFilterColumns = useMemo(() => numericFields.map((field) => ({
    key: field,
    label: field in ML_FIELD_I18N
      ? t(ML_FIELD_I18N[field as keyof typeof ML_FIELD_I18N])
      : (t(`col.${field}`) === `col.${field}` ? field : t(`col.${field}`)),
  })), [numericFields, t]);

  // 添加条件：追加到 targetGroupId 指定的组，或最后一组，或新建第一组
  const addCondition = (newCond: UnifiedCondition, forceNewGroup = false) => {
    if (forceNewGroup) {
      // 明确新建 OR 组
      const newGroup: UnifiedConditionGroup = { id: crypto.randomUUID(), conditions: [newCond] };
      setGroups([...groups, newGroup]);
      setTargetGroupId(null);
    } else if (targetGroupId !== null) {
      // 追加到指定组
      setGroups(groups.map((g) =>
          g.id === targetGroupId ? { ...g, conditions: [...g.conditions, newCond] } : g
      ));
    } else if (groups.length > 0) {
      // 追加到最后一组
      const last = groups[groups.length - 1];
      setGroups(groups.map((g) =>
          g.id === last.id ? { ...g, conditions: [...g.conditions, newCond] } : g
      ));
    } else {
      // 没有任何组，新建第一组
      const newGroup: UnifiedConditionGroup = { id: crypto.randomUUID(), conditions: [newCond] };
      setGroups([newGroup]);
    }
  };

  return <>
          <div style={{ marginBottom: 14 }}>
            <UnifiedTagFilter
              t={t}
              tags={tags}
              structures={structures}
              tagStates={tagStates}
              setTagStates={setTagStates}
            />
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 5 }}>{t('filter.tagFilterHint')}</div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
            <DataTableFilterBuilder
              t={t}
              colKind={condKind}
              setColKind={setCondKind}
              filterNumCol={numField}
              setFilterNumCol={setNumField}
              filterNumOp={numOp}
              setFilterNumOp={setNumOp}
              filterNumVal={numVal}
              setFilterNumVal={setNumVal}
              numericFilterColumns={numericFilterColumns}
              filterTextCol={textField}
              setFilterTextCol={setTextField}
              filterTextOp={textOp}
              setFilterTextOp={setTextOp}
              filterTextInput={textInput}
              setFilterTextInput={setTextInput}
              textFilterColumns={textFilterColumns}
              textColumnOptions={textColumnOptions}
              filterNComp={nComp}
              setFilterNComp={setNComp}
              filterElemEl={elemEl}
              setFilterElemEl={setElemEl}
              filterElemOp={elemOp}
              setFilterElemOp={setElemOp}
              filterElemVal={elemVal}
              setFilterElemVal={setElemVal}
              elements={elements}
              filterGroups={groups}
              setFilterGroups={setGroups}
              targetGroupId={targetGroupId}
              setTargetGroupId={setTargetGroupId}
              addToGroup={addCondition}
              onResetFilters={() => { setGroups([]); setTagStates({}); setTargetGroupId(null); }}
            />
          </div>

  </>;
}
