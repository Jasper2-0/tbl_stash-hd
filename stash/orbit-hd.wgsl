@group(0) @binding(2) var field:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> history:array<f32>;
@group(0) @binding(4) var<storage,read_write> screen:array<u32>;
@group(0) @binding(5) var<uniform> timing:vec2f;
@group(0) @binding(6) var<storage,read> maps:array<u32>;
@compute @workgroup_size(8,8)
fn composite(@builtin(global_invocation_id) id:vec3u) {
  let n=id.y*1600u+id.x;
  let tick=timing.y;
  let p=(vec2f(id.xy)+.5)/vec2f(5,6);
  let scale=(70000.+35000.*sin(tick*.00032))/65536.;
  let t=tick*.000383495197;
  let d=scale*vec2f(cos(t),sin(t));
  let uv=128.+p.x*d+p.y*vec2f(-d.y,d.x)+vec2f(-160.*d.x+100.*d.y,-160.*d.x-100.*d.y);
  let now=textureLoad(field,vec2i(id.xy),0).r;
  let glow=min(1.,now+timing.x*history[n]);
  history[n]=glow;
  let light=-162.+40.*sin(tick*.0011)+248.*glow;
  let rgb=vec3u(clamp(filtered(uv,931328u,3u)+light,vec3f(0),vec3f(255)));
  screen[n]=((rgb.x>>3u)<<11u)|((rgb.y>>2u)<<5u)|(rgb.z>>3u);
}
