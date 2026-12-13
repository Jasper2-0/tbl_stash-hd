@group(0) @binding(0) var<storage,read> maps:array<u32>;
@group(0) @binding(2) var<storage,read> params:array<vec2f>;
@group(0) @binding(3) var<storage,read_write> pixels:array<u32>;

// Continuous form of 51bae and 524ca, in the original 16-bit UV units.
// Zero coefficients in the two seven-term programs are folded away.
fn polar(p:vec2f)->vec2f {
  let d=p-vec2f(240,150);
  return vec2f(atan2(-d.y,d.x)*10430.37835+32768.,length(d)*200.);
}
fn warp(p:vec2f)->vec2f {
  let uv=polar(p);
  let angle=uv*.00038349520764;
  return vec2f(uv.x+.9*1024.*sin(2.*angle.y),
    -.8*uv.y+2048.*sin(3.*angle.x)+50331648./(uv.y+.00390625));
}
@compute @workgroup_size(8,8)
fn ripple(@builtin(global_invocation_id) id:vec3u) {
  let p=(vec2f(id.xy)+.5)/5.-vec2f(.5,20.5);
  let shift=params[7].x*vec2f(1,.5);
  let layer=i32(params[7].y);
  var uv=polar(p+params[0]).yx/65536.+shift;
  if(layer==1){
    var sum=warp(p+params[0]);
    for(var i=1;i<7;i+=2){
      sum+=warp(p+params[i+1])-warp(p+params[i]);
    }
    uv=sum.yx/65536.+shift.yx;
  }
  let rgb=vec3u(filtered(uv*256.-.125,select(1127936u,1717760u,layer==1),3u));
  pixels[id.y*1600u+id.x]=((rgb.x>>3u)<<11u)|((rgb.y>>2u)<<5u)|(rgb.z>>3u);
}
