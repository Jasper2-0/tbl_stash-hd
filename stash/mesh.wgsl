override sx:i32=1;
override sy:i32=1;
// Fixed-point span rasterizer for material 3. Each half triangle has
// one long edge carrying UVs and a short edge carrying only x.
struct Segment {
  first:i32, end:i32, origin:i32, colorBase:u32,
  x:vec2i, dx:vec2i,
  uv:vec4i, dy:vec4i, stepBack:vec4i,
}
struct Settings { count:u32, light:i32, invert:i32, gain:i32 }
@group(0) @binding(0) var<storage,read> segments:array<Segment>;
@group(0) @binding(1) var<storage,read_write> owner:array<atomic<u32>>;
@group(0) @binding(2) var<storage,read> maps:array<u32>;
@group(0) @binding(3) var<storage,read_write> pixels:array<u32>;
@group(0) @binding(4) var<uniform> settings:Settings;

// Use submission order as the tie-breaker, including overlapping edges.
@compute @workgroup_size(32)
fn coverage(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=settings.count){return;}
  let s=segments[id.x];
  for(var y=max(0,s.first); y<min(200*sy,s.end); y++) {
    let edge=(s.x+s.dx*(y-s.origin))>>vec2u(16);
    let end=min(320*sx,max(edge.x,edge.y));
    for(var x=max(0,min(edge.x,edge.y));x<end;x++) {
      if(sx==1 && s.colorBase==0u && (y<s.first+sy || y>=s.first+3*sy) &&
         (x<edge.x+sx || x>=edge.y-sx)) {continue;}
      if(sx>1 && s.colorBase==0u) {
        let local=(vec2f(f32(x-edge.x),f32(y-s.first))+.5)/vec2f(f32(sx),f32(sy))-2.;
        if(dot(local,local)>4.){continue;}
      }
      atomicMax(&owner[y*320*sx+x],id.x+1u);
    }
  }
}

fn sampleByte(n:u32)->i32 {
  return i32((maps[n>>2u]>>((n&3u)*8u))&255u);
}
fn indexOf(uv:vec2i)->u32 {
  return ((u32(uv.x)>>16u)&255u)|((u32(uv.y)>>8u)&65280u);
}
fn shade(channel:i32,reflection:i32)->u32 {
  let c=clamp((((channel+reflection)*settings.gain)>>8u)+settings.light,0,255);
  return u32(((255-c)*settings.invert+(256-settings.invert)*c)>>8u);
}
@compute @workgroup_size(64)
fn resolve(@builtin(global_invocation_id) id:vec3u) {
  let n=id.x;
  let face=atomicLoad(&owner[n]);
  if(face==0u){return;}
  let s=segments[face-1u];
  let y=i32(n/u32(320*sx))-s.origin;
  if(s.colorBase==0u) {
    let col=i32(n%u32(320*sx))-(s.x.x>>16u);
    if(sx>1) {
      let local=(vec2f(f32(col),f32(y))+.5)/vec2f(f32(sx),f32(sy))-2.;
      let c=vec3u(mix(vec3f(6,42,30),vec3f(23,55,31),1.-smoothstep(.55,1.65,length(local))));
      pixels[n]=(c.x<<11u)|(c.y<<5u)|c.z;
      return;
    }
    pixels[n]=select(0x355eu,0xbeffu,y>=sy && y<3*sy && col>=sx && col<3*sx);
    return;
  }
  let x=s.x.x+s.dx.x*y;
  var uv=s.uv+s.dy*y+s.stepBack*((x>>16u)-i32(n%u32(320*sx)));
  if(sx>1) {
    let coords=(vec4f(uv)+vec4f(s.stepBack)*(f32(x&65535)/65536.))/65536.;
    let color=filtered(coords.xy,s.colorBase,3u)+filtered(coords.zw,0u,1u);
    let rgb=vec3u(clamp(color*(f32(settings.gain)/256.)+f32(settings.light),vec3f(0),vec3f(255)));
    pixels[n]=((rgb.r>>3u)<<11u)|((rgb.g>>2u)<<5u)|(rgb.b>>3u);
    return;
  }
  // Only diffuse UVs receive the original eighth-pixel adjustment.
  let correction=(s.stepBack.xy>>vec2u(3))*((x>>13u)&7);
  let base=s.colorBase+3u*indexOf(uv.xy+correction);
  let env=sampleByte(indexOf(uv.zw));
  let r=shade(sampleByte(base),env);
  let g=shade(sampleByte(base+1u),env);
  let b=shade(sampleByte(base+2u),env);
  pixels[n]=((r>>3u)<<11u)|((g>>2u)<<5u)|(b>>3u);
}

// 51828 copies the first 155 rows of slot 14 with a zero color key.
@compute @workgroup_size(64)
fn title(@builtin(global_invocation_id) id:vec3u) {
  let row=id.x/u32(256*sx);
  let col=id.x%u32(256*sx);
  let n=row/u32(sy)*256u+col/u32(sx);
  let pair=maps[select(114688u,1835008u,sx>1)+(n>>1u)];
  let color=(pair>>((n&1u)*16u))&65535u;
  if(color!=0u) {
    pixels[(row+u32(20*sy))*u32(320*sx)+col+u32(20*sx)]=color;
  }
}

