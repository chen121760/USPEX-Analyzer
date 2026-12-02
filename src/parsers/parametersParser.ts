/**
 * Parser for USPEX Parameters.txt
 *
 * Extracts:
 * - Element names from % atomType ... % EndAtomType
 * - calculationType: 3-digit code (hundreds=dimension, tens=molecule, ones=varcomp)
 * - optType: optimization targets (e.g., [1] for enthalpy-only, [1, 1201] for multi-obj)
 */

import type { ParsedParameters } from '@/types/structure';
import { buildFormula } from './compositionUtils';

/** Parse the numSpecies matrix (one independent composition block per row). */
function parseNumSpecies(
  content: string,
  elementCount: number,
): { rows: number[][]; valid: boolean } {
  const match = content.match(
    /%\s*numSpecies\s*\n([\s\S]*?)\n\s*%\s*EndNumSpecies/i
  );
  if (!match || elementCount === 0) return { rows: [], valid: !match };

  const rows = match[1]
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/).map(Number));
  const valid = rows.length > 0 && rows.every((row) =>
      row.length === elementCount &&
      row.every((value) => Number.isInteger(value) && value >= 0) &&
      row.some((value) => value > 0)
    );
  return { rows: valid ? rows : [], valid };
}

/**
 * Parse the % optType ... % EndOptType block.
 * Preserve named objectives and expressions alongside legacy numeric codes.
 */
function parseOptType(content: string): (number | string)[] {
  const match = content.match(
    /%\s*optType\s*\n([\s\S]*?)\n\s*%\s*EndOptType/i
  );
  if (!match) return [1]; // default: single-objective enthalpy

  const tokens = match[1].replace(/\[[^\]]*\]/g, '').trim().split(/\s+/).filter(Boolean);
  return tokens.map(token => Number.isFinite(Number(token)) ? Number(token) : token);
}

/**
 * Extract calculationType from a line like "301   : calculationType ..."
 */
function parseCalculationType(content: string): number {
  // A native JSON-form YAML run writes its canonical configuration to Parameters.txt.
  if (content.trimStart().startsWith('{')) {
    const code: unknown = JSON.parse(content)?.run?.mode?.calculation_type;
    if (typeof code === 'string' && /^\d{3}$/.test(code)) return Number(code);
  }
  const match = content.match(/(\d{3})\s*:\s*calculationType\b/i);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Extract ExternalPressure from a line like "100   : ExternalPressure"
 * Returns value in GPa, or null if not found.
 */
function parseExternalPressure(content: string): number | null {
  const match = content.match(/([\d.]+)\s*:\s*ExternalPressure\b/i);
  return match ? parseFloat(match[1]) : null;
}

/**
 * Extract pickUpGen and pickUpFolder from lines like:
 *   "5     : pickUpGen"
 *   "0     : pickUpFolder"
 * Returns { pickUpGen, pickUpFolder }; both default to 0 if not found.
 * isPickup is true when either value is non-zero.
 */
function parsePickup(content: string): { isPickup: boolean; pickUpGen: number; pickUpFolder: number } {
  const genMatch = content.match(/(\d+)\s*:\s*pickUpGen\b/i);
  const folderMatch = content.match(/(\d+)\s*:\s*pickUpFolder\b/i);
  const pickUpGen = genMatch ? parseInt(genMatch[1], 10) : 0;
  const pickUpFolder = folderMatch ? parseInt(folderMatch[1], 10) : 0;
  return { isPickup: pickUpGen !== 0 || pickUpFolder !== 0, pickUpGen, pickUpFolder };
}

export function parseParameters(content: string): ParsedParameters {
  // Extract element names
  const atomMatch = content.match(
    /%\s*atomType\s*\n([\s\S]*?)\n\s*%\s*EndAtomType/i
  );
  const elements = atomMatch
    ? atomMatch[1].trim().split(/\s+/).filter(Boolean)
    : [];

  const calculationType = parseCalculationType(content);
  const optType = parseOptType(content);
  const isVarcomp = calculationType > 0
    ? (calculationType % 10) === 1 || calculationType === 2
    : false;
  const parsedNumSpecies = parseNumSpecies(content, elements.length);
  const componentCompositions = parsedNumSpecies.rows;
  const usesCompositionBasis = isVarcomp && parsedNumSpecies.valid && componentCompositions.length >= 2;
  const componentLabels = usesCompositionBasis
    ? componentCompositions.map((composition) => buildFormula(composition, elements))
    : [...elements];
  const numComponents = usesCompositionBasis
    ? componentCompositions.length
    : elements.length;
  const externalPressure = parseExternalPressure(content);
  const { isPickup, pickUpGen, pickUpFolder } = parsePickup(content);

  return {
    elements,
    componentCompositions: usesCompositionBasis ? componentCompositions : [],
    componentLabels,
    numSpeciesValid: parsedNumSpecies.valid,
    calculationType,
    optType,
    isVarcomp,
    numComponents,
    externalPressure,
    isPickup,
    pickUpGen,
    pickUpFolder,
  };
}
