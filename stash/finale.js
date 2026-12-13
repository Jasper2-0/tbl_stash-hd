import {captionPass} from './hd-ink.js';
import {buildMeshes,lookAt,nearestEven,projectMesh,visibleFaces} from './geometry.js';
import {orbitVectors} from './orbit.js';
import {sceneTimeline,knotTick} from './knot-time.js';
import {meshRenderer} from './mesh.js';
import {caption,stamp,compositeMask,overlayPass} from './knot-overlay.js';
import {stashFont} from './font.js';

const f=Math.fround;
export function finaleTimeline(image,xm) {
  const {events,length}=sceneTimeline(image,xm,0x19d,0x1800);
  const start=events[8].frame;
  return {events,start,length:length-start,fade:events[9].frame-start,title:events[10].frame-start};
}

export function finaleMeshes(image,detail=1) {
  const meshes=buildMeshes(image,0x5543b,detail);
  const {indices,positions}=meshes[0];
  meshes[0].reversed=true;
  if(detail>1) {
    const {radius,angle,base,length,repeat}=meshes[0].cylinder;
    meshes[0].profile={repeat,tunnel:true,params:[radius,angle,0,0,base,length,0,0,0,0,0,0]};
  }
  for(let i=0;i<indices.length;i+=3) [indices[i],indices[i+2]]=[indices[i+2],indices[i]];
  for(let i=0;i<positions.length;i+=3) {
    const radius=1+(1+Math.cos(positions[i+1]*(Math.PI/3072)))*.5;
    positions[i]*=radius;
    positions[i+2]*=radius;
  }
  return meshes;
}

export function finaleScene(image,timeline,detail=1) {
  const meshes=finaleMeshes(image,detail);
  const {rng}=orbitVectors(image,timeline.events);
  const random=Int32Array.from({length:0xc000},rng);
  const original=meshes[2].positions.slice();
  const positions=new Float32Array(700*3),normals=new Float32Array(700*3);
  function scene(tick) {
    const height=1700*Math.sin(tick*f(.001));
    const angle=Math.sin(tick/1536),z=Math.sin(angle)*640;
    const roll=f(Math.sin(tick*f(Math.PI/8192))*f(.2));
    const camera=lookAt([f(Math.cos(angle)*640),f(z*f(.2)),f(z)],200,1,roll,[0,f(height),0]);
    if(detail>1)return {camera,tick,height,sprites:{seeds:random,program:2,count:700}};
    for(let i=0,k=0;i<positions.length;i+=3,k+=5) {
      const t=(((random[k]>>>18)/16384+.5)*tick+(random[k+3]>>>18))/4096;
      const r=(random[k+1]>>>18)/80+256;
      positions[i]=Math.sin(t)*r+Math.sin(4*t)*(r*f(.8));
      positions[i+2]=Math.cos(t)*r+Math.cos(4*t)*(r*f(.8));
      positions[i+1]=Math.sin(random[k+2]>>>18)*100+height;
    }
    for(let i=1;i<original.length;i+=3) meshes[2].positions[i]=original[i]+height;
    const result=visibleFaces(meshes,camera);
    const points=projectMesh({positions,normals},camera);
    for(let i=0;i<points.length;i+=7) {
      const x=nearestEven(points[i+3]/65536),y=nearestEven(points[i+4]);
      if(x<0||x>316||y<0||y>196||nearestEven(points[i+2])<=16)continue;
      result.faces.push({sprite:detail>1?[points[i+3]/65536,points[i+4]]:[x,y],depth:nearestEven(3*points[i+2])});
    }
    result.faces.sort((a,b)=>(b.depth&65535)-(a.depth&65535));
    return {...result,camera};
  }
  return {meshes,scene,positions,random};
}

export async function finaleRenderer(device,image,xm,pixels,sharedDraw,raw=false) {
  const timeline=finaleTimeline(image,xm);
  const {start,length,fade,title}=timeline;
  const {meshes,scene}=finaleScene(image,timeline,sharedDraw?.detail);
  const draw=sharedDraw??await meshRenderer(device,image,pixels);
  const tick=n=>knotTick(n,start);
  const font=stashFont(image);
  const captions=[0x547ba,0x5480f].map(pc=>caption(image,font,pc));
  const ink=new Uint8Array(64000);
  const labels=draw.detail>1?await captionPass(device,pixels,captions.map(c=>({...c,tick:tick(title)})),tick,false):null;
  const composite=await overlayPass(device,pixels);
  const code=await (await fetch(new URL('./finale.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code});
  const buffer=()=>device.createBuffer({size:pixels.size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
  const history=buffer(),still=buffer();
  const layout=device.createBindGroupLayout({entries:[0,1,2].map(binding=>({
    binding,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}
  }))});
  const group=device.createBindGroup({layout,entries:[pixels,history,still].map((buffer,binding)=>({binding,resource:{buffer}}))});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const [freeze,restore,feedback]=await Promise.all(['freeze','restore','feedback'].map(entryPoint=>
    device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
  // Save the renderer's own feedback periodically so backward scrubs
  // only have to regenerate the frames since the nearest checkpoint.
  const checkpoints=new Map();
  let frame=-1;
  function step(n) {
    const t=tick(n);
    const light=n>fade?-40+((Math.min(1048576,(t-tick(fade))*245)*270)>>20):
      210+((Math.min(1048576,t*350)*-300)>>20);
    const encoder=device.createCommandEncoder();
    if(n===0)encoder.clearBuffer(history);
    if(n<=title) {
      const current=scene(tick(Math.min(n,title-1)));
      if(n===title && draw.detail>1)current.sprites=null;
      else if(n===title) current.faces=current.faces.filter(face=>!face.sprite);
      encoder.clearBuffer(pixels);
      draw(encoder,draw.segments(meshes,current),light);
    }
    let pass=encoder.beginComputePass();
    function run(pipeline) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(pixels.size/256);
    }
    if(n>=title) {
      if(n===title) {ink.fill(0);run(freeze);}
      run(restore);
      if(labels) {
        pass.end();
        labels(encoder,n);
        pass=encoder.beginComputePass();
      } else {
        for(const c of captions) if((tick(n-1)-tick(title))*c.speed<1048576)
          stamp(ink,c,t-tick(title));
        for(let i=0;i<ink.length;i++)ink[i]>>>=3;
        composite(pass,compositeMask(ink));
      }
    }
    if(!raw)run(feedback);
    pass.end();
    if(!raw && (n%50===0 || n===title-1) && !checkpoints.has(n)) {
      const saved=buffer();
      encoder.copyBufferToBuffer(history,0,saved,0,pixels.size);
      checkpoints.set(n,{saved,ink:n>=title?ink.slice():null});
    }
    device.queue.submit([encoder.finish()]);
  }
  function project(n) {
    if(n<frame)frame=-1;
    if(!raw) {
      let key=frame;
      for(const index of checkpoints.keys())if(index<=n&&index>key)key=index;
      const encoder=device.createCommandEncoder();
      if(key>frame) {
        const point=checkpoints.get(key);
        encoder.copyBufferToBuffer(point.saved,0,history,0,pixels.size);
        if(point.ink)ink.set(point.ink);
        frame=key;
      }
      if(n===frame)encoder.copyBufferToBuffer(history,0,pixels,0,pixels.size);
      device.queue.submit([encoder.finish()]);
    }
    if(raw && frame<title)frame=Math.min(n,title)-1;
    while(frame<n)step(++frame);
  }
  return {start,length,project,bounds:[0,title,length]};
}
