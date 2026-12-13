@group(0) @binding(0) var<storage,read> rgb:array<u32>;
@group(0) @binding(1) var<storage,read> trail:array<u32>;
@group(0) @binding(2) var<uniform> settings:vec4i;
@group(0) @binding(3) var<storage,read_write> pixels:array<u32>;
fn channel(n:u32)->i32 {
  return i32((rgb[n>>2u]>>((n&3u)*8u))&255u);
}
fn swap(v:vec2i)->vec2u {
  let bits=vec2u(v);
  return (bits<<vec2u(16))|(bits>>vec2u(16));
}
// 50f42 packs the fractional halves above the integer halves. Each
// addition carries out of the rotated word into an 8-bit texel index.
@compute @workgroup_size(32)
fn orbit(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=200u){return;}
  let step=swap(settings.xy);
  var phase=swap(vec2i(-160*settings.x+100*settings.y,-160*settings.x-100*settings.y)+i32(id.x)*vec2i(-settings.y,settings.x));
  phase=(phase&vec2u(0xffffff00u))|((phase+vec2u(128))&vec2u(255));
  var uv=phase&vec2u(255);
  for(var x=0u;x<320u;x++) {
    let n=320u*id.x+x;
    let offset=(uv.x+256u*uv.y)*3u;
    let glow=i32((trail[n>>2u]>>((n&3u)*8u))&255u);
    let col=vec3i(channel(offset),channel(offset+1u),channel(offset+2u));
    let c=vec3u(clamp(col+vec3i(settings.z+glow*8),vec3i(0),vec3i(255)));
    pixels[n]=((c.r>>3u)<<11u)|((c.g>>2u)<<5u)|(c.b>>3u);
    let next=phase+step;
    uv=(uv+step+select(vec2u(0),vec2u(1),next<phase))&vec2u(255);
    phase=next;
  }
}
