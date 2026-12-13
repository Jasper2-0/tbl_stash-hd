struct Controls {
  time:vec4f, // tick, count, unused, unused
  radial:vec4f, vertical:vec4f, velocity:vec4f,
}
@group(0) @binding(0) var<uniform> control:Controls;
@group(0) @binding(1) var<storage,read> random:array<u32>;
@group(0) @binding(2) var<storage,read_write> positions:array<vec2f>;

// 496bf Euler transform. WGSL matrix constructors take columns.
fn rotate(angle:vec3f,p:vec3f)->vec3f {
  let c=cos(angle);
  let s=sin(angle);
  let m=mat3x3f(vec3f(c.x*c.y,c.y*s.x,-s.y),
    vec3f(s.z*s.y*c.x-c.z*s.x,s.z*s.y*s.x+c.z*c.x,s.z*c.y),
    vec3f(c.z*c.x*s.y+s.z*s.x,c.z*s.y*s.x-s.z*c.x,c.z*c.y));
  return m*p;
}

// The original conditionally consumes two additional random words when
// X passes clipping. This dependency is serial, but all drawing is instanced.
@compute @workgroup_size(1)
fn burst() {
  let tick=u32(control.time.x);
  var k=0u;
  for(var i=0u;i<u32(control.time.y);i++){
    positions[i]=vec2f(-100);
    let z=f32(((~(((random[k]>>9u)+2097152u)*tick))>>21u)+1030u);
    let x=f32(i32(random[k+1u])>>12u)/z;
    k+=2u;
    if(x<=-161.||x>=148.){continue;}
    let y=f32(i32(random[k+1u])>>13u)/z;
    k+=2u;
    positions[i]=vec2f(x+160./*stereo*/+control.time.z*(1.-2048./z)/*mono*/,y+100.);
  }
}

@compute @workgroup_size(64)
fn pulse(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=9555u){return;}
  let i=f32(195u-id.x/49u);
  let theta=i*(6.28318530718/195.);
  let phi=(i+8.)*(3.14159265359/211.);
  let a=control.radial;
  let b=control.vertical;
  let r=(a.x+a.y*sin(theta*a.z))*sin(phi);
  let y=(b.x+b.y*sin(theta*b.z))*cos(phi);
  let t=-f32(id.x%49u)*(6.28318530718/49.);
  let p=rotate(control.time.x*control.velocity.xyz,vec3f(r*cos(t),y,r*sin(t)));
  let uv=vec2f(160,100)+p.xy*160./(p.z+160.)/*stereo*/+vec2f(control.time.z*max(-2.,1.-160./(p.z+160.)),0)/*mono*/;
  let visible=p.z<0.;
  positions[id.x]=select(vec2f(-100),uv,visible);
}

@compute @workgroup_size(64)
fn orbit(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=1400u){return;}
  let i=3u*(id.x%25u);
  let j=f32(55u-id.x/25u);
  let t=control.time.x-j*13.;
  let v=bitcast<vec3f>(vec3u(random[i+1u],random[i],random[i+2u]));
  let p=rotate(t*vec3f(.0005,.00133,.00091),v*(50.+1.7*j));
  let offset=p.xy*270./(p.z+270.);
  let uv=vec2f(160,100)+offset/*stereo*/+vec2f(control.time.z*max(-2.,1.-270./(p.z+270.)),0)/*mono*/;
  let visible=(p.z<1.5 || dot(offset,offset)>=2500.);
  positions[id.x]=select(vec2f(-100),uv,visible);
}
