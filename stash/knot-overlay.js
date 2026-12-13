import {raster} from './resolution.js';
import {stashFont} from './font.js';
import {generateTexture,randomSource} from './textures.js';

// ca71 moves the center linearly and squares the interpolated scale.
export function caption(image,font,pc) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const fields=Array.from({length:7},(_,i)=>view.getInt32(pc+19+i*7,true));
  const [x,y,endX,endY,scale,endScale,speed]=fields;
  const text=view.getUint32(pc+1,true);
  return {x,y,endX,endY,scale,endScale,speed,...lettering(image,font,text)};
}

export function lettering(image,font,text) {
  const pixels=new Uint8Array(1920*83);
  let width=0;
  for(let i=text;image[i];i++) {
    if(image[i]===32) {width+=40;continue;}
    const {x:left,width:w}=font.glyphs[image[i]>=97?image[i]-97:image[i]-22];
    for(let j=0;j<83;j++) {
      const start=left+j*3200;
      pixels.set(font.atlas.subarray(start,start+w),width+j*1920);
    }
    width+=w+3;
  }
  return {width,pixels};
}

export function stamp(ink,c,age) {
  const t=Math.min(1048576,age*c.speed);
  const lerp=(a,b)=>a+Math.floor((b-a)*t/1048576);
  const size=Math.floor(lerp(c.scale,c.endScale)**2/65536);
  const w=c.width*size>>>16,h=83*size>>>16;
  const x=lerp(c.x,c.endX)-(w>>1),y=lerp(c.y,c.endY)-(h>>1);
  const step=Math.floor(4294967296/size);
  const left=Math.max(0,x),top=Math.max(0,y);
  const u=Math.ceil((left-x)*step/65536),v=Math.ceil((top-y)*step/65536);
  const right=Math.min(320,x+w),bottom=Math.min(200,y+h);
  for(let j=top;j<bottom;j++) {
    const row=(v+Math.floor((step*(j-top)+bottom/65536)/65536))*1920+u;
    for(let i=left;i<right;i++) ink[j*320+i]|=c.pixels[row+((i-left)*step>>>16)];
  }
}

export function particleTable(image,openingFrames) {
  const rng=randomSource();
  generateTexture(image,15,null,rng);
  const data=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const drops=Math.floor((data.getUint32(0x50f3e,true)+openingFrames*data.getUint32(0x50f3a,true))/65536);
  for(let i=0;i<drops;i++) rng();
  return Int32Array.from({length:0xc000},rng);
}

export function knotOverlay(image,timeline,size=64000) {
  const {start,events}=timeline;
  const font=stashFont(image);
  const captions=[0x513cf,0x51429,0x514a1,0x514fb,0x51555,0x515ac].map((pc,i)=>({
    ...caption(image,font,pc),tick:events.find(e=>e.cue===512+16*i).tick
  }));
  const particles=particleTable(image,start-3);
  const burst=events.find(e=>e.cue===0x320).tick;
  const title=events.find(e=>e.cue===0x380).tick;
  // 49c73 emits an 11-row sprite with three OR masks per row.
  const sprite=new Uint8Array(132);
  for(let j=0,pc=0x49c73;j<33;j++) {
    const immediate=image[pc]===0x83?1:4;
    const length=(j===0?2:j<3?3:6)+immediate;
    sprite.set(image.subarray(pc+length-immediate,pc+length),j*4);
    pc+=length;
  }
  const ink=new Uint8Array(size),trail=new Uint8Array(size);
  function burstCount(tick) {
    if(tick<burst)return 0;
    return tick>=title?Math.max(0,4000-((tick-title)*25>>>4)):
      Math.min(5000,((tick-burst)*25>>>9)*900>>>10);
  }
  function step(tick,previousTick) {
    if(tick===0) {ink.fill(0);trail.fill(0);}
    if(tick===title) trail.fill(31);
    if(tick>=burst && size===64000) {
      const count=burstCount(tick);
      let k=0;
      for(let j=0;j<count;j++) {
        const z=(~Math.imul((particles[k]>>>9)+2097152,tick)>>>21)+1030;
        const x=160+Math.trunc((particles[k+1]>>12)/z);
        k+=2;
        if(x<0||x>307) continue;
        const y=100+Math.trunc((particles[k+1]>>13)/z);
        k+=2;
        if(y<0||y>191) continue;
        for(let v=0;v<11;v++) for(let u=0;u<12;u++)
          ink[(y+v)*320+x+u]|=sprite[v*12+u];
      }
    }
    for(const c of captions) if(tick>=c.tick && (previousTick-c.tick)*c.speed<1048576)
      stamp(ink,c,tick-c.tick);
    const add=tick>=title?Math.max(0,11-((tick-title)>>>3)):0;
    for(let i=0;i<ink.length;i++) {
      ink[i]>>>=3;
      trail[i]=Math.min(31,((ink[i]+3*trail[i])>>>2)+add);
    }
    return trail;
  }
  return {step,ink,trail,captions,sprite,particles,burstCount};
}

// The fast path skips exactly four empty samples at once. Preserve
// intervening zero samples because the slow path still masks green.
export function compositeMask(trail) {
  if(trail.length>64000)return trail;
  const values=new Uint8Array(64000);
  for(let i=0;i<64000;) {
    if(!(trail[i]|trail[i+1]|trail[i+2]|trail[i+3])) i+=4;
    else {values[i]=32|trail[i];i++;}
  }
  return values;
}

export async function overlayPass(device,pixels) {
  const code=await (await fetch(new URL('./composite.wgsl',import.meta.url))).text();
  const {sx,sy,groups}=raster(pixels);
  const module=device.createShaderModule({code});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'composite'}});
  const trail=device.createBuffer({size:pixels.size/4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[pixels,trail].map((buffer,binding)=>({binding,resource:{buffer}}))});
  return (pass,mask)=>{
    if(mask.length===64000 && sx>1) {
      const expanded=new Uint8Array(pixels.size/4);
      for(let y=0;y<1200;y++)for(let x=0;x<1600;x++)
        expanded[y*1600+x]=mask[Math.floor(y/sy)*320+Math.floor(x/sx)];
      mask=expanded;
    }
    device.queue.writeBuffer(trail,0,mask);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(groups);
  };
}
