import { normalizeColumnName, tokenizeDataRow } from './headerUtils';
/**
 * Master parser index.
 *
 * Orchestrates individual file parsers and merges their results into
 * a unified Structure[] array that powers the entire application.
 */

import type {
  Structure,
  SystemInfo,
  SystemType,
  OptimizationType,
  CompositionMode,
  UspexSelection,
  USPEXFileType,
  DetectedFile,
  HullGeneration,
  ParsedExtendedHull,
  ParsedIndividual,
  ParsedPareto,
  ParsedMLProperties,
  ParsedOrigin,
  ParsedPoscar,
  OriginMethod,
} from '@/types/structure';

import { parseParameters } from './parametersParser';
import type { ParsedParameters } from '@/types/structure';
import { parseExtendedConvexHull } from './extendedHullParser';
import { parseIndividuals, type IndividualsParseResult } from './individualsParser';
import { parseParetoRanking, type ParetoParseResult } from './paretoParser';
import { parseMLProperties } from './mlPropertiesParser';
import { parseOrigin } from './originParser';
import { parseGatheredPoscars } from './poscarParser';
import { parseRetainedStructureIds, parseRetainedStructureTable } from './retainedStructuresParser';
import { parseConvexHullGenerations } from './convexHullParser';
import {
  buildFormula,
  componentFractionsFromComposition,
  compositionBasisRank,
  totalAtoms,
} from './compositionUtils';
import { reconstructHullStructures } from '@/domain/hull/reconstructHull';
import { ML_PROPERTY_MISSING } from '@/domain/structure/mlProperties';
import { ML_FIELD_KEYS, type MLFieldKey } from '@/lib/constants';

// Re-export individual parsers for direct use
export {
  parseParameters,
  parseExtendedConvexHull,
  parseIndividuals,
  parseParetoRanking,
  parseMLProperties,
  parseOrigin,
  parseGatheredPoscars,
  parseRetainedStructureIds,
  parseRetainedStructureTable,
  parseConvexHullGenerations,
};

/** File contents keyed by detected type */
export interface FileContents {
  parameters?: string;
  extended_convex_hull?: string;
  good_structures?: string;
  good_structures_poscars?: string;
  individuals?: string;
  pareto_ranking?: string;
  ml_properties?: string;
  origin?: string;
  gathered_poscars?: string;
  gathered_poscars_unrelaxed?: string;
  convex_hull?: string;
}

/** Result of the full parsing pipeline */
export interface ParseResult {
  structures: Structure[];
  systemInfo: SystemInfo;
  hullGenerations: HullGeneration[];
  warnings: string[];
}

/**
 * One step of the parsing pipeline, published so the UI can show real progress
 * instead of an indefinite spinner.
 *
 * The parser stays free of translations: it reports the i18n *key* for the
 * headline plus the machine-readable file type, and the caller resolves the
 * display name from the files it detected.
 *
 * `progress` is the fraction of the pipeline that has already completed.  The
 * weights are tuned against a real run (7677 structures, ~4.2 s) so the bar
 * advances roughly in proportion to the time each step takes — most of the
 * cost is reading `Individuals` and `gatheredPOSCARS`, then rebuilding the hull.
 */
export interface ParseProgress {
  /** i18n key for the headline, e.g. `loadStage.parsing`. */
  stage: string;
  /**
   * Completed fraction of the pipeline, in [0, 1], or `null` when the step
   * cannot report one. `null` makes the overlay fall back to its indeterminate
   * (sliding) bar instead of freezing a number it cannot know.
   */
  progress: number | null;
  /** The file that just finished parsing, when the step is per-file. */
  fileType?: USPEXFileType;
  /** How many items the step is working on, when it can say. */
  count?: number;
  /** i18n key used to render `count`; defaults to `loadStage.structures`. */
  detailKey?: string;
}

export type ParseProgressHandler = (progress: ParseProgress) => void | Promise<void>;

/**
 * How far the bar has moved once each file has been read.
 *
 * These are the measured time shares of a real 7677-structure run (~0.5 s of
 * file work): reading `gatheredPOSCARS` and `Individuals` dominates, every other
 * file is noise. Absent files are simply skipped, so the numbers stay monotonic
 * for any combination of inputs.
 */
const FILE_PROGRESS: ReadonlyArray<readonly [USPEXFileType, number]> = [
  ['parameters', 0.01],
  ['extended_convex_hull', 0.02],
  ['good_structures', 0.025],
  ['individuals', 0.20],
  ['pareto_ranking', 0.21],
  ['ml_properties', 0.26],
  ['origin', 0.31],
  ['gathered_poscars', 0.55],
  ['good_structures_poscars', 0.555],
  ['convex_hull', 0.56],
];

/** Progress published when the merge into Structure records begins. */
const MERGE_START = 0.65;
/** Progress published when SystemInfo is assembled (the last step). */
const FINALIZE_START = 0.99;

function inferElementsFromPoscars(poscarMap: Map<number, ParsedPoscar>): string[] {
  const elements: string[] = [];

  for (const poscar of poscarMap.values()) {
    for (const element of poscar.elements) {
      if (!elements.includes(element)) {
        elements.push(element);
      }
    }
  }

  return elements;
}

function inferSystemTypeFromCompositionLength(compositionLength: number): SystemType {
  if (compositionLength <= 1) return 'unary';
  if (compositionLength === 2) return 'binary';
  if (compositionLength === 3) return 'ternary';
  return 'quaternary';
}

function inferHullCoordinates(
  composition: number[],
  systemType: SystemType,
  compositionBasis: number[][] = [],
): number[] {
  if (compositionBasis.length > 0) {
    const componentFractions = componentFractionsFromComposition(composition, compositionBasis);
    return componentFractions && componentFractions.length >= 2
      ? componentFractions.slice(1)
      : [Number.NaN];
  }

  const nAtoms = totalAtoms(composition);
  if (nAtoms <= 0) return [0];
  if (systemType === 'binary' && composition.length === 2) {
    return [composition[1] / nAtoms];
  }
  if (systemType === 'ternary' && composition.length >= 3) {
    return composition.slice(1).map((count) => count / nAtoms);
  }
  if (systemType === 'quaternary' && composition.length >= 4) {
    return composition.slice(1).map((count) => count / nAtoms);
  }
  return [0];
}

/**
 * MLProperties-derived fields for one structure.
 *
 * An empty MLProperties row lookup yields `NaN` for every field — see
 * `ML_PROPERTY_MISSING`.  Do not use `-1` (or any negative value) as the
 * "missing" marker: USPEX ML predictions really can be negative.
 */
function mlPropertiesFor(ml: ParsedMLProperties | undefined): Record<MLFieldKey, number> {
  const values = {} as Record<MLFieldKey, number>;
  for (const key of ML_FIELD_KEYS) {
    const value = ml?.[key];
    values[key] = typeof value === 'number' && Number.isFinite(value)
      ? value
      : ML_PROPERTY_MISSING;
  }
  return values;
}

/**
 * Pin the plain second-objective column to the value USPEX wrote in
 * `Individuals`.
 *
 * A larger-is-better custom property is written as the raw value in
 * `Pareto_ranking` and kept as the **negated copy** in the `Individuals` column,
 * so the Analyzer exposes `{name}-Individuals` (negated) and
 * `{name}-Pareto_ranking` (raw), and defines the plain `{name}` column to be the
 * `Individuals` copy.
 *
 * `extraProps` also absorbs every unrecognised column of the hull and
 * `Individuals` files, so the plain key is assigned *after* those merges instead
 * of relying on `Object.assign` order: a hull file that happens to carry its own
 * (positive) `Property_X` must not win.  A structure with no `Individuals` row
 * (hull-only) keeps whatever the hull file supplied rather than being blanked.
 */
function pinSecondObjectiveColumn(
  extraProps: Record<string, number>,
  secondObjectiveName: string,
  individual: { extras: Record<string, number> } | undefined,
): void {
  if (secondObjectiveName === '' || individual === undefined) return;
  const individualsValue = individual.extras[secondObjectiveName];
  if (individualsValue !== undefined) {
    extraProps[secondObjectiveName] = individualsValue;
  }
}

function hasIndividualsFitnessColumn(result: IndividualsParseResult): boolean {
  return result.midColNames.some(name => ['fitness', 'eabovehull'].includes(normalizeColumnName(name)));
}

function stoichiometryKey(composition: number[]): string {
  // Atomic counts are integers. Reduce them before comparing: [4, 8] and
  // [3, 6] are the same fixed composition in different-sized unit cells.
  // Integer GCD avoids rounding a normalized fraction (e.g. 1 / 3).
  if (composition.length === 0
    || !composition.every((count) => Number.isSafeInteger(count) && count >= 0)
    || !composition.some((count) => count > 0)) return composition.join(',');

  const gcd = (a: number, b: number): number => {
    while (b !== 0) [a, b] = [b, a % b];
    return a;
  };
  const divisor = composition.reduce(gcd, 0);
  return composition.map((count) => count / divisor).join(',');
}

function inferCompositionModeFromCompositions(compositions: number[][]): CompositionMode {
  return new Set(compositions.map(stoichiometryKey)).size > 1 ? 'varcomp' : 'fixed';
}

function inferCompositionModeFromIndividuals(
  individualsResult: IndividualsParseResult | null,
): CompositionMode {
  return inferCompositionModeFromCompositions(
    individualsResult?.data.map((individual) => individual.composition) ?? [],
  );
}

/**
 * Run the full parsing pipeline on all detected files.
 *
 * Asynchronous only because of `onProgress`: the caller's handler is awaited at
 * every step boundary, which is what lets a UI paint a determinate progress bar
 * while the parsing itself keeps blocking the main thread.  Without a handler
 * the function resolves on the next microtask and nothing else changes.
 */
export async function parseAllFiles(
  detectedFiles: DetectedFile[],
  fileContents: Map<USPEXFileType, string>,
  onProgress?: ParseProgressHandler,
): Promise<ParseResult> {
  const warnings: string[] = [];

  const report = async (progress: ParseProgress): Promise<void> => {
    if (!onProgress) return;
    await onProgress(progress);
  };
  const fileProgress = (fileType: USPEXFileType): number =>
    FILE_PROGRESS.find(([type]) => type === fileType)?.[1] ?? 0;
  const reportFile = (fileType: USPEXFileType) =>
    report({ stage: 'loadStage.parsing', progress: fileProgress(fileType), fileType });

  // ---- Step 1: Parse each file ----

  // Parameters.txt
  let paramsResult: ParsedParameters | null = null;
  const paramContent = fileContents.get('parameters');
  if (paramContent) {
    paramsResult = parseParameters(paramContent);
    if (!paramsResult.numSpeciesValid) {
      warnings.push(
        'Invalid numSpecies block: every row must contain one non-negative integer count per atomType entry',
      );
    }
    await reportFile('parameters');
  }

  // Elements: primary from Parameters.txt, with POSCAR fallback below.
  let elements = paramsResult?.elements ?? [];
  const compositionBasis = paramsResult?.componentCompositions ?? [];
  const componentLabels = paramsResult?.componentLabels ?? [];
  const basisRank = compositionBasisRank(compositionBasis);
  if (compositionBasis.length > 0 && basisRank < compositionBasis.length) {
    warnings.push(
      `numSpecies composition blocks are linearly dependent (rank ${basisRank} of ${compositionBasis.length}); block coordinates and reconstructed hull energies are not uniquely recoverable`,
    );
  }
  if (compositionBasis.length > 4) {
    warnings.push(
      `USPEX Analyzer supports visualization up to four composition blocks; found ${compositionBasis.length}`,
    );
  }

  // Extended convex hull (primary data source for varcomp)
  let hullData: ParsedExtendedHull[] = [];
  const hullContent = fileContents.get('extended_convex_hull');
  const hasHullSource = fileContents.has('extended_convex_hull');
  if (hasHullSource) {
    hullData = parseExtendedConvexHull(hullContent ?? '');
    await reportFile('extended_convex_hull');
  }
  // Capture only the actual USPEX rows, before Individuals can supply a
  // fallback structure list. Missing Fitness never changes membership.
  const retainedHullIds = [...new Set(hullData.map((row) => row.id))]
    .filter((id) => Number.isSafeInteger(id) && id > 0);

  const hasGoodStructures = fileContents.has('good_structures');
  let retainedFixedIds: number[] = [];
  let retainedFixedFitness = new Map<number, number>();
  if (hasGoodStructures) {
    const retainedTable = parseRetainedStructureTable(fileContents.get('good_structures') ?? '');
    retainedFixedIds = retainedTable.ids;
    retainedFixedFitness = retainedTable.fitness;
    if (retainedFixedIds.length === 0) {
      warnings.push('goodStructures contains no recognizable retained ID rows — the workshop selection remains empty');
    }
    await reportFile('good_structures');
  }

  // Individuals
  let individualsResult: IndividualsParseResult | null = null;
  const extendedIndividuals = fileContents.get('individuals_extended');
  const indContent = fileContents.get('individuals') ?? extendedIndividuals ?? fileContents.get('individuals_all');
  if (indContent) {
    individualsResult = parseIndividuals(indContent);
    if (extendedIndividuals && extendedIndividuals !== indContent) {
      const extended = new Map(parseIndividuals(extendedIndividuals).data.map(row => [row.id, row]));
      for (const row of individualsResult.data) {
        const details = extended.get(row.id);
        if (!details || row.composition.join(',') !== details.composition.join(',')) continue;
        row.density = details.density;
        row.extras = { ...row.extras, ...details.extras };
      }
    }
    await reportFile('individuals');
  }

  // Pareto ranking
  let paretoResult: ParetoParseResult | null = null;
  const paretoContent = fileContents.get('pareto_ranking');
  if (paretoContent) {
    paretoResult = parseParetoRanking(paretoContent);
    await reportFile('pareto_ranking');
  }

  // ML Properties
  let mlData: ParsedMLProperties[] = [];
  const mlContent = fileContents.get('ml_properties');
  if (mlContent) {
    mlData = parseMLProperties(mlContent);
    await reportFile('ml_properties');
  }

  // Origin
  let originData: ParsedOrigin[] = [];
  const originContent = fileContents.get('origin');
  if (originContent) {
    originData = parseOrigin(originContent);
    await reportFile('origin');
  }

  // POSCAR data
  let poscarMap = new Map<number, ParsedPoscar>();
  const poscarContent = fileContents.get('gathered_poscars');
  if (poscarContent) {
    poscarMap = parseGatheredPoscars(poscarContent);
    await reportFile('gathered_poscars');
  }

  const hasGoodPoscars = fileContents.has('good_structures_poscars');
  const retainedPoscarIds: number[] = [];
  const retainedPoscarMap = new Map<number, ParsedPoscar>();
  if (hasGoodPoscars) {
    const goodPoscars = parseGatheredPoscars(fileContents.get('good_structures_poscars') ?? '');
    for (const [id, poscar] of goodPoscars) {
      if (!Number.isSafeInteger(id) || id <= 0 || poscar.elements.length === 0
        || poscar.atomCounts.length !== poscar.elements.length
        || !poscar.atomCounts.every((count) => Number.isSafeInteger(count) && count >= 0)
        || !poscar.atomCounts.some((count) => count > 0)) continue;
      retainedPoscarIds.push(id);
      retainedPoscarMap.set(id, poscar);
      // The ordinary geometry collection takes precedence. Good-structure
      // geometry only fills a missing block; it never creates an energy row.
      if (!poscarMap.has(id)) poscarMap.set(id, poscar);
    }
    if (retainedPoscarIds.length === 0) {
      warnings.push('goodStructures_POSCARS contains no recognizable retained structures — the workshop selection remains empty');
    }
    await reportFile('good_structures_poscars');
  }
  if (poscarMap.size === 0) {
    warnings.push('No usable gatheredPOSCARS or goodStructures_POSCARS data — structure viewing will be unavailable');
  }
  if (hasGoodStructures && hasGoodPoscars) {
    const tableIds = new Set(retainedFixedIds);
    if (retainedPoscarIds.length !== tableIds.size
      || retainedPoscarIds.some((id) => !tableIds.has(id))) {
      warnings.push('goodStructures and goodStructures_POSCARS have different retained IDs — using the goodStructures table as the authoritative selection');
    }
  }

  const poscarElements = inferElementsFromPoscars(poscarMap);
  if (elements.length === 0 && poscarElements.length > 0) {
    elements = poscarElements;
  }

  // Convex hull generations
  let hullGenerations: HullGeneration[] = [];
  const hullGenContent = fileContents.get('convex_hull');
  if (hullGenContent) {
    hullGenerations = parseConvexHullGenerations(hullGenContent);
    await reportFile('convex_hull');
  }

  // ---- Step 1b: Determine system properties ----
  // Priority: Parameters.txt → inference from file presence/content

  let systemType: SystemType = 'binary';
  let optimizationType: OptimizationType = 'single';
  let compositionMode: CompositionMode = 'varcomp';
  let secondObjectiveName = '';

  if (paramsResult) {
    // From Parameters.txt
    const numComp = paramsResult.numComponents;
    if (numComp >= 4) systemType = 'quaternary';
    else if (numComp === 3) systemType = 'ternary';
    else if (numComp === 2) systemType = 'binary';
    else if (numComp === 1) systemType = 'unary';

    compositionMode = paramsResult.isVarcomp ? 'varcomp' : 'fixed';
    optimizationType = paramsResult.optType.length > 1 ? 'multi' : 'single';
  }

  // Fallback inference when Parameters.txt is missing or incomplete
  if (!paramsResult || paramsResult.numComponents === 0) {
    // systemType from composition length
    const compLen = hullData.length > 0
      ? hullData[0].composition.length
      : individualsResult && individualsResult.data.length > 0
        ? individualsResult.data[0].composition.length
        : 0;
    systemType = inferSystemTypeFromCompositionLength(compLen);
  }

  if (!paramsResult) {
    // compositionMode from hull file presence or actual Individuals diversity
    compositionMode = hasHullSource ? 'varcomp' : inferCompositionModeFromIndividuals(individualsResult);
    // optimizationType from Pareto file presence
    const hasPareto = paretoResult !== null && paretoResult.data.length > 0;
    optimizationType = hasPareto ? 'multi' : 'single';
  } else {
    const inferredCompositionMode = inferCompositionModeFromCompositions([
      ...hullData.map((row) => row.composition),
      ...(individualsResult?.data.map((row) => row.composition) ?? []),
    ]);
    if (inferredCompositionMode === 'varcomp' && compositionMode !== 'varcomp') {
      warnings.push('Parameters indicate fixed composition, but parsed structures contain multiple stoichiometries; using variable-composition mode');
      compositionMode = 'varcomp';
    }
  }

  // Second objective name from Pareto or Individuals
  secondObjectiveName =
    paretoResult?.secondObjectiveName ??
    individualsResult?.secondObjectiveName ??
    '';

  // If Pareto-ranking data is present, treat as multi-objective even when
  // Parameters.txt has single optType (e.g. "1 min_x").  This covers runs
  // where Property_X or similar extra columns were added to the ranking file
  // without changing the optType declaration.
  if (optimizationType === 'single' && paretoResult !== null && paretoResult.data.length > 0) {
    optimizationType = 'multi';
  }

  if (paretoResult?.objectives) optimizationType = 'multi';

  let uspexSelection: UspexSelection | undefined;
  if (compositionMode === 'varcomp' && hasHullSource) {
    uspexSelection = { source: 'extended_convex_hull', ids: retainedHullIds };
  } else if (compositionMode === 'fixed' && hasGoodStructures) {
    uspexSelection = { source: 'goodStructures', ids: retainedFixedIds };
  } else if (compositionMode === 'fixed' && hasGoodPoscars) {
    uspexSelection = { source: 'goodStructures_POSCARS', ids: retainedPoscarIds };
  }
  if (!uspexSelection) {
    warnings.push(compositionMode === 'fixed'
      ? 'No goodStructures or goodStructures_POSCARS file supplied — fixed-composition USPEX retained IDs cannot be verified for workshop import'
      : 'No extended_convex_hull file supplied — variable-composition USPEX retained IDs cannot be verified for workshop import');
  }

  const fixedObjectiveFitness = (id: number, individual?: ParsedIndividual): number => {
    if (individual && Number.isFinite(individual.extras.opt_property)) return individual.extras.opt_property;
    if (individual && individualsResult && hasIndividualsFitnessColumn(individualsResult)
      && Number.isFinite(individual.indFitness)) return individual.indFitness;
    return retainedFixedFitness.get(id) ?? Number.NaN;
  };

  // ---- Step 1c: If no extended_convex_hull but have Individuals, build from Individuals ----

  if (hullData.length === 0 && individualsResult) {
    if (compositionMode === 'fixed') {
      warnings.push('Fixed composition — no convex hull. Building structure list from Individuals file');
    } else if (hullContent) {
      warnings.push(
        'extended_convex_hull has no data rows (interrupted run?) — rebuilding the hull and Ed from Individuals instead of using USPEX output',
      );
    } else {
      warnings.push('extended_convex_hull file not found — rebuilding the hull and Ed from Individuals');
    }
    const hasIndividualsFitness =
      hasIndividualsFitnessColumn(individualsResult);
    hullData = individualsResult.data.map((ind) => ({
      id: ind.id,
      composition: ind.composition,
      enthalpy: ind.enthalpy / Math.max(1, totalAtoms(ind.composition)),
      volume: ind.volume / Math.max(1, totalAtoms(ind.composition)),
      // No fabricated hull distance: without USPEX's own Ed the value is
      // unknown (NaN). Step 3c writes computed distances only to eHullRecons.
      // "E/atom minus the run's lowest E/atom" is not a variable-composition hull
      // distance — for a multi-element system it makes the most cohesive pure
      // element the only stable phase.
      fitness: compositionMode === 'fixed'
        ? fixedObjectiveFitness(ind.id, ind)
        : hasIndividualsFitness && Number.isFinite(ind.indFitness) ? ind.indFitness : Number.NaN,
      symm: ind.symm,
      x: inferHullCoordinates(ind.composition, systemType, compositionBasis),
      y: 0,
      thickness: ind.thickness / Math.max(1, totalAtoms(ind.composition)),
      surfArea: ind.surfArea / Math.max(1, totalAtoms(ind.composition)),
      extras: {},
    }));
  } else if (hullData.length === 0 && !individualsResult) {
    warnings.push('No extended_convex_hull or Individuals file found — very limited functionality');
  }

  // Override systemType from actual composition data if Parameters.txt was wrong/missing.
  // A numSpecies basis intentionally decouples the number of independent
  // components from the number of atomic elements (e.g. MgO-HfO2 is a
  // pseudo-binary system represented by three atomic composition columns).
  if (hullData.length > 0) {
    const actualCompLen = hullData[0].composition.length;
    const inferred = inferSystemTypeFromCompositionLength(actualCompLen);
    const hasCompositionBasis = compositionBasis.length >= 2;
    if (!hasCompositionBasis && (!paramsResult || paramsResult.numComponents === 0 || paramsResult.numComponents !== actualCompLen)) {
      if (paramsResult && paramsResult.numComponents !== 0 && paramsResult.numComponents !== actualCompLen) {
        warnings.push(
          `Parameters element count (${paramsResult.numComponents}) does not match parsed composition length (${actualCompLen}); using parsed structure data`,
        );
      }
      systemType = inferred;
    }

    if (hasCompositionBasis && compositionBasis.length !== actualCompLen) {
      warnings.push(
        `Detected ${compositionBasis.length}-component composition basis (${componentLabels.join(', ')}) over ${actualCompLen} atomic elements`,
      );
    }

    if (elements.length !== actualCompLen && poscarElements.length === actualCompLen) {
      if (elements.length > 0) {
        warnings.push(
          `Parameter elements (${elements.join(', ')}) do not match POSCAR element order (${poscarElements.join(', ')}); using POSCAR element order`,
        );
      }
      elements = poscarElements;
    }
  }

  // ---- Step 2: Build lookup maps ----

  const individualsMap = new Map<number, ParsedIndividual>();
  if (individualsResult) {
    for (const ind of individualsResult.data) {
      // Keep the one with lowest enthalpy if duplicates
      const existing = individualsMap.get(ind.id);
      if (!existing || ind.enthalpy < existing.enthalpy) {
        individualsMap.set(ind.id, ind);
      }
    }
  }

  const paretoMap = new Map<number, ParsedPareto>();
  if (paretoResult) {
    for (const p of paretoResult.data) {
      paretoMap.set(p.id, p);
    }
  }

  const mlMap = new Map<number, ParsedMLProperties>();
  for (const ml of mlData) {
    mlMap.set(ml.id, ml);
  }

  const originMap = new Map<number, ParsedOrigin>();
  for (const o of originData) {
    originMap.set(o.id, o);
  }

  // A matching run-local ID does not prove that energy and geometry agree.
  // Quarantine conflicting geometry while retaining the usable energy record.
  const compatiblePoscar = (id: number, composition: number[]): ParsedPoscar | undefined => {
    const poscar = poscarMap.get(id);
    if (!poscar || !poscar.atomCounts.length || !elements.length) return poscar;
    const counts = elements.map(element => poscar.elements.reduce((sum, symbol, i) =>
      sum + (symbol === element ? poscar.atomCounts[i] : 0), 0));
    if (poscar.elements.some((element, i) => !elements.includes(element) && poscar.atomCounts[i] > 0)
      || counts.length !== composition.length || counts.some((count, i) => count !== composition[i])) {
      warnings.push(`EA${id}: composition mismatch between energy data [${composition.join(',')}] and gatheredPOSCARS [${counts.join(',')}] — conflicting geometry excluded`);
      return undefined;
    }
    return poscar;
  };

  // ---- Step 3: Merge into unified Structure records ----

  await report({ stage: 'loadStage.merging', progress: MERGE_START });

  let structures: Structure[] = hullData.map((hull) => {
    const ind = individualsMap.get(hull.id);
    const pareto = paretoMap.get(hull.id);
    const ml = mlMap.get(hull.id);
    const orig = originMap.get(hull.id);
    const poscar = compatiblePoscar(hull.id, hull.composition);

    const nAtoms = totalAtoms(hull.composition);
    const formula =
      poscar?.formula ??
      (elements.length > 0 ? buildFormula(hull.composition, elements) : `ID${hull.id}`);

    // Build dynamic extraProps from second objective values and 2D fields
    const extraProps: Record<string, number> = {};
    if (secondObjectiveName && !paretoResult?.objectives) {
      if (ind !== undefined) {
        // Individuals parser only detects ML_* columns as second objective.
        // If the global secondObjectiveName comes from Pareto (e.g. Property_X),
        // the Individuals parser would have put the value in extras instead.
        // Fall back to extras to avoid storing a spurious 0.
        extraProps[`${secondObjectiveName}-Individuals`] =
          ind.extras[secondObjectiveName] ?? ind.secondObjectiveValue;
      }
      if (pareto !== undefined) {
        extraProps[`${secondObjectiveName}-Pareto_ranking`] = pareto.secondObjectiveValue;
      }
    }
    // 2D structure search fields — use header-detected column names,
    // not value > 0, so that legitimate zero values are preserved.
    const indMidCols = individualsResult?.midColNames;
    const hasIndCol = (name: string) => indMidCols?.includes(name) ?? false;
    // hull (per-atom) takes precedence
    if (hull.thickness) extraProps['Thick'] = hull.thickness;
    if (hull.surfArea) extraProps['Surf_area'] = hull.surfArea;
    Object.assign(extraProps, hull.extras);
    // Individuals fields (won't override same-key if hull already set)
    if (ind) {
      if (hasIndCol('Thick') && !extraProps['Thick']) extraProps['Thick'] = ind.thickness;
      if (hasIndCol('Surf_area') && !extraProps['Surf_area']) extraProps['Surf_area'] = ind.surfArea;
      if (hasIndCol('Spec_surf_area')) extraProps['Spec_surf_area'] = ind.specSurfArea;
      if (individualsResult && hasIndividualsFitnessColumn(individualsResult)) extraProps['Fitness-Individuals'] = ind.indFitness;
      Object.assign(extraProps, ind.extras);
    }
    pinSecondObjectiveColumn(extraProps, secondObjectiveName, ind);

    const structure: Structure = {
      // Identity
      id: hull.id,
      formula,
      composition: hull.composition,
      generation: ind?.generation ?? 0,

      // Thermodynamic
      enthalpy: hull.enthalpy,
      enthalpyTotal: ind?.enthalpy ?? hull.enthalpy * nAtoms,
      volume: hull.volume,
      volumeTotal: ind?.volume ?? hull.volume * nAtoms,
      fitness: compositionMode === 'fixed' ? fixedObjectiveFitness(hull.id, ind) : hull.fitness,
      fitnessKind: compositionMode === 'fixed' ? 'objective' : 'distance',
      spaceGroup: hull.symm || ind?.symm || 0,
      hullX: hull.x,
      hullY: hull.y,

      // Origin
      origin: (orig?.origin ?? ind?.origin ?? 'Unknown') as OriginMethod,
      parentIds: orig?.parentIds ?? ind?.parentIds ?? [],
      parentEnthalpy: orig?.parentEnthalpy ?? 0,

      // Density
      density: ind?.density ?? pareto?.density ?? 0,

      // Pareto
      paretoFront: pareto?.paretoFront ?? -1,
      extraProps: Object.keys(extraProps).length > 0 ? extraProps : undefined,

      // ML Properties
      ...mlPropertiesFor(ml),

      // Fingerprint
      qEntropy: ind?.qEntropy ?? 0,
      aOrder: ind?.aOrder ?? 0,
      sOrder: ind?.sOrder ?? 0,

      // KPOINTS
      kpoints: ind?.kpoints,

      // POSCAR
      poscarData: poscar?.poscarText,
      latticeParams: poscar?.latticeParams,

      // Convex hull reconstruction (computed later)
      eForm: 0,
      eHullRecons: 0,

      // User data (empty by default)
      tags: [],
      isUserAdded: false,
      notes: '',
    };

    return structure;
  });

  // ---- Step 3b: Add Individuals-only structures (not in hull) ----

  if (individualsResult && hullData.length > 0) {
    const hullIdSet = new Set(hullData.map((h) => h.id));

    for (const [id, ind] of individualsMap) {
      if (hullIdSet.has(id)) continue;

      const nAtoms = totalAtoms(ind.composition);
      const enthalpyPerAtom = nAtoms > 0 ? ind.enthalpy / nAtoms : ind.enthalpy;
      const volumePerAtom = nAtoms > 0 ? ind.volume / nAtoms : ind.volume;

      const hullX = inferHullCoordinates(ind.composition, systemType, compositionBasis);

      const pareto = paretoMap.get(id);
      const ml = mlMap.get(id);
      const orig = originMap.get(id);
      const poscar = compatiblePoscar(id, ind.composition);
      const formula =
        poscar?.formula ??
        (elements.length > 0 ? buildFormula(ind.composition, elements) : `ID${id}`);

      structures.push({
        id,
        formula,
        composition: ind.composition,
        generation: ind.generation,
        enthalpy: enthalpyPerAtom,
        enthalpyTotal: ind.enthalpy,
        volume: volumePerAtom,
        volumeTotal: ind.volume,
        // For variable composition, Individuals Fitness does not fill a
        // missing extended_convex_hull measurement. Fixed composition keeps
        // the original signed optimization objective when it was supplied.
        fitness: compositionMode === 'fixed' ? fixedObjectiveFitness(id, ind) : Number.NaN,
        fitnessKind: compositionMode === 'fixed' ? 'objective' : 'distance',
        spaceGroup: ind.symm,
        hullX,
        hullY: enthalpyPerAtom,
        origin: (orig?.origin ?? ind.origin ?? 'Unknown') as OriginMethod,
        parentIds: orig?.parentIds ?? ind.parentIds ?? [],
        parentEnthalpy: orig?.parentEnthalpy ?? 0,
        density: ind.density ?? pareto?.density ?? 0,
        paretoFront: pareto?.paretoFront ?? -1,
        extraProps: (() => {
          const ep: Record<string, number> = {};
          if (secondObjectiveName && !paretoResult?.objectives) {
            // Same fallback logic as Step 3: if Individuals didn't recognise
            // the column as ML_* it stored the value in extras instead.
            ep[`${secondObjectiveName}-Individuals`] =
              ind.extras[secondObjectiveName] ?? ind.secondObjectiveValue;
            if (pareto !== undefined) ep[`${secondObjectiveName}-Pareto_ranking`] = pareto.secondObjectiveValue;
          }
          // 2D fields — check header-detected column names, not value > 0
          const midCols = individualsResult.midColNames;
          if (midCols.includes('Thick')) ep['Thick'] = ind.thickness;
          if (midCols.includes('Surf_area')) ep['Surf_area'] = ind.surfArea;
          if (midCols.includes('Spec_surf_area')) ep['Spec_surf_area'] = ind.specSurfArea;
          if (hasIndividualsFitnessColumn(individualsResult)) ep['Fitness-Individuals'] = ind.indFitness;
          Object.assign(ep, ind.extras);
          pinSecondObjectiveColumn(ep, secondObjectiveName, ind);
          return Object.keys(ep).length > 0 ? ep : undefined;
        })(),
        // ML Properties
        ...mlPropertiesFor(ml),
        qEntropy: ind.qEntropy ?? 0,
        aOrder: ind.aOrder ?? 0,
        sOrder: ind.sOrder ?? 0,
        kpoints: ind.kpoints,
        poscarData: poscar?.poscarText,
        latticeParams: poscar?.latticeParams,
        // Convex hull reconstruction (computed later)
        eForm: 0,
        eHullRecons: 0,
        tags: [],
        isUserAdded: false,
        notes: '',
      });
    }
  }

  // A conflicting retained geometry cannot certify membership for an energy
  // row from another composition, even if ordinary gatheredPOSCARS matched.
  // Keep the energy record in the project, but exclude that ID from import.
  if (uspexSelection?.source === 'goodStructures_POSCARS') {
    const energyById = new Map(structures.map(s => [s.id, s]));
    uspexSelection.ids = uspexSelection.ids.filter(id => {
      const structure = energyById.get(id);
      const poscar = retainedPoscarMap.get(id);
      if (!structure || !poscar) return true;
      const counts = elements.map(element => poscar.elements.reduce((sum, symbol, i) =>
        sum + (symbol === element ? poscar.atomCounts[i] : 0), 0));
      const matches = !poscar.elements.some((element, i) => !elements.includes(element) && poscar.atomCounts[i] > 0)
        && counts.length === structure.composition.length
        && counts.every((count, i) => count === structure.composition[i]);
      if (!matches) warnings.push(`EA${id}: goodStructures_POSCARS composition conflicts with energy data — retained membership excluded`);
      return matches;
    });
  }

  // ---- Step 3c: Reconstruct convex hull (compute eForm / eHullRecons) ----
  // This step reports no fraction on purpose. The hull rebuild is a single
  // opaque `convex-hull` call whose cost depends on how many compositions need
  // hulling — 0.15 s for a run that already carries USPEX's own hull distances,
  // but ~3.5 s for an interrupted run whose hull must be rebuilt from 2400+
  // compositions. A frozen number would be a lie; the overlay shows its
  // indeterminate bar instead, and the detail line names the candidate count.
  const hullCandidates = structures.filter((s) => !s.isUserAdded && s.enthalpyTotal <= 900).length;
  await report({
    stage: 'loadStage.hull',
    progress: null,
    count: hullCandidates,
    detailKey: 'loadStage.hullDetail',
  });

  const hullReconstruction = reconstructHullStructures(
    structures,
    systemType,
    compositionMode,
    elements,
    compositionBasis,
  );
  structures = hullReconstruction.structures;
  const references = hullReconstruction.references;

  // Keep the legacy `hullY` field in the same gauge as the reconstruction.
  // It is documented as the formation energy, but rows that only exist in
  // Individuals used to carry their raw per-atom enthalpy here, which made the
  // binary hull plot draw two different energy scales in one scatter.
  //
  // The plotting coordinates are recomputed from the composition for the same
  // reason: the hull file prints X rounded to three decimals while the excess
  // structures get exact fractions, so one composition could appear at two
  // slightly different x values (a hair-thin vertical segment in the drawn hull).
  for (const s of structures) {
    if (Number.isFinite(s.eForm) && s.eForm !== -1) s.hullY = s.eForm;
    const coordinates = inferHullCoordinates(s.composition, systemType, compositionBasis);
    if (coordinates.length > 0 && coordinates.every((value) => Number.isFinite(value))) {
      s.hullX = coordinates;
    }
  }

  // References come from exact endmembers (pure elements / single composition
  // blocks).  Without them E_form is not a standard formation enthalpy, so the
  // affected structures are left without a value instead of being given a
  // pseudo-reference derived from whatever compound happens to be purest.
  if (references.reason === 'missing-endmember' && compositionMode !== 'fixed') {
    const missingLabels = references.missing
      .map((index) => references.labels[index] ?? `#${index + 1}`)
      .join(', ');
    warnings.push(
      references.kind === 'component'
        ? `Missing pure composition-block reference for: ${missingLabels} — E_form / E_hull are not available for structures containing them`
        : `Missing pure elemental reference phase for: ${missingLabels} — E_form / E_hull are not available for structures containing them`,
    );
  }

  if (fileContents.has('best_clusters') || fileContents.has('magic_clusters')) {
    const byId = new Map(structures.map(s => [s.id, s]));
    for (const type of ['best_clusters', 'magic_clusters'] as const) {
      const lines = (fileContents.get(type) ?? '').split('\n');
      const header = lines.findIndex(line => /^Composition\s+Best_ID\b/.test(line.trim()));
      if (header < 0) continue;
      const missingColumn = lines[header].trim().split(/\s+/).indexOf('Missing');
      for (const line of lines.slice(header + 1)) {
        const fields = tokenizeDataRow(line);
        const structure = byId.get(Number(fields[1]));
        const energy = Number(fields[2]);
        if (!structure || !Number.isFinite(energy)) continue;
        const second = Number(fields[3]?.replace(/\*$/, ''));
        structure.clusterResult = {
          composition: fields[0], energy, secondDifference: Number.isFinite(second) ? second : undefined,
          incomplete: fields[3]?.endsWith('*') ?? false, missing: fields.slice(missingColumn).join(' '),
          magic: type === 'magic_clusters',
        };
      }
    }
  }

  if (paretoResult?.representatives && paretoResult.objectives) {
    for (const structure of structures) {
      const representative = paretoResult.representatives.get(structure.id);
      if (!representative) continue;
      structure.paretoFront = representative.front;
      structure.extraProps ??= {};
      for (const [i, label] of paretoResult.objectives.entries()) {
        structure.extraProps[label + '-Pareto_ranking'] = representative.values[i];
      }
    }
  }

  // ---- Step 4: Build system info ----

  await report({ stage: 'loadStage.finalizing', progress: FINALIZE_START, count: structures.length });

  const fitnessValues = structures
    .filter((s) => Number.isFinite(s.fitness) && (s.fitnessKind === 'objective' || s.fitness >= 0))
    .map((s) => s.fitness);
  const unconvergedCount = structures.filter((s) => s.enthalpyTotal > 900).length;
  const enthalpyValues = structures
    .filter((s) => !isNaN(s.enthalpy) && isFinite(s.enthalpy) && s.enthalpyTotal <= 900)
    .map((s) => s.enthalpy);

  const primarySource = hullContent && indContent
    ? 'extended_convex_hull + Individuals'
    : hullContent ? 'extended_convex_hull'
    : indContent ? 'Individuals'
    : 'unknown';

  const systemInfo: SystemInfo = {
    elements,
    componentLabels: componentLabels.length > 0 ? componentLabels : undefined,
    compositionBasis: compositionBasis.length > 0 ? compositionBasis : undefined,
    referenceInfo: {
      kind: references.kind,
      unit: references.unit,
      complete: references.complete,
      labels: references.labels,
      missing: references.missing.map((index) => references.labels[index] ?? `#${index + 1}`),
      reason: references.reason,
    },
    systemType,
    optimizationType,
    paretoObjectives: paretoResult?.objectives,
    paretoSourceGeneration: paretoResult?.sourceGeneration,
    paretoRevision: paretoResult?.revision,
    compositionMode,
    secondObjectiveName,
    totalStructures: structures.length,
    totalStructuresSource: primarySource,
    fitnessSemantics: 'uspex-original',
    uspexSelection,
    totalGenerations: individualsResult?.maxGeneration ?? hullGenerations.length,
    stableCount: structures.filter((s) => compositionMode === 'fixed'
      ? s.eHullRecons === 0 && Number.isFinite(s.enthalpyTotal) && s.enthalpyTotal <= 900
      : s.fitness === 0).length,
    unconvergedCount,
    minEnthalpy: enthalpyValues.length > 0 ? Math.min(...enthalpyValues) : 0,
    maxFitness: fitnessValues.length > 0 ? Math.max(...fitnessValues) : 0,
    calculationType: paramsResult?.calculationType ?? 0,
    externalPressure: paramsResult?.externalPressure ?? null,
    isPickup: paramsResult?.isPickup ?? false,
    pickUpGen: paramsResult?.pickUpGen ?? 0,
    pickUpFolder: paramsResult?.pickUpFolder ?? 0,
  };

  return {
    structures,
    systemInfo,
    hullGenerations,
    warnings,
  };
}
