// Run (in a folder with playwright and jpeg-js installed): node live-stream-spike.mjs <label> <chromium|firefox|webkit> [chrome|msedge|-] [path to browser exe]
import * as pw from 'playwright'; import jpeg from 'jpeg-js'; import fs from 'fs';
const [name,engine,channel,exe]=process.argv.slice(2);
const html=`<body style="margin:0;background:#fff;height:100vh"><h1>x</h1><input id=i style="position:absolute;top:80px;left:20px"><div id=a style="position:absolute;top:300px;width:60px;height:60px;background:#888"></div><script>let on=0,run=0,x=0;document.addEventListener('mousedown',e=>{if(e.target.id!='i'){on^=1;document.body.style.background=on?'#f00':'#fff'}});window.go=()=>{run=1;(function f(){x=(x+4)%700;a.style.left=x+'px';run&&requestAnimationFrame(f)})()};window.stop_=()=>run=0<\/script>`;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const out={name};
const b=await pw[engine].launch({headless:true,...(channel&&channel!='-'?{channel}:{}),...(exe?{executablePath:exe}:{})});
try{
 out.version=b.version();
 const c=await b.newContext({viewport:{width:1280,height:720}}); const p=await c.newPage(); await p.setContent(html);
 let fr=[]; await p.screencast.start({onFrame:({data})=>{fr.push([performance.now(),data])},quality:60});
 await wait(800); await p.evaluate(()=>go()); await wait(500); fr=[]; await wait(4000);
 out.fps=+(fr.length/4).toFixed(1); out.kb=+(fr.reduce((s,f)=>s+f[1].length,0)/Math.max(1,fr.length)/1024).toFixed(1);
 await p.evaluate(()=>stop_()); await wait(400);
 const lat=[]; let red=false;
 for(let k=0;k<12;k++){ fr=[]; const t=performance.now(); await p.mouse.click(900,500); await wait(600); red=!red;
  for(const [at,d] of fr){const im=jpeg.decode(d,{useTArray:true}); const o=(Math.floor(im.height*.9)*im.width+Math.floor(im.width*.9))*4; const isRed=im.data[o+1]<100; if(isRed===red){lat.push(at-t);break}} }
 lat.sort((a,b)=>a-b); out.hits=lat.length+'/12'; out.p50=Math.round(lat[lat.length>>1]); out.max=Math.round(lat.at(-1));
 await p.click('#i'); await p.keyboard.type('hello'); out.typed=await p.inputValue('#i')==='hello';
 await p.screencast.stop();
 await p.goto('https://example.com',{timeout:15000}).then(async()=>out.https=await p.title()).catch(e=>out.https='ERR '+e.message.split('\n')[0]);
}catch(e){out.err=e.message.split('\n')[0]} finally{await b.close()}
console.log(JSON.stringify(out));
