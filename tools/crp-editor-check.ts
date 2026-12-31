import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { NetworkEditor, openEditor } from '../src/crp-editor';
import { md5 } from '../src/sim/md5';
import type { SaveNet } from '../src/sim/net';

const net = {
  nodeCount: 5, nodeFlags: Uint32Array.of(0,1,1,1,1),
  nodeBuilding: new Uint16Array(5), nodeX: Float32Array.of(0,0,100,200,100), nodeY: Float32Array.of(0,3,3,3,3), nodeZ: Float32Array.of(0,0,0,0,100),
  segCount: 4, segFlags: Uint32Array.of(0,1,1,0), segStart: Uint16Array.of(0,1,2,2), segEnd: Uint16Array.of(0,2,3,4), segPrefab: Uint16Array.of(0,1,1,2), segPath: new Uint32Array(4),
  segStartDir: Float32Array.of(0,0,0,1,0,0,1,0,0,0,0,1), segEndDir: Float32Array.of(0,0,0,-1,0,0,-1,0,0,0,0,-1),
  prefabNames: [null,'Train Track','Basic Road'],
} as unknown as SaveNet;
const src = {name:'Synthetic',format:121034,bytes:0,checksum:'fixture'};
const editor = new NetworkEditor(net,src);
assert.deepEqual(editor.patch().nodes,[]);
assert.deepEqual(editor.rail,[1,2]);
assert(editor.canMove(2));
const before=editor.curve(1), other=editor.curve(2);
editor.move(2,110,10);
assert.deepEqual(editor.point(2),[110,3,10]);
assert.deepEqual(editor.curve(1).slice(-3),[110,3,10]);
assert.deepEqual(editor.curve(2).slice(0,3),[110,3,10]);
assert.equal(editor.patch().nodes[0].segments.length,2);
assert.deepEqual(editor.patch().nodes[0].from,[100,3,0]);
assert.deepEqual(editor.patch().source,src);
assert.throws(()=>editor.move(2,140,0));
assert.throws(()=>editor.move(2,NaN,0));
assert.throws(()=>editor.move(2,Infinity,0));
assert.deepEqual(editor.point(2),[110,3,10]);
editor.undo(2);
assert.deepEqual(editor.curve(1),before);
assert.deepEqual(editor.curve(2),other);
assert.deepEqual(editor.patch().nodes,[]);
net.nodeBuilding[2]=4;
assert(!editor.canMove(2));
net.nodeBuilding[2]=0;
net.segPath[1]=1;
assert(!editor.canMove(2));
net.segPath[1]=0;
net.segFlags[3]=1;
assert(!new NetworkEditor(net,src).canMove(2));
assert.throws(()=>openEditor(new Uint8Array(5)));
console.log('Synthetic geometry, topology, undo, bounds and read rejection PASS');
const file = process.argv[2];
if(file){
  const bytes=readFileSync(file), hash=md5(bytes), model=openEditor(bytes);
  const eligible=[...model.adjacency.keys()].filter(n=>model.canMove(n));
  assert.deepEqual(model.patch().nodes,[]);
  assert.equal(md5(bytes),hash);
  if(eligible.length){
    const id=eligible.find(id=> {const p=model.point(id);try{model.move(id,p[0]+0.125,p[2]);return true;}catch{return false;}})!;
    assert(id);
    assert.equal(model.patch().nodes[0].id,id);
    assert.equal(model.patch().source.bytes,bytes.length);
    assert.equal(md5(bytes),hash);
    model.reset();
    assert.deepEqual(model.patch().nodes,[]);
  }
  // This round trip is a byte-for-byte unchanged copy, NOT a modified game save.
  const copied=Uint8Array.from(bytes);assert.equal(md5(copied),hash);
  assert.deepEqual(openEditor(copied).source,model.source);
  console.log('Real read, exact no-op copy, unchanged original and edit/undo PASS; rail segments:', model.rail.length, 'eligible nodes:',eligible.length);
}
