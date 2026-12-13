import {cubeRenderer} from './cubes.js';
// Decode the original primitive programs into a compact list of analytic
// distance functions. Rod entries store the two ends of each capsule.
export function distanceProgram(image,pc) {
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=()=>{pc+=4;return view.getFloat32(pc-4,true);};
  const vector=()=>[number(),number(),number()];
  const shapes=[];
  let flags=0;
  while(image[pc]) {
    const op=image[pc++];
    if(op===4){flags=image[pc++];continue;}
    const offset=shapes.length;

    if(op===1||op===2) {
      const center=vector(),major=op===2?number():0,radius=number(),stretch=number();
      shapes.push([...center,major,0,1/stretch,128/radius,0]);
    } else if(op===3) {
      const count=image[pc++],radius=number();
      for(let j=0;j<count;j++) {
        const axis=vector();
        pc+=12;
        const unit=axis.map(v=>v/Math.hypot(...axis));
        shapes.push([...unit,50,3200,0,160/radius,0]);
      }
    } else throw Error('Unsupported distance primitive '+op);
    // A union of capsules is one term in the original density sum.
    shapes[offset][7]=shapes.length-offset;
    for(let i=offset;i<shapes.length;i++)shapes[i].push(op,flags,0,0);
  }
  return {shapes};
}

// Specialize the small, fixed scene programs once. No per-sample bytecode interpreter is needed.
export function fieldSource(programs) {
  const num=x=>Math.fround(x).toExponential(9);
  const vector=xyz=>'vec3f('+xyz.map(num).join(',')+')';
  let code='fn density(p:vec3f,start:u32)->f32 { switch start {\n';
  for(const {start,shapes} of programs) {
    code+='case '+start+'u:{var sum=0.;\n';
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
      code+='{let level=255.-'+d+'*'+num(gain)+';\n';
      let value='positive(level)';
      if(flags&2)value='(255.-'+value+')';
      if(flags&1)value='(255.-positive(255.-'+value+'-sum))';
      if(flags&4)value='max('+value+',sum)';
      if(flags&8)value='min('+value+',sum)';
      code+='sum='+value+';}\n';
      i+=n;
    }
    code+='return sum;}\n';
  }
  return code+'default:{return 0.;}}}\n';
}

export async function volumePass(device,image,draw,mode) {
  const shiva=[0x538d2,0x53929,0x539bf];
  const second=[0x52f77,0x52f93,0x52fab,0x52fda,0x53087,0x53104];
  const programs=[...shiva,...second].map((pc,start)=>({...distanceProgram(image,pc),start}));
  draw.cubes??=cubeRenderer(device,draw,fieldSource(programs));
  const cubes=await draw.cubes;
  const view=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const number=pc=>view.getFloat32(pc,true);
  if(mode===1)return (encoder,camera,age,light)=>cubes(encoder,camera,[
    0,1,light,number(0x54010)+age*number(0x54018),(128/number(0x53eac))**8,number(0x53ecc)/1024,0,
    0,0,256,0,...[0x53c8d,0x53c91,0x53c95,0x53c89].map(number)
  ],false);
  const sequence=mode?image.subarray(0x53857,0x53866):image.subarray(0x53c24,0x53c30);
  const speed=mode?1/2048:number(0x53c20)/1024;
  return (encoder,camera,age,light,tick=0,fade=256)=>{
    const phase=age*speed,index=Math.floor(phase);
    const at=i=>sequence[i%sequence.length]+(mode?3:0);
    cubes(encoder,camera,[phase-index,0,light,at(index),0,at(index+1),0,
      128+100*Math.sin(tick*.0017),128+100*Math.sin(tick*.0011),fade,0],!!mode);
  };
}
