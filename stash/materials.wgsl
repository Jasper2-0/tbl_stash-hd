// The D32 program has four RGB work images. A fifth image is the
// destination for each instruction, then swapped into the logical slot.
struct Instruction {
  op:u32, dst:u32, src:u32, keep:u32,
  mask:u32, other:u32, alpha:u32, aux:u32,
  a:vec4i, b:vec4i, c:vec4i,
}
@group(0) @binding(0) var<uniform> inst:Instruction;
@group(0) @binding(1) var<storage,read_write> work:array<u32>;
@group(0) @binding(2) var<storage,read> seed:array<u32>;
@group(0) @binding(3) var<storage,read_write> limits:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> packed:array<u32>;

fn index(p:vec2u)->u32 {return (p.x&2047u)+((p.y&2047u)<<11u);}
fn readPixel(i:u32)->vec3i {
  return vec3i((vec3u(work[i])>>vec3u(0,8,16))&vec3u(255));
}
fn loadRGB(i:u32)->vec3i {return readPixel(inst.src+i);}
fn store(i:u32,v:vec3i) {
  let mask=(vec3u(inst.mask)&vec3u(1,2,4))!=vec3u(0);
  let rgb=vec3u(select(readPixel(inst.keep+i),v&vec3i(255),mask));
  work[inst.dst+i]=rgb.x|(rgb.y<<8u)|(rgb.z<<16u);
}
fn byteAt(n:u32)->i32 {return i32((seed[inst.aux+(n>>2u)]>>((n&3u)*8u))&255u);}
fn plane(i:u32)->vec3i {
  return vec3i(byteAt(i),byteAt(i+65536u),byteAt(i+131072u));
}
fn signedByte(a:i32)->i32 {return (a<<24u)>>24u;}
fn coords(v:vec2i)->vec3i {
  return vec3i(v>>vec2u(4),(v.x&15)|(v.y<<4u));
}
fn unpackUV(v:vec3i)->vec2i {
  return (v.xy<<vec2u(4))|vec2i(v.z&15,v.z>>4u);
}
fn hsv(v:vec3i)->vec3i {
  let hi=max(max(v.x,v.y),v.z);
  let lo=min(min(v.x,v.y),v.z);
  if(hi==lo){return vec3i(0,0,hi);}
  let mid=v.x+v.y+v.z-hi-lo;
  let code=select(0,1,v.x>v.y)+select(0,2,v.x>v.z)+select(0,4,v.y>v.z);
  let sector=array(3,4,0,5,2,0,1,0)[code];
  let scale=65280/hi;
  let sat=255-((lo*scale)>>8u);
  let ramp=((255-((mid*scale)>>8u))*(65280/sat))>>8u;
  return vec3i((sector*256+select(255-ramp,ramp,(sector&1)!=0))/6,sat,hi);
}
fn rgb(v:vec3i)->vec3i {
  let h=v.x*6;
  let f=(h&255)^select(255,0,(h&256)!=0);
  let high=v.z;
  let mid=((255-((f*v.y)>>8u))*(high+1))>>8u;
  let low=((255-v.y)*(high+1))>>8u;
  return array(vec3i(high,mid,low),vec3i(mid,high,low),vec3i(low,high,mid),
    vec3i(low,mid,high),vec3i(mid,low,high),vec3i(high,low,mid))[h>>8u];
}

@compute @workgroup_size(8,8)
fn apply(@builtin(global_invocation_id) id:vec3u) {
  let i=index(id.xy);
  let v=loadRGB(i);
  let a=inst.a;
  let b=inst.b;
  let other=readPixel(inst.other+i);
  var out=v;
  switch inst.op {
    case 2u:{out=vec3i(a.x);}
    case 7u:{out=rgb(v);}
    case 8u:{out=hsv(v);}
    case 9u,15u:{
      // The x86 adds packed words, including carry from lower bytes.
      out=v+select(other,vec3i(a.x),inst.op==9u);
      var carry=vec3i(0);
      for(var j=i&~3u;j<i;j++){
        carry=(loadRGB(j)+select(readPixel(inst.other+j),vec3i(a.x),inst.op==9u)+carry)>>vec3u(8);
      }
      out+=carry;
    }
    case 11u:{out=loadRGB(index(id.xy-vec2u(a.xy)*8u));}
    case 12u:{out=min(vec3i(255),(v*a.x)>>vec3u(8));}
    case 13u:{out=(v*a.x)>>vec3u(8);}
    case 14u:{out=(v*other)>>vec3u(8);}
    case 16u:{out=(v*(256-a.x)+other*a.x)>>vec3u(8);}
    case 17u:{
      let alpha=readPixel(inst.alpha+i)[a.x];
      out=(v*(256-alpha)+other*alpha)>>vec3u(8);
    }
    case 18u:{
      let dx=loadRGB(index(id.xy+vec2u(1,0)))[a.x]-v[a.x];
      let dy=loadRGB(index(id.xy+vec2u(0,1)))[a.x]-v[a.x];
      let light=dot(vec2f(f32(dx),f32(dy)),bitcast<vec2f>(a.yz));
      out=vec3i(clamp(i32(round(light))>>8u,0,255));
    }
    case 19u:{out=min(vec3i(255),v+vec3i(other[a.x]));}
    case 20u:{
      let phase=vec4f(a)*.0245436926;
      let e=vec2f(b.xy)*.0245436926;
      let u=f32(id.x)*.125+1.;
      let y=f32(id.y)*.125;
      let strength=f32(b.z)*sin(sin((y+1.)*phase.z)*3.14159265+(y+1.)*phase.w+y*e.x);
      out=vec3i(i32(round(strength*sin(sin((y+1.)*e.x+u*phase.x)*3.14159265+u*(phase.y+e.y)+(y+1.)*phase.z))));
    }
    case 21u:{out=loadRGB(index(vec2u(unpackUV(other))>>vec2u(1)));}
    case 24u:{out=255-v;}
    case 25u:{out=v;}
    case 26u:{out=vec3i(v[a.x]);}
    case 27u:{
      out=vec3i(v.xy+vec2i(id.xy/8u),i32((id.x&7u)*2u+(id.y&7u)*32u));
    }
    case 28u:{
      let p=vec2f(vec2i((id.xy+1024u)&vec2u(2047))-1024)*.125;
      out=v+max(0,i32(round((length(p)-f32(a.x))*(-255./f32(a.x)))));
    }
    case 36u:{
      let m=mat3x3f(vec3f(a.xyz),vec3f(b.xyz),vec3f(inst.c.xyz));
      out=clamp(vec3i(vec3f(v)*m)>>vec3u(7),vec3i(0),vec3i(255));
    }
    case 38u:{
      let p=vec2f((unpackUV(v)<<vec2u(20))>>vec2u(20))/16.;
      let angle=select(atan2(p.y,p.x),0.,all(p==vec2f(0)));
      out=coords(vec2i(round(vec2f(angle*651.8986469,length(p)*16.))));
    }
    case 39u:{
      let uv=unpackUV(v);
      let angle=f32((uv.x<<20u)>>20u)*.00153398079;
      out=coords(vec2i(round(vec2f(cos(angle),sin(angle))*f32(uv.y))));
    }
    case 41u:{
      var uv=unpackUV(v);
      if(a.x==0x4b904){
        uv.x+=i32(round(f32(max(0,1024-uv.y))*bitcast<f32>(a.y)));
      }else if(a.x==0x4bc24){
        let d=min(0,uv.y-1536);
        uv.x+=i32(round(f32((d*d*d)>>9u)/2048.));
      }else{
        let wave=abs(sin(f32(uv.x)*.00613592315));
        let ray=select(1024./(wave+.5),2048./(wave+1.),a.x==0x4b725);
        let value=i32(round(4.*(ray-f32(uv.y))));
        uv=vec2i(select(clamp(value,0,4095),0,value==4095),0);
      }
      out=coords(uv);
    }
    case 44u:{
      for(var k=0u;k<3u;k++){
        let lo=255-i32(atomicLoad(&limits[k]));
        let hi=i32(atomicLoad(&limits[k+3u]));
        out[k]=((v[k]-lo)*(65536/max(1,hi-lo)))>>8u;
      }
    }
    default:{}
  }
  store(i,out);
}

@compute @workgroup_size(8,8)
fn blur(@builtin(global_invocation_id) id:vec3u) {
  let width=inst.a.x;
  let step=select(vec2i(1,0),vec2i(0,1),inst.a.y!=0);
  var sum=vec3i(0);
  for(var k=-width/2;k<width/2;k++){
    let j=index(vec2u(vec2i(id.xy)+step*k));
    if(inst.a.y==0){sum+=loadRGB(j);}
    else {
      let rg=work[inst.src+j];
      sum+=vec3i(vec3u(rg&65535u,rg>>16u,work[inst.src+j+4194304u]));
    }
  }
  let i=index(id.xy);
  if(inst.a.y==0){// Even a 64-wide horizontal sum fits in 16 bits per channel.
    work[inst.dst+i]=u32(sum.x)|(u32(sum.y)<<16u);
    work[inst.dst+i+4194304u]=u32(sum.z);}
  else{store(i,sum/(width*width));}
}

@compute @workgroup_size(64)
fn range(@builtin(global_invocation_id) id:vec3u) {
  var lo=vec3i(255);
  var hi=vec3i(0);
  for(var j=0u;j<2048u;j+=64u){
    let v=loadRGB((id.x/64u)*2048u+(id.x%64u)+j);
    lo=min(lo,v);
    hi=max(hi,v);
  }
  for(var k=0u;k<3u;k++){
    atomicMax(&limits[k],u32(255-lo[k]));
    atomicMax(&limits[k+3u],u32(hi[k]));
  }
}

// Advance the midpoint generator by an arbitrary number of draws, so
// a work item never has to wait on the previous row's random state.
fn advance(state:vec3u,steps:u32)->vec3u {
  var s=state;
  var count=steps;
  var a=1664525u;
  var b=1013904223u;
  while(count!=0u){
    if((count&1u)!=0u){s=s*a+b;}
    b*=a+1u;
    a*=a;
    count>>=1u;
  }
  return s;
}
@compute @workgroup_size(8,8)
fn lattice(@builtin(global_invocation_id) id:vec3u) {
  if(inst.op==10u||inst.op==34u){store(index(id.xy),plane(id.x/8u+id.y/8u*256u));return;}
  let i=index(id.xy*8u);
  store(i,plane(id.x+id.y*256u));
}
@compute @workgroup_size(8,8)
fn subdivide(@builtin(global_invocation_id) id:vec3u) {
  let step=u32(inst.a.x);
  let p=id.xy*2u*step;
  let x=vec2u(step,0);
  let y=vec2u(0,step);
  if(inst.a.y==0){
    let k=id.x+id.y*(1024u/step);
    let s=advance(vec3u(inst.b.xyz),2u*k+1u+select(select(655360u,131072u,step==2u),0u,step==4u));
    let amplitude=f32(inst.a.z)*f32(step)/32.;
    let dx=(vec3f(s)/2147483648.-1.)*amplitude;
    let dy=(vec3f(s*1664525u+1013904223u)/2147483648.-1.)*amplitude;
    let v=loadRGB(index(p));
    let mx=vec3f(v+loadRGB(index(p+x*2u)))*.5+dx;
    let my=vec3f(v+loadRGB(index(p+y*2u)))*.5+dy;
    store(index(p+x),vec3i(clamp(floor(mx+.5),vec3f(0),vec3f(255))));
    store(index(p+y),vec3i(clamp(floor(my+.5),vec3f(0),vec3f(255))));
  } else {
    let v=loadRGB(index(p+x))+loadRGB(index(p+y))+loadRGB(index(p+x*2u+y))+loadRGB(index(p+y*2u+x));
    store(index(p+x+y),(v+2)/4);
  }
}
// Wrapped binomial filter. The two axes run in distinct dispatches.
@compute @workgroup_size(8,8)
fn denoise(@builtin(global_invocation_id) id:vec3u) {
  let d=vec2u(inst.a.xy);
  let p=id.xy;
  var sum=20*loadRGB(index(p));
  sum+=15*(loadRGB(index(p-d))+loadRGB(index(p+d)));
  sum+=6*(loadRGB(index(p-2u*d))+loadRGB(index(p+2u*d)));
  sum+=loadRGB(index(p-3u*d))+loadRGB(index(p+3u*d));
  store(index(p),(sum+32)/64);
}

fn anchor(p:vec2u)->vec3i {
  let q=p&vec2u(255);
  let n=q.x+256u*q.y;
  if(inst.a.x==0||inst.a.x>=13){return plane(n)-loadRGB(index(q*8u));}
  let original=vec3i(byteAt(n*3u),byteAt(n*3u+1u),byteAt(n*3u+2u));
  return original-loadRGB(index(q*8u));
}
// Catmull-Rom interpolation keeps the correction continuous in slope
// across lattice cells, including the wrap at the texture boundary.
fn cubic(a:vec3f,b:vec3f,c:vec3f,d:vec3f,t:f32)->vec3f {
  return b+.5*t*((c-a)+t*((2.*a-5.*b+4.*c-d)+t*(3.*(b-c)+d-a)));
}
fn rowCorrection(q:vec2u,t:f32)->vec3f {
  let dx=vec2u(1,0);
  return cubic(vec3f(anchor(q-dx)),vec3f(anchor(q)),vec3f(anchor(q+dx)),vec3f(anchor(q+2u*dx)),t);
}
fn registered(p:vec2u)->vec3u {
  let q=p/8u;
  let t=vec2f(p%8u)*.125;
  let dy=vec2u(0,1);
  var correction:vec3f;
  if(inst.a.x>=13){
    let a=mix(vec3f(anchor(q)),vec3f(anchor(q+vec2u(1,0))),t.x);
    let b=mix(vec3f(anchor(q+dy)),vec3f(anchor(q+1u)),t.x);
    correction=mix(a,b,t.y);
  }else{
    correction=cubic(rowCorrection(q-dy,t.x),rowCorrection(q,t.x),
      rowCorrection(q+dy,t.x),rowCorrection(q+2u*dy,t.x),t.y);
  }
  let rgb=vec3f(loadRGB(index(p)))+correction;
  return vec3u(clamp(floor(rgb+.5),vec3f(0),vec3f(255)));
}
@compute @workgroup_size(8,8)
fn alignMap(@builtin(global_invocation_id) id:vec3u) {
  store(index(id.xy),vec3i(registered(id.xy)));
}

fn sampleMap(p:vec2f)->vec3f {
  let q=vec2u(vec2i(floor(p)));
  let t=fract(p);
  let a=mix(vec3f(loadRGB(index(q))),vec3f(loadRGB(index(q+vec2u(1,0)))),t.x);
  let b=mix(vec3f(loadRGB(index(q+vec2u(0,1)))),vec3f(loadRGB(index(q+1u))),t.x);
  return mix(a,b,t.y);
}

// The embossed maps inherit steps along diagonals from their 256² anchors.
// Estimate the tangent across a native cell, then integrate along the ridge.
@compute @workgroup_size(8,8)
fn contour(@builtin(global_invocation_id) id:vec3u) {
  let p=id.xy;
  let x=vec2u(4,0);
  let y=vec2u(0,4);
  let a=loadRGB(index(p-x-y));
  let b=loadRGB(index(p+x-y));
  let c=loadRGB(index(p-x+y));
  let d=loadRGB(index(p+x+y));
  let gx=vec3f(b+d-a-c+2*(loadRGB(index(p+x))-loadRGB(index(p-x))));
  let gy=vec3f(c+d-a-b+2*(loadRGB(index(p+y))-loadRGB(index(p-y))));
  let xx=dot(gx,gx);
  let yy=dot(gy,gy);
  let xy=dot(gx,gy);
  let tangent=select(vec2f(yy,-xy),vec2f(-xy,xx),xx>yy);
  let step=tangent/max(1.,length(tangent));
  let center=vec3f(loadRGB(index(p)));
  var sum=center*5.;
  for(var k=1;k<=4;k++){
    let offset=step*f32(k)*2.;
    sum+=(sampleMap(vec2f(p)+offset)+sampleMap(vec2f(p)-offset))*f32(5-k);
  }
  let weight=smoothstep(16.,1600.,xx+yy);
  store(index(p),vec3i(round(mix(center,sum/25.,weight))));
}

fn finalRGB(p:vec2u)->vec3u {
  if(inst.op==1u){return vec3u(loadRGB(index(p)));}
  return registered(p);
}
fn pack(a:u32,b:u32,c:u32,d:u32)->u32 {return a|(b<<8u)|(c<<16u)|(d<<24u);}
@compute @workgroup_size(8,8)
fn finish(@builtin(global_invocation_id) id:vec3u) {
  let p=id.xy*vec2u(4,1);
  let i=index(p)/4u;
  let a=finalRGB(p);
  let b=finalRGB(p+vec2u(1,0));
  let c=finalRGB(p+vec2u(2,0));
  let d=finalRGB(p+vec2u(3,0));
  if(inst.a.x==0){
    packed[i]=pack(a.x,b.x,c.x,d.x);
    packed[i+1048576u]=pack(a.y,b.y,c.y,d.y);
    packed[i+2097152u]=pack(a.z,b.z,c.z,d.z);
  }else{
    packed[3u*i]=pack(a.x,a.y,a.z,b.x);
    packed[3u*i+1u]=pack(b.y,b.z,c.x,c.y);
    packed[3u*i+2u]=pack(c.z,d.x,d.y,d.z);
  }
}
