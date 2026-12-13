import {captionPass} from './hd-ink.js';
import {particleField} from './particles.js';
import {buildKnots,knotScene} from './geometry.js';
import {meshRenderer} from './mesh.js';
import {knotTimeline,knotTick,knotLight} from './knot-time.js';
import {knotOverlay,compositeMask} from './knot-overlay.js';

// A seek can start at any frame whose triangles cover the entire screen.
// Test scanline coverage only on discontinuities, never during playback.
function coversScreen(data,{sx,sy}) {
  const width=320*sx,height=200*sy;
  const coverage=new Uint8Array(width*height);
  for(let i=0;i<data.length;i+=20) {
    for(let y=Math.max(0,data[i]);y<Math.min(height,data[i+1]);y++) {
      const t=y-data[i+2];
      const a=(data[i+4]+t*data[i+6])>>16,b=(data[i+5]+t*data[i+7])>>16;
      const left=Math.max(0,Math.min(a,b)),right=Math.min(width,Math.max(a,b));
      if(left<right) coverage.fill(1,y*width+left,y*width+right);
    }
  }
  return !coverage.includes(0);
}

export async function knotRenderer(device,image,xm,pixels,slots) {
  const draw=await meshRenderer(device,image,pixels,slots);
  const meshes=buildKnots(image,draw.detail);
  const timeline=knotTimeline(image,xm);
  const {start,events,length}=timeline;
  const overlay=knotOverlay(image,timeline);
  const particles=draw.detail>1?await particleField(device,pixels,overlay.sprite,'burst',overlay.particles):null;
  const bounds=[0,0,events.find(e=>e.cue===0x200).frame,events.find(e=>e.cue===0x380).frame,length];
  const tick=n=>knotTick(n,start);
  const labels=particles?await captionPass(device,pixels,overlay.captions,tick,true,bounds[3]):null;
  const geometry=n=>draw.segments(meshes,knotScene(image,meshes,tick(n),events,draw.detail>1));
  const checkpoints=new Map();
  let current=-1;
  function advance(n) {
    overlay.step(tick(n),tick(n-1));
    if(n%100===0 && !checkpoints.has(n))
      checkpoints.set(n,[overlay.ink.slice(),overlay.trail.slice()]);
  }
  function project(target) {
    if(target===current) return;
    if(labels) {
      const encoder=device.createCommandEncoder();
      draw(encoder,geometry(target),knotLight(tick(target),events),target>=bounds[3]);
      labels(encoder,target);
      particles.draw(encoder,target,tick(target),overlay.burstCount(tick(target)));
      device.queue.submit([encoder.finish()]);
      current=target;
      return;
    }
    let first=current+1;
    const pending=[];
    if(target<current || target-current>4) {
      first=target;
      while(first>0) {
        const data=geometry(first);
        pending.push(data);
        if(coversScreen(data,draw)) break;
        first--;
      }
      let from=0;
      for(const [frame,[ink,trail]] of checkpoints) {
        if(frame>=first || frame<from) continue;
        overlay.ink.set(ink);
        overlay.trail.set(trail);
        from=frame+1;
      }
      for(let n=from;n<first;n++) advance(n);
    }
    for(let n=first;n<=target;n++) {
      const data=n===0?geometry(n):pending.pop()??geometry(n);
      advance(n);
      const encoder=device.createCommandEncoder();
      if(n===0) encoder.clearBuffer(pixels);
      draw(encoder,data,knotLight(tick(n),events),n>=bounds[3],compositeMask(overlay.trail));
      device.queue.submit([encoder.finish()]);
    }
    current=target;
  }
  return {project,start,bounds,length,draw,reset(){current=-1;}};
}
