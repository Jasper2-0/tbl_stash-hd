// 50f42..51066. Each layer has its own pair of signed 16.16 increments.
// The renderer swaps the words of the accumulators and uses ADD/ADC.
// Carry from the low word matters even when the integer step is negative.
@group(0) @binding(0) var<uniform> steps:vec4i;
@group(0) @binding(1) var sources:texture_2d_array<u32>;
@group(0) @binding(2) var layers:texture_storage_2d_array<rgba8unorm,write>;

fn axis(origin:i32,step:i32,x:u32)->i32 {
  let high=bitcast<u32>(origin)>>16u;
  let start=(high&65280u)|((high+128u)&255u);
  let increment=bitcast<u32>(step);
  let sum=start+(increment>>16u)*x;
  let frac=(bitcast<u32>(origin)&65535u)+(increment&65535u)*x+(sum>>16u);
  return i32((sum+(frac>>16u))&255u);
}

@compute @workgroup_size(8,8)
fn project(@builtin(global_invocation_id) id:vec3u) {
  let delta=select(steps.xy,steps.zw,id.z==1u);
  let a=delta.x;
  let b=delta.y;
  let y=i32(id.y);
  let u=axis(-160*a-(y-100)*b,a,id.x);
  // 50fbd..50fcd exchanges the half-width and half-height for V.
  let v=axis(-100*b+(y-160)*a,b,id.x);
  let rgb=textureLoad(sources,vec2i(u,v),i32(id.z),0).rgb;
  let dim=(rgb>>vec3u(2))+(rgb>>vec3u(4));
  textureStore(layers,vec2i(id.xy),i32(id.z),vec4f(vec3f(dim)/255.,1.));
}

// 50904..50976 inserts one or two drops into the older height field.
// Each step reads neighbours only from the other field.
@group(0) @binding(3) var<uniform> drops:vec2u;
@group(0) @binding(4) var<storage,read> recent:array<u32>;
@group(0) @binding(5) var<storage,read_write> older:array<u32>;

fn stamp(i:u32,origin:u32,height:u32)->u32 {
  if i<origin {return height;}
  let x=(i-origin)&255u;
  let y=(i-origin)>>8u;
  if x>=4u || y>=4u {return height;}
  let edgeX=x==0u || x==3u;
  let edgeY=y==0u || y==3u;
  if edgeX && edgeY {return 112u;}
  return select(255u,208u,edgeX || edgeY);
}

@compute @workgroup_size(8,8)
fn propagate(@builtin(global_invocation_id) id:vec3u) {
  let row=id.y*256u;
  let i=row+id.x;
  let height=stamp(i,drops.y,stamp(i,drops.x,older[i]));
  let sum=recent[row+((id.x+1u)&255u)]+recent[row+((id.x+255u)&255u)]
    +recent[(i+256u)&65535u]+recent[(i+65280u)&65535u];
  // At 511de the guest writes zero to the base of the destination,
  // leaving the addressed pixel unchanged when the difference is <=0.
  var value=height;
  if sum/2u>height {value=min(255u,sum/2u-height)-1u;}
  older[i]=select(value,0u,i==0u);
}

@group(0) @binding(6) var projected:texture_2d_array<f32>;
@group(0) @binding(7) var<uniform> exposure:vec2u;
@group(0) @binding(8) var<storage,read_write> composed:array<u32>;

fn heightAt(i:u32)->u32 {
  // 2a1c copies 320 consecutive values and steps the source back by 64.
  return recent[(i/320u)*256u+i%320u]>>2u;
}

fn illuminate(p:vec2i,layer:i32,light:u32,weight:u32)->vec3u {
  let rgb=vec3u(round(textureLoad(projected,p,layer,0).rgb*255.));
  let lit=min(rgb+light,vec3u(255));
  let value=min((lit*exposure.x)>>vec3u(8),vec3u(255));
  return (value*weight)>>vec3u(11);
}

@compute @workgroup_size(8,8)
fn composite(@builtin(global_invocation_id) id:vec3u) {
  if id.y>=195u {return;}
  let i=id.y*320u+id.x;
  let light=((heightAt(i+319u)+heightAt(i+320u)+heightAt(i+639u)+heightAt(i+640u))>>2u)*2u;
  let p=vec2i(id.xy);
  let rgb=illuminate(p,0,light,255u-exposure.y)+illuminate(p,1,light,exposure.y);
  // 2928 uses only the top five green bits. Retain the mask for readback.
  composed[i]=(rgb.r<<11u)+(rgb.g<<6u)+rgb.b+(light<<16u);
}

struct Overlay {
  start:vec2i, dx:vec2i, dy:vec2i, enabled:i32, count:i32,
  sprites:array<vec4i,10>,
}
@group(0) @binding(9) var<uniform> overlay:Overlay;
@group(0) @binding(10) var<storage,read> artwork:array<u32>;
@group(0) @binding(11) var<storage,read_write> screen:array<u32>;

@group(0) @binding(12) var<storage,read> border:array<u32>;

fn intensity(x:i32, y:i32, sprite:vec4i)->u32 {
  if x>=sprite.z {return 0u;}
  return artwork[((x*sprite.w+128)>>8u)+256*y]>>16u;
}

// 2748 skips four consecutive zeroes as a unit. A zero immediately
// before a lit pixel still passes through the five-bit channel masks.
fn touched(x:i32,y:i32,sprite:vec4i)->bool {
  var start=x;
  while start>0 && intensity(start-1,y,sprite)==0u {start--;}
  let group=x-(x-start)%4;
  for (var j=x;j<group+4;j++) {
    if intensity(j,y,sprite)>0u {return true;}
  }
  return false;
}

@compute @workgroup_size(8,8)
fn paint(@builtin(global_invocation_id) id:vec3u) {
  let index=id.x+320u*id.y;
  var pixel=screen[index];
  if id.y>=3u && id.y<198u {pixel=composed[index-960u]&65535u;}
  let p=vec2i(id.xy)-vec2i(32,2);
  if p.y==0 && p.x>=0 && p.x<256 {pixel=border[p.x];}
  if overlay.enabled!=0 && all(p>=vec2i(0)) && all(p<vec2i(256,160)) {
    let q=overlay.start+p.x*overlay.dx+p.y*overlay.dy;
    if all(q>=vec2i(0)) && all(q<vec2i(65536)) {
      let logo=artwork[(q.y&65280)+(q.x>>8u)]&65535u;
      if logo!=0u {pixel=logo;}
    }
  }
  for(var i=0;i<overlay.count;i++) {
    let sprite=overlay.sprites[i];
    let local=vec2i(id.xy)-sprite.xy;
    if all(local>=vec2i(0)) && all(local<vec2i(sprite.z)) {
      let uv=(local*sprite.w+128)>>vec2u(8);
      let brightness=artwork[uv.x+256*uv.y]>>16u;
      if brightness==0u && !touched(local.x,uv.y,sprite) {continue;}
      let rgb=vec3u(pixel>>11u,(pixel>>5u)&62u,pixel&31u);
      let lit=min(rgb+brightness*vec3u(1,2,1),vec3u(31,63,31));
      pixel=(lit.x<<11u)|(lit.y<<5u)|lit.z;
    }
  }
  screen[index]=pixel;
}
