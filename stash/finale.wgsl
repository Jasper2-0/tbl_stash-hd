@group(0) @binding(0) var<storage,read_write> screen:array<u32>;
@group(0) @binding(1) var<storage,read_write> history:array<u32>;
@group(0) @binding(2) var<storage,read_write> still:array<u32>;

// 54760 tints the frozen mesh behind the two final captions.
@compute @workgroup_size(64)
fn freeze(@builtin(global_invocation_id) id:vec3u) {
  let n=id.x;
  let c=screen[n];
  still[n]=(((c&0xffc0u)>>1u)&0xfbc0u)|(((c&31u)>>1u)+15u);
}
@compute @workgroup_size(64)
fn restore(@builtin(global_invocation_id) id:vec3u) {
  screen[id.x]=still[id.x];
}

// 501f7 averages the incoming and preceding displayed RGB565 samples.
@compute @workgroup_size(64)
fn feedback(@builtin(global_invocation_id) id:vec3u) {
  let n=id.x;
  let a=screen[n];
  let b=history[n];
  let c=(((a&0xf81fu)+(b&0xf81fu))>>1u)&0xf81fu;
  let g=(((a&0x07e0u)+(b&0x07e0u))>>1u)&0x07e0u;
  history[n]=c|g;
  screen[n]=c|g;
}
