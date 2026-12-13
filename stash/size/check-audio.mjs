import {XmPlayer} from '../../lib/xm.js';
import {readFileSync as read} from 'node:fs';
import assert from 'node:assert/strict';
const Packed=Function(read('out/stash-size/xm.js','utf8')+';return XmPlayer')();
for(const rate of [44100,48000])for(let i=1;i<=2;i++){
  const xm=read('out/stash/'+i+'.xm');
  const a=new XmPlayer(xm,rate),b=new Packed(xm,rate);
  const n=4096,block=()=>[new Float32Array(n),new Float32Array(n)];
  const x=block(),y=block();
  for(let k=0;k<rate*(i===1?190:83);k+=n) {
    for(const ch of [...x,...y])ch.fill(0);
    a.render(...x,n);b.render(...y,n);
    for(let j=0;j<2;j++)assert(Buffer.from(x[j].buffer).equals(Buffer.from(y[j].buffer)),'PCM mismatch '+k);
    assert.equal(a.position,b.position);assert.equal(a.row,b.row);
  }
  console.log('PCM and order/row match',i,rate);
}
