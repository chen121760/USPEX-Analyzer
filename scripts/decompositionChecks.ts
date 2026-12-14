import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { decompose } from '@/domain/hull/decomposition';
import { highlightMixture } from '@/modules/ConvexHull/decompositionOverlay';
import type { Structure, SystemInfo } from '@/types/structure';

const info = { elements: ['Ti','H'], compositionMode: 'varcomp' } as SystemInfo;
function entry(id: number, composition: number[], h: number) {
  return { id, composition, enthalpyTotal: h * composition.reduce((a,b) => a+b), fitness: 999 } as Structure;
}
const close = (x: number, y: number) => assert.ok(Math.abs(x-y) < 1e-8, x+' vs '+y);
const a = entry(12,[2,4],-.4), b = entry(58,[1,4],-.35), target = entry(36,[1,3],-.3);
const r = decompose(target,[b,target,a],info)!;
assert.equal(r.reaction,'2TiH3 → TiH2 + TiH4');
close(r.delta,.06875);
close(r.products[0].weight,.375);
assert.equal(r.degenerate,false);
assert.equal(target.fitness,999);
const lower = entry(4,[3,9],-.5);
close(decompose(lower,[a,b,target],info)!.delta,-.13125);
assert.equal(decompose(target,[lower,a,b],info)!.products[0].structure.id,4);
close(decompose(lower,[target,entry(7,[1,3],-.49),a,b],info,true)!.delta,-.13125);
assert.equal(decompose(target,[a],info),null);
assert.equal(decompose(target,[a,entry(2,[0,1],NaN)],info),null);
assert.equal(decompose(target,[a,b,entry(3,[1,3],-.36875)],info)!.degenerate,true);
assert.equal(decompose(target,[a,b,entry(13,[1,2],-.4)],info)!.degenerate,true);
const groups = [target,a,b].map((s,_mergeSeq) => ({...s,id:1,_mergeSeq}));
close(decompose(groups[0],groups,info)!.delta,.06875);
const basis = {...info,compositionBasis:[[1,2],[0,1]]};
const blocks = decompose(target,[a,b],basis)!;
close(blocks.products[0].plotWeight,.25);
close(blocks.delta,.06875);
for (const n of [3,4]) {
  const elements = ['A','B','C','D'].slice(0,n);
  const pure = elements.map((_,i)=>entry(i,elements.map((_,j)=>+(i===j)), -i));
  const t = entry(15,elements.map(()=>1),0);
  const res = decompose(t,pure,{...info,elements})!;
  close(res.delta,(n-1)/2);
  assert.equal(res.products.length,n);
  assert.equal(res.reaction,elements.join('')+' → '+elements.join(' + '));
}
const traces = [{ x:[.75,2/3,.8],y:[-.3,-.4,-.35],customdata:[36,12,58],marker:{} }];
const lines = highlightMixture(traces,r).filter(t=>t.mode==='lines');
close((lines[1].y as number[])[1],-.36875);
assert.equal(highlightMixture([{x:[1],y:[1],customdata:[36]}],r).length,2);
assert.equal(traces.length,1);
console.log('PASS decomposition: balance, energies, margins, degeneracy, blocks, groups, 3/4 components and overlays');

const sample: {structures: Structure[]; systemInfo: SystemInfo} =
  JSON.parse(readFileSync('public/examples/example.json', 'utf8'));
const analyze = (id: number, exclude = false) =>
  decompose(sample.structures.find(s => s.id === id)!, sample.structures, sample.systemInfo, exclude)!;
const hydride = analyze(2194);
assert.equal(hydride.reaction,'BeTiH2 → Be + TiH2');
assert.equal((hydride.delta * 1000).toFixed(3),'5.797');
close(analyze(988).delta,0);
const competing = analyze(988,true);
assert.equal(competing.reaction,'3Be6Ti → 8Be + Be10Ti3');
assert.equal((-competing.delta * 1000).toFixed(3),'5.738');
console.log('PASS Be-Ti-H sample: EA2194 decomposition and EA988 stability margins');
