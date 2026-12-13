import {particleField} from './particles.js';
import {creditRandom,particleKernel,rotation} from './second.js';
import {nearestEven as round} from './geometry.js';
import {sceneTimeline,knotTick} from './knot-time.js';
import {generateTexture} from './textures.js';

const f=Math.fround;
export function orbitTimeline(image,xm) {
  const {events,length}=sceneTimeline(image,xm,0x19d,0x1600);
  // Two black flips at 54bb5 before the timer resets.
  const start=events[6].frame+2;
  return {events,start,length:length-start};
}

export function orbitVectors(image,events) {
  const rng=creditRandom(image);
  for(let t=events[1].tick;t<events[2].tick;t+=256) for(let j=0;j<4;j++)rng();
  const vectors=[];
  for(let i=0;i<25;i++) {
    const x=rng()>>16,y=rng()>>16,z=rng()>>16;
    const inv=1/Math.sqrt(z*z+y*y+x*x);
    vectors.push([f(z*inv),f(y*inv),f(x*inv)]);
  }
  return {vectors,rng};
}

function trails(image,vectors) {
  const kernel=particleKernel(image);
  const ink=new Uint8Array(64000),data=new DataView(ink.buffer);
  return tick=>{
    for(let i=0;i<ink.length;i++)ink[i]>>>=1;
    for(let j=55;j>=0;j--) {
      const t=tick-j*13;
      const m=rotation(t*f(.0005),t*f(.00133),t*f(.00091));
      const radius=50+j*f(1.7);
      for(const [a,b,c] of vectors) {
        const x=f(b*radius),y=f(a*radius),z=f(c*radius);
        const depth=f(x*m[6]+(y*m[7]+z*m[8]));
        const scale=270/(depth+270);
        const u=round(160+f(x*m[0]+(y*m[1]+z*m[2]))*scale);
        const v=round(100+f(x*m[3]+(y*m[4]+z*m[5]))*scale*f(.8));
        if(u<0||u>307||v<0||v>186)continue;
        if(round(depth)>=2 && (u-160)**2+(v-100)**2<2500)continue;
        for(let k=0;k<kernel.length;k++) {
          const pos=u+(v+Math.floor(k/3))*320+(k%3)*4;
          data.setUint32(pos,data.getUint32(pos,true)+kernel[k],true);
        }
      }
    }
    for(let i=0;i<ink.length;i++)ink[i]=Math.min(31,ink[i]);
    return ink;
  };
}

export async function orbitRenderer(device,image,xm,pixels,maps) {
  const {events,start,length}=orbitTimeline(image,xm);
  const {vectors}=orbitVectors(image,events);
  if(pixels.size>256000) {
    const kernel=new Uint8Array(new Uint32Array(particleKernel(image)).buffer);
    const rays=await particleField(device,pixels,kernel,'orbit',new Float32Array(vectors.flat()),maps);
    return {start,length,project(n) {
      const encoder=device.createCommandEncoder();
      rays.draw(encoder,n,knotTick(n,start),1400);
      device.queue.submit([encoder.finish()]);
    }};
  }
  const texture=generateTexture(image,3);
  const code=await (await fetch(new URL('./orbit.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'orbit'}});
  const buffer=(size,usage=GPUBufferUsage.STORAGE)=>device.createBuffer({size,usage:usage|GPUBufferUsage.COPY_DST});
  const rgb=buffer(texture.byteLength),mask=buffer(64000),settings=buffer(32,GPUBufferUsage.UNIFORM);
  device.queue.writeBuffer(rgb,0,texture);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[rgb,mask,settings,pixels].map((buffer,binding)=>({binding,resource:{buffer}}))});
  let frame=-1,step=trails(image,vectors),ink;
  function project(n) {
    if(n<frame) {frame=-1;step=trails(image,vectors);}
    while(frame<n) ink=step(knotTick(++frame,start));
    const tick=knotTick(n,start);
    const scale=round(70000+35000*Math.sin(tick*f(.00032)));
    const angle=tick*f(Math.PI/8192),dx=round(Math.cos(angle)*scale),dy=round(Math.sin(angle)*scale);
    const light=round(-162+40*Math.sin(tick*f(.0011)));
    device.queue.writeBuffer(mask,0,ink);
    device.queue.writeBuffer(settings,0,new Int32Array([dx,dy,light,0]));
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(7);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }
  return {start,length,project};
}
