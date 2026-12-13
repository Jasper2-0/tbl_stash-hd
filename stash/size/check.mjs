import {readFileSync} from 'node:fs';
import {textureImage} from '../textures.js';
import {synth} from './probe.js';
const image=textureImage(readFileSync('data/stash.ixa'));
const v=new DataView(image.buffer,image.byteOffset);
const tracks=synth(image);
for(let [i,x] of tracks.entries()){
 const ref=readFileSync('out/stash/'+(i+1)+'.xm');
 const p=i?0x5563d:0x55505;
 const offs=Array.from({length:v.getUint32(p-8,true)},(_,i)=>v.getUint32(p+4*i,true)).filter(Boolean);
 let errors=0;
 console.log(i+1,x.length,ref.length,offs.map((o,k)=>{
   let count=0;
   for(let j=o;j<(offs[k+1]??x.length);j++)if(x[j]!==ref[j])count++;
   errors+=count;
   return count;
 }).join(','),errors);
 if(!ref.equals(x))process.exitCode=1;
}
