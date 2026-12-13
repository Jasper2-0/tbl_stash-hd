import {separation} from './stereo.js';
// One instanced draw per particle field. Keep the unquantized history on
// the GPU and adjust its decay for frames skipped by the playback clock.
export async function particleField(device,pixels,kernel,program,data,maps) {
  const additive=program!=='burst';
  const orbit=program==='orbit';
  const shader=async path=>(await fetch(new URL(path,import.meta.url))).text();
  const motion=device.createShaderModule({code:await shader('./motion.wgsl')});
  const move=await device.createComputePipelineAsync({layout:'auto',compute:{module:motion,entryPoint:program}});
  const code=await (await fetch(new URL('./particles.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code});
  const blend={operation:additive?'add':'max',srcFactor:'one',dstFactor:'one'};
  const format='r8unorm';
  const pipeline=await device.createRenderPipelineAsync({
    layout:'auto',primitive:{topology:'triangle-strip'},
    vertex:{module,entryPoint:'vertex',buffers:[{arrayStride:8,stepMode:'instance',
      attributes:[{format:'float32x2',offset:0,shaderLocation:0}]}]},
    fragment:{module,entryPoint:'fragment',targets:[{format,blend:{color:blend,alpha:blend}}]}
  });
  const post=orbit?device.createShaderModule({code:await shader('./orbit-hd.wgsl')+'\n'+await shader('./filtered.wgsl')}):module;
  const composite=await device.createComputePipelineAsync({layout:'auto',compute:{module:post,entryPoint:'composite'}});
  const sprite=device.createTexture({size:[12,11],format,usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
  const values=kernel.map(v=>Math.min(255,v*(additive?8:1)));
  device.queue.writeTexture({texture:sprite},values,{bytesPerRow:12},[12,11]);
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  const field=device.createTexture({size:[1600,1200],format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
  const view=field.createView();
  const history=device.createBuffer({size:pixels.size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const uniform=size=>device.createBuffer({size,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const fade=uniform(8),control=uniform(64);
  const buffer=device.createBuffer({size:80000,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.STORAGE});
  const params=new Float32Array(16);
  const entries=[{binding:0,resource:{buffer:control}},{binding:2,resource:{buffer}}];
  if(program==='pulse') {
    const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    for(const [i,pc] of [0x5383b,0x53847,0x54b95].entries())
      for(let j=0;j<3;j++)params[4*(i+1)+j]=view.getFloat32(pc+j*4,true);
  } else {
    const seeds=device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(seeds,0,data);
    entries.push({binding:1,resource:{buffer:seeds}});
  }
  const motionGroup=device.createBindGroup({layout:move.getBindGroupLayout(0),entries});
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:sprite.createView()},{binding:1,resource:sampler}]});
  const resolve=device.createBindGroup({layout:composite.getBindGroupLayout(0),entries:[
    {binding:2,resource:view},{binding:3,resource:{buffer:history}},
    {binding:4,resource:{buffer:pixels}},{binding:5,resource:{buffer:fade}},...(orbit?[{binding:6,resource:{buffer:maps}}]:[])]});
  let previous=-Infinity,lastLit=-Infinity;
  return {
    draw(encoder,frame,tick,count) {
      const decay=orbit?.5:.75;
      const elapsed=frame-previous;
      if(count)lastLit=frame;
      if(!count && (frame-lastLit>20||frame<lastLit))return;
      if(elapsed<0||elapsed>20)encoder.clearBuffer(history);
      previous=frame;
      if(count) {
        params.set([tick,count/*stereo*/,separation(pixels)/*mono*/]);
        device.queue.writeBuffer(control,0,params);
        const motionPass=encoder.beginComputePass();
        motionPass.setPipeline(move);
        motionPass.setBindGroup(0,motionGroup);
        motionPass.dispatchWorkgroups(program==='burst'?1:Math.ceil(count/64));
        motionPass.end();
      }
      device.queue.writeBuffer(fade,0,new Float32Array([decay**(elapsed>=0&&elapsed<=20?elapsed:1),tick]));
      const pass=encoder.beginRenderPass({colorAttachments:[{view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]}]});
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.setVertexBuffer(0,buffer);
      if(count)pass.draw(4,count);
      pass.end();
      const compute=encoder.beginComputePass();
      compute.setPipeline(composite);
      compute.setBindGroup(0,resolve);
      compute.dispatchWorkgroups(200,150);
      compute.end();
    }
  };
}
