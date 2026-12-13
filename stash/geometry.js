// The first 3D program starts at 519ef. All addresses are relative to the
// unrelocated image. Keep the guest's f32 stores between x87 operations.
const f=Math.fround;
const tau=2*Math.PI;
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u];
function unit(vector) {
  const [x,y,z]=vector;
  const inv=1/Math.sqrt(z*z+y*y+x*x);
  return vector.map(v=>f(v*inv));
}

// Mesh records use structure-of-arrays here; the guest interleaves each
// vertex's position, normal, UV and projection in a 64-byte record.
function grid(cols,rows,sphere,material) {
  const size=cols*(rows+Number(sphere));
  const indices=[];
  for(let y=0;y<rows;y++) {
    const next=sphere ? y+1 : (y+1)%rows;
    for(let x=0;x<cols;x++) {
      const right=(x+1)%cols;
      const a=y*cols+x,b=y*cols+right,c=next*cols+right,d=next*cols+x;
      if(sphere) {
        if(y<rows-1) indices.push(a,c,d);
        if(y>0) indices.push(a,b,c);
      } else indices.push(a,b,c,a,c,d);
    }
  }
  return {cols,rows,material,indices:new Uint32Array(indices),positions:new Float32Array(size*3),
    uv:new Float32Array(size*2),normals:new Float32Array(size*3)};
}

function surfaceNormals({positions:p,indices, normals}) {
  // 571ac accumulates the unnormalised face cross product in face order.
  for(let i=0;i<indices.length;i+=3) {
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
    const edge=k=>[0,1,2].map(j=>f(p[k+j]-p[a+j]));
    const normal=cross(edge(b),edge(c));
    for(const k of [a,b,c]) for(let j=0;j<3;j++) normals[k+j]+=normal[j];
  }
  for(let i=0;i<normals.length;i+=3) {
    const x=normals[i],y=normals[i+1],z=normals[i+2];
    const scale=8388608/Math.sqrt(x*x+y*y+z*z);
    for(let j=0;j<3;j++) normals[i+j]*=scale;
  }
}

// 48746 builds the inward-facing textured sphere around the camera.
function sphere(n,args,material,repeat) {
  const mesh=grid(n*2,n,true,material);
  const step=f(Math.PI/n);
  const [x,y,z,r,ampU,freqU,ampV,freqV]=args;
  let index=0, v=0;
  for(let row=0;row<=n;row++,v=f(v+step)) {
    let u=0;
    for(let col=0;col<n*2;col++,u=f(u+step)) {
      const radius=f(r*(1+Math.sin(u*freqU)*ampU*Math.sin(v*freqV)*ampV));
      mesh.positions.set([x+Math.sin(v)*Math.cos(u)*radius,y+Math.cos(v)*radius,
        z+Math.sin(v)*Math.sin(u)*radius],index*3);
      mesh.uv.set([u*f(256/tau)*65536*repeat[0],v*f(256/Math.PI)*65536*repeat[1]],index*2);
      index++;
    }
  }
  if(r<0 && !x && !y && !z && !ampU && !ampV)mesh.backdrop={radius:-r,repeat};
  mesh.wrap=[repeat[0],0];
  return mesh;
}

// 48ea6 sweeps a varying radius around a trigonometric space curve.
// 49593 evaluates the center and 495b3 its analytic derivative.
function tube(cols,rows,args,material,repeat) {
  const mesh=grid(cols,rows,false,material);
  const [radius,ampU,freqU,ampV,freqV,twist]=args;
  const du=f(tau/cols),dv=f(tau/rows);
  let index=0,v=0;
  for(let row=0;row<rows;row++,v=f(v+dv)) {
    const center=[],tangent=[];
    for(let j=6;j<18;j+=4) {
      const [a,b,c,d]=args.slice(j,j+4);
      center.push(f(a*Math.sin(b*v)+c*Math.cos(d*v)));
      tangent.push(f(a*Math.cos(b*v)*b-c*Math.sin(d*v)*d));
    }
    const first=unit(cross(tangent,center).map(f));
    const second=unit(cross(tangent,first).map(f));
    let u=0;
    for(let col=0;col<cols;col++,u=f(u+du)) {
      const angle=u+v*twist;
      const r=radius+ampU*Math.sin(angle*freqU)+ampV*Math.sin(v*freqV);
      for(let j=0;j<3;j++) mesh.positions[index*3+j]=center[j]+
        (Math.cos(angle)*first[j]+Math.sin(angle)*second[j])*r;
      mesh.uv.set([u*f(256/tau)*65536*repeat[0],v*f(256/tau)*65536*repeat[1]],index*2);
      index++;
    }
  }
  mesh.wrap=repeat;
  return mesh;
}

// 48a43 builds an open cylinder between two rings. The final row
// has vertices only, and the last column wraps onto the first.
function cylinder(cols,rows,args,material,repeat,reference) {
  const mesh=grid(cols,rows+1,false,material);
  const direction=args.slice(3,6);
  const first=unit(cross(direction,reference).map(f));
  const second=unit(cross(first,direction).map(f));
  const du=f(tau/cols),dv=f(1/rows);
  const indices=[];
  for(let row=0,v=0;row<=rows;row++,v=f(v+dv)) {
    const radius=f(args[6]+v*(args[7]-args[6]));
    for(let col=0,u=0;col<cols;col++,u=f(u+du)) {
      const i=row*cols+col,j=row*cols+(col+1)%cols;
      for(let k=0;k<3;k++) mesh.positions[3*i+k]=args[k]+v*direction[k]+
        radius*(Math.cos(u)*first[k]+Math.sin(u)*second[k]);
      mesh.uv.set([u*f(256/tau)*65536*repeat[0],v*256*65536*repeat[1]],i*2);
      if(row<rows) indices.push(i,j+cols,j,i,i+cols,j+cols);
    }
  }
  mesh.indices=new Uint32Array(indices);
  mesh.rows=rows;
  mesh.cylinder={radius:args[6],angle:Math.atan2(first[2],first[0]),base:args[1],length:direction[1],repeat};
  mesh.wrap=[repeat[0],0];
  return mesh;
}

export function buildKnots(image,detail=1) {
  return buildMeshes(image,0x519ef,detail);
}

export function buildMeshes(image,pc,detail=1) {
  const data=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const meshes=[];
  let material=1,repeat=[1,1];
  const byte=()=>image[pc++];
  const subdivisions=()=>byte()*detail;
  function floats(n) {
    const values=Array.from({length:n},(_,i)=>data.getFloat32(pc+4*i,true));
    pc+=n*4;
    return values;
  }
  while(pc<image.length) {
    const op=byte();
    switch(op) {
      case 0: meshes.push(sphere(subdivisions(),floats(8),material,repeat)); break;
      case 1: material=byte(); break;
      case 2: repeat=[byte(),byte()]; break;
      case 3: return meshes;
      case 4: meshes.push(cylinder(subdivisions(),subdivisions(),floats(8),material,repeat,
        [0,4,8].map(i=>data.getFloat32(0x1a6c+i,true)))); break;
      case 7: {
        const b=meshes.pop(),a=meshes.at(-1),offset=a.positions.length/3;
        // Joined end caps have independent grids and UV periods.
        a.parts??=[{start:0,cols:a.cols,rows:a.rows,wrap:a.wrap}];
        a.parts.push({start:offset,cols:b.cols,rows:b.rows,wrap:b.wrap});
        for(const key of ["positions","normals","uv"]) a[key]=new Float32Array([...a[key],...b[key]]);
        a.indices=new Uint32Array([...a.indices,...b.indices.map(i=>i+offset)]);
        break;
      }
      case 8: case 9: case 10: {
        const p=meshes[byte()].positions;
        const [angle]=floats(1),c=f(Math.cos(angle)),s=f(Math.sin(angle));
        for(let i=0;i<p.length;i+=3) {
          const u=i+(op-7)%3,v=i+(op-6)%3;
          const x=p[u],y=p[v];
          p[u]=x*c-y*s;
          p[v]=x*s+y*c;
        }
        break;
      }
      case 11: meshes.push(structuredClone(meshes[byte()])); break;
      case 12: meshes.forEach(surfaceNormals); break;
      case 17: meshes.push(revolution(subdivisions(),subdivisions(),subdivisions(),subdivisions(),floats(5),material,repeat)); break;
      case 16: meshes.push(tube(subdivisions(),subdivisions(),floats(18),material,repeat)); break;
      default: throw Error('Unknown geometry operation at '+(pc-1).toString(16));
    }
  }
  throw Error('Unterminated geometry program');
}

// 5163f..5170c changes positions but leaves the initial normals and UVs.
export function morphKnots(image,meshes,transition,elapsed,gpu=false) {
  const data=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const source=i=>meshes[data.getUint32(0x519a3+4*(i%15),true)];
  const a=source(transition),b=source(transition+1);
  const t=Math.sin(Math.min(elapsed,1500)/data.getFloat32(0x519eb,true)*Math.PI*.5);
  if(gpu)return {a,b,t,fixed:true};
  const p=meshes[1].positions;
  for(let i=0;i<p.length;i++) p[i]=a.positions[i]*(1-t)+b.positions[i]*t;
}

// 51738 and 49769. A moving look-at target, with the eye pulled back
// toward the origin by the focal length. Matrix rows are rounded as in
// the original stores, before rotating the eye translation.
export function knotCamera(tick,zoom=800) {
  const phase=tick/1024*f(.9);
  const target=[f(Math.cos(phase)*800),f(Math.sin(phase)*800*f(.9)),f(Math.sin(phase)*800)];
  const focal=f(zoom/800*100);
  return lookAt(target,focal);
}

export function lookAt(target,focal,iterations=1,roll=0,eye=[0,0,0]) {
  for(let j=0;j<iterations;j++) {
    eye=unit(target.map((v,i)=>f(eye[i]-v))).map((v,i)=>f(target[i]+v*focal));
  }
  const [x,y,z]=target.map((v,i)=>f(v-eye[i]));
  const yaw=Math.PI-Math.atan2(x,z);
  const pitch=f(Math.PI*1.5)-Math.atan2(-Math.sqrt(x*x+z*z),y);
  const c=f(Math.cos(yaw)),s=f(Math.sin(yaw));
  const v=f(Math.cos(pitch)),w=f(Math.sin(pitch));
  const rows=[[c,0,s],[f(Math.sin(pitch)*s),v,f(-c*w)],[f(-s*v),w,f(c*v)]];
  if(roll) {
    const [a,b]=rows,cos=f(Math.cos(roll)),sin=f(Math.sin(roll));
    rows[0]=a.map((v,i)=>f(v*cos-b[i]*sin));
    rows[1]=b.map((v,i)=>f(v*cos+a[i]*sin));
  }
  const translation=rows.map(([a,b,c])=>f(-eye[0]*a+(-eye[1]*b-eye[2]*c)));
  return {rows,translation,focal};
}

// 55f50. The x coordinate carries 16 fractional bits through projection.
// Reflection UVs use the stored vertex normal, independent of translation.
export function projectMesh(mesh,{rows,translation,focal}) {
  const {positions:p,normals:n}=mesh;
  const result=new Float32Array(p.length/3*7);
  const axes=rows.map((r,j)=>r.map(v=>v*[65536,-1,1][j]));
  const shift=[translation[0]*65536,-translation[1],f(translation[2]+focal)];
  for(let i=0,k=0;i<p.length;i+=3,k+=7) {
    const [x,y,z]=axes.map(([a,b,c],j)=>(a*p[i]+shift[j])+(b*p[i+1]+c*p[i+2]));
    result[k+2]=z;
    if(nearestEven(z)<=16) continue;
    result[k]=x;
    result[k+1]=y;
    result[k+3]=160*65536+x*(focal/z);
    result[k+4]=100+y*(focal/z);
    for(let j=0;j<2;j++) {
      const [a,b,c]=rows[j];
      result[k+5+j]=8388608+(a*n[i]+(b*n[i+1]+c*n[i+2]));
    }
  }
  return result;
}

export function nearestEven(x) {
  const lo=Math.floor(x);
  return x-lo===.5 ? lo+(lo&1) : Math.round(x);
}

// 56ff8 culls before clipping. 566ec sorts only the pointers in the
// final pass, leaving depth values in their original submission order.
export function visibleFaces(meshes,camera) {
  const faces=[], projected=[];
  let base=0;
  for(const mesh of meshes) {
    const p=projectMesh(mesh,camera), indices=mesh.indices;
    projected.push(p);
    const flags=new Uint8Array(p.length/7);
    for(let i=0;i<flags.length;i++) {
      const x=p[i*7+3],y=p[i*7+4];
      flags[i]=p[i*7+2]<=16.5 ? 16 :
        (x<0?1:x>=320*65536?2:0)|(y<0?4:y>=200?8:0);
    }
    for(let i=0;i<indices.length;i+=3) {
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      const clip=flags[a]|flags[b]|flags[c];
      if(clip&16 || (flags[a]&flags[b]&flags[c])) continue;
      const x=p[c*7+3],y=p[c*7+4];
      const area=f((p[a*7+3]-x)*(p[b*7+4]-y)-(p[b*7+3]-x)*(p[a*7+4]-y));
      if(area<0 || Object.is(area,-0)) continue;
      const depth=nearestEven(p[a*7+2]+p[b*7+2]+p[c*7+2]);
      faces.push({index:base+i/3,depth,area,clip});
    }
    base+=indices.length/3;
  }
  faces.sort((a,b)=>(b.depth&65535)-(a.depth&65535));
  return {faces,projected};
}

// Events carry the timer value at which the XM cue was reached. The
// second group of morph triggers runs after projection on its first frame.
export function knotScene(image,meshes,tick,events,gpu=false) {
  let zoom=800,start=0,transition=0,sphereOnly=false;
  for(const event of events) {
    if(event.tick>tick) break;
    const age=tick-event.tick;
    const cue=event.cue;
    if(cue>=0x200 && cue!==0x320 && cue<0x380 && (cue<0x300 || age>0)) {
      transition++;
      start=event.tick;
    }
    if(cue===0x200) zoom=550+((age*300)>>>10);
    if(cue===0x220) zoom=600+((age*350)>>>10);
    if(cue===0x300 && age>0) zoom=520+((age*20)>>>10);
    if(cue===0x380) sphereOnly=true;
  }
  const morph=sphereOnly?null:morphKnots(image,meshes,transition,tick-start,gpu);
  const camera=knotCamera(tick,Math.min(800,zoom));
  const visible=meshes.slice(0,sphereOnly?1:2);
  return gpu?{camera,meshes:visible,morph}:{camera,...visibleFaces(visible,camera)};
}

// 49068 revolves a three-part profile. The end rings follow quadratic
// curves, and the final sector shares the first sector's vertices.
function revolution(inner,middle,outer,sectors,[r0,r1,r2,h0,h1],material,repeat) {
  const steps=inner+middle+outer,cols=steps+1;
  const mesh=grid(cols,sectors,true,material);
  const indices=[];
  mesh.revolution=true;
  const hole=r0/(inner+1);
  const inverseSlope=(height,span)=>1/Math.hypot(1,2*height/span);
  mesh.profile={repeat,params:[r0,r1,r2,hole,h0,h1,inverseSlope(h0,r0-hole),
    inverseSlope(h1,r2-r1),inner,middle,outer,steps]};
  mesh.positions=new Float32Array(cols*sectors*3);
  mesh.normals=new Float32Array(mesh.positions.length);
  mesh.uv=new Float32Array(cols*sectors*2);
  for(let j=0;j<sectors;j++) {
    const theta=j*tau/sectors;
    for(let i=0;i<cols;i++) {
      const index=j*cols+i;
      let radius,height;
      if(i<=inner) {
        radius=f((i+1)/(inner+1)*r0);
        height=((inner-i)/inner)**2*h0;
      } else if(i<inner+middle) {
        radius=f(r0+(r1-r0)*(i-inner)/middle);
        height=0;
      } else {
        const t=(i-inner-middle)/outer;
        radius=f(r1+t*(r2-r1));
        height=t*t*h1;
      }
      mesh.positions.set([Math.cos(theta)*radius,height,Math.sin(theta)*radius],index*3);
      mesh.uv.set([i/steps*repeat[0]*16777216,j/sectors*repeat[1]*16777216],index*2);
      if(i<steps) {
        const next=(j+1)%sectors*cols+i;
        indices.push(index,next,index+1,index+1,next,next+1);
      }
    }
  }
  mesh.indices=new Uint32Array(indices);
  mesh.wrap=[0,repeat[1]];
  return mesh;
}
