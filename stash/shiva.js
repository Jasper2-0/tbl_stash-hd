import {distanceRenderer} from './sdf.js';
import {raster} from './resolution.js';
import {generateTexture,randomSource} from './textures.js';
import {sceneTimeline,knotTick} from './knot-time.js';
import {meshRenderer} from './mesh.js';
import {volume,morphVolume} from './volume.js';
import {nearestEven,buildMeshes,lookAt,visibleFaces,projectMesh} from './geometry.js';
import {overlayPass,compositeMask} from './knot-overlay.js';

export function transitionStream(image) {
  const rng=randomSource();
  const painting=generateTexture(image,15,null,rng);
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const drops=Math.floor((view.getUint32(0x50f3e,true)+951*view.getUint32(0x50f3a,true))/65536);
  for(let i=0;i<drops+0xc000;i++) rng();
  const table=Int32Array.from({length:0xc000},rng);
  return {painting,table,rng};
}

// 50458 draws 90 moving dots over a window into the noise table.
// The last seven rows of each dot alternate with timer bit 7.
export function noiseSequence(image,timeline) {
  const {table,rng}=transitionStream(image);
  const start=timeline.events[3].frame;
  const noise=new Uint8Array(table.buffer);
  // The tail can cross the end of the first 64 KiB buffer and write
  // into the beginning of the adjacent feedback buffer.
  const ink=new Uint8Array(65536+64000),trail=ink.subarray(65536);
  const offsets=Array.from({length:timeline.length-start},()=>rng()&65535);
  let frame=-1;
  return target=>{
    if(target<frame) {trail.fill(0);frame=-1;}
    while(frame<target) {
      const offset=offsets[++frame];
      const tick=knotTick(frame,timeline.start+start),t=tick/1024;
      for(let i=0;i<64000;i++) ink[i]=noise[i+offset]&7;
      const tail=tick&128?[3,3,2,1,1,2,2]:[1,1,2,3,3,2,2];
      for(let i=0;i<540;i+=6) {
        const x=(nearestEven((table[i]>>23)/16*t*t+((table[i+1]>>22)+200)/16*t+
          (table[i+2]>>>22)/3)+2205)%315;
        const y=(nearestEven((table[i+3]>>22)/16*t*t+((table[i+4]>>22)-460)/16*t+
          (table[i+5]>>>22)/5)+1365)%195;
        const p=320*y+x;
        ink.fill(25,p+1,p+5);
        for(let j=1;j<=4;j++) ink.fill(25,p+320*j,p+320*j+6);
        ink.fill(25,p+1601,p+1605);
        for(let j=0;j<7;j++) {
          const index=p+(j+6)*320+tail[j];
          ink[index]=ink[index+1]=25;
        }
      }
      for(let i=0;i<64000;i++) trail[i]=(ink[i]+trail[i])>>>1;
    }
    return trail;
  };
}

export function surfaceCamera(t) {
  const f=Math.fround,z=800*Math.sin(t/1024),roll=Math.sin(t/3072);
  return lookAt([f(800*Math.cos(t/1024)),f(z*f(.2)),f(z)],128,1,f(roll+Math.sin(roll)));
}

// The +X finite difference at the grid boundary reaches the first
// 128 backdrop vertices after 8 KiB of padding in the D32 layout.
// Recreate the four bytes sampled from each 64-byte vertex locally.
export function gradientBorder(backdrop,previousTick,prior) {
  const projected=projectMesh(backdrop,surfaceCamera(previousTick));
  const floats=new Float32Array(512),bytes=new Uint8Array(floats.buffer);
  for(let i=0;i<128;i++) {
    floats[4*i]=backdrop.positions[3*i];
    floats[4*i+1]=projected[7*i+1];
    floats[4*i+2]=backdrop.normals[3*i];
    floats[4*i+3]=backdrop.uv[2*i+1];
  }
  const result=Uint8Array.from(floats,(_,i)=>bytes[4*i]);
  if(prior) for(let i=0;i<128;i++) {
    if(nearestEven(projected[7*i+2])<=16) result[4*i+1]=prior[4*i+1];
  }
  return result;
}

export function borderHistory(backdrop,timeline) {
  const {start,events}=timeline;
  const first=events[2].frame;
  const history=[new Uint8Array(512)];
  for(let n=0;n<events[3].frame-first;n++)
    history.push(gradientBorder(backdrop,knotTick(n,start+first),history[n]));
  return history;
}

export async function shivaRenderer(device,image,xm,pixels,sharedDraw,slots) {
  const timeline=sceneTimeline(image,xm,0x141,0x700);
  const {start,events,length}=timeline;
  const draw=sharedDraw??await meshRenderer(device,image,pixels);
  const trace=draw.detail>1?await distanceRenderer(device,image,pixels,draw.maps,false):null;
  const fields=trace?null:[0x538d2,0x53929,0x539bf].map(pc=>volume(image,pc));
  const backdrop=buildMeshes(image,0x53c30,draw.detail)[0];
  const history=trace?null:borderHistory(backdrop,timeline);
  const painting=slots?.get(15)??generateTexture(image,15);
  const noise=trace?await transitionPass(device,image,pixels,timeline):noiseSequence(image,timeline);
  const composite=trace?null:await overlayPass(device,pixels);
  const code=await (await fetch(new URL('./shiva.wgsl',import.meta.url))).text();
  const {sx,sy,groups}=raster(pixels);
  const module=device.createShaderModule({code});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,constants:{sx,sy},entryPoint:'paint'}});
  const art=device.createBuffer({size:painting.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(art,0,painting);
  const shift=device.createBuffer({size:4,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[art,pixels,shift].map((buffer,binding)=>({binding,resource:{buffer}}))});
  function project(frame) {
    const tick=knotTick(frame,start);
    const age=tick-(frame>=events[1].frame?events[1].tick-1224:0);
    const transition=frame>=events[3].frame;
    if(trace && transition)return noise(frame-events[3].frame);
    if(!transition && frame>=events[2].frame) {
      const t=knotTick(frame-events[2].frame,start+events[2].frame);
      const meshes=trace?[backdrop]:[backdrop,morphVolume(image,fields,t,history[frame-events[2].frame])];
      const camera=surfaceCamera(t);
      const data=draw.segments(meshes,draw.detail>1?{camera:camera}:visibleFaces(meshes,camera));
      const encoder=device.createCommandEncoder();
      encoder.clearBuffer(pixels);
      const light=155+((Math.min(1048576,t*200)*-155)>>20);
      draw(encoder,data,light);
      trace?.(encoder,camera,t,light);
      device.queue.submit([encoder.finish()]);
      return;
    }
    device.queue.writeBuffer(shift,0,new Uint32Array([transition?256:Math.max(0,255-(age>>>3))]));
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(groups);
    if(transition) composite(pass,compositeMask(noise(frame-events[3].frame)));
    pass.end();
    device.queue.submit([encoder.finish()]);
  }
  return {start,length,events,project};
}

async function transitionPass(device,image,pixels,timeline) {
  const {table,rng}=transitionStream(image);
  const start=timeline.events[3].frame;
  const offsets=Array.from({length:timeline.length-start},()=>rng()&65535);
  const code=await (await fetch(new URL('./transition.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code});
  const buffer=(size,usage=GPUBufferUsage.STORAGE)=>device.createBuffer({size,usage:usage|GPUBufferUsage.COPY_DST});
  const random=buffer(table.byteLength),dots=buffer(pixels.size),history=buffer(pixels.size);
  const timing=buffer(16,GPUBufferUsage.UNIFORM);
  device.queue.writeBuffer(random,0,table);
  const buffers=[random,dots,pixels,timing,history];
  const layout=device.createBindGroupLayout({entries:buffers.map((_,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,
    buffer:{type:binding===0?'read-only-storage':binding===3?'uniform':'storage'}
  }))});
  const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const [stamp,paint]=await Promise.all(['stamp','paint'].map(entryPoint=>
    device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
  let previous=-1;
  return n=>{
    const encoder=device.createCommandEncoder();
    if(n<previous || n===0)encoder.clearBuffer(history);
    const elapsed=n===0?1:n<previous?10:Math.min(10,n-previous);
    device.queue.writeBuffer(timing,0,new Uint32Array([knotTick(n,timeline.start+start),offsets[n],elapsed,0]));
    encoder.clearBuffer(dots);
    const pass=encoder.beginComputePass();
    pass.setBindGroup(0,group);
    pass.setPipeline(stamp);
    pass.dispatchWorkgroups(4,10,90);
    pass.setPipeline(paint);
    pass.dispatchWorkgroups(200,150);
    pass.end();
    device.queue.submit([encoder.finish()]);
    previous=n;
  };
}
