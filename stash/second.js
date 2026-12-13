import {distanceRenderer} from './sdf.js';
import {captionPass} from './hd-ink.js';
import {particleField} from './particles.js';
import {volume,surface} from './volume.js';
import {lookAt,nearestEven,projectMesh,visibleFaces} from './geometry.js';
import {sceneTimeline,knotTick} from './knot-time.js';
import {meshRenderer} from './mesh.js';
import {generateTexture,randomSource} from './textures.js';
import {lettering,stamp,compositeMask} from './knot-overlay.js';
import {stashFont} from './font.js';
import {spiralRandom} from './spiral.js';

export function secondTimeline(image,xm) {
  return sceneTimeline(image,xm,0x19d,0x1500);
}

export function secondFields(image) {
  return [0x52f77,0x52f93,0x52fab,0x52fda,0x53087,0x53104].map(pc=>volume(image,pc));
}

export function secondMesh(image,fields,age,previousY) {
  const phase=age/2048,index=Math.floor(phase);
  const weight=nearestEven((phase-index)*255);
  const from=fields[image[0x53857+index%15]];
  const to=fields[image[0x53857+(index+1)%15]];
  const field=new Uint8Array(33792);
  for(let i=0;i<32768;i++) field[i]=(from[i]*(255-weight)+to[i]*weight)>>>8;
  if(previousY) for(let i=0;i<128;i++)field[33281+4*i]=previousY[i];
  return surface(image,field,5,2,null,true);
}

export function secondCamera(tick,morph) {
  const f=Math.fround;
  const phase=(morph?tick>>>1:tick)/1024;
  const z=800*Math.sin(phase),roll=Math.sin(tick/3072);
  return lookAt([f(800*Math.cos(phase)),f(z*f(.2)),f(z)],128,1,f(roll+Math.sin(roll)));
}

// Camera Y at +16 remains from the preceding projection while the
// current frame is still building its object-space mesh.
export function secondFrameMesh(image,fields,tick,previousTick,start) {
  if(tick<start) return secondMesh(image,fields,0);
  const prior=secondMesh(image,fields,Math.max(0,previousTick-start));
  const projected=projectMesh({
    positions:prior.positions.subarray(0,384),
    normals:prior.normals.subarray(0,384)
  },secondCamera(previousTick,previousTick>=start));
  const bytes=new Uint8Array(projected.buffer);
  return secondMesh(image,fields,tick-start,Uint8Array.from({length:128},(_,i)=>bytes[28*i+4]));
}


export function secondLight(tick,events) {
  let start=0,speed=0,from=0,to=0;
  if(tick>events[4].tick) {start=events[4].tick;from=128;speed=256;}
  else if(tick>events[2].tick) {start=events[2].tick;to=-70;speed=100;}
  else if(tick>events[1].tick) {start=events[1].tick;from=128;speed=512;}
  return from+((Math.min(1048576,(tick-start)*speed)*(to-from))>>20);
}

function animatedTexture(image,slots,events) {
  const base=slots?.get(5)??generateTexture(image,5);
  const env=slots?.get(0)??generateTexture(image,0);
  const shine=new Uint8Array(65536),result=new Uint8Array(196608);
  for(let i=0;i<65536;i++) {
    const v=Math.max(env[(i+0x3410)&65535],env[(i+0x9090)&65535]);
    const square=v*v>>>8;
    shine[i]=square*square>>>8;
  }
  return (tick,previous)=>{
    const fade=Math.max(0,(previous-events[2].tick)>>3);
    if(fade>=256)return null;
    const phase=rate=>nearestEven(128+100*Math.sin(tick*Math.fround(rate)))&255;
    const shift=phase(.0017)+256*phase(.0011);
    for(let i=0,j=0;i<65536;i++) {
      const v=Math.max(0,shine[(i+shift)&65535]-fade);
      for(let k=0;k<3;k++,j++) result[j]=Math.min(255,base[j]+v);
    }
    return result;
  };
}

export function creditRandom(image) {
  const rng=randomSource();
  spiralRandom(image,rng);
  rng.setFirstWord(0xffbc4941);
  return rng;
}

function credits(image,events) {
  const rng=creditRandom(image);
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const font=stashFont(image);
  const labels=Array.from({length:16},(_,i)=>lettering(image,font,view.getUint32(0x537a4+4*i,true)));
  const items=[];
  let frame=events[1].frame;
  for(let t=events[1].tick;t<events[2].tick;t+=256) {
    const x=(rng()&255)+32,y=rng()&255,scale=(rng()&16383)+32768;
    while(knotTick(frame,0)<t) frame++;
    const tick=knotTick(frame,0);
    items.push({...labels[rng()&15],x,y,endX:x,endY:y,scale,endScale:10000,speed:300,tick});
  }
  for(let i=0;i<items.length;i++) items[i].until=items[i+6]?.tick??Infinity;
  return items;
}

// 496bf writes the Euler matrix one float at a time.
export function rotation(a,b,c) {
    const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b),cc=Math.cos(c),sc=Math.sin(c);
    return [ca*cb,sc*sb*ca-cc*sa,cc*ca*sb+sc*sa,
      cb*sa,sc*sb*sa+cc*ca,cc*sb*sa-sc*ca,-sb,sc*cb,cc*cb].map(Math.fround);
}

// The two particle effects share the packed additions at 549cb.
export function particleKernel(image) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const kernel=[];
  for(let pc=0x549cb;pc<0x54b05;) {
    const immediate=image[pc]===0x83?1:4;
    const length=(image[pc+1]===7?2:image[pc+1]===71?3:6)+immediate;
    kernel.push(immediate===1?image[pc+length-1]:view.getUint32(pc+length-4,true));
    pc+=length;
  }
  return kernel;
}

// 548ab revolves the modulated profile, then adds a 12×11 kernel for
// each point on the front half of the rotated surface.
function pulse(image) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=pc=>view.getFloat32(pc,true);
  const f=Math.fround;
  const points=[];
  for(let i=195;i>0;i--) {
    const theta=i/195*2*Math.PI,phi=(i+8)/211*Math.PI;
    const r=f((number(0x5383b)+number(0x5383f)*Math.sin(theta*number(0x53843)))*Math.sin(phi));
    const y=f((number(0x53847)+number(0x5384b)*Math.sin(theta*number(0x5384f)))*Math.cos(phi));
    points.push(r,y,0);
    for(let j=48;j>0;j--) {
      const t=j/49*2*Math.PI;
      points.push(f(r*Math.cos(t)),y,f(r*Math.sin(t)));
    }
  }
  const kernel=particleKernel(image);
  return (ink,tick)=>{
    ink.fill(0);
    const data=new DataView(ink.buffer);
    const a=tick*number(0x54b95),b=tick*number(0x54b99),c=tick*number(0x54b9d);
    const m=rotation(a,b,c);
    for(let i=0;i<points.length;i+=3) {
      const x=points[i],y=points[i+1],z=points[i+2];
      const depth=f(x*m[6]+(y*m[7]+z*m[8]));
      if(depth>=0)continue;
      const scale=160/(depth+160);
      const u=nearestEven(160+f(x*m[0]+(y*m[1]+z*m[2]))*scale);
      const v=nearestEven(100+f(x*m[3]+(y*m[4]+z*m[5]))*scale);
      if(u<0||u>310||v<0||v>187)continue;
      for(let j=0;j<kernel.length;j++) {
        const pos=u+(v+Math.floor(j/3))*320+(j%3)*4;
        data.setUint32(pos,data.getUint32(pos,true)+kernel[j],true);
      }
    }
    for(let i=0;i<64000;i++) ink[i]=Math.min(31,ink[i])*8;
  };
}

export async function secondRenderer(device,image,xm,pixels,sharedDraw,slots) {
  const {length,events}=secondTimeline(image,xm);
  const draw=sharedDraw??await meshRenderer(device,image,pixels,slots);
  const trace=draw.detail>1?await distanceRenderer(device,image,pixels,draw.maps,true):null;
  const fields=trace?null:secondFields(image),initial=trace?null:secondMesh(image,fields,0);
  const field=draw.detail>1?await particleField(device,pixels,new Uint8Array(new Uint32Array(particleKernel(image)).buffer),'pulse',image):null;
  const texture=trace?null:animatedTexture(image,slots,events),items=credits(image,events),particles=field?null:pulse(image);
  const labels=draw.detail>1?await captionPass(device,pixels,items,n=>knotTick(n,0)):null;
  const ink=new Uint8Array(64000),trail=new Uint8Array(64000);
  const checkpoints=new Map();
  let frame=-1;
  function project(n) {
    if(n<frame) {ink.fill(0);trail.fill(0);frame=-1;}
    for(const [key,state] of checkpoints) {
      if(key>frame && key<=n) {
        ink.set(state.ink);
        trail.set(state.trail);
        frame=key;
      }
    }
    while(!labels && frame<n) {
      const prev=knotTick(frame,0),tick=knotTick(++frame,0);
      if(frame<events[1].frame)continue;
      if(!field && frame>=events[2].frame && frame<events[4].frame)particles(ink,tick);
      for(const c of items) if(tick>=c.tick && tick<c.until && (prev-c.tick)*c.speed<1048576)
        stamp(ink,c,tick-c.tick);
      for(let i=0;i<ink.length;i++) {
        ink[i]>>>=3;
        trail[i]=(ink[i]+3*trail[i])>>>2;
      }
      if(frame%100===0 && frame<1900)
        checkpoints.set(frame,{ink:ink.slice(),trail:trail.slice()});
    }
    const tick=knotTick(n,0),previous=n?knotTick(n-1,0):0,morph=tick>=events[4].tick;
    const encoder=device.createCommandEncoder();
    encoder.clearBuffer(pixels);
    const camera=secondCamera(tick,morph),light=secondLight(tick,events);
    if(trace) {
      trace(encoder,camera,Math.max(0,tick-events[4].tick),light,tick,Math.max(0,(previous-events[2].tick)/8));
    } else {
      const mesh=morph?secondFrameMesh(image,fields,tick,previous,events[4].tick):initial;
      const dynamic=texture(tick,previous);
      mesh.material=dynamic?16:5;
      const meshes=[mesh];
      const data=draw.segments(meshes,visibleFaces(meshes,camera));
      draw(encoder,data,light,false,compositeMask(trail),0,256,dynamic);
    }
    if(field && n>=events[2].frame && n<events[4].frame+20) {
      field.draw(encoder,n,tick,n<events[4].frame?9555:0);
    }
    labels?.(encoder,n);
    device.queue.submit([encoder.finish()]);
  }
  return {start:0,length,project,bounds:[0,events[1].frame,events[2].frame,events[5].frame,length]};
}
