// Experimental fixed-width writer. This proves package consistency, not in-game compatibility.
import { readCrp, readSaveMeta, ASSET_DATA, ASSET_SAVE_META, openSaveData } from './sim/reader';
import { readNet, type NetOffsets } from './sim/net';
import { readPaths } from './sim/vehicles';
import { md5 } from './sim/md5';
import { NetworkEditor, openEditor, type EditorPatch, type Vec } from './crp-editor';

const ascii = new TextEncoder();
function expect(ok: unknown, why: string): asserts ok { if (!ok) throw new Error(why); }
function occurrences(bytes: Uint8Array, needle: Uint8Array) {
  const found: number[] = [];
  for (let i = bytes.indexOf(needle[0]); i >= 0 && i + needle.length <= bytes.length; i = bytes.indexOf(needle[0], i + 1)) {
    if (needle.every((x, j) => x === bytes[i+j])) found.push(i);
  }
  return found;
}
function setVec(view: DataView, offset: number, p: Vec) { p.forEach((x,i)=>view.setFloat32(offset+i*4,x)); }
function readVec(v: DataView, offset:number):Vec { return [v.getFloat32(offset),v.getFloat32(offset+4),v.getFloat32(offset+8)]; }
const same = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function writeExperimentalCrp(input: Uint8Array, patch: EditorPatch): Uint8Array {
  const original = openEditor(input);
  expect(patch?.version === 1 && patch.kind === 'skyline-network-edit' && same(patch.source, original.source) && Array.isArray(patch.nodes), 'Patch belongs to another source');
  const crp = readCrp(input), data = crp.entries.find(e=>e.type===ASSET_DATA)!, meta = crp.entries.find(e=>e.type===ASSET_SAVE_META)!;
  // Refuse any unsupported entries, overlaps, malformed checksums or non-contiguous layout.
  const ordered = [...crp.entries].sort((a,b)=>a.offset-b.offset);
  expect(ordered.every((e,i)=>e.offset>=0 && e.size>0 && (i===0 || ordered[i-1].offset+ordered[i-1].size===e.offset) && /^[a-f0-9]{32}$/.test(e.checksum) && md5(input.subarray(e.offset,e.offset+e.size))===e.checksum && e.checksumOffset!==undefined && e.checksumOffset>=0 && e.checksumOffset+32<=ordered[0].offset),'Unsupported package layout or damaged asset');
  expect(ordered.at(-1)!.offset+ordered.at(-1)!.size===input.length && crp.mainAsset===meta.name,'Unsupported package trailer or main asset');
  // The metadata assetRef is the _Data checksum, not the asset name. Require
  // exactly one reference in metadata and exactly two old checksum occurrences overall.
  expect(readSaveMeta(input,meta).assetRef===data.checksum,'Unsupported metadata reference');
  const old=ascii.encode(data.checksum), dataRefs=occurrences(input,old);
  expect(dataRefs.length===2 && dataRefs.includes(data.checksumOffset!) && dataRefs.some(p=>p>=meta.offset && p+32<=meta.offset+meta.size),'Unexpected data checksum references');
  const ref=dataRefs.find(p=>p!==data.checksumOffset)!;
  expect(input[ref-1]===32,'Unexpected metadata string encoding');
  const metaRefs=occurrences(input,ascii.encode(meta.checksum));
  expect(metaRefs.length===1 && metaRefs[0]===meta.checksumOffset,'Unexpected metadata checksum references');
  if (!patch.nodes.length) return Uint8Array.from(input); // byte-identical no-op
  expect(original.source.format === 121034 && patch.nodes.length === 1,'Writer accepts one node in format 121034 only');
  const raw = input.subarray(data.offset,data.offset+data.size), sd = openSaveData(raw);
  const offsets: NetOffsets = {nodePosition:new Map(),segmentDirection:new Map(),nodeLinks:new Map()};
  const net = readNet(sd,offsets);
  const model = new NetworkEditor(net,original.source);
  const edit = patch.nodes[0];
  expect(Number.isInteger(edit.id) && Array.isArray(edit.to) && edit.to.length===3 && edit.to.every(Number.isFinite),'Invalid node');
  expect(same(model.point(edit.id),edit.from) && edit.to[1]===edit.from[1] && Math.hypot(edit.to[0]-edit.from[0],edit.to[2]-edit.from[2])<=2,'Only a 2 m horizontal displacement is supported');
  model.move(edit.id,edit.to[0],edit.to[2]);
  expect(same(model.patch(),patch),'Patch does not match original topology');
  const checkedNodes=new Set([edit.id,...edit.segments.flatMap(s=>[s.start,s.end])]);
  for(const id of checkedNodes){
    const links=offsets.nodeLinks!.get(id);
    expect(links && !links.lane && !links.nextBuildingNode && !net.nodeBuilding[id] && same([...links.segments].sort((a,b)=>a-b),[...(model.adjacency.get(id)??[])].sort((a,b)=>a-b)), 'Stored node links differ or attach to a building/lane');
  }
  const paths = readPaths(sd), touched = new Set(edit.segments.map(s=>s.id));
  expect(!paths.posSeg.some(s=>touched.has(s)), 'A saved path uses this segment');
  // No offsets or array codes change: only fixed-width floats are replaced.
  const out = Uint8Array.from(input), v = new DataView(out.buffer,out.byteOffset+data.offset,data.size);
  const at = offsets.nodePosition.get(edit.id);
  expect(at!==undefined && same(readVec(v,at),edit.from),'Node position offset mismatch');
  const changed = [{offset:data.offset+at,size:12}];
  setVec(v,at,edit.to);
  for (const s of edit.segments) {
    const p=model.point(s.start), q=model.point(s.end);
    const d=s.startDir,e=s.endDir;
    expect(d.every(Number.isFinite) && e.every(Number.isFinite) && Math.hypot(d[0]+e[0],d[1]+e[1],d[2]+e[2])<1e-5 && Math.abs(d[1])<1e-5 && Math.abs(e[1])<1e-5 && Math.abs(p[1]-q[1])<0.01,'Only straight, flat tracks can be written');
    const offset=offsets.segmentDirection.get(s.id);
    expect(offset!==undefined && same(readVec(v,offset),d) && same(readVec(v,offset+12),e),'Segment direction offset mismatch');
    const len=Math.hypot(q[0]-p[0],q[2]-p[2]);
    expect(len>=8,'Short segment');
    const dir:Vec=[Math.fround((q[0]-p[0])/len),0,Math.fround((q[2]-p[2])/len)];
    // The stored direction must already be aligned to the old chord.
    const a=s.start===edit.id?edit.from:p,b=s.end===edit.id?edit.from:q;
    const oldLen=Math.hypot(b[0]-a[0],b[2]-a[2]);
    expect(oldLen>=8 && Math.hypot(d[0]-(b[0]-a[0])/oldLen,d[2]-(b[2]-a[2])/oldLen)<1e-4,'Original straight track directions are not chord-aligned');
    setVec(v,offset,dir);setVec(v,offset+12,dir.map(x=>-x) as Vec);
    changed.push({offset:data.offset+offset,size:24});
  }
  const next=ascii.encode(md5(out.subarray(data.offset,data.offset+data.size)));
  out.set(next,data.checksumOffset!);out.set(next,ref);
  out.set(ascii.encode(md5(out.subarray(meta.offset,meta.offset+meta.size))),meta.checksumOffset!);
  changed.push({offset:data.checksumOffset!,size:32},{offset:ref,size:32},{offset:meta.checksumOffset!,size:32});
  const parsed=readCrp(out);
  expect(parsed.entries.every((e,i)=>e.offset===crp.entries[i].offset && e.size===crp.entries[i].size && e.type===crp.entries[i].type && e.name===crp.entries[i].name && md5(out.subarray(e.offset,e.offset+e.size))===e.checksum),'Repacked package validation failed');
  const newData=parsed.entries.find(e=>e.type===ASSET_DATA)!;
  expect(readSaveMeta(out,parsed.entries.find(e=>e.type===ASSET_SAVE_META)!).assetRef===newData.checksum,'Repacked metadata validation failed');
  const reread=openEditor(out);
  expect(same(reread.point(edit.id),edit.to),'Edited node did not survive round trip');
  changed.sort((a,b)=>a.offset-b.offset);
  let pos=0;
  for(const c of [...changed,{offset:input.length,size:0}]) {
    expect(c.offset>=pos,'Overlapping write ranges');
    for(let i=pos;i<c.offset;i++) expect(input[i]===out[i],'Unrelated bytes changed');
    pos=c.offset+c.size;
  }
  return out;
}
