import { initLang, t } from './i18n';
import { openEditor, type NetworkEditor } from './crp-editor';

initLang();
const el = <T extends HTMLElement>(id: string) => document.getElementById(id)! as T;
const canvas = el<HTMLCanvasElement>('map'), ctx = canvas.getContext('2d')!;
const x = el<HTMLInputElement>('x'), z = el<HTMLInputElement>('z');
const status = (s: string) => { el('status').textContent = s; };
el('title').textContent = t('CRP network editor');
el('pick').textContent = t('Open .crp');
el('warning').textContent = t('Experimental preview. Exports an edit patch, not a playable game save. The original remains unchanged.');
el('hint').textContent = t('Scroll to zoom. Drag the map to pan. Select a green rail node to edit its coordinates.');
el('apply').textContent = t('Move node');
el('undo').textContent = t('Undo node');
el('reset').textContent = t('Reset edits');
el('export').textContent = t('Export edit patch');
let editor: NetworkEditor | null = null, selected = 0, scale = .05, cx = 0, cz = 0, w = 0,h = 0;
const screen = (px:number,pz:number) => [(px-cx)*scale+w/2,(cz-pz)*scale+h/2];
function draw() {
  const d = window.devicePixelRatio || 1;
  w = canvas.clientWidth; h = canvas.clientHeight;
  if (canvas.width !== Math.round(w*d) || canvas.height !== Math.round(h*d)) {canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);}
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
  if (!editor) return;
  ctx.lineWidth=1.5;ctx.strokeStyle='#78a9bd';ctx.beginPath();
  for(const s of editor.rail) {const pts=editor.curve(s);for(let i=0;i<pts.length;i+=3){const [a,b]=screen(pts[i],pts[i+2]);if(i)ctx.lineTo(a,b);else ctx.moveTo(a,b);}}
  ctx.stroke();
  if(scale>.15) {ctx.fillStyle='#71dca8';ctx.beginPath();for(const id of editor.adjacency.keys()){if(!editor.canMove(id))continue;const p=editor.point(id),[sx,sy]=screen(p[0],p[2]);if(sx<0||sy<0||sx>w||sy>h)continue;ctx.moveTo(sx+2.5,sy);ctx.arc(sx,sy,2.5,0,Math.PI*2);}ctx.fill();}
  if(selected){const p=editor.point(selected),[a,b]=screen(p[0],p[2]);ctx.strokeStyle='#ffcb69';ctx.lineWidth=2;ctx.beginPath();ctx.arc(a,b,7,0,Math.PI*2);ctx.stroke();}
}
function panel() {
  el('coordinates').hidden=!selected;
  if(editor&&selected){const p=editor.point(selected);x.value=String(p[0]);z.value=String(p[2]);el('details').textContent='#'+selected+' · '+editor.adjacency.get(selected)!.join(', ');}
  else el('details').textContent='';
  const count=editor?.patch().nodes.length??0;
  el<HTMLButtonElement>('export').disabled=!count;el<HTMLButtonElement>('reset').disabled=!count;draw();
}
el<HTMLInputElement>('file').onchange=async e=>{
  const file=(e.target as HTMLInputElement).files?.[0];if(!file)return;
  status(t('Reading file…'));editor=null;selected=0;panel();
  try { const bytes=new Uint8Array(await file.arrayBuffer());editor=openEditor(bytes);const pts=editor.rail.flatMap(s=>[editor!.point(editor!.net.segStart[s]),editor!.point(editor!.net.segEnd[s])]);
    if(pts.length){let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;for(const p of pts){a=Math.min(a,p[0]);b=Math.min(b,p[2]);c=Math.max(c,p[0]);d=Math.max(d,p[2]);}cx=(a+c)/2;cz=(b+d)/2;scale=.85*Math.min(w/Math.max(c-a,100),h/Math.max(d-b,100));}
    el('city').textContent=editor.source.name+' · '+editor.rail.length;status(t('Select a rail node'));panel();
  }catch(err){status(t('Could not open map: {err}',{err:String(err)}));}
};
let start:{x:number;y:number;cx:number;cz:number}|null=null;
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);start={x:e.offsetX,y:e.offsetY,cx,cz};};
canvas.onpointermove=e=>{if(!start)return;cx=start.cx-(e.offsetX-start.x)/scale;cz=start.cz+(e.offsetY-start.y)/scale;draw();};
canvas.onpointercancel=()=>{start=null;};
canvas.onpointerup=e=>{if(start&&Math.hypot(e.offsetX-start.x,e.offsetY-start.y)<5&&editor){let best=12;selected=0;for(const id of editor.adjacency.keys()){if(!editor.canMove(id))continue;const p=editor.point(id),[sx,sy]=screen(p[0],p[2]);const dist=Math.hypot(e.offsetX-sx,e.offsetY-sy);if(dist<best){best=dist;selected=id;}}panel();}start=null;};
canvas.onwheel=e=>{e.preventDefault();const next=Math.max(.01,Math.min(30,scale*Math.exp(-e.deltaY*.002)));cx+=(e.offsetX-w/2)*(1/scale-1/next);cz-=(e.offsetY-h/2)*(1/scale-1/next);scale=next;draw();};
el('apply').onclick=()=>{if(!editor||!selected)return;try {editor.move(selected,x.valueAsNumber,z.valueAsNumber);status(t('Preview updated'));panel();}catch(err){status(String(err));}};
el('undo').onclick=()=>{editor?.undo(selected);panel();};
el('reset').onclick=()=>{editor?.reset();panel();};
el('export').onclick=()=>{if(!editor)return;const url=URL.createObjectURL(new Blob([JSON.stringify(editor.patch(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='network-edits.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
new ResizeObserver(draw).observe(canvas);draw();
