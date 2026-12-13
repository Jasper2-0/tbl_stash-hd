override sx:i32=1;
override sy:i32=1;
@group(0) @binding(0) var<storage,read> art:array<u32>;
@group(0) @binding(1) var<storage,read_write> pixels:array<u32>;
@group(0) @binding(2) var<uniform> flash:u32;

fn channel(i:u32)->u32 {
  return min(255u,flash+((art[i>>2u]>>((i&3u)*8u))&255u));
}
@compute @workgroup_size(64)
fn paint(@builtin(global_invocation_id) id:vec3u) {
  let index=id.x/u32(320*sx*sy)*320u+(id.x/u32(sx))%320u;
  let i=index*3u;
  var rgb=vec3u(65,113,80);
  if(flash<256u) {rgb=vec3u(channel(i),channel(i+1u),channel(i+2u));}
  pixels[id.x]=((rgb.x>>3u)<<11u)|((rgb.y>>2u)<<5u)|(rgb.z>>3u);
}
