import {captionPass} from './hd-ink.js';
import {nearestEven as round} from './geometry.js';
import {generateTexture} from './textures.js';

// 51bae and 524ca. The two 480 by 300 fields pack the angle into
// the low word and the radius into the high word before distortion.
export function rippleFields(image) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const f=p=>view.getFloat32(p,true);
  const polar=new Uint32Array(480*300),warped=new Uint32Array(polar.length);
  const a=Array.from({length:14},(_,i)=>f(0x51c36+4*i));
  const unit=f(0x19b0),scale=f(0x1a30),bias=f(0x19b8),inverse=f(0x1a58);
  function distort(u,v,j) {
    return round(a[j]*u+a[j+1]*v+
      Math.sin(u*a[j+3]*unit)*scale*a[j+2]+
      Math.sin(v*a[j+5]*unit)*scale*a[j+4]+
      a[j+6]*inverse/(v+bias));
  }
  for(let y=150,i=0;y>-150;y--) for(let x=-240;x<240;x++,i++) {
    const u=round(Math.atan2(y,x)/f(0x19b4)+f(0x1a4c))&65535;
    const v=round(Math.sqrt(x*x+y*y)*f(0x1a14));
    polar[i]=u|(v<<16);
    warped[i]=(distort(u,v,0)&65535)|(distort(u,v,7)<<16);
  }
  return {polar,warped};
}

export function rippleTexture(image,slot) {
  const rgb=generateTexture(image,slot);
  const pixels=new Uint16Array(65536);
  for(let i=0;i<65536;i++)
    pixels[i]=((rgb[3*i]>>3)<<11)|((rgb[3*i+1]>>2)<<5)|(rgb[3*i+2]>>3);
  return pixels;
}

export function rippleOffsets(image,tick,continuous=false) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const f=p=>view.getFloat32(p,true);
  const frequencies=Array.from({length:6},(_,i)=>f(0x52493+4*i));
  return [[2,3],[0,3],[1,2],[4,1],[0,5],[2,0],[5,3]].map(([u,v],i)=>{
    const x=(Math.sin(tick*frequencies[u]+i*3)*f(0x51b96)+f(0x51b9a));
    const y=(Math.cos(tick*frequencies[v]+i*3)*f(0x51b9e)+f(0x51ba2));
    return continuous?[x,y]:round(y)*480+round(x);
  });
}

import {sceneTimeline,knotTick} from './knot-time.js';
import {caption,stamp,compositeMask,overlayPass} from './knot-overlay.js';
import {stashFont} from './font.js';

export function rippleTimeline(image,xm) {
  const timeline=sceneTimeline(image,xm,0x101,0x500);
  timeline.transition=timeline.events.find(e=>e.cue===0x450).frame;
  return timeline;
}

export function rippleOverlay(image,{events,start},labelsOnly=false) {
  const font=stashFont(image);
  const captions=[0x51d71,0x51dcb,0x51e25,0x51e7f,0x51ed9,0x51f33,
    0x51f8d,0x51fe7,0x52041,0x5209b,0x520f5,0x5214c].map((pc,i)=>({
      ...caption(image,font,pc),tick:events[i+1].tick
    }));
  if(labelsOnly)return captions;
  const ink=new Uint8Array(64000),trail=new Uint8Array(64000);
  let frame=-1;
  return target=>{
    if(target<frame) {ink.fill(0);trail.fill(0);frame=-1;}
    while(frame<target) {
      const previous=knotTick(frame,start),tick=knotTick(++frame,start);
      for(const c of captions) if(tick>=c.tick && (previous-c.tick)*c.speed<1048576)
        stamp(ink,c,tick-c.tick);
      for(let i=0;i<ink.length;i++) {
        ink[i]>>>=3;
        trail[i]=(ink[i]+3*trail[i])>>>2;
      }
    }
    return trail;
  };
}

export async function rippleRenderer(device,image,xm,pixels,materials) {
  const timeline=rippleTimeline(image,xm);
  const hd=pixels.size>256000;
  const overlay=rippleOverlay(image,timeline,hd);
  const composite=hd?await captionPass(device,pixels,overlay,n=>knotTick(n,timeline.start)):await overlayPass(device,pixels);
  const shader=hd?'./ripples-hd.wgsl':'./ripples.wgsl';
  const code=await (await fetch(new URL(shader,import.meta.url))).text();
  const filter=hd?await (await fetch(new URL('./filtered.wgsl',import.meta.url))).text():'';
  const module=device.createShaderModule({code:code+'\n'+filter});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'ripple'}});
  const storage=size=>device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const settings=storage(hd?64:36);
  const buffer=buffer=>({buffer});
  const resources=[];
  if(hd) {
    resources.push(buffer(materials),null);
  } else {
    const {polar,warped}=rippleFields(image);
    const fields=storage(2*polar.byteLength),colors=storage(262144);
    device.queue.writeBuffer(fields,0,polar);
    device.queue.writeBuffer(fields,polar.byteLength,warped);
    device.queue.writeBuffer(colors,0,rippleTexture(image,5));
    device.queue.writeBuffer(colors,131072,rippleTexture(image,7));
    resources.push(buffer(fields),buffer(colors));
  }
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[...resources,buffer(settings),buffer(pixels)].map((resource,binding)=>({binding,resource})).filter(e=>e.resource)});
  function project(frame) {
    const tick=knotTick(frame,timeline.start);
    const params=hd?new Float32Array([...rippleOffsets(image,tick,true).flat(),tick*5/8192,Number(frame>=timeline.transition)]):
      new Uint32Array([...rippleOffsets(image,tick),tick*5>>>5,Number(frame>=timeline.transition)]);
    device.queue.writeBuffer(settings,0,params);
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    if(hd)pass.dispatchWorkgroups(200,150);
    else pass.dispatchWorkgroups(1000);
    if(!hd)composite(pass,compositeMask(overlay(frame)));
    pass.end();
    if(hd)composite(encoder,frame);
    device.queue.submit([encoder.finish()]);
  }
  return {...timeline,project};
}
