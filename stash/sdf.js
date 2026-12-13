// Decode the original primitive programs into a compact list of analytic
// distance functions. Rod entries store the two ends of each capsule.
export function distanceProgram(image,pc) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=()=>{pc+=4;return view.getFloat32(pc-4,true);};
  const vector=()=>[number(),number(),number()];
  const shapes=[];
  let flags=0,slope=0;
  while(image[pc]) {
    const op=image[pc++];
    if(op===4){flags=image[pc++];continue;}
    const offset=shapes.length;
    let bound;
    if(op===1||op===2) {
      const center=vector(),major=op===2?number():0,radius=number(),stretch=number();
      shapes.push([...center,major,0,1/stretch,128/radius,0]);
      bound=128/radius*Math.max(1,1/stretch);
    } else if(op===3) {
      const count=image[pc++],radius=number();
      for(let j=0;j<count;j++) {
        const axis=vector();
        pc+=12;
        const unit=axis.map(v=>v/Math.hypot(...axis));
        shapes.push([...unit,50,3200,0,160/radius,0]);
      }
      bound=160/radius;
    } else throw Error('Unsupported distance primitive '+op);
    // A union of capsules is one term in the original density sum.
    shapes[offset][7]=shapes.length-offset;
    for(let i=offset;i<shapes.length;i++)shapes[i].push(op,flags,0,0);
    slope=flags&1?slope+bound:flags&12?Math.max(slope,bound):bound;
  }
  return {shapes,slope};
}

// Specialize the small, fixed scene programs once. No per-sample bytecode
// interpretation or indirect storage reads in the ray marching loop.
export function fieldSource(programs) {
  const num=x=>Math.fround(x).toExponential(9);
  const vector=xyz=>'vec3f('+xyz.map(num).join(',')+')';
  let code='fn density(p:vec3f,start:u32)->vec3f { switch start {\n';
  for(const {start,shapes} of programs) {
    code+='case '+start+'u:{var sum=0.;var slope=0.;var clearance=1e6;\n';
    for(let i=0;i<shapes.length;) {
      const [x,y,z,major,far,stretch,gain,n,op,flags]=shapes[i];
      let d;
      if(op===3) {
        const terms=shapes.slice(i,i+n).map(axis=>'rod(p,'+vector(axis.slice(0,3))+','+num(major)+','+num(far)+')');
        d='sqrt('+terms.reduce((a,b)=>'min('+a+','+b+')')+')';
      } else {
        const q='((p-'+vector([x,y,z])+')*'+vector([1,stretch,1])+')';
        d=op===1?'length('+q+')':'length(vec2f(length('+q+'.xz)-'+num(major)+','+q+'.y))';
      }
      // Outside a compact primitive's support the slope contribution
      // is zero up to the nearest point of that support.
      const bound=num(gain*Math.max(stretch,1));
      code+='{let level=255.-'+d+'*'+num(gain)+';\n';
      if(flags&1)code+='if(level < -24.){clearance=min(clearance,(-24.-level)/'+bound+');}else{slope+='+bound+';}\n';
      else code+='slope='+bound+';\n';
      let value='positive(level)';
      if(flags&2)value='(255.-'+value+')';
      if(flags&1)value='(255.-positive(255.-'+value+'-sum))';
      if(flags&4)value='max('+value+',sum)';
      if(flags&8)value='min('+value+',sum)';
      code+='sum='+value+';}\n';
      i+=n;
    }
    code+='return vec3f(sum,slope,clearance);}\n';
  }
  return code+'default:{return vec3f(0,1,1);}}}\n';
}

export async function distanceRenderer(device,image,pixels,maps,second) {
  const pcs=second?[0x52f77,0x52f93,0x52fab,0x52fda,0x53087,0x53104]:[0x538d2,0x53929,0x539bf];
  const sequence=second?image.subarray(0x53857,0x53866):image.subarray(0x53c24,0x53c30);
  const speed=second?1/2048:new DataView(image.buffer,image.byteOffset,image.byteLength).getFloat32(0x53c20,true)/1024;
  const programs=pcs.map(pc=>distanceProgram(image,pc));
  const records=[];
  for(const p of programs) {
    p.start=records.length;
    records.push(...p.shapes);
    p.end=records.length;
  }
  const code=(await Promise.all(['sdf','filtered'].map(async name=>
    (await fetch(new URL('./'+name+'.wgsl',import.meta.url))).text()))).join('\n');
  const module=device.createShaderModule({code:code+fieldSource(programs)});
  const skip=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'skipEmptySpace'}});
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'trace'}});
  const params=device.createBuffer({size:96,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const data=new Float32Array(records.flat());
  const shapes=device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(shapes,0,data);
  const starts=device.createBuffer({size:400*300*4,usage:GPUBufferUsage.STORAGE});
  const coarse=device.createBindGroup({layout:skip.getBindGroupLayout(0),entries:[
    {binding:0,resource:{buffer:params}},{binding:4,resource:{buffer:starts}}]});
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[params,shapes,maps,pixels,starts].map((buffer,binding)=>({binding,resource:{buffer}}))});
  return (encoder,camera,age,light,tick=0,fade=256)=>{
    const phase=age*speed,index=Math.floor(phase),t=phase-index;
    const a=programs[sequence[index%sequence.length]],b=programs[sequence[(index+1)%sequence.length]];
    const slope=a.slope*(1-t)+b.slope*t;
    const paramsData=new Float32Array([
      ...camera.rows.flatMap((row,i)=>[...row,camera.translation[i]]),
      camera.focal,t,1/slope,light,a.start,a.end,b.start,b.end,
      128+100*Math.sin(tick*.0017),128+100*Math.sin(tick*.0011),fade,Number(second)
    ]);
    device.queue.writeBuffer(params,0,paramsData);
    const pass=encoder.beginComputePass();
    if(!(second && t===0 && a.shapes.length===1 && a.shapes[0][8]===1)) {
      pass.setPipeline(skip);
      pass.setBindGroup(0,coarse);
      pass.dispatchWorkgroups(50,38);
    }
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(200,150);
    pass.end();
  };
}
