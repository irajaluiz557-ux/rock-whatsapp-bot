import test from 'node:test';
import assert from 'node:assert/strict';
import {AUDIO_UPLOAD_MAX,VIDEO_UPLOAD_MAX,VIDEO_SEND_MAX,videoBitrate,videoArgs} from '../lib/video.mjs';
test('vídeo tem limite próprio e bitrate reduzido conforme duração',()=>{
 assert.equal(AUDIO_UPLOAD_MAX,20*1024*1024);
 assert.equal(VIDEO_UPLOAD_MAX,100*1024*1024);
 assert.ok(VIDEO_SEND_MAX<VIDEO_UPLOAD_MAX);
 assert.ok(videoBitrate(300)<videoBitrate(30));
 assert.throws(()=>videoBitrate(601));
 const args=videoArgs('source','dest',60);
 assert.ok(args.includes('libx264'));assert.ok(args.includes('+faststart'));assert.ok(!args.includes('-fs'));assert.ok(!args.includes('-t'));
});
