import {separation} from './stereo.js';
// Each crossing is encoded by its lower corner (xyz bits) and axis.
// Pair crossings around the negative corners on checkerboard faces.
// Both adjoining cubes then use exactly the same segments on that face.
export function cubeCases() {
  const cases=new Uint32Array(256*32);
  for(let mask=1;mask<255;mask++){
    const links=new Map();
    const connect=(a,b)=>{
      for(const [x,y] of [[a,b],[b,a]]) {
        if(!links.has(x))links.set(x,[]);
        links.get(x).push(y);
      }
    };
    for(let i=0;i<3;i++)for(const p of [0,1<<i]){
      const j=(i+1)%3,k=(i+2)%3,x=1<<j,y=1<<k;
      const corners=[p,p+x,p+x+y,p+y];
      const edges=[p+8*j,p+x+8*k,p+y+8*j,p+8*k];
      const active=edges.filter((_,n)=>((mask>>corners[n])^(mask>>corners[(n+1)%4]))&1);
      if(active.length===2)connect(...active);
      if(active.length===4)for(let n=0;n<4;n++)if(!(mask>>corners[n]&1))connect(edges[n],edges[(n+3)%4]);
    }
    const start=mask*32;
    while(links.size){
      const loop=[];
      let edge=links.keys().next().value;
      while(edge!==undefined){
        loop.push(edge);
        const adjacent=links.get(edge);
        links.delete(edge);
        edge=adjacent.find(v=>links.has(v));
      }
      for(let j=2;j<loop.length;j++){
        cases.set([loop[0],loop[j-1],loop[j]],start+1+cases[start]*3);
        cases[start]++;
      }
    }
  }
  return cases;
}

// Reuse the lattice and the indirect draw across all three sequences.
export async function cubeRenderer(device,draw,source) {
  const tables=cubeCases();
  const max=Math.max(...tables.filter((_,i)=>!(i%32)));
  if(max>8)throw Error('Triangle descriptor overflow');
  const storage=GPUBufferUsage.STORAGE;
  const buffer=(size,usage=storage)=>device.createBuffer({size,usage});
  const field=buffer(136**3*4);
  const triangles=buffer(128**3*max*4);
  const args=buffer(16,storage|GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_DST);
  const params=buffer(112,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
  const table=buffer(tables.byteLength,storage|GPUBufferUsage.COPY_DST);
  device.queue.writeBuffer(table,0,tables);
  const code=(await Promise.all(['cubes','filtered'].map(async name=>
    (await fetch(new URL('./'+name+'.wgsl',import.meta.url))).text()))).join('\n');
  const module=device.createShaderModule({code:code+source});
  const compute=entryPoint=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
  const [sample,emit,pipeline]=await Promise.all([compute('sampleField'),compute('emitTriangles'),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vertex'},
      fragment:{module,entryPoint:'shade',targets:[{format:'rgba8unorm'}]},
      depthStencil:{depthWriteEnabled:true,depthCompare:'less',format:'depth24plus'}})]);
  const bind=(pipeline,...buffers)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:buffers.map(([binding,buffer])=>({binding,resource:{buffer}}))});
  const tiles=buffer(34**3*4);
  const classify=await compute('classify');
  const coarse=bind(classify,[0,params],[8,tiles]);
  const samples=bind(sample,[0,params],[1,field],[8,tiles]);
  const cells=bind(emit,[0,params],[8,tiles],[7,table],[5,field],[2,triangles],[3,args]);
  const mesh=bind(pipeline,[0,params],[5,field],[6,triangles],[7,table],[4,draw.maps]);
  // Each octant reuses the 128³ triangle allocation and its four-cell halo.
  // Copy the uniforms in command order so the blocks share the same bindings.
  const blocks=buffer(8*112,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
  return (encoder,camera,values,clear)=>{
    /*stereo*/values[10]=separation(draw);/*mono*/
    const tiled=values[1]===1 && draw.juliaMesh;
    if(tiled){
      const uniforms=new Float32Array(8*28);
      for(let i=0;i<8;i++){
        const side=bit=>i&bit?512:-512;
        uniforms.set([...camera.rows.flatMap((row,j)=>[...row,camera.translation[j]]),
          camera.focal,Number(draw.adaptive),2,values[2],values[3],128/values[4]**.125,values[5],
          side(4),side(1),side(2),256,values[10],...values.slice(-4)],i*28);
      }
      device.queue.writeBuffer(blocks,0,uniforms);
    }else
    device.queue.writeBuffer(params,0,new Float32Array([
      ...camera.rows.flatMap((row,i)=>[...row,camera.translation[i]]),camera.focal,...values]));
    device.queue.writeBuffer(args,0,new Uint32Array([0,1,0,0]));
    const parts=tiled?8:1;
    for(let i=0;i<parts;i++){
      if(tiled){
        encoder.copyBufferToBuffer(blocks,i*112,params,0,112);
        encoder.clearBuffer(args,0,4);
      }
      // Julia traces the slice directly on a fullscreen triangle.
      if(!values[1] || tiled){
        const pass=encoder.beginComputePass();
        if(tiled && draw.adaptive){
          pass.setPipeline(classify);
          pass.setBindGroup(0,coarse);
          pass.dispatchWorkgroups(9,9,9);
        }
        pass.setPipeline(sample);
        pass.setBindGroup(0,samples);
        pass.dispatchWorkgroups(34,34,34);
        pass.setPipeline(emit);
        pass.setBindGroup(0,cells);
        pass.dispatchWorkgroups(32,32,32);
        pass.end();
      }
      if(clear)device.queue.writeBuffer(draw.settings,0,new Uint32Array(4));
      const raster=encoder.beginRenderPass({
        colorAttachments:[{view:draw.color,loadOp:clear?'clear':'load',storeOp:'store',clearValue:[0,0,0,1]}],
        depthStencilAttachment:{view:draw.depth,depthLoadOp:i?'load':'clear',depthClearValue:1,depthStoreOp:i+1<parts?'store':'discard'}
      });
      raster.setPipeline(pipeline);
      raster.setBindGroup(0,mesh);
      if(values[1] && !tiled)raster.draw(3);
      else raster.drawIndirect(args,0);
      raster.end();
    }
    draw.resolve(encoder);
  };
}
