import {nearestEven as round} from './geometry.js';
const f=Math.fround;

// 49df4 evaluates primitive programs at 32³ lattice points. The gradient
// used later by the mesh builder comes from these quantized bytes.
export function volume(image,pc) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=()=>{pc+=4;return view.getFloat32(pc-4,true);};
  const cells=new Uint8Array(32768);
  let flags=0;
  while(image[pc]) {
    const op=image[pc++];
    if(op===4) {flags=image[pc++];continue;}
    let sample;
    if(op===1) {
      const x=number(),y=number(),z=number(),radius=number(),scale=number();
      sample=(a,b,c)=>255-128*Math.sqrt((a-x)**2+((b-y)/scale)**2+(c-z)**2)/radius;
    } else if(op===2) {
      const x=number(),y=number(),z=number(),major=number(),minor=number(),scale=number();
      sample=(a,b,c)=>{
        const radial=Math.sqrt((a-x)**2+(c-z)**2)-major;
        return 255-128*Math.sqrt(radial**2+((b-y)/scale)**2)/minor;
      };
    } else if(op===3) {
      const count=image[pc++],radius=number();
      const rods=[];
      for(let i=0;i<count;i++) {
        const axis=[number(),number(),number()];
        pc+=12;
        const inv=50/Math.sqrt(axis[0]**2+axis[1]**2+axis[2]**2);
        const point=axis.map(v=>f(v*inv));
        const dir=axis.map((v,k)=>f(f(v*inv*64)-point[k]));
        const norm=f(dir[0]**2+dir[1]**2+dir[2]**2);
        rods.push({point,dir,norm});
      }
      sample=(a,b,c)=>{
        let min=Infinity;
        for(const {point,dir,norm} of rods) {
          const x=a-point[0],y=b-point[1],z=c-point[2];
          const t=Math.max(0,Math.min(1,(x*dir[0]+y*dir[1]+z*dir[2])/norm));
          min=Math.min(min,(x-t*dir[0])**2+(y-t*dir[1])**2+(z-t*dir[2])**2);
        }
        return 255-160*f(Math.sqrt(min))/radius;
      };
    } else throw Error('Unknown volume operation '+op);
    for(let i=0;i<32768;i++) {
      const x=(i>>10)-16,y=((i>>5)&31)-16,z=(i&31)-16;
      let v=Math.max(0,round(sample(x*64,y*64,z*64)));
      if(flags&2) v^=255;
      if(flags&1) v=Math.min(255,v+cells[i]);
      if(flags&4) v=Math.max(v,cells[i]);
      if(flags&8) v=Math.min(v,cells[i]);
      cells[i]=v;
    }
  }
  return cells;
}

const corners=[0,1024,32,1056,1,1025,33,1057];
const edges=[[0,0],[0,1],[1,1],[2,0],[0,2],[1,2],[2,2],[3,2],[4,0],[4,1],[5,1],[6,0]];
const stride=[1024,32,1];

// 47668 expands the packed triangle table. 477be recursively follows
// intersected faces, sharing one vertex per crossed lattice edge.
export function surface(image,field,material=5,axis=0,sample=null,vertexBorder=false) {
  // The Julia evaluator fills only the cells touched by the traversal.
  // Its gradient callback (54020) spills the edge fraction to float32
  // whenever a neighboring lattice sample is missing.
  if(sample) field.fill(255);
  function fetchCell(i) {
    if(field[i]!==255) return false;
    field[i]=sample(i);
    return true;
  }
  const visited=new Uint8Array(32768),cache=new Int32Array(32768*3).fill(-1);
  const positions=[],normals=[],uv=[],indices=[];
  const scratch=new DataView(new ArrayBuffer(4));
  function vertex(base,edge) {
    const [corner,axis]=edges[edge];
    const a=base+corners[corner],b=a+stride[axis],key=3*a+axis;
    if(cache[key]>=0)return cache[key];
    const index=positions.length/3;
    cache[key]=index;
    let t=(128-field[a])/(field[b]-field[a]);
    if(sample) {
      for(const d of stride) {
        if(fetchCell(a+d) | fetchCell(a-d) | fetchCell(b+d) | fetchCell(b-d)) t=f(t);
      }
    }
    const g=[];
    for(let k=0;k<3;k++) {
      const d=stride[k],origin=((a/d&31)-16)*64;
      positions.push(origin+(k===axis?64*t:0));
      const u=(field[a+d]??0)-(field[a-d]??0),v=(field[b+d]??0)-(field[b-d]??0);
      g.push(u+(v-u)*t);
    }
    const scale=8388608/Math.sqrt(g[2]**2+g[1]**2+g[0]**2);
    normals.push(g[0]*scale,g[1]*scale,g[2]*scale);
    uv.push(g[0]*scale,g[1]*scale);
    if(vertexBorder && index<128) {
      // The +X neighbor at the grid edge aliases the first 128
      // vertex records, which are populated during traversal.
      const offset=33280+index*4;
      for(const k of [0,2,3]) {
        scratch.setFloat32(0,k===0?positions[index*3]:g[k-2]*scale,true);
        field[offset+k]=scratch.getUint8(0);
      }
    }
    return index;
  }
  function visit(base) {
    visited[base]=1;
    let mask=0;
    for(let j=0;j<8;j++) {
      const i=base+corners[j];
      if(sample) fetchCell(i);
      mask|=(field[i]>>7)<<j;
    }
    const p=0x5c738+mask*8;
    const count=image[p]&7;
    if(!count) return;
    const edge=i=>(image[p+(i>>1)]>>((i&1)*4))&15;
    for(let i=1;i<=count*3;i+=3) {
      const a=vertex(base,edge(i)),b=vertex(base,edge(i+1)),c=vertex(base,edge(i+2));
      indices.push(c,b,a);
    }
    function next(bits,d,ok) {
      if(ok && (mask&bits) && (mask&bits)!==bits && !visited[base+d])visit(base+d);
    }
    const x=base>>10,y=(base>>5)&31,z=base&31;
    next(240,1,z<30);
    next(15,-1,z>0);
    next(51,-32,y>0);
    next(204,32,y<30);
    next(85,-1024,x>0);
    next(170,1024,x<30);
  }
  for(let i=0;i<31;i++)visit(16*(1024+32+1)+(i-16)*stride[axis]);
  return {material,positions:new Float32Array(positions),normals:new Float32Array(normals),
    uv:new Float32Array(uv),indices:new Uint32Array(indices)};
}

export function morphVolume(image,fields,tick,border) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const phase=tick/1024*view.getFloat32(0x53c20,true);
  const index=Math.floor(phase);
  const from=fields[image[0x53c24+index%12]];
  const to=fields[image[0x53c24+(index+1)%12]];
  const weight=round((phase-index)*255);
  const field=new Uint8Array(32768+1024);
  for(let i=0;i<32768;i++) field[i]=(from[i]*(255-weight)+to[i]*weight)>>>8;
  if(border) field.set(border,33280);
  return surface(image,field);
}
