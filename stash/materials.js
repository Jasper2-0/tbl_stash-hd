import {generateTexture} from './textures.js';

export const colorBase={16:1521152,1:65536,4:262144,3:931328,5:1127936,10:1324544,9:538112,12:734720,7:1717760,13:1979904};
const count=2048*2048;
// Keep D32 material IDs in the scene programs. Compact the two gaps
// in the native address space for the GPU atlas (see filtered.wgsl).
export const contourSlots=new Set([1,3,9,10,12,14]);
export const dynamicOffset=31*count;
function offset(base) {
  return (base-(base>=538112?79360:0)-(base>=1717760?196608:0))*64;
}
const channel=bits=>31-Math.clz32(bits&-bits);
const signed=x=>x<<24>>24;
const bits=x=>new Int32Array(new Float32Array([x]).buffer)[0];

// Decode instructions alongside the reference interpreter. Its random
// lattices keep the D32 stream order and its texels constrain the final
// registration. The 2048² work images never pass through JavaScript.
export function materialProgram(image,slot,refineEdges=true) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const ops=[],seeds=[];
  let capture=false,artwork;
  const original=generateTexture(image,slot,(pc,work)=>{
    if(capture)seeds.push(work.slice());
    const op=image[pc];
    capture=op===3||op===10||op===29||op===34;
    if(op===33)artwork=work.slice();
    ops.push(pc);
  });
  const commands=[];
  const base=[0,1,2,3];
  let spare=4,current=0,seed=0;
  function emit(kernel,op,dst,src,keep,mask,args=[],other=0,alpha=0,aux=0,width=2048,height=width) {
    commands.push({kernel,width,height,params:[op,dst*count,src*count,keep*count,mask,
      other*count,alpha*count,aux*49152,...args]});
  }
  for(const pc of ops) {
    const op=image[pc],a=image[pc+1],b=image[pc+2],c=image[pc+3],d=image[pc+4];
    if(op===0){current=a;continue;}
    if(op===1||op===33||op===37||op===47)continue;
    const src=base[current];
    let dest=current,mask=a,other=0,alpha=0,args=[];
    switch(op) {
      case 3:case 10:case 29:case 34:{
        if(op===3)mask=7;
        emit('lattice',op,src,src,src,mask,[],0,0,seed++,op===10||op===34?2048:256);
        if(op===10||op===34)continue;
        const first=pc+(op===3?1:3);
        const stride=op===3?1:count;
        for(const step of [4,2,1])for(const axis of [0,1]) {
          emit('subdivide',op,src,src,src,mask,[step,axis,op===3?128:b,0,
            first,first+stride,first+2*stride],0,0,0,1024/step);
        }
        continue;
      }
      case 4:case 5:case 6:{
        const width=8<<(op-3);
        emit('blur',op,5,src,src,mask,[width,0]);
        emit('blur',op,spare,5,src,mask,[width,1]);
        base[current]=spare;spare=src;
        continue;
      }
      case 2:case 9:case 28:args=[b];break;
      case 7:case 8:case 27:case 38:case 39:mask=7;break;
      case 11:mask=7;args=[a,b];break;
      case 12:case 13:args=[view.getInt16(pc+2,true)];break;
      case 14:case 15:case 21:other=base[b];break;
      case 16:other=base[b];args=[c];break;
      case 17:other=base[b];alpha=base[d];args=[channel(c)];break;
      case 18:{
        const angle=b*Math.fround(Math.PI/128),x=-Math.cos(angle),y=Math.sin(angle);
        const scale=signed(c)*256/(Math.abs(x)+Math.abs(y));
        args=[channel(a),bits(Math.fround(x)*scale),bits(Math.fround(y)*scale)];
        mask=d;current=dest=image[pc+5];break;
      }
      case 19:other=base[c];args=[channel(b)];break;
      case 20:args=[...image.subarray(pc+2,pc+8)].map(signed).concat(image[pc+8]);break;
      case 24:break;
      case 25:dest=b;break;
      case 26:mask=b;current=dest=c;args=[channel(a)];break;
      case 36:
        mask=7;
        for(let i=1;i<=9;i+=3)args.push(...image.subarray(pc+i,pc+i+3),0);
        args=args.map(signed);
        break;
      case 41:mask=7;args=[view.getUint32(pc+1,true),view.getInt32(0x4b927,true)];break;
      case 44:emit('range',op,0,src,src,mask);break;
      default:throw Error('Unsupported HD material opcode '+op);
    }
    emit('apply',op,spare,src,base[dest],mask,args,other,alpha);
    [base[dest],spare]=[spare,base[dest]];
  }
  // Suppress quantization from the D32 UV and relief instructions before
  // measuring the difference from the original lattice. Keep keyed art sharp.
  if(slot<13) {
    emit('denoise',0,spare,base[current],0,7,[1,0]);
    emit('denoise',0,base[current],spare,0,7,[0,1]);
  }
  if(refineEdges&&contourSlots.has(slot)) {
    emit('alignMap',0,spare,base[current],0,7,[slot],0,0,seed);
    emit('contour',0,base[current],spare,0,7);
    emit('contour',0,spare,base[current],0,7);
    emit('finish',1,0,spare,0,7,[slot],0,0,seed,512,2048);
  } else emit('finish',0,0,base[current],0,7,[slot],0,0,seed,512,2048);
  seeds.push(artwork??original);
  return {commands,seeds,original};
}

export async function materialGenerator(device) {
  const code=await (await fetch(new URL('./materials.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code});
  const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
  const buffer=(size,usage=storage)=>device.createBuffer({size,usage});
  const stride=Math.max(256,device.limits.minUniformBufferOffsetAlignment);
  const instructions=buffer(128*stride,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
  const work=buffer(7*4*count),seeds=buffer(8*196608),limits=buffer(24);
  const result=buffer(3*count,storage|GPUBufferUsage.COPY_SRC);
  let readback;
  const buffers=[instructions,work,seeds,limits,result];
  const layout=device.createBindGroupLayout({entries:buffers.map((_,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,buffer:{type:binding===0?'uniform':binding===2?'read-only-storage':'storage',
      hasDynamicOffset:binding===0}
  }))});
  const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({
    binding,resource:{buffer,size:binding===0?80:buffer.size}
  }))});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const pipelines={};
  await Promise.all(['apply','blur','range','lattice','subdivide','denoise','alignMap','contour','finish'].map(async entryPoint=>{
    pipelines[entryPoint]=await device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}});
  }));
  async function generate(image,slot,destination,refineEdges=true) {
    const program=materialProgram(image,slot,refineEdges);
    const encoder=device.createCommandEncoder();
    encoder.clearBuffer(work);
    program.seeds.forEach((bytes,i)=>device.queue.writeBuffer(seeds,i*196608,bytes));
    const data=new Int32Array(program.commands.length*stride/4);
    let pass;
    program.commands.forEach(({kernel,params,width,height},i)=>{
      if(kernel==='range') {
        pass?.end();
        pass=null;
        encoder.clearBuffer(limits);
      }
      data.set(params,i*stride/4);
      pass??=encoder.beginComputePass();
      pass.setPipeline(pipelines[kernel]);
      pass.setBindGroup(0,group,[i*stride]);
      if(kernel==='range')pass.dispatchWorkgroups(2048);
      else pass.dispatchWorkgroups(width/8,height/8);
    });
    pass.end();
    device.queue.writeBuffer(instructions,0,data);
    if(destination) {
      // Only the first plane of slot zero occupies the reflection region.
      encoder.copyBufferToBuffer(result,0,destination,slot===14?29*count:offset(colorBase[slot]??0),
        slot===14?2048*155*8*3:slot===0?count:result.size);
      if(slot===0)encoder.copyBufferToBuffer(result,count,destination,offset(colorBase[7]+196608),count);
      device.queue.submit([encoder.finish()]);
      return device.queue.onSubmittedWorkDone();
    }
    readback??=buffer(result.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    encoder.copyBufferToBuffer(result,0,readback,0,result.size);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const bytes=new Uint8Array(readback.getMappedRange()).slice();
    readback.unmap();
    return bytes;
  }
  return {generate,destroy(){for(const buffer of buffers)buffer.destroy();readback?.destroy();}};
}

export async function materialMaps(device,image,progress) {
  const slots=[3,1,12,9,10,5,7,0,4,13,14];
  const maps=device.createBuffer({size:dynamicOffset+196608,
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const generator=await materialGenerator(device);
  try {
    for(const [i,slot] of slots.entries()) {
      progress('Generating 2048 × 2048 materials · '+(i+1)+' / '+slots.length);
      await generator.generate(image,slot,maps);
    }

  } finally {generator.destroy();}
  return maps;
}
