import {eyeOffsets,separation} from './stereo.js';
import {dynamicOffset} from './materials.js';

// Vertex pulling lets all morph targets share a topology, including the
// per-corner UVs on opposite sides of a periodic grid boundary.
export async function hardwareRenderer(device,pixels,resources,materialUV,addresses,filter) {
  const {maps,settings,composite}=resources;
  const code=await (await fetch(new URL('./geometry-hd.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code:code+'\n'+filter});
  const size=[1600,1200],format='rgba8unorm';
  const color=device.createTexture({size,format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}).createView();
  const depth=device.createTexture({size,format:'depth24plus',usage:GPUTextureUsage.RENDER_ATTACHMENT}).createView();
  const depthStencil={format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'};
  const pipeline=await device.createRenderPipelineAsync({
    layout:'auto',depthStencil,primitive:{frontFace:'cw',cullMode:'back'},
    vertex:{module,entryPoint:'vertex',buffers:[{arrayStride:12,attributes:[
      {shaderLocation:0,format:'uint32',offset:0},{shaderLocation:1,format:'float32x2',offset:4}]}]},
    fragment:{module,entryPoint:'fragment',targets:[{format}]}
  });
  const sphere=await device.createRenderPipelineAsync({
    layout:'auto',depthStencil:{...depthStencil,depthWriteEnabled:false,depthCompare:'always'},
    vertex:{module,entryPoint:'fullscreen'},fragment:{module,entryPoint:'sphere',targets:[{format}]}
  });
  const revolution=await device.createRenderPipelineAsync({
    layout:'auto',depthStencil,
    vertex:{module,entryPoint:'fullscreen'},fragment:{module,entryPoint:'revolution',targets:[{format}]}
  });
  const drops=await device.createRenderPipelineAsync({
    layout:'auto',depthStencil,primitive:{topology:'triangle-strip'},
    vertex:{module,entryPoint:'particle'},fragment:{module,entryPoint:'sparkle',targets:[{format}]}
  });
  const resolve=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'resolve'}});
  const bind=(pipeline,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:entries.map(([binding,buffer])=>({binding,resource:buffer===color?color:{buffer}}))});
  // Reconstruct the title once so playback only needs an RGBA lookup.
  const titlePixels=device.createBuffer({size:1280*930*4,usage:GPUBufferUsage.STORAGE});
  const prepare=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'prepareTitle'}});
  const setup=device.createCommandEncoder();
  const pass=setup.beginComputePass();
  pass.setPipeline(prepare);
  pass.setBindGroup(0,bind(prepare,[[1,maps],[9,titlePixels]]));
  pass.dispatchWorkgroups(160,117);
  pass.end();
  device.queue.submit([setup.finish()]);
  const output=bind(resolve,[[2,settings],[6,color],[7,pixels],[9,titlePixels]]);
  const buffer=(size,usage)=>device.createBuffer({size,usage:usage|GPUBufferUsage.COPY_DST});
  const profile=buffer(48,GPUBufferUsage.UNIFORM);
  const cameras=Array.from({length:4},()=>buffer(96,GPUBufferUsage.UNIFORM));
  const cache=new WeakMap(),corners=new WeakMap(),random=new WeakMap();
  const transient=buffer(65536*24,GPUBufferUsage.STORAGE);
  const surface=buffer(196608*12,GPUBufferUsage.VERTEX);
  function vertices(mesh,normals=mesh.normals) {
    const {positions}=mesh;
    if(cache.has(positions))return cache.get(positions);
    const data=new Float32Array(2*positions.length);
    for(let i=0;i<positions.length;i+=3)for(let k=0;k<3;k++) {
      data[2*i+k]=positions[i+k];
      data[2*i+3+k]=normals[i+k]/65536;
    }
    const result=mesh.cols?buffer(data.byteLength,GPUBufferUsage.STORAGE):transient;
    if(mesh.cols)cache.set(positions,result);
    device.queue.writeBuffer(result,0,data);
    return result;
  }
  function topology(mesh) {
    if(corners.has(mesh))return corners.get(mesh);
    const data=new Float32Array(mesh.indices.length*3);
    const ids=new Uint32Array(data.buffer);
    for(let i=0;i<mesh.indices.length;i+=3) {
      const uv=mesh.cols?materialUV(mesh,i):null;
      for(let j=0;j<3;j++) {
        const k=(i+j)*3;
        ids[k]=mesh.indices[i+j];
        if(uv){data[k+1]=uv[j*2]/65536;data[k+2]=uv[j*2+1]/65536;}
      }
    }
    const result=mesh.cols?buffer(data.byteLength,GPUBufferUsage.VERTEX):surface;
    if(mesh.cols)corners.set(mesh,result);
    device.queue.writeBuffer(result,0,data);
    return result;
  }
  function draw(encoder,scene,light,title=false,mask=null,invert=0,gain=256,dynamic=null) {
    const {camera,meshes,morph,sprites,height=0,tick=0}=scene;
    if(dynamic)device.queue.writeBuffer(maps,dynamicOffset,dynamic);
    device.queue.writeBuffer(settings,0,new Int32Array([Number(title),light,invert,gain]));
    const pass=encoder.beginRenderPass({
      colorAttachments:[{view:color,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}],
      depthStencilAttachment:{view:depth,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}
    });
    const transform=camera.rows.flatMap((row,i)=>[...row,camera.translation[i]]);
    function uniform(index,weight,material) {
      const data=new Float32Array(24);
      /*stereo*/data[20]=separation(pixels);/*mono*/
      data.set([...transform,camera.focal,weight,height,tick]);
      new Uint32Array(data.buffer).set(material,16);
      device.queue.writeBuffer(cameras[index],0,data);
      return cameras[index];
    }
    meshes.forEach((mesh,i)=>{
      if(!mesh.indices.length)return;
      if(mesh.profile) {
        const {params,repeat,tunnel=false}=mesh.profile;
        device.queue.writeBuffer(profile,0,new Float32Array(params));
        const view=uniform(i,0,[addresses[mesh.material],...repeat,Number(tunnel)]);
        pass.setPipeline(revolution);
        pass.setBindGroup(0,bind(revolution,[[0,view],[1,maps],[2,settings],[8,profile]]));
        pass.draw(3);
        return;
      }
      if(mesh.backdrop) {
        const {radius,repeat}=mesh.backdrop;
        const view=uniform(i,radius,[addresses[mesh.material],...repeat,0]);
        pass.setPipeline(sphere);
        pass.setBindGroup(0,bind(sphere,[[0,view],[1,maps],[2,settings]]));
        pass.draw(3);
        return;
      }
      pass.setPipeline(pipeline);
      const pair=i===1?morph:null;
      const normals=pair?.fixed?mesh.normals:undefined;
      const a=vertices(pair?.a??mesh,normals),b=pair?vertices(pair.b,normals):a;
      const view=uniform(i,pair?.t??0,[addresses[mesh.material],Number(!mesh.cols||!!mesh.seamUV),Number(i===2),0]);
      pass.setBindGroup(0,bind(pipeline,[[0,view],[1,maps],[2,settings],[3,a],[4,b]]));
      pass.setVertexBuffer(0,topology(mesh));
      pass.draw(mesh.indices.length);
    });
    if(sprites) {
      const {seeds,program,count}=sprites;
      if(!random.has(seeds)) {
        const data=buffer(seeds.byteLength,GPUBufferUsage.STORAGE);
        device.queue.writeBuffer(data,0,seeds);
        random.set(seeds,data);
      }
      pass.setPipeline(drops);
      pass.setBindGroup(0,bind(drops,[[0,uniform(3,0,[0,0,0,program])],[5,random.get(seeds)]]));
      pass.draw(4,count);
    }
    pass.end();
    finish(encoder,mask);
  }
  function finish(encoder,mask) {
    const post=encoder.beginComputePass();
    post.setPipeline(resolve);
    post.setBindGroup(0,output);
    post.dispatchWorkgroups(200,150);
    if(mask)composite(post,mask);
    post.end();
  }
  eyeOffsets.set(draw,eyeOffsets.get(pixels));
  return Object.assign(draw,resources,{color,depth,resolve:finish,segments:(meshes,scene)=>({meshes,...scene})});
}
