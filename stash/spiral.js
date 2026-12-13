import {captionPass} from './hd-ink.js';
import {buildMeshes,lookAt,nearestEven,projectMesh,visibleFaces} from './geometry.js';
import {generateTexture,randomSource} from './textures.js';
import {sceneTimeline,knotTick} from './knot-time.js';
import {caption,stamp,compositeMask} from './knot-overlay.js';
import {stashFont} from './font.js';
import {meshRenderer} from './mesh.js';

export function spiralTimeline(image,xm) {
  return sceneTimeline(image,xm,0x151,0x800);
}

export function spiralScene(meshes,random,tick,detail=1) {
  const f=Math.fround;
  const phase=tick/1536;
  const x=512*Math.cos(phase);
  const target=[f(x),f(x*.5+370),f(800*Math.sin(phase))];
  const camera=lookAt(target,200,1,f(Math.sin(tick*f(Math.PI/8192))*.5));
  if(detail>1)return {camera,tick,sprites:{seeds:random,program:1,count:1320}};
  const result=visibleFaces(meshes,camera);
  const positions=new Float32Array(1320*3);
  for(let i=0,k=0;i<positions.length;i+=3,k+=4) {
    const speed=(random[k]>>>18)/16384*100+160;
    const theta=(random[k+1]>>>18)*f(Math.PI/8192);
    const age=(speed/512*tick/2048+(((random[k+3]>>>21)*3)>>>1)/16384)%2;
    const t=f(age)>=1?1:age;
    const radius=((random[k+2]>>>18)/16384*512+320)*t;
    positions[i]=Math.cos(theta)*radius;
    positions[i+2]=Math.sin(theta)*radius;
    positions[i+1]=f(age)<=.5?832*Math.sin(t*Math.PI)-512:300*Math.sin(t*Math.PI)+20;
  }
  const points=projectMesh({positions,normals:new Float32Array(positions.length)},camera);
  for(let i=0;i<points.length;i+=7) {
    const x=nearestEven(points[i+3]/65536),y=nearestEven(points[i+4]);
    if(x<0||x>316||y<0||y>196||nearestEven(points[i+2])<=16)continue;
    result.faces.push({sprite:detail>1?[points[i+3]/65536,points[i+4]]:[x,y],depth:nearestEven(3*points[i+2])});
  }
  result.faces.sort((a,b)=>(b.depth&65535)-(a.depth&65535));
  return {...result,positions,camera};
}

// The stream advances once per opening drop, through the two prior
// 0xc000-word tables and once per frame of the noise transition.
export function spiralRandom(image,rng=randomSource()) {
  generateTexture(image,15,null,rng);
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const drops=Math.floor((view.getUint32(0x50f3e,true)+951*view.getUint32(0x50f3a,true))/65536);
  for(let i=0;i<drops+2*0xc000+80;i++) rng();
  return Int32Array.from({length:0xc000},rng);
}

export async function spiralRenderer(device,image,xm,pixels,sharedDraw) {
  const {events,start,length}=spiralTimeline(image,xm);
  const meshes=buildMeshes(image,0x52de3,sharedDraw?.detail);
  const draw=sharedDraw??await meshRenderer(device,image,pixels);
  const random=spiralRandom(image);
  const font=stashFont(image);
  const captions=[0x5296f,0x529c9,0x52a23,0x52a7d,0x52ad7,0x52b2c,0x52b86,0x52bdb].map((pc,i)=>({
    ...caption(image,font,pc),tick:events[1+(i<4?i:2+(i>>1))].tick
  }));
  const labels=draw.detail>1?await captionPass(device,pixels,captions,n=>knotTick(n,start),false):null;
  const ink=new Uint8Array(64000);
  let frame=-1;
  function project(n) {
    if(n<frame) {ink.fill(0);frame=-1;}
    while(!labels && frame<n) {
      const prev=knotTick(frame,start),tick=knotTick(++frame,start);
      for(const c of captions) if(tick>=c.tick && (prev-c.tick)*c.speed<1048576)
        stamp(ink,c,tick-c.tick);
      for(let i=0;i<ink.length;i++) ink[i]>>>=3;
    }
    const tick=knotTick(n,start);
    const data=draw.segments(meshes,spiralScene(meshes,random,tick,draw.detail));
    const encoder=device.createCommandEncoder();
    encoder.clearBuffer(pixels);
    draw(encoder,data,210+((Math.min(1048576,tick*350)*-300)>>20),false,labels?null:compositeMask(ink));
    labels?.(encoder,n);
    device.queue.submit([encoder.finish()]);
  }
  return {start,length,project};
}
