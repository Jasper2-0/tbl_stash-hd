import {eyeOffsets} from './stereo.js';
import {materialMaps} from './materials.js';
import {orbitRenderer} from './orbit.js';
import {finaleRenderer} from './finale.js';
import {secondRenderer} from './second.js';
import {ringRenderer} from './ring.js';
import {spiralRenderer} from './spiral.js';
import {shivaRenderer} from './shiva.js';
import {petalRenderer} from './petals.js';
import {rippleRenderer} from './ripples.js';
import {knotRenderer} from './knots.js';
import { XmAudio } from '../audio.js';
import { openingProjector, openingTick } from './opening.js';
import { generateTexture, textureImage, randomSource } from './textures.js';

const canvas = document.querySelector('canvas');
const panel = document.querySelector('section');
const button = document.querySelector('button');
const status = document.querySelector('output');
const root = new URL('../', import.meta.url);

async function read(path) {
  const response = await fetch(new URL(path, root),{cache:'no-store'});
  if (!response.ok) throw Error(`Missing ${path}. Run npm run stash:prepare.`);
  return new Uint8Array(await response.arrayBuffer());
}

let gpuName;
async function renderer(xm,xm2) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU unavailable. Use a WebGPU browser on localhost or HTTPS.');
  gpuName=[adapter.info?.vendor,adapter.info?.architecture,adapter.info?.description].filter(Boolean).join(' ');
  const device = await adapter.requestDevice();
  device.lost.then(info => fail(Error(info.message || 'GPU device lost')));
  device.onuncapturederror = event => fail(event.error);
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  const shader = async name => device.createShaderModule({
    code: new TextDecoder().decode(await read('stash/' + name + '.wgsl')),
  });
  loading('Compiling WebGPU shaders…');
  const [show,opening]=await Promise.all(['show','opening'].map(shader));
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto', vertex: { module: show, entryPoint: 'vertex' },
    fragment: { module: show, entryPoint: 'fragment', targets: [{ format }] },
  });
  loading('Generating textures…');
  const image = textureImage(await read('data/stash.ixa'));
  const hd=document.documentElement.hasAttribute('data-hd');
  let sharedMaps=hd?await materialMaps(device,image,loading):null;
  let crossed=false;
  const depth=document.querySelector('#depth');
  async function createEye(shift,hd){
    const slots = new Map();
    const random=randomSource();
    slots.set(15,generateTexture(image,15,null,random));
    for (const slot of [0,1,4,13,14]) slots.set(slot,generateTexture(image,slot));
    if(!shift||button.disabled&&!panel.hidden)loading('Building scenes…');
    const materials=sharedMaps??slots;
    const highPixels=hd?device.createBuffer({size:1600*1200*4,
      usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}):null;
    if(hd)eyeOffsets.set(highPixels,()=>crossed?shift*depth.valueAsNumber:0);
    const hdOpening=hd?{pixels:highPixels,materials,shader:device.createShaderModule({
      code:new TextDecoder().decode(await read('stash/opening-hd.wgsl'))+'\n'+new TextDecoder().decode(await read('stash/filtered.wgsl'))
    })}:null;
    const projector=openingProjector(device,opening,image,slots,random,xm,hdOpening);
    const pixels=highPixels??projector.screen;
    const ripples=await rippleRenderer(device,image,xm,pixels,materials);
    const knots=await knotRenderer(device,image,xm,pixels,materials);
    // BEGIN JULIA SDF
    knots.draw.adaptive=new URLSearchParams(location.search).get('julia')!=='mesh';
    knots.draw.juliaMesh=new URLSearchParams(location.search).get('julia')!=='sdf';
    // END JULIA SDF
    const petals=await petalRenderer(device,image,xm,pixels,knots.draw);
    const shiva=await shivaRenderer(device,image,xm,pixels,knots.draw,slots);
    const second=await secondRenderer(device,image,xm2,pixels,knots.draw,slots);
    const ring=await ringRenderer(device,image,xm,pixels,knots.draw);
    const spiral=await spiralRenderer(device,image,xm,pixels,knots.draw);
    const orbit=await orbitRenderer(device,image,xm2,pixels,materials);
    const finale=await finaleRenderer(device,image,xm2,pixels,knots.draw);
    const bind=buffer=>device.createBindGroup({
      layout:pipeline.getBindGroupLayout(0),
      entries:[{binding:0,resource:{buffer}}],
    });
    const native=bind(projector.screen),high=hd?bind(pixels):native;
    let group;
    const firstTrack=[knots,ripples,petals,shiva,spiral,ring];
    const secondTrack=[second,orbit,finale];
    const white=new Uint32Array(64000).fill(0xffdf);
    function openingFrame(commands,n) {
      group=high;
      projector.project(commands,openingTick(n),n);
    }
    function soundtrack(commands,track,frame) {
      // At 50 Hz the first two flips are black. The final flip before
      // the knots sequence is a solid RGB565 flash (50efd).
      if(!track && frame<knots.start) {
        if(frame<2)commands.clearBuffer(projector.screen);
        else if(frame===knots.start-1)device.queue.writeBuffer(projector.screen,0,white);
        else openingFrame(commands,frame-2);
        return;
      }
      // 54bb5 emits two black frames before resetting the orbit clock.
      if(track && frame>=second.length && frame<orbit.start) {
        commands.clearBuffer(projector.screen);
        return;
      }
      const scene=(track?secondTrack:firstTrack).findLast(s=>s.start<=frame);
      group=high;
      scene.project(Math.min(scene.length-1,frame-scene.start));
    }
    let previousPreview;
    // A paused knot frame is cached until its camera changes.
    /*stereo*/if(hd)depth.addEventListener('input',()=>knots.reset());/*mono*/
    function preview(commands,order,n,localFrame) {
      // All scenes share one screen. A previously visited knot frame
      // must rebuild its retained pixels after a different scene ran.
      if(previousPreview!==order && order>=1 && order<=3)knots.reset();
      previousPreview=order;
      if(order===0) {
        openingFrame(commands,localFrame==='preview'?n%951:localFrame);
        return;
      }
      const scene=order<=3?knots:order<=7?firstTrack[order-3]:
        order<=10?ring:order<=14?second:order===15?orbit:finale;
      const part=order<=3?order:order>=16?order-16:order>=11?order-11:order-8;
      const first=scene.bounds?.[part]??0;
      const end=scene.bounds?.[part+1]??scene.length;
      group=high;
      scene.project(localFrame==='preview'?first+n%(end-first):localFrame);
    }
    return (commands,time,order,localFrame,julia)=>{
      if(julia){knots.draw.juliaMesh=julia!=='sdf';knots.draw.adaptive=julia==='adaptive';}
      group=native;
      const frame=Math.floor(50*time);
      if(localFrame===undefined)soundtrack(commands,order>=11,frame);
      else preview(commands,order,frame,localFrame);
      return group;
    };
  }
  const mono=await createEye(hd?1:0,hd);
  const root=document.documentElement;
  let views=[mono],pair;
  // Build the extra camera only on request. Playback keeps using the same
  // audio clock and presentation surface while its pipelines compile.
  async function preparePair(){
    sharedMaps??=await materialMaps(device,image,()=>{});
    const right=hd?mono:await createEye(1,true);
    return [right,await createEye(-1,true)];
  }
  async function switchView(){
    const requested=root.hasAttribute('data-request-cross');
    if(requested===crossed)return;
    if(requested){
      const ready=await (pair??=preparePair());
      if(!root.hasAttribute('data-request-cross')||crossed)return;
      views=ready;
    }else views=[mono];
    crossed=requested;
    canvas.width=crossed?3200:1600;
    root.toggleAttribute('data-crossed',crossed);
    depth.dispatchEvent(new Event('input'));
    window.dispatchEvent(new Event('stereoready'));
    lastKey=undefined;
  }
  // A slow frame must not cause a backlog of obsolete music timestamps.
  // Explicit preview seeks still submit every request and acknowledge it.
  let pending=0,lastKey;
  /*stereo*/
  window.addEventListener('stereorequest',()=>switchView().catch(fail));
  await switchView();
  /*mono*/
  return (time, order, localFrame, julia) => {
    const realtime=localFrame===undefined || localFrame==='preview';
    if(realtime) {
      const key=order+'-'+Math.floor(time*50)/*stereo*/+(crossed?'@'+depth.value:'')/*mono*/;
      if(pending>=2 || key===lastKey)return;
      lastKey=key;
    }
    const commands=device.createCommandEncoder();
    const groups=views.map(view=>view(commands,time,order,localFrame,julia));
    const render=commands.beginRenderPass({colorAttachments:[{
      view:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store',
    }]});
    render.setPipeline(pipeline);
    for(let i=0;i<groups.length;i++){
      if(crossed)render.setViewport(i*1600,0,1600,1200,0,1);
      render.setBindGroup(0,groups[i]);
      render.draw(3);
    }
    render.end();
    device.queue.submit([commands.finish()]);
    const done=device.queue.onSubmittedWorkDone();
    if(!realtime)return done;
    pending++;
    done.then(()=>pending--,fail);
  };
}

const rows = [[48,16,64,16,32,48,64,64,64,64,25],[64,64,64,64,32,64,20]];
let audio, frame;
function fail(error) {
  cancelAnimationFrame(frame);
  audio?.close();
  panel.hidden=false;
  status.textContent=error.message;
  if(window.parent!==window) parent.postMessage({type:'renderer-error',message:error.message},location.origin);
  console.error(error);
}
function loading(message) {
  status.textContent=message;
  if(window.parent!==window) parent.postMessage({type:'loading',message},location.origin);
}
async function main() {
  loading('Loading soundtrack…');
  const tracks=await Promise.all([read('out/stash/1.xm'),read('out/stash/2.xm')]);
  loading('Starting WebGPU…');
  const draw=await renderer(...tracks);
  if (new URLSearchParams(location.search).has('live') && window.parent!==window) {
    panel.hidden=true;
    window.addEventListener('message',async event=>{
      if (event.origin!==location.origin || event.source!==parent || event.data.type!=='frame') return;
      const n=event.data.frame;
      // A viewer opened before the scene selector still sends a boolean.
      const scene=event.data.scene??(event.data.knots?1:0);
      try {
        const start=performance.now();
        const done=draw(n/50,scene,n,event.data.julia);
        const submitMs=performance.now()-start;
        await done;
        parent.postMessage({type:'rendered',submitMs,frame:n+(event.data.offset??0),scene},location.origin);
      } catch(error) { fail(error); }
    });
    parent.postMessage({type:'ready',gpu:gpuName},location.origin);
    return;
  }
  const preview=new URLSearchParams(location.search).get('scene');
  if (preview!==null && Number.isInteger(+preview) && +preview>=0 && +preview<18) {
    panel.hidden=true;
    const start=performance.now();
    const animate=now=>{
      draw(Math.max(0,now-start)/1000,+preview,'preview');
      frame=requestAnimationFrame(animate);
    };
    frame=requestAnimationFrame(animate);
    return;
  }
  button.textContent='start with sound';
  status.textContent='';
  function stop() {
    cancelAnimationFrame(frame);
    audio?.close();
    audio=null;
    panel.hidden=false;
    button.disabled=false;
    button.textContent='replay';
  }
  button.disabled=false;
  button.onclick=async ()=>{
    button.disabled=true;
    let track=0, order=0, trackStart=0;
    audio=new XmAudio({onPosition({pos,row,generation}){
      if (generation!==track+1) return;
      const length=rows[track][pos];
      if (pos===rows[track].length-1 && row>=length) {
        if (track===0) {
          trackStart=audio.ctx.currentTime;
          track=1; order=11;
          audio.play(tracks[1],2).catch(fail);
        } else {
          stop();
        }
        return;
      }
      order=track*11+pos;
    }});
    try {
      await audio.play(tracks[0],1);
      trackStart=audio.ctx.currentTime;
      panel.hidden=true;
      const animate=()=>{
        draw(audio.ctx.currentTime-trackStart,order);
        frame=requestAnimationFrame(animate);
      };
      animate();
    } catch(error) {fail(error);}
  };
  window.onkeydown=e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code==='KeyF') {
      if(document.fullscreenElement)document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
      return;
    }
    if(e.code==='Escape'&&panel.hidden){stop();return;}
    if(e.code!=='Space')return;
    if(!panel.hidden){e.preventDefault();button.click();return;}
    if(!audio?.ctx)return;
    e.preventDefault();
    (audio.ctx.state==='running' ? audio.suspend() : audio.resume()).catch(fail);
  };
  canvas.ondblclick=()=>document.documentElement.requestFullscreen?.();
}
main().catch(fail);
