import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { writeExperimentalCrp } from '../src/crp-editor-writer';
import type { EditorPatch } from '../src/crp-editor';
const [flag,source,patch,destination] = process.argv.slice(2);
if(flag !== '--experimental' || !source || !patch || !destination || !destination.endsWith('.candidate.crp')) {
  console.error('Usage: tsx tools/crp-editor-write.ts --experimental <source.crp> <network-edits.json> <new.candidate.crp>');
  console.error('Not validated in the game. Use only a disposable copy. Existing files are never overwritten.');
  process.exit(1);
}
if(statSync(source).size>14_000_000) throw new Error("Experimental writer is limited to small saves (14 MB)");
const result=writeExperimentalCrp(readFileSync(source),JSON.parse(readFileSync(patch,'utf8')) as EditorPatch);
writeFileSync(destination,result,{flag:'wx'});
console.log('Experimental candidate written; package checks passed. Game reload is not verified.');
