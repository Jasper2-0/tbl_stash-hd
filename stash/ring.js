import {captionPass} from './hd-ink.js';
import {buildMeshes,lookAt,visibleFaces} from './geometry.js';
import {surface} from './volume.js';
import {sceneTimeline,knotTick} from './knot-time.js';
import {caption,stamp,compositeMask} from './knot-overlay.js';
import {stashFont} from './font.js';
import {meshRenderer} from './mesh.js';

const f=Math.fround;
export function ringTimeline(image,xm) {
  return sceneTimeline(image,xm,0x16d,0xb00);
}
export const ringTick=tick=>tick*998>>>10;

export function ringCamera(tick) {
  const phase=tick/3072,s=Math.sin(phase);
  return lookAt([f(2048*Math.cos(phase)),f(s*1536*f(.2)),f(s*1536)],256,1,f(s+Math.sin(s)));
}

// 53c99 evaluates four iterations of q² + c on a moving 3D slice.
export function julia(image,age) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=pc=>view.getFloat32(pc,true);
  const w0=f(number(0x54010)+age*number(0x54018));
  const size=number(0x53ecc),scale=number(0x53eac);
  const a=number(0x53c8d),b=number(0x53c91),c=number(0x53c95),d=number(0x53c89);
  const field=new Uint8Array(32768);
  function sample(i) {
    let x=((i>>10)-16)*size/16,y=(((i>>5)&31)-16)*size/16,z=((i&31)-16)*size/16,w=w0;
    for(let j=0;j<4;j++) {
      const twice=x+x;
      x=x*x-y*y-z*z-w*w+a;
      y=twice*y+b;
      z=twice*z+c;
      w=twice*w+d;
    }
    const magnitude=Math.sqrt(Math.sqrt(Math.sqrt(x*x+y*y+z*z+w*w)));
    return Math.max(0,255-Math.trunc(magnitude*scale));
  }
  return surface(image,field,5,2,sample);
}

export function ringLight(tick,events) {
  let start=0,from=255,to=0,speed=200;
  if(tick>events[9].tick) {
    start=events[9].tick;from=0;to=-511;speed=384;
  } else if(tick>events[8].tick) {
    start=events[8].tick;from=127;speed=1024;
  }
  return from+((Math.min(1048576,(tick-start)*speed)*(to-from))>>20);
}

export async function ringRenderer(device,image,xm,pixels,sharedDraw) {
  const {start,length,events}=ringTimeline(image,xm);
  const backdrop=buildMeshes(image,0x54639,sharedDraw?.detail)[0];
  const draw=sharedDraw??await meshRenderer(device,image,pixels);
  const raycast=draw.detail>1?await juliaPass(device,image,pixels,draw):null;
  const font=stashFont(image);
  const captions=[0x54320,0x5437a,0x543d4,0x5442e,0x54488,0x544e2,0x54539].map((pc,i)=>({
    ...caption(image,font,pc),tick:ringTick(events[i+1].tick)
  }));
  const labels=draw.detail>1?await captionPass(device,pixels,captions,n=>ringTick(knotTick(n,start))):null;
  const ink=new Uint8Array(64000),trail=new Uint8Array(64000);
  let frame=-1;
  function project(n) {
    if(n<frame) {ink.fill(0);trail.fill(0);frame=-1;}
    while(!labels && frame<Math.min(n,events[8].frame)) {
      const prev=frame<0?0:ringTick(knotTick(frame,start)),tick=ringTick(knotTick(++frame,start));
      for(const c of captions) if(tick>=c.tick && (prev-c.tick)*c.speed<1048576)
        stamp(ink,c,tick-c.tick);
      for(let i=0;i<ink.length;i++) {
        ink[i]>>>=3;
        trail[i]=(ink[i]+3*trail[i])>>>2;
      }
    }
    const raw=knotTick(n,start),tick=ringTick(raw);
    const meshes=[backdrop];
    const age=tick-ringTick(events[8].tick);
    const active=n>=events[8].frame;
    const gpu=active && raycast;
    if(active && !gpu) meshes.push(julia(image,age));
    const data=draw.segments(meshes,draw.detail>1?{camera:ringCamera(tick)}:visibleFaces(meshes,ringCamera(tick)));
    const encoder=device.createCommandEncoder();
    encoder.clearBuffer(pixels);
    const mask=labels?null:compositeMask(trail);
    draw(encoder,data,ringLight(raw,events),false,gpu?null:mask);
    if(gpu) raycast(encoder,ringCamera(tick),age,mask);
    labels?.(encoder,n);
    device.queue.submit([encoder.finish()]);
  }
  return {start,length,project,bounds:[0,events[8].frame,events[9].frame,length]};
}

// Preserve the original quaternion, XM-driven slice and camera transform.
async function juliaPass(device,image,pixels,draw) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=pc=>view.getFloat32(pc,true);
  const code=await (await fetch(new URL('./julia.wgsl',import.meta.url))).text();
  const filter=await (await fetch(new URL('./filtered.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code:code+'\n'+filter});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'julia'}});
  const slice=device.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[slice,draw.maps,pixels,draw.settings].map((buffer,binding)=>({binding,resource:{buffer}}))});
  return (encoder,camera,age,mask)=>{
    device.queue.writeBuffer(slice,0,new Float32Array([
      ...camera.rows.flatMap((row,i)=>[...row,camera.translation[i]]),
      ...[0x53c8d,0x53c91,0x53c95,0x53c89].map(number),
      number(0x54010)+age*number(0x54018),(128/number(0x53eac))**8,
      number(0x53ecc)/1024,camera.focal
    ]));
    const pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(200,150);
    if(mask)draw.composite(pass,mask);
    pass.end();
  };
}
