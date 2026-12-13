struct Vertex { @builtin(position) position:vec4f, @location(0) uv:vec2f }
@vertex fn vertex(@builtin(vertex_index) i:u32,@location(0) center:vec2f)->Vertex {
  let uv=vec2f(f32(i&1u),f32(i>>1u));
  let p=center+uv*vec2f(12,11);
  return Vertex(vec4f(p*vec2f(2./320.,-2./200.)+vec2f(-1,1),0,1),uv);
}
@group(0) @binding(0) var sprite:texture_2d<f32>;
@group(0) @binding(1) var linear:sampler;
@fragment fn fragment(in:Vertex)->@location(0) vec4f {
  return textureSample(sprite,linear,in.uv);
}

@group(0) @binding(2) var field:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> history:array<f32>;
@group(0) @binding(4) var<storage,read_write> screen:array<u32>;
@group(0) @binding(5) var<uniform> decay:f32;
@compute @workgroup_size(8,8)
fn composite(@builtin(global_invocation_id) id:vec3u) {
  let n=id.y*1600u+id.x;
  let intensity=textureLoad(field,vec2i(id.xy),0).r;
  let glow=mix(intensity,history[n],decay);
  history[n]=glow;
  if(glow<.015625){return;}
  let c=screen[n];
  let rgb=vec3u(c>>11u,(c>>5u)&63u,c&31u);
  let result=min(vec3u(31,63,31),rgb+vec3u(round(glow*vec3f(31,62,31))));
  screen[n]=(result.x<<11u)|(result.y<<5u)|result.z;
}
