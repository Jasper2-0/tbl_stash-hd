// The same glyph stream is used for both editions. Keep each label at
// pen resolution and transform the quad before the GPU samples its ink.
export async function captionPass(device,pixels,captions,clock,trail=true,flash=-1) {
  const code=await (await fetch(new URL('./captions.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code});
  const blend={operation:'add',srcFactor:'one',dstFactor:'one'};
  const format='r16float';
  const pipeline=await device.createRenderPipelineAsync({
    layout:'auto',primitive:{topology:'triangle-strip'},
    vertex:{module,entryPoint:'vertex',buffers:[{arrayStride:32,stepMode:'instance',attributes:[
      {shaderLocation:0,format:'float32x4',offset:0},{shaderLocation:1,format:'float32x4',offset:16}]}]},
    fragment:{module,entryPoint:'fragment',targets:[{format,blend:{color:blend,alpha:blend}}]}
  });
  const composite=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'composite'}});
  const labels=[...new Set(captions.map(c=>c.pixels))];
  const atlas=device.createTexture({size:[1920,83,labels.length],format:'r8unorm',
    usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
  labels.forEach((bytes,i)=>device.queue.writeTexture({texture:atlas,origin:[0,0,i]},bytes,{bytesPerRow:1920},[1920,83]));
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  const mask=device.createTexture({size:[1600,1200],format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}).createView();
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:0,resource:atlas.createView({dimension:'2d-array'})},{binding:1,resource:sampler}]});
  const output=device.createBindGroup({layout:composite.getBindGroupLayout(0),entries:[
    {binding:2,resource:mask},{binding:3,resource:{buffer:pixels}}]});
  const taps=trail?20:3;
  const data=new Float32Array(taps*captions.length*8);
  const buffer=device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
  return (encoder,frame)=>{
    let count=0;
    for(let j=0;j<taps && j<=frame;j++) {
      const now=clock(frame-j),previous=clock(frame-j-1);
      const gain=trail?.25*.75**j:.125**j;
      for(const c of captions) {
        if(now<c.tick||now>=c.until||(previous-c.tick)*c.speed>=1048576)continue;
        const t=Math.min(1,(now-c.tick)*c.speed/1048576);
        const scale=((c.scale+(c.endScale-c.scale)*t)/65536)**2;
        data.set([c.x+(c.endX-c.x)*t,c.y+(c.endY-c.y)*t,c.width*scale,83*scale,
          c.width/1920,labels.indexOf(c.pixels),gain,0],count++*8);
      }
    }
    let white=0;
    if(flash>=0 && frame>=flash && frame-flash<32) {
      white=31;
      for(let n=flash;n<=frame;n++)white=Math.min(31,Math.floor(white*.75)+Math.max(0,11-((clock(n)-clock(flash))>>>3)));
    }
    if(!count&&!white)return;
    if(count)device.queue.writeBuffer(buffer,0,data,0,count*8);
    const pass=encoder.beginRenderPass({colorAttachments:[{view:mask,loadOp:'clear',storeOp:'store',clearValue:[white/31,0,0,0]}]});
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.setVertexBuffer(0,buffer);
    if(count)pass.draw(4,count);
    pass.end();
    const post=encoder.beginComputePass();
    post.setPipeline(composite);
    post.setBindGroup(0,output);
    post.dispatchWorkgroups(200,150);
    post.end();
  };
}
