// Each eye owns a pixel buffer. Draw calls read the signed separation
// when filling their existing uniforms, so depth changes need no recompile.
export const eyeOffsets=new WeakMap();
export function separation(target){
  return eyeOffsets.get(target)?.()??0;
}
