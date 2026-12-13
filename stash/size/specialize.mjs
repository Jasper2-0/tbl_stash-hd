// Specialize the readable player at build time. Native scan conversion,
// random access previews, and alternate XM features are not used in HD.
export function specialize(file,s) {
  s=s.replaceAll('draw.detail>1','true').replaceAll('sharedDraw?.detail','2')
    .replaceAll('sharedDraw??await meshRenderer(device,image,pixels)','sharedDraw');
  switch(file){
    case 'opening.js':return s.replace(/  const size=\[320[\s\S]*?  const steps=/,'  const steps=')
      .replace(/  const pipeline=device[\s\S]*?  const storage=/,'  const storage=')
      .replace(/  const propagate=compute[\s\S]*?  const data=new DataView/,"  const propagate=compute('propagate');\n  const data=new DataView")
      .replace(/  const paint=compute[\s\S]*?  const overlay=device/,'  const screen=storage(64000*4);\n  const overlay=device')
      .replace(/  const painting=device[\s\S]*?  const high=hd/,'  const high=hd')
      .replace('layers,composed,screen,','screen,').replace('retained.fill(0);','')
      .replaceAll('if(!hd)','if(false)').replaceAll('if(hd)','if(true)').replace('hd?(x=>x)','true?(x=>x)');
    case 'knot-overlay.js':return s.replace(/  function step\(tick,previousTick\)[\s\S]*?return \{step,ink,trail,captions/,'  return {captions');
    case 'orbit.js':return s.split('  const texture=generateTexture(image,3);')[0].replace('if(pixels.size>256000)','')+'}';
    case 'second.js':return s.replace(/  const fields=trace.*\n/,'')
      .replace(/  const texture=trace.*\n/,'  const items=credits(image,events);\n')
      .replace(/  const ink=new Uint8Array\(64000\),trail=[\s\S]*?    const tick=knotTick\(n,0\),previous/,'  function project(n){const tick=knotTick(n,0),previous')
      .replace(/    } else \{\n      const mesh=morph[\s\S]*?    if\(field/,'    }\n    if(field');
    case 'shiva.js':return s.replace(/  const (fields|history|composite)=trace.*\n/g,'')
      .replace('noise=trace?', 'noise=true?').replace(/const meshes=trace\?.*;/,'const meshes=[backdrop];')
      .replace(/    if\(transition\) composite.*;/,'');
    case 'knots.js':return s.replace(/    let first=current[\s\S]*?  return \{project,start/,'  }\n  return {project,start')
      .replace(/  function advance\(n\)[\s\S]*?  function project/,'  function project');
    case 'ring.js':return s.replace(/    if\(active && !gpu\).*;/,'')
      .replace(/  const ink=new Uint8Array\(64000\),trail=[\s\S]*?    const raw=knotTick/,'  function project(n){const raw=knotTick')
      .replace('labels?null:compositeMask(trail)','null');
    case 'spiral.js':return s.replaceAll('detail>1','true')
      .replace(/  const ink=new Uint8Array\(64000\);[\s\S]*?    const tick=knotTick\(n,start\);/,'  function project(n){const tick=knotTick(n,start);')
      .replace('labels?null:compositeMask(ink)','null');
    case 'finale.js':return s.replaceAll('detail>1','true');
    case 'petals.js':case 'geometry.js':return s.replaceAll('if(gpu)','if(true)').replace('return gpu?', 'return true?');
    case 'textures.js':return s.replace('random = randomSource(), detail=1) {','random = randomSource()) { const detail=1;')
      .replaceAll('detail===1','true').replaceAll('detail!==1','false').replaceAll('detail>1','false');
    default:return s;
  }
}

// Both modules have linear periods. Effects retained here are those in
// their packed patterns. check-audio compares the specialized PCM output.
export function playerSource(s){
 return s.replace(/    if \(String.fromCharCode[\s\S]*?    const headerSize/,'    const headerSize')
  .replace(/      case 0x15: +\/\/ L set[\s\S]*?      case 0xe:/,'      case 0xe:')
  .replace(/          case 0x2: \{\n            const amount = lo \|\| c.finePitchDown[\s\S]*?  slideVolume\(/,'        }\n    }\n  }\n  slideVolume(')
  .replace(/  slideGlobalVolume\([\s\S]*?  retrigger\(/,'  retrigger(')
  .replace(/  multiRetrigger\([\s\S]*?  triggerDelayed\(/,'  triggerDelayed(')
  .replace(/          case 0x11: this.slideGlobalVolume[\s\S]*?          case 0xe:/,'          case 0xe:')
  .replace(/          case 0x7: this.tremolo.*\n/,'')
  .replace(/  tremolo\([\s\S]*?  advanceEnvelope\(/,'  advanceEnvelope(')
  .replace(/function decodeU16Base64[\s\S]*?function ft2Signed16/,'function ft2Signed16');
}
