const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./Chart-DxmGYWSh.js","./index-BC_CRdDg.js","./index-BZjTvaRX.css","./Chart-CnsZ1jie.css"])))=>i.map(i=>d[i]);
import{C as e,D as t,M as n,N as r,T as i,l as a,m as o,w as s}from"./index-BC_CRdDg.js";import"./coastField-B886vYAN.js";var c=r(n(),1),l=[{id:`headings`,title:`Roll against heading`,code:`// How much does a trawler roll on different headings in the same sea?
lab.clear();
lab.ocean.add(jonswap({ hs: 2.5, tp: 8, dir: 0 }));
const ship = lab.ships.spawn('trawler', { speed: 6 });

for (const heading of range(0, 180, 45)) {
  lab.reset();
  ship.setHeading(heading);
  lab.run({ seconds: 40, settle: 10 });
  const { roll, pitch } = ship.stats;
  lab.report.add({ heading, 'roll rms': roll.rms, 'pitch rms': pitch.rms });
}
lab.report.plot('heading', 'roll rms', 'pitch rms');
print('Waves come from the north: heading 0 meets them, 90 has them on the side.');
`},{id:`scene`,title:`Try the open experiment in higher seas`,code:`// Runs the experiment that is open in the app, with its waves made higher step by step.
const base = lab.copy(lab.scene);
if (base.vessels.length === 0) throw new Error('Open an experiment with a ship first.');

for (const factor of [0.5, 1, 1.5, 2]) {
  lab.reset();
  lab.scene = lab.copy(base);
  for (const w of lab.scene.waves) {
    if ('hs' in w) w.hs *= factor;
    if ('height' in w) w.height *= factor;
  }
  lab.run({ seconds: 30, settle: 10 });
  const ship = lab.ships.get();
  lab.report.add({
    factor,
    'wave height': lab.diagnostics.hs,
    'pitch rms': ship.stats.pitch.rms,
    'most roll': Math.max(ship.stats.roll.max, -ship.stats.roll.min),
    'seasick %': ship.seasickness,
  });
}
lab.report.plot('wave height', 'pitch rms', 'most roll');
`},{id:`gauge`,title:`Measure a sea with a gauge`,code:`// Does a gauge find the sea that was asked for?
lab.clear();
lab.ocean.add(jonswap({ hs: 3, tp: 10 }));
const gauge = lab.gauges.add({ x: 0, y: 0 });
lab.scene.timestep = 1 / 30; // enough without ships, and four times as fast

for (const minutes of [2, 5, 10]) {
  lab.reset();
  lab.run(minutes * 60);
  const { hs, tz, count, hmax } = gauge.stats;
  lab.report.add({ minutes, waves: count, hs, 'mean period': tz, 'highest wave': hmax });
}
print('Asked for: Hs 3 m. A longer record comes closer.');
`},{id:`dam`,title:`Speed of a dam-break bore`,code:`// Times the bore between two gauges and compares it with shallow-water theory.
lab.load('dam-break');
lab.scene.vessels = [];
lab.scene.probes = [];
const a = lab.gauges.add({ x: 10 });
const b = lab.gauges.add({ x: 50 });

for (const drop of [1, 2, 3]) {
  lab.reset();
  lab.scene.basin.start.drop = drop;
  const dry = -drop + 0.2;
  lab.run({ seconds: 60, until: () => a.eta > dry });
  const t = lab.time;
  lab.run({ seconds: 60, until: () => b.eta > dry });
  const depth = lab.scene.basin.depth - drop;
  const behind = lab.scene.basin.depth + b.eta;
  // A bore from depth h1 into h0 travels at sqrt(g h1 (h0 + h1) / (2 h0)).
  const theory = Math.sqrt((9.81 * behind * (depth + behind)) / (2 * depth));
  lab.report.add({ 'depth ahead': depth, speed: 40 / (lab.time - t), theory });
}
`}];Array.from({length:37},(e,t)=>t*5);function u(e){if(typeof e==`string`)return e;if(typeof e==`number`)return String(Number.isInteger(e)?e:+e.toPrecision(6));if(e instanceof Error)return e.message;try{return JSON.stringify(e,(e,t)=>typeof t==`number`&&!Number.isInteger(t)?+t.toPrecision(6):t)??String(e)}catch{return String(e)}}var d=new URL(`host-BkTmCBCl.js`,import.meta.url).href;function f(e,t,n){let r=JSON.stringify(t).replace(/</g,`\\u003c`);return`import ${JSON.stringify(n)};__wavelab.begin(${r});${e}
;__wavelab.end();`}var p=`wave-lab:script`,m=5e3,h=null,g=``;function _(){h?.terminate(),h=null,g&&URL.revokeObjectURL(g),g=``}var v={worker(e){return g=URL.createObjectURL(new Blob([e],{type:`text/javascript`})),new Worker(g,{type:`module`})}};function y(){try{return localStorage.getItem(p)??l[0].code}catch{return l[0].code}}var b=t(e=>({code:y(),status:`idle`,log:[],rows:[],plot:null,problem:null,simulated:0,speed:0,setCode(t){e({code:t});try{localStorage.setItem(p,t)}catch{}},run(t){_(),e({status:`running`,log:[],rows:[],plot:null,problem:null,simulated:0,speed:0});let n=performance.now(),r=new URL(d,window.location.href).href,i=v.worker(f(b.getState().code,t,r));h=i;let a=(t,n)=>{h===i&&(_(),e({status:`error`,problem:{message:t,line:n}}))};i.onmessage=t=>{if(h!==i)return;let r=t.data;switch(r.type){case`log`:e(e=>({log:[...e.log.slice(-499),r.text]}));return;case`row`:e(e=>e.rows.length<m?{rows:[...e.rows,r.row]}:{});return;case`plot`:e({plot:r.plot});return;case`progress`:e({simulated:r.done,speed:1e3*r.done/(performance.now()-n)});return;case`error`:a(r.message,r.line);return;case`done`:_(),e({status:`done`})}},i.onerror=e=>{e.preventDefault(),a(e.message||`The script has a syntax error, such as a missing bracket, comma or quote.`,e.lineno>0?e.lineno:null)}},stop(){_(),e({status:`stopped`})}})),x=s(),S=(0,c.lazy)(()=>a(()=>import(`./Chart-DxmGYWSh.js`),__vite__mapDeps([0,1,2,3]),import.meta.url)),C=[`--chart-1`,`--chart-2`,`--chart-3`,`--chart-4`];function w(e){return[...new Set(e.flatMap(e=>Object.keys(e)))]}function T(e){let t=e=>{let t=e==null?``:String(e);return/[",\n]/.test(t)?`"${t.replace(/"/g,`""`)}"`:t},n=w(e);return[n,...e.map(e=>n.map(t=>e[t]))].map(e=>e.map(t).join(`,`)).join(`
`)}function E(){let{code:t,status:n,log:r,rows:a,plot:s,problem:u,simulated:d,speed:f,setCode:p,run:m,stop:h}=b(),[g,_]=(0,c.useState)(``),v=n===`running`,y=(0,c.useMemo)(()=>w(a),[a]),S=()=>m(i.getState().experiment),C=e=>{let n=l.find(t=>t.id===e);n&&(t.trim()===``||l.some(e=>e.code===t)||window.confirm(`Replace your script with this example?`))&&(p(n.code),_(e))},E={idle:``,running:d>0?`${d.toFixed(0)} s simulated, ${f.toFixed(1)}× real time…`:`Starting…`,done:`Finished: ${d.toFixed(0)} s simulated.`,stopped:`Stopped.`,error:``}[n];return(0,x.jsxs)(`div`,{className:`script`,children:[(0,x.jsxs)(`div`,{className:`script__edit`,children:[(0,x.jsxs)(`div`,{className:`response__bar`,children:[v?(0,x.jsx)(`button`,{type:`button`,className:`btn`,onClick:h,children:`Stop`}):(0,x.jsxs)(`button`,{type:`button`,className:`btn btn--primary`,onClick:S,children:[(0,x.jsx)(e,{name:`play`,size:16}),` Run script`]}),(0,x.jsxs)(`select`,{className:`select`,"aria-label":`Example scripts`,value:l.find(e=>e.code===t)?.id??g,disabled:v,onChange:e=>C(e.target.value),children:[(0,x.jsx)(`option`,{value:``,disabled:!0,children:`Examples`}),l.map(e=>(0,x.jsx)(`option`,{value:e.id,children:e.title},e.id))]}),(0,x.jsx)(`span`,{role:`status`,children:E})]}),(0,x.jsx)(`textarea`,{className:`script__code`,"aria-label":`Script (JavaScript)`,spellCheck:!1,autoCapitalize:`off`,autoCorrect:`off`,value:t,onChange:e=>p(e.target.value),onKeyDown:e=>{e.stopPropagation(),e.key===`Enter`&&(e.ctrlKey||e.metaKey)&&!v&&(e.preventDefault(),S())}})]}),(0,x.jsxs)(`div`,{className:`script__out`,children:[u&&(0,x.jsxs)(`p`,{className:`script__problem`,role:`alert`,children:[u.line!==null&&(0,x.jsxs)(`strong`,{children:[`Line `,u.line,`: `]}),u.message]}),a.length===0&&r.length===0&&!u&&(0,x.jsxs)(`p`,{className:`empty`,children:[`Results appear here. A script runs its own simulations beside the live view: it starts from a copy of the open experiment (`,(0,x.jsx)(`code`,{children:`lab.scene`}),`) and never changes it.`]}),a.length===0&&!v&&(0,x.jsx)(O,{}),a.length>0&&(0,x.jsxs)(x.Fragment,{children:[(0,x.jsxs)(`div`,{className:`response__bar`,children:[(0,x.jsxs)(`strong`,{children:[a.length,` `,a.length===1?`result`:`results`]}),(0,x.jsxs)(`button`,{type:`button`,className:`btn`,onClick:()=>o(`script-results.csv`,T(a),`text/csv`),children:[(0,x.jsx)(e,{name:`download`,size:16}),` CSV`]})]}),s&&a.length>1&&(0,x.jsx)(A,{rows:a,x:s.x,y:s.y}),(0,x.jsxs)(`table`,{className:`data-table`,children:[(0,x.jsx)(`thead`,{children:(0,x.jsx)(`tr`,{children:y.map(e=>(0,x.jsx)(`th`,{scope:`col`,children:e},e))})}),(0,x.jsx)(`tbody`,{children:a.map((e,t)=>(0,x.jsx)(`tr`,{children:y.map(t=>(0,x.jsx)(`td`,{children:e[t]===void 0?``:k(e[t])},t))},t))})]})]}),r.length>0&&(0,x.jsx)(`pre`,{className:`script__log`,children:r.join(`
`)})]})]})}var D=[[`lab.scene`,`The experiment the next run starts from; change anything in it.`],[`lab.clear(depth), lab.load(id)`,`Start from an empty sea or a built-in experiment.`],[`lab.ocean.add(…)`,`Add jonswap(), wind(), regular(), solitary() or rogue() waves.`],[`lab.ships.spawn('trawler', { heading, speed })`,`Add a ship; lab.ships.get(name) finds one.`],[`lab.gauges.add({ x, y })`,`Add a wave gauge: gauge.stats, gauge.spectrum().`],[`lab.run({ seconds, settle, until })`,`Simulate; the next run goes on from there.`],[`ship.setHeading(), setSpeed(), command()`,`Set her up before a run, order her during one.`],[`ship.stats.roll.rms, ship.now`,`Her last run (mean, rms, min, max, values), and right now.`],[`lab.reset()`,`Back to time 0, with the scene as you changed it.`],[`lab.report.add({ … }), .plot(x, …y)`,`Fill the results table and draw its columns.`],[`range(a, b, step), print(…)`,`Numbers from a to b, both included; a line of text.`]];function O(){return(0,x.jsxs)(`details`,{className:`script__help`,children:[(0,x.jsx)(`summary`,{children:`What a script can use`}),(0,x.jsx)(`dl`,{children:D.map(([e,t])=>(0,x.jsxs)(`div`,{children:[(0,x.jsx)(`dt`,{children:(0,x.jsx)(`code`,{children:e})}),(0,x.jsx)(`dd`,{children:t})]},e))})]})}var k=e=>u(typeof e==`number`?+e.toPrecision(4):e);function A({rows:e,x:t,y:n}){let r=e=>typeof e==`number`&&Number.isFinite(e)?e:null,i=e.filter(e=>r(e[t])!==null).sort((e,n)=>e[t]-n[t]);if(i.length<2)return null;let a=n.map((e,t)=>({label:e,colorVar:C[t%C.length],unit:``,points:!0}));return(0,x.jsx)(`div`,{className:`script__chart`,children:(0,x.jsx)(S,{title:`${n.join(`, `)} against ${t}`,series:a,getData:()=>[i.map(e=>e[t]),...n.map(e=>i.map(t=>r(t[e])))],xLabel:t,yLabel:n.length===1?n[0]:``,revision:e.length,summary:`${n.join(`, `)} against ${t} for ${i.length} results.`})})}export{E as default};
//# sourceMappingURL=Script-DP2285fl.js.map