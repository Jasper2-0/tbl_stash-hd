import {nearestEven as round} from './geometry.js';

// 221b decodes pen strokes into 96-pixel cells. Some instructions copy
// the current strokes to later letters before adding the remaining detail.
export function stashFont(image) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=offset=>view.getFloat32(offset,true);
  const f=Math.fround,stride=3200;
  const atlas=new Uint8Array(stride*92);
  let pc=0x20ee,cell=0;
  while(pc<0x221b) {
    const op=image[pc++],base=cell*96+4*stride+8;
    if(op===7) break;
    if(op===4) {cell++;continue;}
    if(op===3) {
      for(;;) {
        const c=image[pc++],target=c>=97?c-97:c-22;
        if(target<cell) break;
        for(let y=0;y<85;y++) {
          const i=base+y*stride;
          atlas.copyWithin(i+96*(target-cell),i,i+96);
        }
      }
      continue;
    }
    const a=image[pc++],x=image[0x2635+(a>>4)],y=image[0x2640+(a&15)];
    if(op===2) {
      const rx=image[pc++]*number(0x19c8),ry=image[pc++]*number(0x19c8);
      const angles=image[pc++],start=angles&15,end=angles>>4;
      let theta=start*number(0x19a0);
      const step=f((end+(end<=start?16:0)-start)*number(0x19a0)/number(0x1a24));
      for(let j=0;j<512;j++,theta+=step) {
        const co=Math.cos(theta),si=Math.sin(theta);
        let u=f(co*rx),v=f(si*ry);
        const du=f(co*14/number(0x19f0)),dv=f(si*11/number(0x19f0));
        for(let k=0;k<19;k++,u+=du,v+=dv)
          atlas[base+x+round(u)+(y+round(v))*stride]=255;
      }
    } else {
      const b=image[pc++],dx=image[0x2635+(b>>4)]-x,dy=image[0x2640+(b&15)]-y;
      const extra=op>=5?image[pc++]<<24>>24:0;
      const vertical=op===0||op===5;
      const length=vertical?dy:dx,step=f((vertical?dx:dy)/length);
      let value=vertical?x-7:y-5;
      for(let j=0;j<=length;j++,value+=step) {
        const index=base+(vertical?round(value)+(y+j)*stride:x+j+round(value)*stride);
        for(let k=0;k<(vertical?14:11)+extra;k++) atlas[index+k*(vertical?1:stride)]=255;
      }
    }
  }
  for(let pass=0;pass<5;pass++) {
    for(let i=0;i<0x41a00;i++) {
      const pair=atlas[i]+atlas[i+1];
      atlas[i]=(3*(pair+atlas[i+stride]+atlas[i+stride+1])+pair+atlas[i+2]+atlas[i+3])>>4;
    }
  }
  const glyphs=[];
  function occupied(x) {
    for(let i=0;i<85;i++) if(atlas[x+i*stride]) return true;
    return false;
  }
  for(let i=0;i<cell;i++) {
    let x=i*96+2;
    while(x<i*96+96 && !occupied(x)) x++;
    let width=0;
    while(occupied(x+width)) width++;
    glyphs.push({x,width});
  }
  return {atlas,glyphs};
}
