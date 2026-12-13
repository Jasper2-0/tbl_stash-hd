import {refine,blurHD,wavesHD} from './texture-detail.js';
// Image-relative addresses refer to the unrelocated Stash D32 image.
import { readIxa, unpackBlock } from '../lib/ixa.js';
import { parseD32 } from '../lib/d32.js';

const N = 65536;
const at = (x,y) => (x & 255) | ((y & 255) << 8);
const rol = (x,n) => (x << n) | (x >>> (32-n));

// 4b64b. The first multiply is signed, the second unsigned. Both high
// halves feed the next state, so a JS double product is insufficient.
export function randomSource() {
  let a = 0x1234abce, b = 0x3049291, c = 0x67fcd9a8;
  const nextWord = () => {
    b = (b + 0xbc5ea9) | 0;
    c = (c + 0xc8ade7) | 0;
    const product = BigInt((a + 0xe372471) ^ b) * BigInt(c);
    const low = Number(BigInt.asIntN(32, product));
    const d = (rol(Number(product >> 32n),13) + low - b) | 0;
    c = rol(c,14);
    b = (b+c) | 0;
    c ^= d;
    const next = BigInt(((low ^ d) - b) >>> 0) * BigInt(c >>> 0);
    a = ((rol(b,9) ^ Number(next >> 32n)) + 0x5edf04) | 0;
    b = (c + 0x11a2ec1) | 0;
    c = (Number(next & 0xffffffffn) + 0x1e42ac3) >>> 0;
    nextWord.position=a&65535;
    return c;
  };
  nextWord.setFirstWord=value=>{a=value|0;};
  return nextWord;
}

// 4ae74. Zero marks an unvisited midpoint. Traversal order controls
// which edge consumes each random number, including at the wrapped seam.
function plasma(out, random, amount) {
  out.fill(0);
  out[0] = random();
  function edge(x,y,dx,dy) {
    const mid = at(x+dx/2,y+dy/2);
    if (!out[mid]) {
      const offset = ((random() % (2*amount+1) - amount) * ((dx+dy)/2)) >> 1;
      const sum = out[at(x,y)] + out[at(x+dx,y+dy)] + offset;
      out[mid] = 1 + Math.max(0, Math.min(254, sum >> 1));
    }
    return out[mid];
  }
  function visit(x,y,w) {
    if (w===1) return;
    const h = w/2;
    out[at(x+h,y+h)] = w===256 ? random() :
      (edge(x,y,w,0) + edge(x,y,0,w) + edge(x+w,y,0,w) + edge(x,y+w,w,0)) >> 2;
    visit(x,y,h);
    visit(x+h,y,h);
    visit(x+h,y+h,h);
    visit(x,y+h,h);
  }
  visit(0,0,256);
}

// 4a60a. CL and CH wrap separately. Truncate only after both passes.
function blur(plane,w) {
  const sums = new Uint16Array(N);
  for (let i=0; i<N; i++) {
    for (let j=-w/2; j<w/2; j++) sums[i] += plane[at(i+j,i>>8)];
  }
  for (let i=0; i<N; i++) {
    let sum = 0;
    for (let j=-w/2; j<w/2; j++) sum += sums[(i+j*256)&65535];
    plane[i] = sum/(w*w);
  }
}

function shift(plane,x,y) {
  const src = plane.slice();
  for (let i=0; i<N; i++) plane[at(i+x,(i>>8)+y)] = src[i];
}

// 4acf3. Keep the two single precision coefficients stored by the x87.
function relief(src, direction, strength, size=256) {
  const angle = direction * Math.fround(Math.PI/128);
  const x = -Math.cos(angle), y = Math.sin(angle);
  const scale = strength*64*(size/256) / (Math.abs(x)+Math.abs(y));
  const dx = Math.fround(Math.fround(x)*scale);
  const dy = Math.fround(Math.fround(y)*scale);
  return src.map((v,i) => {
    const light = dx*(src[(i+1)%size===0?i+1-size:i+1]-v) + dy*(src[(i+size)%src.length]-v);
    const floor = Math.floor(light);
    const rounded = light-floor===.5 ? floor+(floor&1) : Math.round(light);
    return Math.max(0,Math.min(255,rounded>>8));
  });
}

// 4b3f5. The six sectors select the destination of value, ramp and floor.
function rgb([r,g,b]) {
  const N=r.length;
  const order = [[r,g,b],[g,r,b],[g,b,r],[b,g,r],[b,r,g],[r,b,g]];
  for (let i=0; i<N; i++) {
    const h = r[i]*6, s = g[i], v = b[i];
    const [high,mid,low] = order[h>>8];
    const f = (h&255) ^ (h&256 ? 0 : 255);
    high[i] = v;
    mid[i] = ((255-((f*s)>>8))*(v+1))>>8;
    low[i] = ((255-s)*(v+1))>>8;
  }
}

export function textureImage(ixa) {
  return parseD32(unpackBlock(ixa, readIxa(ixa).entries[1])).image;
}

// x87 FISTP in the generator uses nearest with ties to even.
function nearest(v) {
  const lo = Math.floor(v);
  return v-lo===.5 ? lo+(lo&1) : Math.round(v);
}

// 4b029 and 4b213 store two 12-bit coordinates in three byte planes.
// The low four bits of each coordinate share the third plane.
function coordinates([u,v,frac], transform) {
  const N=u.length;
  for (let i=0;i<N;i++) {
    const [x,y] = transform(u[i],v[i],frac[i]);
    u[i] = x>>4;
    v[i] = y>>4;
    frac[i] = (x&15) | (y<<4);
  }
}
const signed = x => (x<<24)>>24;
function polar(x,y) {
  const a = nearest(Math.atan2(signed(y),signed(x))/Math.fround(Math.PI/8192));
  const r = nearest(Math.sqrt(signed(x)**2+signed(y)**2)*16);
  return [a>>2,r];
}

// 4b725 and 4b745 are two guest functions called by opcode 29.
function starKernel(address) {
  if (address!==0x4b725 && address!==0x4b745) throw Error('Unknown coordinate function');
  const first = address===0x4b725;
  return (u,v,frac) => {
    const a = (u<<4)|(frac&15), r = (v<<4)|(frac>>4);
    const wave = Math.abs(Math.sin(a*Math.fround(Math.PI/512)));
    const ray = first ? 2048/(wave+1) : 1024/(wave+.5);
    const value = nearest(4*(ray-r));
    // 4b774: equality falls through both JG and JB to XOR EAX,EAX.
    return [value>4095 ? 4095 : value===4095 ? 0 : Math.max(0,value),0];
  };
}

export function generateTexture(image, slot, observe = null, random = randomSource(), detail=1) {
  const size=256*detail,N=size*size;
  if(detail!==1 && (![2,4,8].includes(detail)||slot>=13))throw Error('Unsupported texture detail');
  const logSize=Math.log2(size);
  const locate=(x,y)=>(x&(size-1))|((y&(size-1))<<logSize);
  const fracStep=16/detail;
  let pc = {0:0x4b6d1,1:0x4b794,3:0x4b867,4:0x4b92b,5:0x4b96e,7:0x4b9f7,
    9:0x4ba69,10:0x4baf1,11:0x4bb83,12:0x4bc4c,13:0x4bd0a,14:0x4c42b,15:0x4cc6f}[slot];
  if (!pc) throw Error('Unknown texture slot '+slot);
  const data = new DataView(image.buffer,image.byteOffset,image.byteLength);
  const buffers = Array.from({length:4},()=>new Uint8Array(N*3));
  let work = buffers[0];
  const planes = bytes => [0,1,2].map(i=>bytes.subarray(i*N,(i+1)*N));
  const selected = (bytes,mask) => planes(bytes).filter((_,i)=>mask & (1<<i));
  const byte = () => image[pc++];
  while (pc<image.length) {
    observe?.(pc,work);
    const op = byte();
    if (op===0x2f) {
      while (pc<image.length && byte()!==0) { /* filename */ }
      continue;
    }
    if (op===0x21) { work.set(pack565(work)); continue; }
    if (op===0x2e) { widen(work); continue; }
    if (op===0x2d) {
      if (data.getUint32(pc,true)!==0x4ccd2) throw Error('Unknown artwork function');
      shiva(work,image);
      pc+=4;
      continue;
    }
    if (op===0) { work=buffers[byte()]; continue; }
    if (op===1) return work;
    if (op===8) { hsv(planes(work)); continue; }
    if (op===0x25) {
      const [r,g,b]=planes(work.slice());
      for (let i=0;i<N;i++) {
        work[3*i]=r[i];
        work[3*i+1]=g[i];
        work[3*i+2]=b[i];
      }
      continue;
    }
    if (op===0x1b) {
      for (let i=0;i<N;i++) {
        work[i]+=(i&(size-1))/detail;
        work[N+i]+=(i>>logSize)/detail;
        if(detail>1)work[2*N+i]=((i%detail)*fracStep)|(((i>>logSize)%detail)*fracStep<<4);
      }
      continue;
    }
    if (op===0x26) { coordinates(planes(work),detail===1?polar:(x,y,bits)=>{
        const u=signed(x)+(bits&15)/16,v=signed(y)+(bits>>4)/16;
        return [nearest(Math.atan2(v,u)*2048/Math.PI),nearest(Math.hypot(u,v)*16)];
      }); continue; }
    if (op===0x27) { cartesian(planes(work),detail); continue; }
    if (op===0x24) {
      const matrix=Array.from(image.subarray(pc,pc+9),signed);
      pc+=9;
      const [r,g,b]=planes(work.slice());
      planes(work).forEach((plane,j)=>{
        const [x,y,z]=matrix.slice(j*3,j*3+3);
        for (let i=0;i<N;i++) plane[i]=Math.max(0,Math.min(255,(x*r[i]+y*g[i]+z*b[i])>>7));
      });
      continue;
    }
    if (op===0x29) {
      const fn=data.getUint32(pc,true);
      if (fn===0x4b904 || fn===0x4bc24) {
        coordinates(planes(work),(u,v,frac)=>{
          const a=(u<<4)|(frac&15), r=(v<<4)|(frac>>4);
          if (fn===0x4b904) return [nearest(a+Math.max(0,1024-r)*data.getFloat32(0x4b927,true)),r];
          const delta=Math.min(0,r-1536);
          return [nearest(a+((delta**3)>>9)/2048),r];
        });
      } else coordinates(planes(work),starKernel(fn));
      pc+=4;
      continue;
    }
    if (op===3) {
      const seed=detail===1?work:new Uint8Array(3*65536);
      const words=new DataView(seed.buffer);
      for(let i=0;i<seed.length;i+=4)words.setUint32(i,random(),true);
      if(detail>1)planes(work).forEach((plane,i)=>plane.set(refine(seed.subarray(i*65536,(i+1)*65536),detail,128,pc+i)));
      continue;
    }
    if (op===7) { rgb(planes(work)); continue; }
    const mask = op===0x0b ? 7 : byte();
    const dest = selected(work,mask);
    switch (op) {
      case 2: {
        const value=byte();
        for (const plane of dest) plane.fill(value);
        break;
      }
      case 0x14:
        (detail===1?waves:wavesHD)(dest[0],image.subarray(pc,pc+6),image[pc+6],detail);
        pc+=7;
        break;
      case 0x2c:
        for (const plane of dest) {
          let min=255,max=0;
          for (const v of plane) { min=Math.min(min,v); max=Math.max(max,v); }
          const scale=max===min ? 0 : Math.floor(65536/(max-min));
          plane.set(plane.map(v=>((v-min)*scale)>>8));
        }
        break;
      case 0x0a: {
        const count=data.getUint16(pc,true);
        pc+=2;
        for (let i=0;i<count;i++) {
          random();
          const pos=random.position;
          const color=random()&255;
          for (let y=0;y<8;y++) {
            const inset=Math.max(0,2-y,y-5);
            for(let x=inset;x<8-inset;x++)for(let v=0;v<detail;v++)for(let u=0;u<detail;u++)
              dest[0][locate((pos+x-2)*detail+u,((pos>>8)+y)*detail+v)]=color;
          }
        }
        break;
      }
      case 0x15: {
        const [u,v,frac]=planes(buffers[byte()]);
        const coords=new Uint32Array(N);
        for(let i=0;i<N;i++) {
          const x=u[i]*detail+Math.floor((frac[i]&15)/fracStep);
          const y=v[i]*detail+Math.floor((frac[i]>>4)/fracStep);
          coords[i]=x+y*size;
        }
        for (const plane of dest) plane.set(plane.map((_,i)=>plane[coords[i]]));
        break;
      }
      case 0x11: {
        const src=selected(buffers[byte()],mask);
        const channel=byte();
        const alpha=selected(buffers[byte()],channel)[0];
        dest.forEach((plane,i)=>plane.set(plane.map((v,j)=>
          (v*(256-alpha[j])+src[i][j]*alpha[j])>>8)));
        break;
      }
      case 0x1a: {
        const channel=byte();
        work=buffers[byte()];
        selected(work,channel)[0].set(dest[0]);
        break;
      }
      case 0x1c: {
        const radius=byte(), scale=Math.fround(-255/radius);
        for (let i=0;i<N;i++) {
          const x=(i&(size-1))/detail,y=(i>>logSize)/detail;
          const distance=Math.sqrt((x>=128?x-256:x)**2+(y>=128?y-256:y)**2);
          const intensity=Math.max(0,nearest((distance-radius)*scale));
          for (const plane of dest) plane[i]+=intensity;
        }
        break;
      }
      case 0x22: {
        let p=data.getUint32(pc,true);
        pc+=4;
        const width=image[p++];
        let i=0, value=0;
        while (image[p]) {
          const end=i+image[p++];
          for (;i<end;i++) dest[0][at(i%width,Math.floor(i/width))]=value;
          value ^= 255;
        }
        break;
      }
      case 4: case 5: case 6:
        for(const plane of dest) {
          if(detail===1)blur(plane,1<<(op-3));
          else blurHD(plane,detail<<(op-3),size);
        }
        break;
      case 9: {
        // ADD dword, including carries across adjacent bytes.
        const delta=byte()*0x01010101;
        for (const plane of dest) {
          const words=new DataView(plane.buffer,plane.byteOffset,N);
          for (let i=0;i<N;i+=4) words.setUint32(i,words.getUint32(i,true)+delta,true);
        }
        break;
      }
      case 0x0b: {
        const x=byte(), y=byte();
        for(const plane of dest) {
          if(detail===1)shift(plane,x,y);
          else {
            const src=plane.slice();
            for(let i=0;i<N;i++)plane[locate(i+x*detail,(i>>logSize)+y*detail)]=src[i];
          }
        }
        break;
      }
      case 0x0d: case 0x0c: {
        const factor=data.getInt16(pc,true);
        pc+=2;
        for (const plane of dest) plane.set(plane.map(v=>Math.min(op===0x0d ? 0x7fffffff : 255,(v*factor)>>8)));
        break;
      }
      case 0x0f: {
        const src=selected(buffers[byte()],mask);
        dest.forEach((plane,i)=>{
          const words=new DataView(plane.buffer,plane.byteOffset,N);
          const input=new DataView(src[i].buffer,src[i].byteOffset,N);
          for (let j=0;j<N;j+=4) words.setUint32(j,words.getUint32(j,true)+input.getUint32(j,true),true);
        });
        break;
      }
      case 0x0e: case 0x10: case 0x19: {
        const src=selected(buffers[byte()],mask);
        const weight=op===0x10 ? byte() : 0;
        dest.forEach((plane,i)=>{
          if (op===0x19) src[i].set(plane);
          else plane.set(plane.map((v,j)=>op===0x0e ? (v*src[i][j])>>8 :
            (src[i][j]*weight+v*(256-weight))>>8));
        });
        break;
      }
      case 0x12: {
        const direction=byte(), strength=signed(byte()), channel=byte();
        work=buffers[byte()];
        selected(work,channel)[0].set(relief(dest[0],direction,strength,size));
        break;
      }
      case 0x13: {
        const channel=byte();
        const src=selected(buffers[byte()],channel)[0];
        for (const plane of dest) plane.set(plane.map((v,i)=>Math.min(255,v+src[i])));
        break;
      }
      case 0x18:
        for (const plane of dest) plane.set(plane.map(v=>255-v));
        break;
      case 0x1d: {
        const amount=byte();
        for(const plane of dest) {
          const seed=detail===1?plane:new Uint8Array(65536);
          plasma(seed,random,amount);
          if(detail>1)plane.set(refine(seed,detail,amount,pc+plane.byteOffset));
        }
        break;
      }
      default: throw Error('Unsupported texture opcode '+op);
    }
  }
  throw Error('Missing end of texture program');
}

// 4afa8. Reproduce the actual slot contents, including the untouched tail.
export function pack565(planar) {
  const packed = planar.slice();
  const view = new DataView(packed.buffer);
  for (let i=0;i<N;i++) {
    const r=planar[i]>>3, g=planar[N+i]>>2, b=planar[2*N+i]>>3;
    view.setUint16(2*i,(r<<11)|(g<<5)|b,true);
  }
  return packed;
}

// 4b4e5. The comparison table gives ties to blue, then green.
// Truncate each reciprocal before the multiply, as in the two DIVs.
function hsv([r,g,b]) {
  const N=r.length;
  const sectors = [3,4,0,5,2,0,1,0];
  for (let i=0;i<N;i++) {
    const x=r[i], y=g[i], z=b[i];
    const max=Math.max(x,y,z), min=Math.min(x,y,z);
    const mid=x+y+z-min-max;
    const sector=sectors[(x>y ? 1:0)|(x>z ? 2:0)|(y>z ? 4:0)];
    b[i]=max;
    if (max===min) { r[i]=g[i]=0; continue; }
    const scale=Math.floor(65280/max);
    const sat=255-((min*scale)>>8);
    const ramp=(255-((mid*scale)>>8))*Math.floor(65280/sat)>>8;
    g[i]=sat;
    r[i]=(sector*256+(sector&1 ? ramp : 255-ramp))/6;
  }
}

// 4aaf4. FST rounds stored phase accumulators to f32, while the
// unrounded sums on the x87 stack feed the sine functions.
function waves(out,params,amplitude) {
  const f=Math.fround;
  const [a,b,c,d,e,g]=Array.from(params,n=>f(signed(n)*f(Math.PI/128)));
  let row=0, angle=0, phase=0;
  for (let y=0;y<256;y++) {
    const strength=amplitude*Math.sin(Math.sin(angle+c)*Math.PI+(phase+d)+row);
    angle=f(angle+c);
    phase=f(phase+d);
    row=f(row+e);
    let u=row, v=0, w=angle;
    for (let x=0;x<256;x++) {
      out[256*y+x]=nearest(strength*Math.sin(Math.sin(u+a)*Math.PI+(v+b)+(w+g)));
      u=f(u+a);
      v=f(v+b);
      w=f(w+g);
    }
  }
}

function cartesian([u,v,frac],detail) {
  const N=u.length;
  for (let i=0;i<N;i++) {
    const a=((signed(u[i])<<4)|(frac[i]&15))*Math.fround(Math.PI/2048);
    const r=v[i]+(frac[i]>>4)/16;
    if(detail>1) {
      const x=nearest(Math.cos(a)*r*16),y=nearest(Math.sin(a)*r*16);
      u[i]=x>>4;v[i]=y>>4;frac[i]=(x&15)|(y<<4);
      continue;
    }
    u[i]=nearest(Math.cos(a)*r);
    v[i]=nearest(Math.sin(a)*r);
  }
}

// 4b2d7. The guest resamples 200 rows horizontally and reverses channel
// order. At x=319 the right tap reads the first pixel of the next row.
function widen(bytes) {
  const src=bytes.slice();
  for (let y=0;y<200;y++) {
    for (let x=0;x<320;x++) {
      const u=x*Math.fround(.8);
      const frac=u-Math.floor(u);
      const left=Math.fround(1-frac), right=Math.fround(frac);
      for (let c=0;c<3;c++) {
        const i=(y*256+Math.floor(u))*3+2-c;
        bytes[(y*320+x)*3+c]=nearest(src[i]*left+src[i+3]*right);
      }
    }
  }
}

// 4ccd2. Positive runs skip transparent pixels, negative runs consume
// indices from a separate stream. Index 125 is transparent in both.
function shiva(bytes,image) {
  let pixel=0, source=0x4d188;
  for (let pc=0x4cd39;pc<0x4d188;pc++) {
    const run=signed(image[pc]);
    if (run>=0) {pixel+=run+1; continue;}
    for (let n=0;n< -run;n++,pixel++) {
      const index=image[source++];
      if (index!==125) {
        const start=0x4fef4+3*index;
        bytes.set(image.subarray(start,start+3),pixel*3);
      }
    }
  }
}
