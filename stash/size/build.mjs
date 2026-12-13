import {specialize,playerSource} from './specialize.mjs';
import {readFileSync as read,writeFileSync as write,mkdirSync,readdirSync,statSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {textureImage} from '../textures.js';
import {synth} from './probe.js';

const tools=process.env.RESTORATION;
const es=createRequire(resolve(tools||'.','package.json'))('esbuild');
const mashi=process.env.MASHI||resolve(tools||'.','tools/bin/mashi-aarch64-apple-darwin/mashi');
const out='out/stash-size';
mkdirSync(out,{recursive:true});
const image=textureImage(read('data/stash.ixa'));
const data=new Uint8Array(image.length);
for(const [a,b] of [[0x95,0x240],[0x1998,0x1aae],[0x1e80,0x221b],[0x2635,0x2650],[0x317d,0x3c2b],[0x8c7c,0xc5ba],[0x49c73,0x49d80],[0x4b6d1,0x50200],
 [0x509f0,0x509fc],[0x50a47,0x50a53],[0x50a88,0x50a94],[0x50af5,0x50af9],[0x50ca2,0x50cae],[0x50d44,0x50d50],[0x50d88,0x50d94],[0x50f2a,0x50f42],
 [0x513cf,0x51606],[0x519a3,0x51baa],[0x51c36,0x51c6e],[0x51d71,0x521a6],[0x52493,0x524ab],
 [0x52747,0x528e0],[0x5296f,0x52c35],[0x52de3,0x53190],[0x537a4,0x53a90],[0x53c20,0x53ca0],
 [0x53eac,0x53ed0],[0x54010,0x5401c],[0x54320,0x54680],[0x547ba,0x54869],[0x549cb,0x54b05],
 [0x54b95,0x54ba1],[0x5543b,0x55721],[0x5cf38,image.length]])data.set(image.subarray(a,b),a);
for(const [i,t] of synth(data).entries())if(!read('out/stash/'+(i+1)+'.xm').equals(t))throw Error('XM mismatch');
// Mashi raw payload via an empty-name WebAssembly custom section.
const leb=n=>n<128?[n]:[128|n&127,...leb(n>>>7)];
// Keep large empty sample slots out of the decompressor's working memory.
const chunks=[];
for(let i=0;i<data.length;){
  if(!data[i]){i++;continue;}
  let end=i+1;
  for(let j=end;j<data.length && j-end<4096 && j-i<65535;j++)if(data[j])end=j+1;
  const span=Buffer.alloc(6);
  span.writeUInt32LE(i);
  span.writeUInt16LE(end-i,4);
  chunks.push(span,data.subarray(i,end));
  i=end;
}
const payload=Buffer.concat(chunks);
const header=Buffer.from([0,97,115,109,1,0,0,0,0,...leb(payload.length+1),0]);
write(out+'/data.wasm',Buffer.concat([header,payload]));
// Keep only the mesh renderer in the single-file build.
const releaseSource=s=>s.replace(/\/\*stereo\*\/[\s\S]*?\/\*mono\*\//g,'').replace(/ *\/\/ BEGIN JULIA SDF[\s\S]*?\/\/ END JULIA SDF\n/g,'');
const shaders={};
for(const name of readdirSync('stash'))if(name.endsWith('.wgsl')&&!['composite.wgsl','maps.wgsl','mesh.wgsl','ripples.wgsl','orbit.wgsl'].includes(name))
  shaders[name]=releaseSource(read('stash/'+name,'utf8')).replace(/\/\/[^\n]*/g,'').replace(/\s+/g,' ');
shaders['cubes.wgsl']=shaders['cubes.wgsl'].replace('if(scene.lens.y>0.)','').replace('&& scene.lens.y>0.','');
shaders['opening.wgsl']=shaders['opening.wgsl'].match(/@group\(0\) @binding\(3\)[\s\S]*?(?=@group\(0\) @binding\(6\))/)[0];
for(const name in shaders)shaders[name]=shaders[name].replace(/\s*([{}(),;:=])\s*/g,'$1');
const xm=es.transformSync(playerSource(read('lib/xm.js','utf8')).replace(/throw new Error\(.*?\);/g,'throw Error();').replace('export class','class')
  .replace(/const AMIGA_PERIOD_LUT[\s\S]*?function u16/,'function u16')
  .replaceAll('this.linearPeriods ?', 'true ?').replace('if (this.linearPeriods)', 'if (true)')
  .replace(/  startInstrumentAudition[\s\S]*?  keyOffChannel/,'  keyOffChannel'),{minify:true}).code;
const entry=`import {synth} from './size/probe.js';
const image=new Uint8Array(${data.length}),shaders=S;
for(let i=0,b=__payload,v=new DataView(b.buffer,b.byteOffset);i<b.length;){
  const n=v.getUint16(i+4,true);
  image.set(b.subarray(i+6,i+6+n),v.getUint32(i,true));
  i+=6+n;
}
document.body.innerHTML='<style>body{margin:0;background:#000;color:white;display:grid;place-items:center;height:100vh}canvas{width:min(100vw,133.333vh)}section{position:absolute;text-align:center}button{padding:1em}output{display:block}</style><canvas width=1600 height=1200></canvas><section>STASH / THE BLACK LOTUS / 1997<br><button disabled>loading</button><output></output></section>';
`;
function transform(file,src){
 // Inline one camera and drop the stereo controls and uniform fields.
 src=src.replace(/\/\*stereo\*\/[\s\S]*?\/\*mono\*\//g,'').replace(/import .* from '.\/stereo.js';\n/,'')
   .replace(/^.*eyeOffsets\.set.*\n/gm,'')
   .replace('side(2),256,values[10],','side(2),256,0,');
 if(file==='player.js')src=releaseSource(src)
   .replace(/  let crossed=[\s\S]*?  async function createEye\(shift,hd\)\{\n/,'')
   .replace(/    return \(commands,time,order,localFrame,julia\)=>\{[\s\S]*?  let pending/,'  let pending')
   .replace("if(!shift||button.disabled&&!panel.hidden)loading('Building scenes…');",'')
   .replace('localFrame, julia','localFrame')
   .replace(/    const groups=views.map.*;/,'    group=native; soundtrack(commands,order>=11,Math.floor(50*time));')
   .replace(/    for\(let i=0;i<groups.length;i\+\+\)\{[\s\S]*?\n    }/,'    render.setBindGroup(0,group);render.draw(3);');
 if(file==='sdf.js')src=src.replace('(128/number(0x53eac))**8','number(0x53eac)');
 if(file==='cubes.js')src=src.replace('128/values[4]**.125','values[4]').replace(' && draw.juliaMesh','').replaceAll('draw.adaptive','true')
   .replace('if(!values[1] || tiled)','').replace('if(values[1] && !tiled)raster.draw(3);','').replace('else raster.drawIndirect','raster.drawIndirect');
 src=specialize(file,src).replace('await overlayPass(device,pixels)','null').replace(/throw (?:new )?Error\([^;\n]*?\);/g,'throw Error();');
 if(file==='xm.js')return 'export const XmPlayer=Function(X+";return XmPlayer")()';
 if(file==='player.js'){
   src=entry+src.replace(/  gpuName=.*;/,'').replace(/const realtime=.*;/,'const realtime=true;').replace(/  window.onkeydown[\s\S]*?  canvas.ondblclick/,"  window.onkeydown=e=>{if(e.code==='Escape'&&panel.hidden)stop()};\n  canvas.ondblclick")
    .replace(/  loading\('.*?'\);/g,'').replace(/const root =[\s\S]*?let gpuName;/,'let gpuName;')
    .replace(/  const image = textureImage.*\n/,'')
    .replace(/const tracks=await Promise.all.*;/,'const tracks=synth(image);')
    .replace(/const hd=document.*;/,'const hd=true;')
    .replace(/new TextDecoder\(\).decode\(await read\('stash\/' \+ name \+ '.wgsl'\)\)/,"shaders[name+'.wgsl']")
    .replace(/new TextDecoder\(\).decode\(await read\('stash\/([^']+)'\)\)/g,"shaders['$1']")
    .replace(/  if\(window.parent.*\n/g,'')
    .replace(/  if \(new URLSearchParams[\s\S]*?  button.textContent='start/,"  button.textContent='start")
    .replace(/  let previousPreview;[\s\S]*?  let pending/,'  let pending')
    .replace('if(localFrame===undefined)soundtrack','soundtrack').replace(/    else preview.*\n/,'');
 }
 if(file==='finale.js')src=src.replace('if(labels)', 'if(true)')
   .replace(/    if\(!raw && \(n%50[\s\S]*?    device.queue.submit/,'    device.queue.submit')
   .replace(/      let key=frame;[\s\S]*?      if\(n===frame\)/,'      const encoder=device.createCommandEncoder();if(n===frame)');
 if(file==='audio.js')return read('stash/size/audio.js','utf8');
 if(file==='mesh.js')src=src.replace(/  const code=await .*\n/,'').replace(/  const module=device.*\n/,'').split('  const factor=1;')[0].replace('if(detail>1)return','return')+'}';
 if(file==='resolution.js')src=src.replace(/const hd=.*;/,'const hd=true;');
 if(file==='ripples.js')src=src.replace(/const hd=pixels.*;/,'const hd=true;');
 if(file==='orbit.js')src=src.replace(/  const code=await .*\n/,"  const code='';\n");
 return src.replace(/\(await fetch\(new URL\(([^,]+),import.meta.url\)\)\).text\(\)/g,"__wgsl($1)");
}
const result=await es.build({entryPoints:['stash/player.js'],bundle:true,metafile:true,minify:true,write:false,format:'iife',target:'es2022',
 plugins:[{name:'HD',setup(b){b.onLoad({filter:/\.js$/},args=>({contents:transform(basename(args.path),read(args.path,'utf8')),loader:'js'}))}}]});
write(out+'/meta.json',JSON.stringify(result.metafile));
let js=result.outputFiles[0].text.replace('(()=>{','(()=>{let __payload=arguments[0].subarray('+header.length+'),__wgsl=p=>S[p.slice(2)];');
js=js.replace('__shaders[p.slice(2)]','S[p.slice(2)]');
const globalMap=JSON.stringify(shaders);
js=js.replace('(()=>{','(()=>{let X='+JSON.stringify(xm)+',S='+globalMap+';');
if(/\bfetch\(/.test(js))throw Error('external fetch');
write(out+'/intro.js',js);
write(out+'/xm.js',xm);
if(process.argv.includes('--dev'))process.exit();
execFileSync(mashi,['pack',out+'/intro.js','--wasm',out+'/data.wasm',out+'/index.html'],{stdio:'inherit'});
const n=statSync(out+'/index.html').size;
console.log(n,'bytes, budget headroom',65536-n);
if(n>65536)process.exitCode=1;

// Exercise Mashi 0.1.4's decoder before copying the single-file release.
// A successful pack can still overwrite data in the decoder's WASM heap.
const {inflateRawSync}=await import('node:zlib');
const html=read(out+'/index.html');
const loader=html.toString('ascii',0,245);
const compressed=Number(loader.match(/slice\((\d+)/)[1]);
const split=Number(loader.match(/slice\(0,(\d+)/)[1]);
const stream=inflateRawSync(html.subarray(compressed));
const unpack=Function('document','setTimeout','Function',
  'return '+stream.toString('utf8',0,split).replace('arguments[0]','arguments[3]'));
let verified=false;
await unpack({body:{},getElementById:()=>({})},fn=>fn(),source=>bytes=>{
  verified=source===js && read(out+'/data.wasm').equals(bytes);
},new Uint8Array(stream.subarray(split)));
if(!verified)throw Error('Packed JS or data failed to round-trip');
if(n<=65536){
  const destination='out/tbl_stash-hd-64k';
  mkdirSync(destination,{recursive:true});
  write(destination+'/index.html',html);
}
