import {XmPlayer} from '../lib/xm.js';
// Opening rotozoom layers. The original copies slots 4 and 1 to adjacent
// work buffers and applies the same two shifts to both (5078c..507f6).
export function openingMatrices(image,tick) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const f=address=>view.getFloat32(address,true);
  function oscillate(address) {
    return Math.round(f(address)+f(address+4)*Math.sin(tick*f(address+8)));
  }
  function matrix(scale,angle) {
    const theta=angle*f(0x19b0);
    return [Math.round(scale*Math.cos(theta)), Math.round(scale*Math.sin(theta))];
  }
  return new Int32Array([
    ...matrix(oscillate(0x509f0),tick),
    ...matrix(oscillate(0x50a47),oscillate(0x50a88)+(tick>>>2)),
  ]);
}

export function openingProjector(device,shader,image,maps,random,xm,hd=null) {
  const size=[320,200,2];
  const layers=device.createTexture({
    size, format:'rgba8unorm',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC,
  });
  const sources=device.createTexture({
    size:[256,256,2], format:'rgba8uint',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,
  });
  for (const [layer,slot] of [4,1].entries()) {
    const data=maps.get(slot);
    const rgba=new Uint8Array(256*256*4);
    for (let i=0;i<65536;i++) {
      rgba[i*4]=data[i*3];
      rgba[i*4+1]=data[i*3+1];
      rgba[i*4+2]=data[i*3+2];
    }
    device.queue.writeTexture({texture:sources,origin:[0,0,layer]},rgba,{bytesPerRow:1024},[256,256]);
  }
  const steps=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const pipeline=device.createComputePipeline({layout:'auto',compute:{module:shader,entryPoint:'project'}});
  const group=device.createBindGroup({
    layout:pipeline.getBindGroupLayout(0),
    entries:[{buffer:steps},sources.createView(),layers.createView()].map((resource,binding)=>({binding,resource})),
  });
  const storage=size=>device.createBuffer({
    size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,
  });
  const fields=[storage(65536*4),storage(65536*4)];
  const composed=storage(62400*4);
  const exposure=device.createBuffer({size:8,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const compute=entryPoint=>device.createComputePipeline({layout:'auto',compute:{module:shader,entryPoint}});
  const propagate=compute('propagate'), composite=compute('composite');
  const combine=fields.map(field=>device.createBindGroup({
    layout:composite.getBindGroupLayout(0),
    entries:[
      {binding:4,resource:{buffer:field}},
      {binding:6,resource:layers.createView()},
      {binding:7,resource:{buffer:exposure}},
      {binding:8,resource:{buffer:composed}},
    ],
  }));

  // The PRNG continues from the end of the Shiva program. Store the drop
  // positions so replay can start over without advancing that stream.
  const data=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const stride=device.limits.minUniformBufferOffsetAlignment;
  const count=1024;
  const positions=new Uint32Array(count*stride/4).fill(0xffffffff);
  let remainder=data.getUint32(0x50f3e,true);
  for (let frame=0;frame<count;frame++) {
    remainder+=data.getUint32(0x50f3a,true);
    let offset=frame*stride/4;
    while (remainder>=65536) {
      let at=random()&65535;
      if (at>=0xfc00) at-=0x6400;
      positions[offset++]=at;
      remainder-=65536;
    }
  }
  const drops=device.createBuffer({size:positions.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(drops,0,positions);
  const groups=[];
  function stepGroup(n) {
    return groups[n]??=device.createBindGroup({
      layout:propagate.getBindGroupLayout(0),
      entries:[
        {binding:3,resource:{buffer:drops,offset:n*stride,size:8}},
        {binding:4,resource:{buffer:fields[(n+1)&1]}},
        {binding:5,resource:{buffer:fields[n&1]}},
      ],
    });
  }
  const cues=openingCues(data,xm);
  const flash=cues.find(c=>c.id===0x50);
  const paint=compute('paint');
  const screen=storage(64000*4);
  const art=storage(65536*4);
  const logo=new DataView(maps.get(13).buffer);
  const flare=maps.get(0);
  const packed=new Uint32Array(65536);
  for (let i=0;i<65536;i++) packed[i]=logo.getUint16(i*2,true)|((flare[i+65536]>>3)<<16);
  device.queue.writeBuffer(art,0,packed);
  // The blend overwrites rows 3..197, but the logo starts on row 2.
  // Keep the most recent nontransparent texel there even when seeking.
  const border=storage(256*4);
  const retained=new Uint32Array(256);
  const overlay=device.createBuffer({size:192,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const painting=device.createBindGroup({
    layout:paint.getBindGroupLayout(0),
    entries:[composed,overlay,art,screen,border].map((buffer,i)=>({binding:i+8,resource:{buffer}})),
  });
  const high=hd&&device.createComputePipeline({layout:'auto',compute:{module:hd.shader,entryPoint:'paintHD'}});
  const hdGroups=hd&&fields.map(field=>device.createBindGroup({
    layout:high.getBindGroupLayout(0),
    entries:[steps,overlay,exposure,hd.materials,field,hd.pixels].map((buffer,binding)=>({binding,resource:{buffer}}))
  }));
  let frame=-1;
  return {
    layers,composed,screen,
    get water() {return fields[frame&1];},
    project(encoder,tick,targetFrame) {
      const target=Math.min(count-1,targetFrame);
      if (target<frame) {
        retained.fill(0);
        encoder.clearBuffer(screen);
        for (const field of fields) encoder.clearBuffer(field);
        frame=-1;
      }
      device.queue.writeBuffer(steps,0,openingMatrices(image,tick));
      // 1887..18c5 ramps from 30 to 255. The first call observes 22 timer
      // units since setup. The lookup table at 2928 uses twice this level.
      const ramp=t=>Math.min(255,30+Math.floor((t+22)*45*225/1048576));
      const from=ramp(flash.tick)-20;
      const level=tick<=flash.tick ? ramp(tick) :
        Math.min(600,from+Math.floor((tick-flash.tick)*320*(600-from)/1048576));
      if(!hd)for (let n=Math.max(frame+1,cues[3].frame);n<=target;n++) {
        const [u,v,du,dv]=overlayState(data,cues,n,openingTick(n));
        for (let x=0;x<256;x++) {
          const a=u+du*x,b=v+dv*x;
          if (((a|b)>>>16)!==0) continue;
          const pixel=packed[(a>>8)|(b&65280)]&65535;
          if (pixel) retained[x]=pixel;
        }
      }
      if(!hd)device.queue.writeBuffer(border,0,retained);
      device.queue.writeBuffer(overlay,0,overlayState(data,cues,target,tick,!!hd));
      const mix=Math.round(128+118*Math.sin(tick*data.getFloat32(0x50af5,true)));
      device.queue.writeBuffer(exposure,0,new Uint32Array([level*2,mix]));
      const pass=encoder.beginComputePass();
      if(!hd) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(40,25,2);
      }
      pass.setPipeline(propagate);
      while (frame<target) {
        pass.setBindGroup(0,stepGroup(++frame));
        pass.dispatchWorkgroups(32,32);
      }
      if(hd) {
        pass.setPipeline(high);
        pass.setBindGroup(0,hdGroups[frame&1]);
        pass.dispatchWorkgroups(200,150);
        pass.end();
        return;
      }
      pass.setPipeline(composite);
      pass.setBindGroup(0,combine[frame&1]);
      pass.dispatchWorkgroups(40,25);
      pass.setPipeline(paint);
      pass.setBindGroup(0,painting);
      pass.dispatchWorkgroups(40,25);
      pass.end();
    },
  };
}

// 1779 scales the timer in 7 ms increments. Two virtual flips elapse
// between TBL1 and the first opening frame.
export const openingTick=n=>((Math.floor((20*n+40)/7)*0x1d42)>>>10)-36;

function openingCues(data,xm) {
  const cues=[];
  const song=new XmPlayer(xm);
  let flips=0;
  for (let p=0x95;data.getUint16(p,true)<256;p+=4) {
    const row=data.getUint16(p,true);
    while(song.position*256+song.row<row) {song.skip(960);flips++;}
    const frame=Math.max(0,flips-2);
    cues.push({id:data.getUint16(p+2,true),frame,tick:openingTick(frame)});
  }
  return cues;
}

function overlayState(data,cues,frame,tick,hd=false) {
  const f=p=>data.getFloat32(p,true);
  const state=hd?new Float32Array(48):new Int32Array(48);
  const cue=cues.findLast(c=>c.frame<=frame);
  const elapsed=tick-cue.tick;
  const wave=p=>Math.round(f(p)+f(p+4)*Math.sin(tick*f(p+8)));
  if (cue.id>=0x30) {
    let angle=Math.sin(tick/f(0x1a40))/f(0x1a1c);
    let w,h;
    switch(cue.id) {
      case 0x30:
        w=256+Math.floor(56000/(elapsed+100));
        h=w*16;
        break;
      case 0x40:
        w=wave(0x50ca2);
        h=256+Math.floor(42000/(elapsed+46));
        break;
      case 0x50:
        angle=Math.sin(openingTick(cue.frame-1)/f(0x1a40))/f(0x1a1c);
        w=wave(0x50d44);
        h=wave(0x50d88);
        break;
      default:
        angle=(elapsed*elapsed>>>9)/1024;
        w=h=256+(((elapsed*elapsed>>>1)+elapsed)>>>13);
    }
    const a=Math.fround(angle);
    const sx=(w*0x12110)>>>16, sy=(h*0x134db)>>>16;
    const dx=Math.cos(a)*sx, dy=Math.sin(a)*sx;
    const ux=-Math.sin(a)*sy, uy=Math.cos(a)*sy;
    if(hd)state.set([32768-128*dx-80*ux,32768-128*dy-80*uy,dx,dy,ux,uy,1]);
    else state.set([Math.round(Math.fround(32768-128*dx)-80*ux),
      Math.round(Math.fround(32768-128*dy)-80*uy),
      Math.round(dx),Math.round(dy),Math.round(ux),Math.round(uy),1]);
  }
  // 50e16 draws at most ten sprites, spaced 692 timer units apart.
  let t=tick-cues.find(c=>c.id===0x10).tick;
  const round=hd?(x=>x):Math.round;
  for (let i=0;i<10 && t>=0;i++,t-=692) {
    const distance=Math.min(70,round(t*f(0x50f2e)));
    const x=round(160+distance*Math.sin(t*f(0x50f2a)));
    const y=round(100+distance*f(0x19cc)*Math.cos(t*f(0x50f2a)*f(0x19cc)));
    const size=Math.min(90,round(t*f(0x50f32)+f(0x50f36)));
    if(hd)state.set([x-size/2,y-size/2,size,0],8+4*i);
    else state.set([x-(size>>1),y-(size>>1),size,Math.floor(65536/size)],8+4*i);
    state[7]++;
  }
  return state;
}
