@group(0) @binding(0) var<storage,read> fields:array<u32>;
@group(0) @binding(1) var<storage,read> colors:array<u32>;
@group(0) @binding(2) var<storage,read> settings:array<u32>;
@group(0) @binding(3) var<storage,read_write> pixels:array<u32>;

// 5239b combines packed coordinates, allowing carry between words.
@compute @workgroup_size(64)
fn ripple(@builtin(global_invocation_id) id:vec3u) {
  let n=id.x;
  let p=(n/320u)*480u+n%320u;
  let shift=settings[7];
  let second=settings[8]!=0u;
  var uv=fields[p+settings[0]];
  if(second) {
    let q=p+144000u;
    uv=fields[q+settings[0]]-fields[q+settings[1]]+
       fields[q+settings[2]]-fields[q+settings[3]]+
       fields[q+settings[4]]-fields[q+settings[5]]+fields[q+settings[6]];
  }
  let x=((uv>>24u)+select(shift,shift>>1u,second))&255u;
  let y=((uv>>8u)+select(shift>>1u,shift,second))&255u;
  let index=x+256u*y+settings[8]*65536u;
  pixels[n]=(colors[index>>1u]>>((index&1u)*16u))&65535u;
}
