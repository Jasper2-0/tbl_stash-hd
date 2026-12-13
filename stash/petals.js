import {buildMeshes,lookAt,visibleFaces} from './geometry.js';
const f=Math.fround;

export function petalMeshes(image,detail=1) {
  const meshes=buildMeshes(image,0x52773,detail);
  meshes[1].seamUV=meshes[1].uv.slice();
  return meshes;
}

export function petalScene(image,meshes,tick,gpu=false) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const phase=tick*view.getFloat32(0x52747,true);
  const t=Math.sin((phase%1)*.5*Math.PI);
  const source=i=>meshes[view.getUint32(0x5274b+4*((Math.floor(phase)+i)%10),true)];
  const a=source(0),b=source(1),out=meshes[1];
  const theta=tick/1024*f(.9);
  const z=Math.sin(theta)*800;
  const camera=lookAt([f(Math.cos(theta)*800),f(z*.5),f(z)],128,2);
  if(gpu)return {camera,meshes:meshes.slice(0,2),morph:{a,b,t}};
  for(const field of ['positions','normals']) {
    const target=out[field];
    for(let i=0;i<target.length;i++) target[i]=a[field][i]*(1-t)+b[field][i]*t;
  }
  for(let i=0;i<out.uv.length;i+=2) {
    out.uv[i]=out.normals[3*i/2];
    out.uv[i+1]=out.normals[3*i/2+1];
  }
  return {camera,...visibleFaces(meshes.slice(0,2),camera)};
}

import {meshRenderer} from './mesh.js';
import {sceneTimeline,knotTick} from './knot-time.js';

export function petalLight(tick,events) {
  const age=tick-events[1].tick;
  return age<=0?255+((Math.min(1048576,tick*200)*-305)>>20):
    -50+((Math.min(1048576,age*1000)*305)>>20);
}

export async function petalRenderer(device,image,xm,pixels,sharedDraw) {
  const timeline=sceneTimeline(image,xm,0x139,0x600);
  const meshes=petalMeshes(image,sharedDraw?.detail);
  const draw=sharedDraw??await meshRenderer(device,image,pixels);
  function project(frame) {
    const tick=knotTick(frame,timeline.start);
    const data=draw.segments(meshes,petalScene(image,meshes,tick,draw.detail>1));
    const encoder=device.createCommandEncoder();
    draw(encoder,data,petalLight(tick,timeline.events));
    device.queue.submit([encoder.finish()]);
  }
  return {...timeline,project};
}
