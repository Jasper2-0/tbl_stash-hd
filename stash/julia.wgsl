// The 53c99 field crosses 128 at |q4|² = (128 / scale)^8.
// Work in quaternion coordinates throughout the ray traversal.
struct Slice {
  right:vec4f, up:vec4f, forward:vec4f,
  constant:vec4f, // q² + c
  params:vec4f, // slice w, squared escape radius, units/world unit, focal
}
@group(0) @binding(0) var<uniform> slice:Slice;
@group(0) @binding(1) var<storage,read> maps:array<u32>;
@group(0) @binding(2) var<storage,read_write> screen:array<u32>;
@group(0) @binding(3) var<uniform> lighting:vec4i;

fn field(p:vec3f)->vec2f {
  var q=vec4f(p,slice.params.x);
  var derivative=1.;
  for(var i=0;i<4;i++) {
    derivative*=4.*dot(q,q);
    q=vec4f(q.x*q.x-dot(q.yzw,q.yzw),2.*q.x*q.yzw)+slice.constant;
  }
  return vec2f(dot(q,q)-slice.params.y,derivative);
}
@compute @workgroup_size(8,8)
fn julia(@builtin(global_invocation_id) id:vec3u) {
  let r=slice.right;
  let u=slice.up;
  let f=slice.forward;
  let focal=slice.params.w;
  let eye=-(r.xyz*r.w+u.xyz*u.w+f.xyz*(f.w+focal))*slice.params.z;
  let xy=(vec2f(id.xy)+.5)/vec2f(5,6)-vec2f(160,100);
  let dir=normalize(r.xyz*xy.x-u.xyz*xy.y+f.xyz*focal);
  // Outside this sphere |q²+c| grows beyond the escape threshold.
  let center=-dot(eye,dir);
  let disc=center*center-dot(eye,eye)+1.8*1.8-slice.params.x*slice.params.x;
  if(disc<=0.){return;}
  let limit=center+sqrt(disc);
  var t=max(0.,center-sqrt(disc));
  var before=t;
  for(var i=0;i<192 && t<limit;i++) {
    let v=field(eye+dir*t);
    if(v.x<=0.) {
      for(var j=0;j<7;j++) {
        let middle=(before+t)*.5;
        if(field(eye+dir*middle).x>0.){before=middle;}else{t=middle;}
      }
      let p=eye+dir*t;
      let e=vec2f(.0004,0);
      let normal=normalize(vec3f(
        field(p-e.xyy).x-field(p+e.xyy).x,
        field(p-e.yxy).x-field(p+e.yxy).x,
        field(p-e.yyx).x-field(p+e.yyx).x));
      let env=128.*(1.+vec2f(dot(r.xyz,normal),dot(u.xyz,normal)));
      let rgb=vec3u(clamp(filtered(normal.xy*128.,1127936u,3u)+filtered(env,0u,1u)+f32(lighting.y),vec3f(0),vec3f(255)));
      screen[id.x+1600u*id.y]=((rgb.x>>3u)<<11u)|((rgb.y>>2u)<<5u)|(rgb.z>>3u);
      return;
    }
    before=t;
    let norm2=v.x+slice.params.y;
    t+=clamp(.19*log(norm2/slice.params.y)*sqrt(norm2/max(v.y,1e-12)),.00045,.09);
  }
}
