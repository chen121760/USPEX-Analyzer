import './persistenceShim';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectFileType } from '@/lib/fileDetection';
import { buildStructureCsvRows } from '@/export/csvExport';
import { parseAllFiles } from '@/parsers';
import type { DetectedFile, USPEXFileType } from '@/types/structure';

const root = 'tests/fixtures/uspex265';
for (const dir of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())) {
  const files: DetectedFile[] = [];
  const contents = new Map<USPEXFileType, string>();
  for (const name of readdirSync(join(root, dir.name))) {
    const content = readFileSync(join(root, dir.name, name), 'utf8');
    const file = detectFileType(new File([content], name), content);
    if (file.type === 'unknown') continue;
    files.push(file);
    contents.set(file.type, content);
  }
  const result = await parseAllFiles(files, contents);
  assert.ok(result.structures.length, dir.name);
  if (dir.name.startsWith('EX02')) {
    const si = result.structures.find(s => s.id === 1)!;
    assert.equal(si.enthalpyTotal, -40.852);
    assert.equal(si.enthalpy, -40.852 / 8);
  }
  if (dir.name.startsWith('EX12')) {
    assert.equal(result.systemInfo.compositionMode, 'varcomp');
    assert.equal(result.structures.find(s => s.id === 3956)?.clusterResult?.incomplete, true);
    assert.equal(result.structures.find(s => s.id === 132)?.clusterResult?.composition, 'O2');
  }
  if (/^(dual|triple)-/.test(dir.name)) {
    const dimensions = dir.name.startsWith('triple') ? 3 : 2;
    const labels = result.systemInfo.paretoObjectives!;
    assert.equal(labels.length, dimensions);
    assert.equal(labels[1], 'density, g/cm³ (max)');
    assert.equal(result.systemInfo.paretoSourceGeneration, dir.name.endsWith('results1') ? 5 : 1);
    const rows = contents.get('pareto_ranking')!.split('\n').filter(line => /^\s*\d/.test(line));
    assert.equal(result.structures.filter(s => s.paretoFront >= 0).length, rows.length);
    const csv = new Map(buildStructureCsvRows(result.structures, { hasPareto: true }).map(row => [row.ID, row]));
    for (const line of rows) {
      const [id, generation, front, ...values] = line.trim().split(/\s+/).map(Number);
      const structure = result.structures.find(s => s.id === id)!;
      assert.equal(structure.generation, generation);
      assert.equal(structure.paretoFront, front);
      assert.equal(csv.get(id)?.ParetoFront, front);
      for (const [index, label] of labels.entries()) {
        const key = label + '-Pareto_ranking';
        assert.equal(structure.extraProps?.[key], values[index]);
        assert.equal(csv.get(id)?.[key], values[index]);
      }
    }
  }
  if (dir.name.startsWith('legacy')) {
    assert.equal(result.structures.find(s => s.id === 4018)?.paretoFront, 1);
  }
  console.log(dir.name, result.structures.length, result.systemInfo.compositionMode);
}
