import {hardwareRenderer} from './geometry-hd.js';
import {raster} from './resolution.js';
import {overlayPass} from './knot-overlay.js';
import {nearestEven} from './geometry.js';
import {generateTexture} from './textures.js';

const f=Math.fround;
const integer=x=>Math.abs(x)>2147483647.5?-2147483648:nearestEven(x)|0;
const stride=20;
import {colorBase} from './materials.js';
// 484da stores local coordinates on faces that cross a grid boundary.
export function faceUV(mesh,i) {
  const {indices,uv,cols,rows}=mesh;
  if(!cols) return [0,1,2].flatMap(k=>[uv[indices[i+k]*2],uv[indices[i+k]*2+1]]);
  const first=indices[i+(mesh.reversed?2:0)], wrapX=first%cols===cols-1;
  const tube=uv.length===2*cols*rows;
  const nextRow=((Math.floor(first/cols)+1)%rows)*cols;
  // The guest uses a bitwise test of the two wrapped grid offsets.
  const seam=mesh.revolution ? first>=cols*(rows-1) : tube ? (((first%cols+1)%cols)&nextRow)===0 : wrapX;
  const coords=seam && mesh.seamUV ? mesh.seamUV : uv;
  const values=[];
  for(let k=0;k<3;k++) {
    const j=indices[i+k];
    values.push(coords[2*j],coords[2*j+1]);
  }
  if(seam) {
    const local=mesh.reversed?[...values.slice(4),...values.slice(2,4),...values.slice(0,2)]:values.slice();
    let changed=false;
    for(let k=0;k<6;k++) local[k]%=16777216;
    for(let k=0;k<6;k++) {
      const j=(k+2)%6,diff=local[k]-local[j];
      if(nearestEven(Math.abs(diff))>=8388608) {
        changed=true;
        local[j]=f(local[j]+Math.sign(diff)*16777216);
      }
    }
    if(changed) return local;
  }
  return values;
}

// A grid seam is a jump from the last column/row back to zero.
// Preserve vertex order even on reversed faces. Normal-derived UVs
// (petals and isosurfaces) are continuous values, independent of the grid.
export function materialUV(mesh,i) {
  const {indices,uv}=mesh;
  const a=indices[i],b=indices[i+1],c=indices[i+2];
  const values=[uv[2*a],uv[2*a+1],uv[2*b],uv[2*b+1],uv[2*c],uv[2*c+1]];
  if(!mesh.wrap || mesh.seamUV)return values;
  const part=mesh.parts?.findLast(part=>a>=part.start)??mesh;
  const {cols,rows,wrap,start=0}=part;
  for(let axis=0;axis<2;axis++) {
    if(!wrap[axis])continue;
    const count=axis?rows:cols;
    const coord=j=>axis?Math.floor((j-start)/cols):(j-start)%cols;
    const u=coord(a),v=coord(b),w=coord(c);
    if(Math.min(u,v,w)!==0||Math.max(u,v,w)!==count-1)continue;
    const period=wrap[axis]*16777216;
    if(!u)values[axis]+=period;
    if(!v)values[axis+2]+=period;
    if(!w)values[axis+4]+=period;
  }
  return values;
}

// 5b1d0 and 5bb02. Keep x87 precision until each explicit float or
// integer store. Both halves share the long edge and its interpolants.
export function segments(meshes,{projected,faces},sx=1,sy=1) {
  const data=new Int32Array(faces.length*stride*2);
  let offset=0;
  for(const {index,area,sprite} of faces) {
    if(sprite) {
      const x=Math.round(sprite[0]*sx),y=Math.round(sprite[1]*sy);
      data.set([y,y+4*sy,y,0,x<<16,(x+4*sx)<<16],offset);
      offset+=stride;
      continue;
    }
    let m=0,i=3*index;
    while(i>=meshes[m].indices.length) i-=meshes[m++].indices.length;
    const mesh=meshes[m],p=projected[m],uv=sx>1?materialUV(mesh,i):faceUV(mesh,i);
    function vertex(k) {
      const j=mesh.indices[i+k]*7;
      return [p[j+4]*sy,p[j+3]*sx,uv[k*2],uv[k*2+1],p[j+5],p[j+6]];
    }
    let a=vertex(0),b=vertex(1),c=vertex(2);
    const step=[];
    for(let k=2;k<6;k++) {
      const numerator=f((b[k]-c[k])*(a[0]-c[0])-(a[k]-c[k])*(b[0]-c[0]));
      step.push(integer(numerator*(65536/(area*sx*sy))));
    }
    if(a[0]>=b[0]) [a,b]=[b,a];
    if(a[0]>=c[0]) [a,c]=[c,a];
    if(c[0]<b[0]) [b,c]=[c,b];
    const y0=integer(a[0]+.5),y1=integer(b[0]+.5),y2=integer(c[0]+.5);
    // 5c17f compares the first scanline address as an unsigned dword.
    // A very tall projected triangle can wrap below address zero, which
    // causes both halves to return before the vertical clipping loop.
    if(y2<=0 || y0>=200*sy || y0===y2 || 0x101000+y0/sy*640<0) continue;
    const inv=f(1/(c[0]-a[0])),t=f((y0-a[0])*inv);
    const initial=[],dy=[];
    for(let k=1;k<6;k++) {
      initial.push(integer(a[k]+(c[k]-a[k])*t));
      dy.push(integer((c[k]-a[k])*inv));
    }
    function half(v,w,start,end) {
      if(start>=end || start>=200*sy || end<=0) return;
      const slope=(w[1]-v[1])/(w[0]-v[0]);
      const short=integer(v[1]+(start-v[0])*f(slope));
      data.set([start,end,y0,colorBase[mesh.material],
        initial[0],short-Math.imul(integer(slope),start-y0),dy[0],integer(slope),
        ...initial.slice(1),...dy.slice(1),...step],offset);
      offset+=stride;
    }
    half(a,b,y0,y1);
    half(b,c,y1,y2);
  }
  return data.subarray(0,offset);
}

export async function meshRenderer(device,image,pixels,slots) {
  const {sx,sy,detail,groups}=raster(pixels);
  const code=await (await fetch(new URL('./mesh.wgsl',import.meta.url))).text();
  const filter=await (await fetch(new URL('./filtered.wgsl',import.meta.url))).text();
  const module=device.createShaderModule({code:code+'\n'+filter});
  const storage=(size,extra=0)=>device.createBuffer({size,usage:GPUBufferUsage.STORAGE|extra});
  const write=GPUBufferUsage.COPY_DST;

  const settings=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|write});
  const composite=await overlayPass(device,pixels);
  if(detail>1)return hardwareRenderer(device,pixels,{detail,sx,sy,maps:slots,settings,composite},materialUV,colorBase,filter);
  const factor=1;
  const maps=storage(colorBase[16]*factor+196608,write);
  for(const [slot,offset,length] of [[0,0,65536],...[1,3,4,5,9,10,12].map(i=>[i,colorBase[i],196608]),[14,458752,256*155*2]]) {
    device.queue.writeBuffer(maps,offset*factor,(slots?.get(slot)??generateTexture(image,slot)).subarray(0,length*(slot===14?1:factor)));
  }
  const triangles=storage(8192*stride*4,write),owner=storage(pixels.size,write);
  const buffers=[triangles,owner,maps,pixels,settings];
  const layout=device.createBindGroupLayout({entries:buffers.map((_,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,
    buffer:{type:['read-only-storage','storage','read-only-storage','storage','uniform'][binding]}
  }))});
  const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const pipelines=await Promise.all(['coverage','resolve','title'].map(entryPoint=>
    device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint,constants:{sx,sy}}})));
  const draw=(encoder,data,light,title=false,mask=null,invert=0,gain=256,dynamic=null)=>{
    if(dynamic) device.queue.writeBuffer(maps,colorBase[16]*factor,dynamic);
    const count=data.length/stride;
    device.queue.writeBuffer(triangles,0,data);
    device.queue.writeBuffer(settings,0,new Int32Array([count,light,invert,gain]));
    encoder.clearBuffer(owner);
    const pass=encoder.beginComputePass();
    pass.setBindGroup(0,group);
    pass.setPipeline(pipelines[0]);
    pass.dispatchWorkgroups(Math.ceil(count/32));
    pass.setPipeline(pipelines[1]);
    pass.dispatchWorkgroups(groups);
    if(title) {
      pass.setPipeline(pipelines[2]);
      pass.dispatchWorkgroups(155*4*sx*sy);
    }
    if(mask) composite(pass,mask);
    pass.end();
  };
  draw.segments=(meshes,scene)=>segments(meshes,scene,sx,sy);
  return Object.assign(draw,{detail,sx,sy,maps,settings,composite});
}
