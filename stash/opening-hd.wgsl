struct Overlay {
  start:vec2f, dx:vec2f, dy:vec2f, enabled:f32, count:f32,
  sprites:array<vec4f,10>,
}
@group(0) @binding(0) var<uniform> steps:vec4i;
@group(0) @binding(1) var<uniform> overlay:Overlay;
@group(0) @binding(2) var<uniform> exposure:vec2u;
@group(0) @binding(3) var<storage,read> maps:array<u32>;
@group(0) @binding(4) var<storage,read> water:array<u32>;
@group(0) @binding(5) var<storage,read_write> screen:array<u32>;

// Keep the 50 Hz ripple equation and sample its continuous gradient.
// The source slips by 64 samples at each displayed row in the VGA effect.
fn heightAt(p:vec2i)->f32 {
  let i=u32(p.x+256*p.y)&65535u;
  return f32(water[i]);
}
fn wave(p:vec2f)->f32 {
  let v=vec2i(floor(p));
  let f=fract(p);
  return mix(mix(heightAt(v),heightAt(v+vec2i(1,0)),f.x),
             mix(heightAt(v+vec2i(0,1)),heightAt(v+1),f.x),f.y);
}
fn layer(p:vec2f,d:vec2f,base:u32,light:f32)->vec3f {
  let uv=128.+vec2f((p.x-160.)*d.x-(p.y-100.)*d.y,(p.x-100.)*d.y+(p.y-160.)*d.x);
  return min(vec3f(255.),(filtered(uv,base,3u)*.3125+light)*f32(exposure.x)/256.);
}
@compute @workgroup_size(8,8)
fn paintHD(@builtin(global_invocation_id) id:vec3u) {
  let uv=(vec2f(id.xy)+.5)/vec2f(5,6);
  let p=uv-vec2f(.5,3.5);
  var rgb=vec3f(0);
  if(uv.y>=3. && uv.y<198.) {
    let light=(wave(p+vec2f(63,1))+wave(p+vec2f(64,1))+wave(p+vec2f(127,2))+wave(p+vec2f(128,2)))*.125;
    let d=vec4f(steps)/65536.;
    rgb=mix(layer(p,d.xy,262144u,light),layer(p,d.zw,65536u,light),f32(exposure.y)/256.);
  }
  let local=uv-vec2f(32,2);
  if(overlay.enabled>0. && all(local>=vec2f(0)) && all(local<vec2f(256,160))) {
    let q=(overlay.start+local.x*overlay.dx+local.y*overlay.dy)/256.;
    if(all(q>=vec2f(0)) && all(q<vec2f(256))) {
      let logo=filtered(q,1979904u,3u);
      rgb=mix(rgb,logo,smoothstep(1.,6.,max(max(logo.r,logo.g),logo.b)));
    }
  }
  for(var i=0;i<i32(overlay.count);i++) {
    let s=overlay.sprites[i];
    let q=((uv-s.xy)/s.z-.5)*vec2f(1,1.2)+.5;
    if(all(q>=vec2f(0)) && all(q<vec2f(1))) {
      rgb+=filtered(q*256.,1914368u,1u);
    }
  }
  let c=vec3u(clamp(rgb,vec3f(0),vec3f(255)));
  screen[id.y*1600u+id.x]=((c.r>>3u)<<11u)|((c.g>>2u)<<5u)|(c.b>>3u);
}
