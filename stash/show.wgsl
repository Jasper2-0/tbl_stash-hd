@group(0) @binding(0) var<storage,read> screen:array<u32>;

struct Vertex {
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
}
@vertex fn vertex(@builtin(vertex_index) i:u32)->Vertex {
  let p=array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i];
  return Vertex(vec4f(p,0,1),p*vec2f(.5,-.5)+.5);
}
@fragment fn fragment(in:Vertex)->@location(0) vec4f {
  let size=select(vec2u(320,200),vec2u(1600,1200),arrayLength(&screen)>64000u);
  let pixel=min(vec2u(in.uv*vec2f(size)),size-1u);
  let packed=screen[pixel.y*size.x+pixel.x];
  return vec4f(vec3f(vec3u((packed>>8u)&248u,(packed>>3u)&252u,(packed<<3u)&248u))/255.,1.);
}
