export const AUDIO_UPLOAD_MAX=20*1024*1024;
export const VIDEO_UPLOAD_MAX=100*1024*1024;
export const VIDEO_SEND_MAX=15*1024*1024;
export const VIDEO_TARGET=13*1024*1024;
export const VIDEO_DURATION_MAX=600;
export const MP4_INPUT=['-protocol_whitelist','file,pipe','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2'];
export function videoBitrate(duration){
  if(!Number.isFinite(duration)||duration<=0||duration>VIDEO_DURATION_MAX)throw Error('O vídeo deve ter até 10 minutos.');
  return Math.max(100,Math.min(2200,Math.floor(VIDEO_TARGET*8/duration/1000)-64));
}
export function videoArgs(input,output,duration){
  const kbps=videoBitrate(duration);
  return ['-nostdin','-y','-threads','1','-filter_threads','1',...MP4_INPUT,'-i',input,
    '-map','0:v:0','-map','0:a:0?',
    '-vf',"scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24",
    '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p',
    '-b:v',kbps+'k','-maxrate',kbps+'k','-bufsize',(kbps*2)+'k','-threads','1',
    '-c:a','aac','-b:a','64k','-ac','1','-movflags','+faststart',output];
}
