import {XmPlayer} from '../lib/xm.js';
import {openingTick} from './opening.js';

// The first order change enters the scene setup. One more flip occurs
// before the first projected frame. Later cues are read at frame start.
export function knotTimeline(image,xm) {
  return sceneTimeline(image,xm,0xb1,0x400,1);
}

export function sceneTimeline(image,xm,pc,end,delay=0) {
  const song=new XmPlayer(xm);
  const data=new DataView(image.buffer,image.byteOffset,image.byteLength);
  const events=[];
  let start;
  for(let n=0;n<10000;n++) {
    const position=song.position*256+song.row;
    if(position>=data.getUint16(pc,true)) {
      const cue=data.getUint16(pc+2,true);
      if(start===undefined) start=n+delay;
      const frame=Math.max(0,n-start);
      if(cue===end) return {start,events,length:frame};
      events.push({cue,frame,tick:knotTick(frame,start)});
      pc+=4;
    }
    song.skip(960);
  }
  throw Error('XM did not reach the end of the sequence');
}

export function knotTick(frame,start) {
  return openingTick(frame+start-2)-openingTick(start-2);
}

// 1887 evaluates the active fade before reading this frame's cue.
export function knotLight(tick,events) {
  let from=255,to=-160,speed=412,start=-22;
  for(const event of events) {
    if(event.tick>=tick) break;
    const c=event.cue;
    if(c>=0x200 && c<=0x250) [from,to,speed]=[95,-40,481];
    else if(c===0x300) [from,to,speed]=[255,-60,317];
    else if(c===0x320) [from,to,speed]=[-60,255,60];
    else if(c===0x380) [from,to,speed]=[255,-100,200];
    else continue;
    start=event.tick;
  }
  return from+((Math.min(1048576,(tick-start)*speed)*(to-from))>>20);
}
