// Probe's instrument builder in STASH.IXA. All offsets are relative to
// the unrelocated image. The score and the empty sample slots are already
// laid out as XM files. The loader calls 302d for BLUISH first.
export function synth(image) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const u=p=>view.getUint16(p,true),d=p=>view.getUint32(p,true),f=p=>view.getFloat32(p,true);
  const round=x=>{
    const i=Math.floor(x);
    return x-i===.5?i+(i&1):Math.round(x);
  };
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  const short=x=>x<<16>>16;
  const buffer=new Int8Array(60000);
  let row=0;
  function build(first) {
    let table=first?0x55505:0x5563d;
    const start=first?0x5cf38:0x1389b8;
    const xm=image.slice(start,start+d(table-4));
    let bank=0x8c7c;
    function put(bytes) {
      while(!d(table))table+=4;
      xm.set(bytes,d(table));
      table+=4;
    }
    for(let id=0;id<(first?17:11);id++) {
      if(id===1) {
        // 3c2f and 3c42. This version ships the Fourier bank precomputed.
        for(let i=0;i<(first?7:6);i++) {
          const n=d(0x3bf7+i*8);
          put(image.subarray(bank,bank+n));
          bank+=n;
        }
        continue;
      }
      const p=(first?0x317d:0x37ed)+103*(id-(id>1));
      const wave=image[p+28],voices=image[p+31],hold=u(p+35),release=u(p+37);
      const note=i=>u(p+39+2*i);
      let base=f(p),env=f(p+8),phase,second=0,previous,filter=0,speed,cutoff,delta;
      function trigger() {
        previous=0;phase=-32766;
        cutoff=base*f(p+16);
        delta=env*f(p+16);
        base=Math.fround(cutoff);env=Math.fround(delta);
        if(image[p+71+row]===1){cutoff*=2;delta*=2;}
        speed=note(row);
      }
      for(let part=0;part<=image[p+29];part++) {
        trigger();
        let k=0;
        for(row=0;row<16;row++) {
          if(!image[p+87+row])trigger();
          for(let t=0;t<=3529;t++) {
            let v=phase;
            if(voices){second=short(second+round(speed*1.02));v+=second;}
            if(wave===1)v=v>0?30000:-30000;
            if(wave===3)v=v>31000?30000:0;
            if(wave===2) {
              const a=(32767-phase)/32767;
              v=round(a*(a*a)**3*32767);
              if(voices) {
                const j=voices;
                second=short(phase+(((k*j&65535)*speed)>>>7));
                const b=(second>0?32767-second:second)/32767;
                v=round(v+b*(b*b)**3*32767);
              }
            }
            if(row&&image[p+87+row]===1) {
              const w=t*2/3529;
              speed=t>=1764?note(row):round((1-w)*short(note(row-1))+w*short(note(row)));
            }
            phase=short(phase+speed);
            k++;
            v=round(clamp(v,-32767,32767)*f(p+20));
            delta*=f(p+12);
            filter=(filter-(delta+cutoff)*(v+previous))*(1-f(p+4));
            previous=round(filter+previous);
            v=previous;
            if((row===15||!image[p+88+row])&&t>hold)v=t>hold+release?0:round((1-(t-hold)/release)*v);
            buffer[k]=clamp(v,-32767,32767)>>8;
          }
        }
        const offset=image[p+34];
        if(offset)for(let i=0;i<59000-offset;i++)buffer[i]=clamp(buffer[i+offset]-buffer[i],-126,127);
        for(let j=0;j<16;j++)for(let t=0;t<=3529;t++) {
          const i=j*3529+t;
          buffer[i]=clamp(buffer[i]+round(buffer[i+(j<3?45877:-10587)]*f(p+24)),-127,127);
        }
        if(image[p+32])for(let i=2;i<=58000;i++){
          const j=(i*65339+32768)>>>16;
          buffer[j-1]=(buffer[i]+buffer[j])>>1;
        }
        if(first)for(let i=0;i<60000;i++){
          if(id===9)buffer[i]+=buffer[i]>>2;
          if(id===11||id===15)buffer[i]+=48;
        }
        const skip=image[p+30],n=skip===1?59000:skip===2?29000:14000;
        for(let i=0;i<n;i++)buffer[i]=buffer[i*skip];
        for(let i=15;i;i--)buffer[n-4-i]=buffer[n-4-i]*i>>4;
        buffer.fill(0,n-4,n);
        for(let i=n-1;i;i--)buffer[i]-=buffer[i-1];
        put(buffer.subarray(0,n));
      }
    }
    return xm;
  }
  const second=build(false);
  return [build(true),second];
}
