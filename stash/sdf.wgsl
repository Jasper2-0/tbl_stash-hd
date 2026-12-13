struct Scene {
  right:vec4f, up:vec4f, forward:vec4f,
  lens:vec4f, ranges:vec4f, shine:vec4f,
}
@group(0) @binding(4) var<storage,read_write> starts:array<f32>;
struct Shape { center:vec4f, scale:vec4f, kind:vec4f }
@group(0) @binding(0) var<uniform> scene:Scene;
@group(0) @binding(1) var<storage,read> shapes:array<Shape>;
@group(0) @binding(2) var<storage,read> maps:array<u32>;
@group(0) @binding(3) var<storage,read_write> screen:array<u32>;

// Keep the field falloff of 49df4. The sum of distance ramps preserves
// the soft bridges between the blobs, unlike a hard minimum of SDFs.
// Round the transition where the individual falloff terms switch on.
// This preserves the isolated zero set and keeps the derivative bounded.
fn positive(x:f32)->f32 {
  let width=24.;
  let t=max(width-abs(x),0.);
  return max(0.,x)+t*t/(4.*width);
}
fn rod(p:vec3f,axis:vec3f,lo:f32,hi:f32)->f32 {
  let q=p-axis*clamp(dot(axis,p),lo,hi);
  return dot(q,q);
}

// The normalized residual bounds the distance to the blended isosurface
// using the combined Lipschitz constant of the two active programs.
fn distanceBound(p:vec3f)->f32 {
  let s=vec4u(scene.ranges);
  let a=density(p,s.x);
  let b=density(p,s.z);
  let blend=mix(a.xy,b.xy,scene.lens.y);
  let residual=128.*256./255.-blend.x;
  let local=min(min(a.z,b.z),abs(residual)/max(1e-8,blend.y));
  return sign(residual)*max(local,abs(residual)*scene.lens.z);
}

// Normals use the unscaled field so a change of step bound never
// introduces a shading seam.
fn residual(p:vec3f)->f32 {
  let s=vec4u(scene.ranges);
  return 128.*256./255.-mix(density(p,s.x).x,density(p,s.z).x,scene.lens.y);
}

fn shade(p:vec3f,n:u32) {
  let e=vec2f(5.,0);
  let normal=normalize(vec3f(
    residual(p-e.xyy)-residual(p+e.xyy),
    residual(p-e.yxy)-residual(p+e.yxy),
    residual(p-e.yyx)-residual(p+e.yyx)));
  let uv=128.*normal.xy;
  let env=128.*(1.+vec2f(dot(scene.right.xyz,normal),dot(scene.up.xyz,normal)));
  var rgb=filtered(uv,1127936u,3u);
  if(scene.shine.z<256.) {
    let a=filtered(uv+scene.shine.xy+vec2f(16,52),0u,1u).x;
    let b=filtered(uv+scene.shine.xy+144.,0u,1u).x;
    let m=max(a,b)/256.;
    rgb=min(vec3f(255),rgb+max(0.,256.*m*m*m*m-scene.shine.z));
  }
  rgb+=filtered(env,0u,1u)+scene.lens.w;
  let c=vec3u(clamp(rgb,vec3f(0),vec3f(255)));
  screen[n]=((c.x>>3u)<<11u)|((c.y>>2u)<<5u)|(c.z>>3u);
}

// A 4x4 tile spans at most sqrt((1.5/5)^2+(1.5/6)^2)/focal
// radians from its center ray. Subtract the footprint radius before
// advancing, so even a grazing silhouette reaches the full-resolution pass.
@compute @workgroup_size(8,8)
fn skipEmptySpace(@builtin(global_invocation_id) id:vec3u) {
  if(id.y>=300u){return;}
  let r=scene.right;
  let u=scene.up;
  let f=scene.forward;
  let focal=scene.lens.x;
  let eye=-(r.xyz*r.w+u.xyz*u.w+f.xyz*(f.w+focal));
  let xy=(vec2f(id.xy)*4.+2.)/vec2f(5,6)-vec2f(160,100);
  let ray=normalize(r.xyz*xy.x-u.xyz*xy.y+f.xyz*focal);
  var t=16.5;
  for(var i=0;i<160 && t<3400.;i++) {
    let step=abs(distanceBound(eye+ray*t))-.391*t/focal;
    if(step<.5){break;}
    t+=step;
  }
  starts[id.y*400u+id.x]=t;
}

@compute @workgroup_size(8,8)
fn trace(@builtin(global_invocation_id) id:vec3u) {
  let r=scene.right;
  let u=scene.up;
  let f=scene.forward;
  let focal=scene.lens.x;
  let eye=-(r.xyz*r.w+u.xyz*u.w+f.xyz*(f.w+focal));
  let xy=(vec2f(id.xy)+.5)/vec2f(5,6)-vec2f(160,100);
  let dir=normalize(r.xyz*xy.x-u.xyz*xy.y+f.xyz*focal);
  let n=id.y*1600u+id.x;
  // The initial credit sequence runs entirely inside one ellipsoid.
  // Intersect it analytically to avoid marching the full screen.
  if(scene.shine.w==1. && scene.lens.y==0. && scene.ranges.y-scene.ranges.x==1.) {
    let shape=shapes[u32(scene.ranges.x)];
    if(shape.kind.x==1.) {
      let stretch=vec3f(1,shape.scale.y,1);
      let p=(eye-shape.center.xyz)*stretch;
      let v=dir*stretch;
      let radius=(128.*256./255.)/shape.scale.z;
      let a=dot(v,v);
      let b=dot(p,v);
      let disc=b*b-a*(dot(p,p)-radius*radius);
      if(disc>=0.){shade(eye+dir*((sqrt(disc)-b)/a),n);}
      return;
    }
  }
  let end=(sign(dir)*1024.-eye)/dir;
  let limit=min(min(end.x,end.y),end.z);
  var t=max(16.5/dot(dir,f.xyz),starts[(id.y/4u)*400u+id.x/4u]);
  if(t>=limit){return;}
  var d=distanceBound(eye+dir*t);
  for(var i=0;i<192 && t<limit;i++) {
    let before=t;
    t+=max(.25,abs(d));
    let next=distanceBound(eye+dir*t);
    if(d>0. && next<=0.) {
      // A conservative distance step cannot cross. The two samples
      // bracketing the hit are at most the 0.25 minimum step apart.
      t=mix(before,t,d/(d-next));
      shade(eye+dir*t,n);
      return;
    }
    d=next;
  }
}
