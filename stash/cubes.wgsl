// HD cameras use one focal scale for both axes at 1600 × 1200.
struct Scene {
  right:vec4f, up:vec4f, forward:vec4f,
  lens:vec4f, // focal, blend, field type, light
  ranges:vec4f, shine:vec4f, constant:vec4f,
}
@group(0) @binding(0) var<uniform> scene:Scene;
@group(0) @binding(1) var<storage,read_write> samples:array<f32>;
@group(0) @binding(2) var<storage,read_write> outputTriangles:array<u32>;
@group(0) @binding(3) var<storage,read_write> count:atomic<u32>;
@group(0) @binding(4) var<storage,read> maps:array<u32>;
@group(0) @binding(5) var<storage,read> field:array<f32>;
@group(0) @binding(6) var<storage,read> triangles:array<u32>;
@group(0) @binding(7) var<storage,read> cases:array<u32>;

// BEGIN ADAPTIVE
@group(0) @binding(8) var<storage,read_write> tiles:array<f32>;
fn tile(p:vec3u)->u32 {return p.x+34u*(p.y+34u*p.z);}
// Each 4³ group owns samples [0,3] and cells spanning [0,4]. An edge
// crossing can use a gradient sample one lattice step beyond an endpoint.
// Relative to the tile center (2,2,2), cover the samples plus two steps.
@compute @workgroup_size(4,4,4)
fn classify(@builtin(global_invocation_id) id:vec3u){
  if(any(id>=vec3u(34))){return;}
  var q=vec4f(world(id*4u+2u)*scene.ranges.z,scene.ranges.x);
  var radius=4.91*8.*scene.ranges.z;
  // |(q+h)²-q²| <= |h|(2|q|+|h|), also for noncommuting quaternions.
  // Never infer emptiness from corner signs alone.
  for(var i=0;i<4;i++){
    radius=radius*(2.*length(q)+radius)+.00002;
    q=vec4f(q.x*q.x-dot(q.yzw,q.yzw),2.*q.x*q.yzw)+scene.constant;
  }
  let delta=pow(127.5/scene.ranges.y,4.)-length(q);
  tiles[tile(id)]=select(0.,sign(delta),abs(delta)>radius);
}
// END ADAPTIVE
fn positive(x:f32)->f32 {
  let t=max(24.-abs(x),0.);
  return max(0.,x)+t*t/96.;
}
fn rod(p:vec3f,axis:vec3f,lo:f32,hi:f32)->f32 {
  let q=p-axis*clamp(dot(axis,p),lo,hi);
  return dot(q,q);
}
fn index(p:vec3u)->u32 {return p.x+136u*(p.y+136u*p.z);}
fn world(p:vec3u)->vec3f {
  if(scene.lens.z==2.){
    return (vec3f(p)-68.)*8.+vec3f(scene.shine.xy,scene.ranges.w);
  }
  return (vec3f(p)-68.)*16.;}
@compute @workgroup_size(4,4,4)
fn sampleField(@builtin(global_invocation_id) id:vec3u) {
  let p=world(id);
  if(scene.lens.z==2.){
    // BEGIN ADAPTIVE
    if(scene.lens.y>0.){
      let side=tiles[tile(id/4u)];
      if(side!=0.){samples[index(id)]=side;return;}
    }
    // END ADAPTIVE
    var q=vec4f(p*scene.ranges.z,scene.ranges.x);
    for(var i=0;i<4;i++){
      q=vec4f(q.x*q.x-dot(q.yzw,q.yzw),2.*q.x*q.yzw)+scene.constant;
    }
    // Continuous midpoint of the byte bins used by the original gradient.
    samples[index(id)]=127.5-sqrt(sqrt(sqrt(dot(q,q))))*scene.ranges.y;
    return;
  }
  let v=mix(density(p,u32(scene.ranges.x)),density(p,u32(scene.ranges.z)),scene.lens.y)-128.*256./255.;
  samples[index(id)]=v;
}
fn corner(i:u32)->vec3u {return (vec3u(i)>>vec3u(0,1,2))&vec3u(1);}
@compute @workgroup_size(4,4,4)
fn emitTriangles(@builtin(global_invocation_id) id:vec3u) {
  // BEGIN ADAPTIVE
  if(scene.lens.z==2. && scene.lens.y>0. && tiles[tile(id/4u+1u)]!=0.){return;}
  // END ADAPTIVE
  var mask=0u;
  for(var i=0u;i<8u;i++){
    if(field[index(id+4u+corner(i))]>=0.){mask|=1u<<i;}
  }
  if(mask==0u||mask==255u){return;}
  let n=cases[mask*32u];
  let first=atomicAdd(&count,n*3u)/3u;
  let key=id.x|(id.y<<7u)|(id.z<<14u)|(mask<<21u);
  for(var j=0u;j<n;j++){outputTriangles[first+j]=key|(j<<29u);}
}
fn gradient(p:vec3u)->vec3f {
  let i=index(p);
  return vec3f(field[i+1u]-field[i-1u],field[i+136u]-field[i-136u],field[i+18496u]-field[i-18496u]);
}
struct Vertex {
  @builtin(position) clip:vec4f,
  @location(0) normal:vec3f,
}
@vertex fn vertex(@builtin(vertex_index) i:u32)->Vertex {
  // BEGIN JULIA SDF
  if(scene.lens.z==1.){
    let xy=vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.;
    return Vertex(vec4f(xy,0.,1.),vec3f(0));
  }
  // END JULIA SDF
  let key=triangles[i/3u];
  let cell=(vec3u(key)>>vec3u(0,7,14))&vec3u(127);
  let edge=cases[((key>>21u)&255u)*32u+1u+(key>>29u)*3u+i%3u];
  let a=cell+4u+corner(edge);
  let b=a+corner(1u<<(edge>>3u));
  let x=field[index(a)];
  let y=field[index(b)];
  let t=x/(x-y);
  let p=mix(world(a),world(b),t);
  var normal=mix(gradient(a),gradient(b),t);
  if(scene.lens.z==2.){normal=normalize(normal);}
  let w=vec4f(p,1.);
  let f=scene.lens.x;
  let z=dot(scene.forward,w)+f;
  return Vertex(vec4f(dot(scene.right,w)*f/160./*stereo*/+scene.shine.w*max(z-4.*f,-2.*z)/160./*mono*/,dot(scene.up,w)*f/120.,z-16.5,z),normal);
}
// BEGIN JULIA SDF
fn evaluate(p:vec3f)->vec2f {
  var q=vec4f(p,scene.ranges.x);
  var derivative=1.;
  for(var i=0;i<4;i++) {
    derivative*=4.*dot(q,q);
    q=vec4f(q.x*q.x-dot(q.yzw,q.yzw),2.*q.x*q.yzw)+scene.constant;
  }
  return vec2f(dot(q,q)-scene.ranges.y,derivative);
}
fn trace(pixel:vec2f)->vec3f {
  let r=scene.right;
  let u=scene.up;
  let f=scene.forward;
  let focal=scene.lens.x;
  let eye=-(r.xyz*(r.w/*stereo*/-4.*scene.shine.w/*mono*/)+u.xyz*u.w+f.xyz*(f.w+focal))*scene.ranges.z;
  let xy=pixel/5.-vec2f(160./*stereo*/+scene.shine.w/*mono*/,120);
  let dir=normalize(r.xyz*xy.x-u.xyz*xy.y+f.xyz*focal);
  // Outside this sphere |q²+c| grows beyond the escape threshold.
  let center=-dot(eye,dir);
  let disc=center*center-dot(eye,eye)+1.8*1.8-scene.ranges.x*scene.ranges.x;
  if(disc<=0.){discard;return vec3f(0);}
  let limit=center+sqrt(disc);
  var t=max(0.,center-sqrt(disc));
  var before=t;
  while(t<limit) {
    let v=evaluate(eye+dir*t);
    if(v.x<=0.) {
      for(var j=0;j<7;j++) {
        let middle=(before+t)*.5;
        if(evaluate(eye+dir*middle).x>0.){before=middle;}else{t=middle;}
      }
      let p=eye+dir*t;
      let e=vec2f(.0004,0);
      return normalize(vec3f(
        evaluate(p-e.xyy).x-evaluate(p+e.xyy).x,
        evaluate(p-e.yxy).x-evaluate(p+e.yxy).x,
        evaluate(p-e.yyx).x-evaluate(p+e.yyx).x));
    }
    before=t;
    let norm2=v.x+scene.ranges.y;
    // The minimum step guarantees progress. Only discard once the ray
    // has crossed the entire bounding sphere, including grazing rays.
    t+=clamp(.13*log(norm2/scene.ranges.y)*sqrt(norm2/max(v.y,1e-12)),.000002,.09);
  }
  discard;return vec3f(0);
}
// END JULIA SDF
@fragment fn shade(in:Vertex)->@location(0) vec4f {
  var normal=normalize(in.normal);
  // BEGIN JULIA SDF
  if(scene.lens.z==1.){
    normal=trace(in.clip.xy);
  }
  // END JULIA SDF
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
  return vec4f(rgb/255.,1.);
}
