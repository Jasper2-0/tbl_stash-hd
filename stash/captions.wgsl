struct Caption {
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
  @location(1) @interpolate(flat) layer:u32,
  @location(2) gain:f32,
}
@vertex fn vertex(@builtin(vertex_index) i:u32,@location(0) rect:vec4f,@location(1) style:vec4f)->Caption {
  let corner=vec2f(f32(i&1u),f32(i>>1u));
  let p=rect.xy+(corner-.5)*rect.zw;
  return Caption(vec4f(p*vec2f(2./320.,-2./200.)+vec2f(-1,1),0,1),
    corner*vec2f(style.x,1),u32(style.y),style.z);
}
@group(0) @binding(0) var labels:texture_2d_array<f32>;
@group(0) @binding(1) var linear:sampler;
@fragment fn fragment(c:Caption)->@location(0) vec4f {
  let amount=textureSample(labels,linear,c.uv,i32(c.layer)).r;
  return vec4f(c.gain*amount);
}
@group(0) @binding(2) var mask:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> screen:array<u32>;
@compute @workgroup_size(8,8)
fn composite(@builtin(global_invocation_id) id:vec3u) {
  let n=id.y*1600u+id.x;
  let amount=textureLoad(mask,vec2i(id.xy),0).r;
  if(amount<.0079){return;}
  let c=screen[n];
  let rgb=vec3u(c>>11u,(c>>5u)&63u,c&31u);
  let result=min(vec3u(31,63,31),rgb+vec3u(round(amount*vec3f(31,62,31))));
  screen[n]=(result.x<<11u)|(result.y<<5u)|result.z;
}
