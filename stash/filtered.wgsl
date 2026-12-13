// Wrapped RGB24 and planar reflection sampling for the HD shaders.
fn byteAt(i:u32)->f32 {
  return f32((maps[i>>2u]>>((i&3u)*8u))&255u);
}
fn texel(p:vec2i,base:u32,stride:u32)->vec3f {
  let size=select(2048u,256u,base==1521152u);
  let xy=vec2u(p)&vec2u(size-1u);
  let compact=base-select(0u,79360u,base>=538112u)-select(0u,196608u,base>=1717760u);
  let start=select(compact*64u,31u*4194304u,base==1521152u);
  let i=start+(xy.x+xy.y*size)*stride;
  if(stride==1u){return vec3f(byteAt(i));}
  return vec3f(byteAt(i),byteAt(i+1u),byteAt(i+2u));
}
fn filtered(uv:vec2f,base:u32,stride:u32)->vec3f {
  let p=select(uv*8.,uv,base==1521152u);
  let i=vec2i(floor(p));
  let f=fract(p);
  return mix(mix(texel(i,base,stride),texel(i+vec2i(1,0),base,stride),f.x),
             mix(texel(i+vec2i(0,1),base,stride),texel(i+1,base,stride),f.x),f.y);
}
