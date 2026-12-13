// X is the same specialized FT2 player used to recover the visual cues.
export class XmAudio {
  constructor({onPosition}) {
    this.ctx=new AudioContext();
    this.report=onPosition;
  }
  async play(xm,generation){
    const c=this.ctx;
    if(!this.node){
      const resume=c.resume();
      const url=URL.createObjectURL(new Blob([X,`
registerProcessor("s",class extends AudioWorkletProcessor{
constructor(){super();this.port.onmessage=e=>{this.p=new XmPlayer(e.data,sampleRate);this.n=0;this.g=(this.g||0)+1}}
process(i,[o]){
let p=this.p
if(p){
p.render(...o,o[0].length)
if((this.n+=o[0].length)>=sampleRate/10){
this.n=0
this.port.postMessage({pos:p.position,row:p.row,generation:this.g})
}}
return true
}})`],{type:'text/javascript'}));
      await c.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      this.node=new AudioWorkletNode(c,'s',{outputChannelCount:[2]});
      this.node.port.onmessage=e=>this.report(e.data);
      this.node.connect(c.destination);
      await resume;
    }
    this.node.port.postMessage(xm);
  }
  close(){if(this.node)this.node.port.onmessage=null;this.ctx.close();}
  suspend(){return this.ctx.suspend();}
  resume(){return this.ctx.resume();}
}
