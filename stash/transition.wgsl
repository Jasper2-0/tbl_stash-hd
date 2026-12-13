// The moving grain window and ninety moving dots at 50458. Each dot
// is a disk with an alternating curved two-pixel tail.
@group(0) @binding(0) var<storage,read> random:array<u32>;
@group(0) @binding(1) var<storage,read_write> dots:array<atomic<u32>>;
@group(0) @binding(2) var<storage,read_write> screen:array<u32>;
@group(0) @binding(3) var<uniform> timing:vec4u;
@group(0) @binding(4) var<storage,read_write> history:array<f32>;

@compute @workgroup_size(8,8)
fn stamp(@builtin(global_invocation_id) id:vec3u) {
  let i=id.z*6u;
  let t=f32(timing.x)/1024.;
  let a=vec2f(vec2i(bitcast<i32>(random[i])>>23u,bitcast<i32>(random[i+3u])>>22u));
  let b=vec2f(vec2i(bitcast<i32>(random[i+1u])>>22u,bitcast<i32>(random[i+4u])>>22u));
  let c=vec2f(vec2u(random[i+2u],random[i+5u])>>vec2u(22))/vec2f(3,5);
  let p=((a*t+b+vec2f(200,-460))*t/16.+c+vec2f(2205,1365))%vec2f(315,195);
  let scale=vec2f(5,6);
  let xy=vec2u(p*scale)+id.xy;
  if(any(xy>=vec2u(1600,1200))){return;}
  let local=(vec2f(xy)+.5-p*scale)/5.;
  let center=2.5+select(-1.,1.,(timing.x&128u)!=0u)*cos((local.y-6.)*.81);
  let head=length(local-3.)-3.1;
  let tail=max(abs(local.x-center)-1.,abs(local.y-8.5)-4.5);
  let mask=1.-smoothstep(-.16,.16,min(head,tail));
  if(mask>0.){atomicMax(&dots[xy.y*1600u+xy.x],u32(mask*255.));}
}

@compute @workgroup_size(8,8)
fn paint(@builtin(global_invocation_id) id:vec3u) {
  let n=id.y*1600u+id.x;
  let offset=(timing.y+n)%196608u;
  let noise=f32((random[offset>>2u]>>((offset&3u)*8u))&7u);
  let v=mix(noise,25.,f32(atomicLoad(&dots[n]))/255.);
  let value=mix(v,history[n],exp2(-f32(timing.z)));
  history[n]=value;
  let rgb=min(vec3u(31,63,31),vec3u(8,28,10)+vec3u(value*vec3f(1,2,1)));
  screen[n]=(rgb.x<<11u)|(rgb.y<<5u)|rgb.z;
}
