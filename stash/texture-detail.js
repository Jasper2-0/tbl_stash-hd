// The D32 random stream determines the composition. Subdivide its seed
// lattice on a separate stream so extra octaves never move later features.
export function refine(source,scale,amount,seed) {
  let src=source;
  for(let n=256;n<256*scale;n*=2) {
    const size=n*2,out=new Uint8Array(size*size);
    const amplitude=amount*32/n;
    function midpoint(a,b) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return Math.max(0,Math.min(255,Math.round((a+b)*.5+(seed/2147483648-1)*amplitude)));
    }
    for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
      const i=y*n+x,j=2*y*size+2*x;
      out[j]=src[i];
      out[j+1]=midpoint(src[i],src[y*n+(x+1)%n]);
      out[j+size]=midpoint(src[i],src[(i+n)%src.length]);
    }
    for(let y=1;y<size;y+=2)for(let x=1;x<size;x+=2) {
      const i=y*size+x;
      out[i]=(out[i-1]+out[y*size+(x+1)%size]+out[i-size]+out[(i+size)%out.length]+2)>>2;
    }
    src=out;
  }
  return src;
}

// Rolling box sums keep blur cost linear at any texture resolution.
export function blurHD(plane,width,size) {
  const sums=new Uint16Array(plane.length),mask=size-1;
  const half=width/2;
  for(let y=0;y<size;y++) {
    const row=y*size;
    let sum=0;
    for(let x=-half;x<half;x++)sum+=plane[row+(x&mask)];
    for(let x=0;x<size;x++) {
      sums[row+x]=sum;
      sum+=plane[row+((x+half)&mask)]-plane[row+((x-half)&mask)];
    }
  }
  for(let x=0;x<size;x++) {
    let sum=0;
    for(let y=-half;y<half;y++)sum+=sums[x+(y&mask)*size];
    for(let y=0;y<size;y++) {
      plane[x+y*size]=sum/(width*width);
      sum+=sums[x+((y+half)&mask)*size]-sums[x+((y-half)&mask)*size];
    }
  }
}

export function wavesHD(out,params,amplitude,scale) {
  const [a,b,c,d,e,g]=Array.from(params,n=>(n<<24>>24)*Math.PI/128);
  const size=256*scale;
  for(let y=0;y<size;y++) {
    const v=y/scale;
    const strength=amplitude*Math.sin(Math.sin((v+1)*c)*Math.PI+(v+1)*d+v*e);
    for(let x=0;x<size;x++) {
      const u=x/scale+1;
      out[y*size+x]=Math.round(strength*Math.sin(Math.sin((v+1)*e+u*a)*Math.PI+u*(b+g)+(v+1)*c));
    }
  }
}

// Quantized UV programs can move a whole feature when run on a denser
// lattice. Keep the 256² samples as constraints, adding the independently
// generated fine-scale residual between them. Wrap both axes at the seams.
export function registerMaterial(original,dense,slot) {
  if(slot===0 && original.length===3*65536) {
    const plane=dense.length/3;
    for(let i=0;i<3;i++)registerMaterial(original.subarray(i*65536,(i+1)*65536),dense.subarray(i*plane,(i+1)*plane),slot);
    return dense;
  }
  const channels=slot===0?1:3;
  const size=Math.sqrt(dense.length/channels),scale=size/256;
  // Independent CPU reference for the two GPU passes, with wrapped
  // indices and rounding after each axis.
  const temp=new Uint8Array(dense.length);
  const mask=size-1;
  for(const vertical of [false,true]) {
    const src=vertical?temp:dense,dst=vertical?dense:temp;
    const stride=vertical?size*channels:channels;
    for(let line=0;line<size;line++)for(let c=0;c<channels;c++) {
      const base=(vertical?line:line*size)*channels+c;
      const at=x=>src[base+(x&mask)*stride];
      for(let x=0;x<size;x++) {
        const sum=at(x-3)+6*at(x-2)+15*at(x-1)+20*at(x)+15*at(x+1)+6*at(x+2)+at(x+3);
        dst[base+x*stride]=(sum+32)>>6;
      }
    }
  }
  function cubic(a,b,c,d,t) {
    return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
  }
  const pitch=size*channels;
  const rows=new Float32Array(256*pitch);
  for(let y=0;y<256;y++)for(let c=0;c<channels;c++) {
    function error(x) {
      return original[(y*256+(x&255))*channels+c]-dense[(size*y+(x&255))*scale*channels+c];
    }
    for(let x=0;x<size;x++) {
      const i=Math.floor(x/scale);
      rows[y*pitch+x*channels+c]=cubic(error(i-1),error(i),error(i+1),error(i+2),(x%scale)/scale);
    }
  }
  for(let y=0;y<size;y++) {
    const j=Math.floor(y/scale),t=(y%scale)/scale;
    for(let x=0;x<pitch;x++) {
      const value=cubic(rows[((j-1)&255)*pitch+x],rows[j*pitch+x],
        rows[((j+1)&255)*pitch+x],rows[((j+2)&255)*pitch+x],t);
      const i=y*pitch+x;
      dense[i]=Math.max(0,Math.min(255,Math.round(dense[i]+value)));
    }
  }
  return dense;
}
