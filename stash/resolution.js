// The original 320×200 VGA raster is displayed at 4:3.
export function raster(pixels) {
  const hd=pixels.size===1600*1200*4;
  return {sx:hd?5:1,sy:hd?6:1,detail:hd?2:1,groups:pixels.size/256};
}
