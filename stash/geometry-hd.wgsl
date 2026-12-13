// HD cameras use one focal scale for both axes at 1600 × 1200.
struct Camera {
  right:vec4f, up:vec4f, forward:vec4f,
  lens:vec4f, // focal length, morph amount, elevation, tick
  material:vec4u, // address, use normal UVs, move with camera, particle program
  /*stereo*/shift:f32,/*mono*/
}
@group(0) @binding(0) var<uniform> camera:Camera;
@group(0) @binding(1) var<storage,read> maps:array<u32>;
@group(0) @binding(2) var<uniform> settings:vec4i;
@group(0) @binding(3) var<storage,read> source:array<f32>;
@group(0) @binding(4) var<storage,read> targetMesh:array<f32>;
@group(0) @binding(5) var<storage,read> seeds:array<u32>;

fn project(p:vec3f)->vec4f {
  let world=vec4f(p,1.);
  let f=camera.lens.x;
  let z=dot(camera.forward,world)+f;
  return vec4f(dot(camera.right,world)*f/160./*stereo*/+camera.shift*max(z-4.*f,-2.*z)/160./*mono*/,dot(camera.up,world)*f/120.,z-16.5,z);
}
struct Vertex {
  @builtin(position) clip:vec4f,
  @location(0) uv:vec2f,
  @location(1) normal:vec3f,
}
fn readVector(i:u32)->vec3f {
  let a=vec3f(source[i],source[i+1u],source[i+2u]);
  let b=vec3f(targetMesh[i],targetMesh[i+1u],targetMesh[i+2u]);
  return mix(a,b,camera.lens.y);
}
@vertex fn vertex(@location(0) index:u32,@location(1) uv:vec2f)->Vertex {
  var p=readVector(6u*index);
  if(camera.material.z!=0u){p.y+=camera.lens.z;}
  let n=readVector(6u*index+3u);
  return Vertex(project(p),select(uv,n.xy,camera.material.y!=0u),n);
}
@fragment fn fragment(in:Vertex)->@location(0) vec4f {
  let env=128.+vec2f(dot(camera.right.xyz,in.normal),dot(camera.up.xyz,in.normal));
  let color=filtered(in.uv,camera.material.x,3u)+filtered(env,0u,1u);
  return vec4f((color+f32(settings.y))/255.,1.);
}

struct Drop { @builtin(position) clip:vec4f, @location(0) local:vec2f }
fn seed(i:u32)->f32 {return f32(seeds[i]>>18u);}
@vertex fn particle(@builtin(vertex_index) i:u32,@builtin(instance_index) index:u32)->Drop {
  let tick=camera.lens.w;
  var p:vec3f;
  if(camera.material.w==1u) {
    let k=index*4u;
    let speed=seed(k)/16384.*100.+160.;
    let angle=seed(k+1u)*.000383495197;
    let age=(speed*tick/1048576.+floor(f32(seeds[k+3u]>>21u)*1.5)/16384.)%2.;
    let t=min(1.,age);
    let r=(seed(k+2u)/32.+320.)*t;
    let h=select(300.*sin(t*3.14159265)+20.,832.*sin(t*3.14159265)-512.,age<=.5);
    p=vec3f(cos(angle)*r,h,sin(angle)*r);
  } else {
    let k=index*5u;
    let t=((seed(k)/16384.+.5)*tick+seed(k+3u))/4096.;
    let r=seed(k+1u)/80.+256.;
    p=vec3f((sin(t)+.8*sin(4.*t))*r,sin(seed(k+2u))*100.+camera.lens.z,(cos(t)+.8*cos(4.*t))*r);
  }
  var clip=project(p);
  let uv=vec2f(f32(i&1u),f32(i>>1u));
  clip=vec4f(clip.xy+uv*vec2f(4./160.,-4./120.)*clip.w,clip.zw);
  return Drop(clip,2.*uv-1.);
}
@fragment fn sparkle(in:Drop)->@location(0) vec4f {
  let radius=length(in.local);
  if(radius>1.){discard;}
  let rgb=mix(vec3f(48,168,240),vec3f(184,220,248),1.-smoothstep(.275,.825,radius));
  return vec4f(rgb/255.,1.);
}

@group(0) @binding(6) var outputImage:texture_2d<f32>;
@group(0) @binding(7) var<storage,read_write> screen:array<u32>;
fn titleInk(p:vec2i)->vec3f {
  let q=vec2u(clamp(p,vec2i(0),vec2i(2047,1239)));
  let n=29u*4194304u+3u*(q.x+2048u*q.y);
  return vec3f(byteAt(n),byteAt(n+1u),byteAt(n+2u));
}

// Reconstruct coverage separately from the bevel. The native color key
// discards black after RGB565 quantization, including near-black texels.
fn titleCoverage(p:vec2f)->f32 {
  let center=vec2i(floor(p));
  var hits=0.;
  var weight=0.;
  for(var y=-3;y<=3;y++) {
    for(var x=-3;x<=3;x++) {
      let q=center+vec2i(x,y)*2;
      let d=vec2f(q)-p;
      let w=exp(-dot(d,d)/24.);
      hits+=select(0.,w,any(titleInk(q)>=vec3f(8,4,8)));
      weight+=w;
    }
  }
  return smoothstep(.36,.64,hits/weight);
}

@compute @workgroup_size(8,8)
fn prepareTitle(@builtin(global_invocation_id) id:vec3u) {
  if(id.y>=930u){return;}
  let q=(vec2f(id.xy)+.5)*8./vec2f(5,6);
  titlePixels[id.y*1280u+id.x]=pack4x8unorm(vec4f(titleInk(vec2i(q))/255.,titleCoverage(q)));
}

@group(0) @binding(9) var<storage,read_write> titlePixels:array<u32>;

@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) id:vec3u) {
  var color=textureLoad(outputImage,vec2i(id.xy),0).rgb*255.;
  let p=id.xy-vec2u(100,120);
  if(settings.x!=0 && all(p<vec2u(1280,930))) {
    let ink=unpack4x8unorm(titlePixels[p.y*1280u+p.x]);
    color=mix(color,ink.rgb*255.,ink.a);
  }
  let rgb=vec3u(round(color));
  screen[id.x+1600u*id.y]=((rgb.r>>3u)<<11u)|((rgb.g>>2u)<<5u)|(rgb.b>>3u);
}

// The four inward-facing spherical backdrops have negative radii in
// the geometry stream. Longitude and latitude run along -position.
@vertex fn fullscreen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  return vec4f(array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],1,1);
}
@fragment fn sphere(@builtin(position) pixel:vec4f)->@location(0) vec4f {
  let r=camera.right;
  let u=camera.up;
  let f=camera.forward;
  let focal=camera.lens.x;
  let eye=-(r.xyz*(r.w/*stereo*/-4.*camera.shift/*mono*/)+u.xyz*u.w+f.xyz*(f.w+focal));
  let p=pixel.xy/5.-vec2f(160./*stereo*/+camera.shift/*mono*/,120);
  let ray=normalize(r.xyz*p.x-u.xyz*p.y+f.xyz*focal);
  let radius=camera.lens.y;
  let b=dot(eye,ray);
  let hit=sqrt(max(0.,b*b+radius*radius-dot(eye,eye)))-b;
  let normal=-normalize(eye+ray*hit);
  let uv=vec2f(atan2(normal.z,normal.x)*40.7436654,acos(clamp(normal.y,-1.,1.))*81.4873309);
  let reflection=128.*(1.+vec2f(dot(r.xyz,normal),dot(u.xyz,normal)));
  let color=filtered(uv*vec2f(camera.material.yz),camera.material.x,3u)+filtered(reflection,0u,1u);
  return vec4f((color+f32(settings.y))/255.,1.);
}

// A surface of revolution reduces to a two-dimensional signed field.
// The returned depth participates in the same depth test as the sparks.
struct Profile { radii:vec4f, heights:vec4f, divisions:vec4f }
@group(0) @binding(8) var<uniform> profile:Profile;
struct SurfaceHit { @location(0) color:vec4f, @builtin(frag_depth) depth:f32 }
fn profileAt(r:f32)->vec3f {
  let radii=profile.radii;
  let h=profile.heights;
  let steps=profile.divisions;
  if(r<radii.x) {
    let span=radii.x-radii.w;
    let t=(r-radii.x)/span;
    return vec3f(h.x*t*t,2.*h.x*t/span,steps.x*(1.+t));
  }
  if(r<radii.y){
    return vec3f(0,0,steps.x+steps.y*(r-radii.x)/(radii.y-radii.x));
  }
  let t=(r-radii.y)/(radii.z-radii.y);
  return vec3f(h.y*t*t,2.*h.y*t/(radii.z-radii.y),steps.x+steps.y+t*steps.z);
}
// The basin is monotone in radius. A ray can increase its radius by
// at most |ray.xz| per unit. Bound the rise of each quadratic above
// its tangent and solve the resulting inequality for a safe step.
fn basinStep(pos:vec3f,ray:vec3f)->f32 {
  let r=length(pos.xz);
  let sample=profileAt(r);
  let gap=pos.y-sample.x;
  if(gap<=0.){return gap;}
  let speed=length(ray.xz);
  let a=profile.heights.y/pow(profile.radii.z-profile.radii.y,2.)*speed*speed;
  let b=sample.y*speed-ray.y;
  let disc=sqrt(b*b+4.*a*gap);
  let step=2.*gap/max(1e-8,disc+b);
  let flat=select(0.,(profile.radii.y-r)/max(speed,1e-8),r>=profile.radii.x);
  return max(step,min(flat,gap/max(-ray.y,1e-8)));
}
@fragment fn revolution(@builtin(position) pixel:vec4f)->SurfaceHit {
  let r=camera.right;
  let u=camera.up;
  let f=camera.forward;
  let focal=camera.lens.x;
  let eye=-(r.xyz*(r.w/*stereo*/-4.*camera.shift/*mono*/)+u.xyz*u.w+f.xyz*(f.w+focal));
  let p=pixel.xy/5.-vec2f(160./*stereo*/+camera.shift/*mono*/,120);
  let ray=normalize(r.xyz*p.x-u.xyz*p.y+f.xyz*focal);
  let tunnel=camera.material.w==1u;
  let axial=dot(ray,f.xyz);
  var t=16.5/axial;
  var hit=false;
  for(var i=0;i<96;i++) {
    let pos=eye+ray*t;
    var d=0.;
    if(tunnel) {
      let wall=profile.radii.x*(1.5+.5*cos(pos.y*.00102265386));
      d=(wall-length(pos.xz))*.94;
    } else {
      d=basinStep(pos,ray);
    }
    if(d<.02){hit=true;break;}
    t+=d;
    if(t>6000.){break;}
  }
  if(!hit){discard;}
  let world=eye+ray*t;
  let radial=length(world.xz);
  let v=world.xz/radial;
  let angle=atan2(v.y,v.x);
  var normal:vec3f;
  var uv:vec2f;
  if(tunnel) {
    let h=(world.y-profile.heights.x)/profile.heights.y;
    if(h<0. || h>1.){discard;}
    let slope=-profile.radii.x*.00051132693*sin(world.y*.00102265386);
    normal=normalize(vec3f(v.x,-slope,v.y));
    uv=vec2f((angle-profile.radii.y)/6.28318530718,h);
  }else{
    if(radial<profile.radii.w || radial>profile.radii.z){discard;}
    let surface=profileAt(radial);
    normal=normalize(vec3f(-v.x*surface.y,1.,-v.y*surface.y));
    if(dot(normal,ray)>0.){discard;}
    uv=vec2f(surface.z/profile.divisions.w,angle/6.28318530718);
  }
  let env=128.*(1.+vec2f(dot(r.xyz,normal),dot(u.xyz,normal)));
  let color=filtered(uv*256.*vec2f(camera.material.yz),camera.material.x,3u)+filtered(env,0u,1u);
  return SurfaceHit(vec4f((color+f32(settings.y))/255.,1.),1.-16.5/(t*axial));
}
