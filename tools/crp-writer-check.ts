import { strict as assert } from 'node:assert';
import { openEditor } from '../src/crp-editor';
import { writeExperimentalCrp } from '../src/crp-editor-writer';
import { readCrp, ASSET_DATA, ASSET_SAVE_META, readSaveMeta } from '../src/sim/reader';
import { md5 } from '../src/sim/md5';

// Synthetic package, not a playable save: only the manager records read in this test.
const chunks=(...b: (Buffer|number[])[])=>Buffer.concat(b.map(x=>Buffer.isBuffer(x)?x:Buffer.from(x)));
const n=(v:number,k:number)=>{const b=Buffer.alloc(k);b.writeUIntBE(v,0,k);return b;};
const le=(v:number,k:number)=>{const b=Buffer.alloc(k);if(k===8)b.writeBigUInt64LE(BigInt(v));else b.writeUIntLE(v,0,k);return b;};
const vec=(...p:number[])=>{const b=Buffer.alloc(p.length*4);p.forEach((v,i)=>b.writeFloatBE(v,i*4));return b;};
const zero=(len:number)=>Buffer.alloc(len);
const ns=(s:string)=>chunks([Buffer.byteLength(s)],Buffer.from(s));
const us=(s:string)=>{let c=0x80;const vals=[...s].map(x=>{const d=(x.charCodeAt(0)-c)&255;c=x.charCodeAt(0);return d;});return chunks([0x80],n(vals.length,2),vals);};
const tag=(s:string)=>chunks([254],us(s));
const obj=(s:string)=>chunks([254,254],us(s));
const EA0=(count:number)=>Buffer.from(Array.from({length:Math.ceil(count/128)},(_,i)=>127+Math.min(128,count-i*128)));
const ea=(values:number[],count:number,k:number)=>chunks([values.length-1],...values.map(v=>n(v,k)),EA0(count-values.length));
function fixture(pathUsed=false) {
  const ver=n(121034,4);
  const metadata=chunks(ver,obj('SimulationMetaData'),[255,255,255,255,0,0],zero(8),[255],zero(4),zero(2+8+4*4),ver);
  const sim=chunks(ver,obj('SimulationManager+Data'),tag('SimulationManager'),zero(12+8+4+128+3+4));
  const node=(x:number,segments:number[])=>chunks(vec(x,3,0),[segments.length],...segments.map(s=>n(s,2)),zero(4+2+2+3+1+1+1+1+2));
  const seg=(a:number,b:number)=>chunks(zero(8+3+3),vec(1,0,0,-1,0,0),n(a,2),n(b,2),zero(8+2+1+2+1+3+4));
  const net=chunks(tag('NetManager'),EA0(262144-1),ea([1,0,1,0,1,0,0,0],2*(32768-1),4),EA0(6),EA0(3),EA0(6),
    node(0,[1]),node(100,[1,2]),node(200,[2]),ea([1,1,0,0],36864-1,4),EA0(36864-1),EA0(4),EA0(4),
    ...Array.from({length:6},()=>EA0(2)),seg(1,2),seg(2,3),zero(4),EA0(5),n(1,2),us('Train Track'),zero(6),Buffer.alloc(18,255),zero(5+3),[0,0]);
  const path=chunks(tag('PathManager'),pathUsed?ea([1,0,0],262144-1,2):EA0(262144-1),...(pathUsed?[chunks([0,1],n(4,4),[1],zero(3+4+4+1),n(1,2),[255,0])]:[]),[0,1]);
  const data=chunks(metadata,sim,net,path);
  const ref=md5(data);
  const meta=chunks([0],ns('SaveGameMetaData, x'),ns('City'),le(1,4),[0],ns('ColossalFramework.Packaging.Package+Asset, x'),ns('assetRef'),ns(ref));
  const image=Buffer.from([10,20,30,40]);
  const head=chunks(Buffer.from('CRAP\x06\x00','latin1'),ns('City'),ns(''),zero(4),ns('meta'),le(3,4));
  const entries=chunks(ns('data'),ns(ref),le(52,4),le(0,8),le(data.length,8),ns('image'),ns(md5(image)),le(3,4),le(data.length,8),le(image.length,8),ns('meta'),ns(md5(meta)),le(101,4),le(data.length+image.length,8),le(meta.length,8));
  return chunks(head,le(head.length+8+entries.length,8),entries,data,image,meta);
}
const bytes=fixture(), hash=md5(bytes), model=openEditor(bytes);
const copy=writeExperimentalCrp(bytes,model.patch());
assert.equal(md5(copy),hash);assert.notEqual(copy.buffer,bytes.buffer);copy[0]^=1;assert.equal(md5(bytes),hash);
model.move(2,100.25,.125);
const patch=model.patch(), out=writeExperimentalCrp(bytes,patch);
assert.equal(out.length,bytes.length);assert.notEqual(md5(out),hash);assert.equal(md5(bytes),hash);
assert.deepEqual(openEditor(out).point(2),patch.nodes[0].to);
const entries=readCrp(out).entries;
assert.equal(readSaveMeta(out,entries.find(e=>e.type===ASSET_SAVE_META)!).assetRef,entries.find(e=>e.type===ASSET_DATA)!.checksum);
assert.throws(()=>writeExperimentalCrp(out,patch),/another source/);
const bad=structuredClone(patch);bad.nodes[0].segments[0].id=0;assert.throws(()=>writeExperimentalCrp(bytes,bad),/topology/);
const over=structuredClone(patch);over.nodes[0].to[0]+=3;assert.throws(()=>writeExperimentalCrp(bytes,over),/2 m/);
const busy=fixture(true), busyEditor=openEditor(busy);busyEditor.move(2,100.25,.125);
assert.throws(()=>writeExperimentalCrp(busy,busyEditor.patch()),/saved path/);
console.log('Synthetic exact no-op, byte-level coordinate change, checksum cascade, original unchanged, stale/tampered/out-of-range/path rejection PASS');

// Optional bounded read-only test. It never writes the supplied save or an output file.
const file=process.argv[2];
if(file){
  const {statSync,readFileSync}=await import('node:fs');
  const {openSaveData}=await import('../src/sim/reader');
  const {readPaths}=await import('../src/sim/vehicles');
  assert(statSync(file).size<=14_000_000,'Test refuses any save over 14 MB');
  const source=readFileSync(file), sourceHash=md5(source), city=openEditor(source);
  const unchanged=writeExperimentalCrp(source,city.patch());
  assert.equal(md5(unchanged),sourceHash);
  console.log('Real package checksum/reference audit and exact no-op copy PASS: '+source.length+' bytes');
  const data=readCrp(source).entries.find(e=>e.type===ASSET_DATA)!;
  const used=new Set(readPaths(openSaveData(source.subarray(data.offset,data.offset+data.size))).posSeg);
  let selected=0;
  for(const node of city.adjacency.keys()){
    if(!city.canMove(node))continue;
    const segs=city.adjacency.get(node)!;
    if(segs.some(id=>used.has(id)))continue;
    const candidates=segs.every(id=>{
      const a=city.point(city.net.segStart[id]),b=city.point(city.net.segEnd[id]);const len=Math.hypot(b[0]-a[0],b[2]-a[2]);
      const d=[...city.net.segStartDir.subarray(id*3,id*3+3)],e=[...city.net.segEndDir.subarray(id*3,id*3+3)];
      return Math.abs(a[1]-b[1])<.01 && Math.abs(d[1])<1e-5 && Math.abs(e[1])<1e-5 && Math.hypot(d[0]+e[0],d[1]+e[1],d[2]+e[2])<1e-5 && len>10 && Math.hypot(d[0]-(b[0]-a[0])/len,d[2]-(b[2]-a[2])/len)<1e-4;
    });
    if(!candidates)continue;
    const p=city.point(node);
    try{city.move(node,p[0]+.25,p[2]+.125);selected=node;break;}catch{}
  }
  assert(selected,'No eligible unreferenced straight flat node in supplied save');
  const edited=city.patch(), candidate=writeExperimentalCrp(source,edited);
  assert.equal(candidate.length,source.length);
  assert.notEqual(md5(candidate),sourceHash);
  assert.equal(md5(source),sourceHash);
  assert.deepEqual(openEditor(candidate).point(selected),edited.nodes[0].to);
  assert.equal(md5(readFileSync(file)),sourceHash);
  console.log('Real source: '+source.length+' bytes. Exact no-op, modified in-memory candidate, verified package/checksum, original file unchanged PASS');
}
