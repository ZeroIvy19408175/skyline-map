import { readCrp, readSaveMeta, ASSET_DATA, ASSET_SAVE_META, openSaveData } from './sim/reader';
import { readNet, segmentCurve, type SaveNet } from './sim/net';
import { md5 } from './sim/md5';
import catalog from './asset-names.json';

export type Vec = [number, number, number];
export interface EditSource { name: string; format: number; bytes: number; checksum: string }
export interface NodeEdit { id: number; from: Vec; to: Vec; segments: { id: number; start: number; end: number; prefab: string; startDir: Vec; endDir: Vec }[] }
export interface EditorPatch { version: 1; kind: 'skyline-network-edit'; source: EditSource; nodes: NodeEdit[] }
const position = (n: SaveNet, id: number): Vec => [n.nodeX[id], n.nodeY[id], n.nodeZ[id]];
const direction = (a: Float32Array, id: number): Vec => [a[3 * id], a[3 * id + 1], a[3 * id + 2]];
const finite = (p: Vec) => p.every(Number.isFinite);
const track = (name: string) => {
  const road = (catalog.roads as Record<string, unknown>)[name];
  if (!Array.isArray(road) || typeof road[0] !== 'string' || !/^((Train|Metro) Track)\b/.test(road[0])) return false;
  return !/Station|Connection/i.test(name);
};
export const prefab = (n: SaveNet, id: number) => n.prefabNames[n.segPrefab[id]] ?? '';
export function openEditor(bytes: Uint8Array) {
  const crp = readCrp(bytes);
  const data = crp.entries.filter(e => e.type === ASSET_DATA);
  const meta = crp.entries.filter(e => e.type === ASSET_SAVE_META);
  if (data.length !== 1 || meta.length !== 1) throw new Error('Not a supported save');
  for (const e of crp.entries) if (!Number.isSafeInteger(e.offset) || !Number.isSafeInteger(e.size) || e.offset < 0 || e.size < 0 || e.offset + e.size > bytes.length) throw new Error('Damaged package');
  const m = readSaveMeta(bytes, meta[0]);
  const raw = bytes.subarray(data[0].offset, data[0].offset + data[0].size);
  const checksum = md5(raw);
  if (checksum !== data[0].checksum) throw new Error('Data checksum mismatch');
  const sd = openSaveData(raw), net = readNet(sd);
  return new NetworkEditor(net, { name: m.cityName ?? crp.name, format: sd.version, bytes: bytes.length, checksum });
}
export class NetworkEditor {
  private original = new Map<number, Vec>();
  readonly adjacency = new Map<number, number[]>();
  readonly rail: number[] = [];
  private invalidNodes = new Set<number>();
  constructor(readonly net: SaveNet, readonly source: EditSource) {
    for (let id = 1; id < net.segCount; id++) {
      if (!(net.segFlags[id] & 1)) continue;
      const a = net.segStart[id], b = net.segEnd[id];
      if (!a || !b || a === b || !(net.nodeFlags[a] & 1) || !(net.nodeFlags[b] & 1)) { if (a) this.invalidNodes.add(a); if (b) this.invalidNodes.add(b); continue; }
      for (const node of [a,b]) { const ids = this.adjacency.get(node) ?? []; ids.push(id); this.adjacency.set(node,ids); }
      if (track(prefab(net,id))) this.rail.push(id);
    }
  }
  canMove(id: number) {
    const segs = this.adjacency.get(id);
    return !!segs?.length && !this.invalidNodes.has(id) && !this.net.nodeBuilding[id] && segs.every(s => track(prefab(this.net,s)) && !this.net.segPath[s]);
  }
  point(id: number) { return position(this.net,id); }
  move(id: number, x: number, z: number) {
    if (!this.canMove(id)) throw new Error('This node has unsupported links');
    const now = this.point(id), before = this.original.get(id) ?? now;
    const to: Vec = [Math.fround(x), now[1], Math.fround(z)];
    if (!finite(to) || Math.hypot(to[0]-before[0],to[2]-before[2]) > 32 || Math.abs(to[0]) > 8640 || Math.abs(to[2]) > 8640) throw new Error('Move within 32 m of the original point');
    for (const s of this.adjacency.get(id)!) {
      const other = this.net.segStart[s] === id ? this.net.segEnd[s] : this.net.segStart[s], p = this.point(other);
      if (!finite(p) || Math.hypot(to[0]-p[0],to[2]-p[2]) < 8) throw new Error('A segment would become too short');
    }
    this.net.nodeX[id] = to[0]; this.net.nodeZ[id] = to[2];
    if (to[0] === before[0] && to[2] === before[2]) this.original.delete(id); else this.original.set(id,before);
  }
  undo(id: number) {
    const p = this.original.get(id); if (!p) return;
    this.net.nodeX[id] = p[0]; this.net.nodeZ[id] = p[2]; this.original.delete(id);
  }
  reset() { for (const id of this.original.keys()) this.undo(id); }
  curve(id: number) { return segmentCurve(this.net,id,12); }
  patch(): EditorPatch {
    return { version: 1, kind: 'skyline-network-edit', source: this.source, nodes: [...this.original].sort(([a],[b])=>a-b).map(([id,from])=>({id,from,to:this.point(id),segments:this.adjacency.get(id)!.map(s=>({id:s,start:this.net.segStart[s],end:this.net.segEnd[s],prefab:prefab(this.net,s),startDir:direction(this.net.segStartDir,s),endDir:direction(this.net.segEndDir,s)}))})) };
  }
}
