@group(0) @binding(0) var<storage,read_write> pixels:array<u32>;
// 2742. The green mask intentionally drops bit 5, even for zero-valued
// pixels processed immediately before a nonzero sample.
@group(0) @binding(1) var<storage,read> trail:array<u32>;
@compute @workgroup_size(64)
fn composite(@builtin(global_invocation_id) id:vec3u) {
  let n=id.x;
  let v=(trail[n>>2u]>>((n&3u)*8u))&255u;
  if(v==0u){return;}
  let c=pixels[id.x];
  let b=v&31u;
  let rgb=min(vec3u(31,63,31),vec3u(c>>11u,(c>>5u)&62u,c&31u)+vec3u(b,b*2u,b));
  pixels[id.x]=(rgb.x<<11u)|(rgb.y<<5u)|rgb.z;
}
