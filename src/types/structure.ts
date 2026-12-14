// ============================================================
//  Core data types for USPEX Analyzer
// ============================================================

/** Origin method for structure generation */
export type OriginMethod = string;

/** System dimensionality */
export type SystemType = 'unary' | 'binary' | 'ternary' | 'quaternary';

/** Optimization type */
export type OptimizationType = 'single' | 'multi';

/** Whether composition is variable or fixed */
export type CompositionMode = 'varcomp' | 'fixed';

/** USPEX's explicit retained-structure IDs, independent of any Fitness value. */
export interface UspexSelection {
  source: 'extended_convex_hull' | 'goodStructures' | 'goodStructures_POSCARS';
  ids: number[];
}

/** Numeric parser columns not represented by first-class Structure fields. */
export type ParserExtras = Record<string, number>;

/** Where a dynamic field is exposed from after parser normalization. */
export type DynamicFieldSource = 'structure' | 'extraProps' | 'parserExtras';

/** Metadata for UI-discovered dynamic fields such as USPEX 10.6 extras or 2D fields. */
export interface DynamicFieldMetadata {
  key: string;
  label: string;
  source: DynamicFieldSource;
  category: 'secondObjective' | '2d' | 'parserExtra' | 'ml' | 'core';
}

// ── Symmetry (moyo / spglib) ──────────────────────────────────

/**
 * One space-group determination produced by `@spglib/moyo-wasm` at a single
 * distance tolerance.
 *
 * The USPEX-native value is deliberately *not* duplicated here: it lives on
 * `Structure.spaceGroup` and is presented in the UI as `symm-USPEX`.
 */
export interface SymmetryPoint {
  /** Distance tolerance used for this determination, in Å. */
  symprec: number;
  /** ITA space-group number, 1–230. `0` when the analysis failed. */
  number: number;
  /** Hermann–Mauguin short symbol, e.g. `"I4/mmm"`. */
  symbol: string;
  /** Pearson symbol of the standardized cell, e.g. `"tI10"`. */
  pearson: string;
  /** Number of symmetry operations found in the input cell. */
  operations: number;
  /** Hall number (1–530) of the reported setting. */
  hallNumber: number;
}

/** Cached moyo symmetry analysis for a single structure. */
export interface SymmetryAnalysis {
  /** Schema + tolerance-set version; a mismatch triggers recomputation. */
  version: number;
  /** Tolerances actually used, ascending (Å). */
  symprecs: number[];
  /** One entry per tolerance, in the same order as `symprecs`. */
  points: SymmetryPoint[];
  /** Set when the POSCAR could not be converted or analysed. */
  error?: string;
}

/** Progress of the background full-project symmetry analysis. */
export interface SymmetryStatus {
  running: boolean;
  done: number;
  total: number;
}

/** Complete structure record — merges all file sources */
export interface Structure {
  clusterResult?: { composition: string; energy: number; secondDifference?: number; incomplete: boolean; missing: string; magic: boolean };
  // --- Identity ---
  id: number;
  formula: string;
  composition: number[];
  generation: number;

  // --- Thermodynamic (extended_convex_hull) ---
  enthalpy: number;            // eV/atom
  enthalpyTotal: number;       // eV (total, from Individuals)
  volume: number;              // Å³/atom
  volumeTotal: number;         // Å³ (total, from Individuals)
  fitness: number;             // Raw USPEX value; distance in eV/block, objective unit depends on source; NaN = missing
  /** Fixed-composition Fitness can be a signed optimization objective. */
  fitnessKind?: 'distance' | 'objective';
  spaceGroup: number;
  hullX: number[];             // composition coordinate(s): [x] for binary, [x1,x2] for ternary
  hullY: number;               // formation energy (eV/atom)

  // --- Origin / Genealogy ---
  origin: OriginMethod;
  parentIds: number[];
  parentEnthalpy: number;

  // --- Density (from Individuals / Pareto) ---
  density: number;             // g/cm³

  // --- Pareto (multi-objective) ---
  paretoFront: number;

  // --- Dynamic extra properties (second objective, etc.) ---
  // Keys: "{name}-Individuals" and "{name}-Pareto_ranking"
  extraProps?: ParserExtras;

  // --- ML Elastic Properties (from MLProperties) ---
  // NaN = this structure has no MLProperties row (see ML_PROPERTY_MISSING).
  // Real USPEX ML predictions can be negative — e.g. an unstable structure
  // with a negative bulk modulus — so never test these with `>= 0`.
  bulkModulus: number;        // GPa
  shearModulus: number;       // GPa
  youngModulus: number;       // GPa
  poissonRatio: number;
  pughRatio: number;
  vickersHardness: number;    // GPa
  fractureToughness: number;  // MPa·m^½

  // --- Fingerprint (from Individuals) ---
  qEntropy: number;           // Q_entr
  aOrder: number;             // A_order
  sOrder: number;             // S_order

  // --- KPOINTS ---
  kpoints?: number[];

  // --- POSCAR data ---
  poscarData?: string;
  latticeParams?: LatticeParams;

  // --- Symmetry (moyo / spglib precomputation) ---
  // `spaceGroup` above stays the USPEX-native Sym.group value; this holds the
  // multi-tolerance moyo determinations shown in the structure detail view.
  symmetry?: SymmetryAnalysis;

  // --- User annotations ---
  tags: string[];
  isUserAdded: boolean;
  notes: string;

  // --- Workshop group (set by HullWorkshop when merging multi-group data) ---
  groupId?: string;
  groupName?: string;
  groupColor?: string;

  // --- Convex hull reconstruction ---
  eForm: number;              // Formation energy; use formationEnergy() to distinguish missing from a physical -1.
  eHullRecons: number; // Distance to reconstructed hull (eV/atom), -1 = unconverged
}

export interface LatticeParams {
  a: number;
  b: number;
  c: number;
  alpha: number;
  beta: number;
  gamma: number;
}

/** Status flags for each USPEX output file */
export interface ParsedFileStatus {
  parameters: boolean;
  extended_convex_hull: boolean;
  good_structures: boolean;
  good_structures_poscars: boolean;
  individuals: boolean;
  pareto_ranking: boolean;
  ml_properties: boolean;
  origin: boolean;
  gathered_poscars: boolean;
  gathered_poscars_unrelaxed: boolean;
  convex_hull: boolean;
}

/** Global system information derived from parsed files */
export interface SystemInfo {
  paretoObjectives?: string[];
  paretoSourceGeneration?: number;
  paretoRevision?: number;
  elements: string[];
  /** Independent USPEX composition-block labels (e.g. ["MgO", "HfO2"]). */
  componentLabels?: string[];
  /** numSpecies rows expressed in the atomic element order. */
  compositionBasis?: number[][];
  /**
   * Which reference potentials were available when E_form was reconstructed.
   * `complete: false` means some components have no exact endmember phase, so
   * E_form / E_hull are undefined for every structure containing them: those
   * keep the -1 sentinel and must be shown as "not available", never as a
   * number derived from a pseudo-reference.
   */
  referenceInfo?: {
    kind: 'elemental' | 'component';
    unit: 'eV/atom' | 'eV/block';
    complete: boolean;
    labels: string[];
    missing: string[];
    reason: 'ok' | 'missing-endmember' | 'rank-deficient';
  };
  systemType: SystemType;
  optimizationType: OptimizationType;
  compositionMode: CompositionMode;
  secondObjectiveName: string;
  totalStructures: number;
  totalGenerations: number;
  stableCount: number;
  unconvergedCount: number;
  minEnthalpy: number;
  maxFitness: number;
  /** Which file was used as the primary data source for totalStructures */
  totalStructuresSource: string;
  /** Absent in saved projects whose Fitness may contain reconstructed values. */
  fitnessSemantics?: 'uspex-original';
  /** Absent when no authoritative USPEX retained-structure file was supplied. */
  uspexSelection?: UspexSelection;
  calculationType: number;         // 3-digit code from Parameters.txt
  externalPressure: number | null; // GPa, null if not specified
  isPickup: boolean;               // true if pickUpGen or pickUpFolder is non-zero
  pickUpGen: number;               // value of pickUpGen (0 = not a restart)
  pickUpFolder: number;            // value of pickUpFolder (0 = not a restart)
}

/** Tag definition */
export interface TagDefinition {
  id: string;
  nameKey: string;
  color: string;
}

// ── DataTable 筛选条件类型 ────────────────────────────────────
export type NumericFilterColumn = 'enthalpy' | 'enthalpyTotal' | 'fitness' | 'volume' | 'density' | 'spaceGroup' | 'generation'
  | 'paretoFront' | 'bulkModulus' | 'shearModulus' | 'youngModulus' | 'poissonRatio'
  | 'pughRatio' | 'vickersHardness' | 'fractureToughness' | 'qEntropy' | 'aOrder' | 'sOrder'
  | 'eForm' | 'eHullRecons';

export type TextFilterColumn = 'formula' | 'origin';

export interface NumericFilterCondition {
  kind: 'numeric';
  column: NumericFilterColumn;
  label: string;
  operator: '>' | '<' | '>=' | '<=' | '=';
  value: number;
}

export interface TextFilterCondition {
  kind: 'text';
  column: TextFilterColumn;
  label: string;
  operator: 'contains' | 'notContains' | 'equals' | 'notEquals';
  values: string[];
}

export interface NComponentsFilterCondition {
  kind: 'nComponents';
  label: string;
  value: 1 | 2 | 3 | 4;
}

export interface ElementFractionFilterCondition {
  kind: 'elementFraction';
  label: string;
  element: string;
  operator: '>' | '<' | '>=' | '<=' | '=';
  value: number;
}

export type TableFilterCondition =
  | NumericFilterCondition
  | TextFilterCondition
  | NComponentsFilterCondition
  | ElementFractionFilterCondition;

// ── Filter 统一条件类型（FilterPage 使用，持久化到 FilterStore）──
export type NumericOperator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';
export type CompOperator = '>' | '<' | '>=' | '<=' | '=';

export type UnifiedCondition =
  | { kind: 'numeric'; field: string; operator: NumericOperator; value: number }
  | { kind: 'text'; field: 'formula' | 'origin'; operator: 'contains' | 'notContains' | 'equals' | 'notEquals'; values: string[] }
  | { kind: 'nComponents'; value: 1 | 2 | 3 | 4 }
  | { kind: 'elementFraction'; element: string; operator: CompOperator; value: number };

/** A group of UnifiedConditions joined by AND; groups are joined by OR */
export interface UnifiedConditionGroup {
  id: string;
  conditions: UnifiedCondition[];
}

/** A group of TableFilterConditions joined by AND; groups are joined by OR */
export interface TableFilterGroup {
  id: string;
  conditions: TableFilterCondition[];
}

/** Filter condition for advanced querying */
export interface FilterCondition {
  field: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains';
  value: number | string | number[] | string[];
}

/** Saved filter preset */
export interface FilterPreset {
  id: string;
  name: string;
  conditions: FilterCondition[];
}

/** Convex hull generation snapshot */
export interface HullGeneration {
  generation: number;
  entries: HullGenerationEntry[];
}

export interface HullGenerationEntry {
  composition: number[];
  enthalpy: number;
}

// ============================================================
//  File-specific parsed data types (intermediate)
// ============================================================

export interface ParsedParameters {
  elements: string[];
  /** Independent numSpecies rows expressed in the atomic element order. */
  componentCompositions: number[][];
  /** Formula labels derived from componentCompositions. */
  componentLabels: string[];
  /** Whether every declared numSpecies row is a valid non-negative integer block. */
  numSpeciesValid: boolean;
  calculationType: number;       // 3-digit: hundreds=dimension, tens=molecule, ones=varcomp
  optType: (number | string)[];             // [1]=single-obj enthalpy, [1,1201]=multi-obj
  isVarcomp: boolean;            // derived: calculationType % 10 === 1
  numComponents: number;         // independent composition components (numSpecies rows for varcomp, otherwise atomType count)
  externalPressure: number | null; // GPa, from "100 : ExternalPressure"
  isPickup: boolean;               // true if pickUpGen or pickUpFolder is non-zero
  pickUpGen: number;               // value of pickUpGen (0 = not a restart)
  pickUpFolder: number;            // value of pickUpFolder (0 = not a restart)
}

export interface ParsedExtendedHull {
  id: number;
  composition: number[];
  enthalpy: number;
  volume: number;           // 3D: Volumes, 2D: 0 (no such column)
  fitness: number;
  symm: number;
  x: number[];              // [x] for binary, [x1, x2] for ternary
  y: number;
  /** 2D structure search fields (0 when not present) */
  thickness: number;        // Thickness (Å)
  surfArea: number;         // Surf_Area / Surf_area from hull
  /** Any extra numeric columns not covered by the standard set */
  extras: ParserExtras;
}

export interface ParsedIndividual {
  generation: number;
  id: number;
  origin: OriginMethod;
  composition: number[];
  enthalpy: number;       // total eV
  volume: number;         // total Å³ (3D) / 0 for 2D
  density: number;        // g/cm³ (3D) / 0 for 2D
  parentIds?: number[];   // USPEX25 embeds parents directly in Individuals
  secondObjectiveValue: number;
  /** 2D structure search fields (0 when not present) */
  thickness: number;      // Thick (Å)
  surfArea: number;       // Surf_area (Å²)
  specSurfArea: number;   // Spec_surf_area (m²/g)
  indFitness: number;     // Fitness from Individuals (differs from hull fitness)
  /** Any extra numeric columns not covered by the standard set */
  extras: ParserExtras;
  kpoints: number[];
  symm: number;
  qEntropy: number;
  aOrder: number;
  sOrder: number;
}

export interface ParsedPareto {
  paretoFront: number;
  id: number;
  origin: string;
  composition: number[];
  enthalpy: number;
  volume: number;
  density: number;
  secondObjectiveValue: number;
  convexHull: number;
  symm: number;
}

export interface ParsedMLProperties {
  id: number;
  bulkModulus: number;
  shearModulus: number;
  youngModulus: number;
  poissonRatio: number;
  pughRatio: number;
  vickersHardness: number;
  fractureToughness: number;
}

export interface ParsedOrigin {
  id: number;
  origin: OriginMethod;
  enthalpy: number;
  parentEnthalpy: number;
  parentIds: number[];
}

export interface ParsedPoscar {
  id: number;
  header: string;
  poscarText: string;
  symm: number;
  formula: string;
  latticeParams?: LatticeParams;
  elements: string[];
  atomCounts: number[];
}

// ============================================================
//  Project file format (for save/load)
// ============================================================

export interface ProjectFile {
  version: string;
  projectId?: string;   // stable unique ID, generated once at creation
  created: string;
  projectName?: string;
  lastModified: string;
  systemInfo: SystemInfo;
  structures: Structure[];
  userAddedStructures: Structure[];
  tags: TagDefinition[];
  filterPresets: FilterPreset[];
  hullGenerations?: HullGeneration[];
  /** Which files were originally parsed (persisted for project restore) */
  parsedFiles?: ParsedFileStatus;
  /**
   * Explorer axis titles/ranges belong to the project they were typed in —
   * field keys and numeric ranges differ per system, so they travel with the
   * project file instead of living in the global chart-settings store.
   */
  explorerAxisLabels?: Record<string, string>;
  explorerAxisRanges?: Record<string, AxisRangeSetting>;
}

/** User-typed min/max for one Explorer axis, keyed by field key. */
export interface AxisRangeSetting {
  min: string;
  max: string;
}

// ============================================================
//  File detection
// ============================================================

export type USPEXFileType =
  | 'parameters'
  | 'extended_convex_hull'
  | 'best_clusters'
  | 'magic_clusters'
  | 'individuals_extended'
  | 'individuals_all'
  | 'good_structures'
  | 'good_structures_poscars'
  | 'individuals'
  | 'pareto_ranking'
  | 'ml_properties'
  | 'origin'
  | 'gathered_poscars'
  | 'gathered_poscars_unrelaxed'
  | 'convex_hull'
  | 'project_json'
  | 'unknown';

export interface DetectedFile {
  file: File;
  type: USPEXFileType;
  confidence: number;
  displayName: string;
  description: string;
  recordCount?: number;
}

// ============================================================
//  Export options
// ============================================================

export interface CustomNamePart {
  id: string;      // crypto.randomUUID() — stable React key
  label: string;   // user-typed prefix, e.g. "Gen"
  field: string;   // numeric field key on Structure, e.g. "generation"
}

export interface ExportOptions {
  format: 'zip' | 'seeds' | 'csv' | 'json';
  nameParts: number[];          // 1=index, 2=ID, 3=SG, 4=fitness, 5=2nd obj, 6=formula
  customNameParts: CustomNamePart[];
  sortKey?: string;
  sortReverse?: boolean;
  secondObjPrefix: string;
  includeUserAdded: boolean;
}

// ============================================================
//  Chart / visualization helpers
// ============================================================

export interface HullEdge {
  p1: [number, number];
  p2: [number, number];
  comp1: number[];
  comp2: number[];
}

export interface HullFace {
  vertices: [number, number, number];  // indices into point array
  normal: [number, number, number];
}

/** Explorer axis option */
export interface AxisOption {
  key: string;
  labelKey: string;          // i18n key
  unit?: string;
  type: 'numeric' | 'categorical';
  accessor: (s: Structure) => number | string | undefined;
}
