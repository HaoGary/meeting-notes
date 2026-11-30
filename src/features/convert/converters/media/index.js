// 影片與音訊轉檔
// - 影片 MP4 / MOV / WEBM 之間：Mediabunny + WebCodecs（硬體加速、邊讀邊轉，速度快、省記憶體）
//   瀏覽器不支援所需編碼、或會掉音軌時，自動改用 FFmpeg
// - 影片牽涉 AVI：FFmpeg.wasm
// - 音訊：轉 WAV 使用 Web Audio API（不需下載引擎）；其他格式使用 FFmpeg.wasm
import { FORMATS } from '../../core/formats';
import { throwIfAborted } from '../../core/text';
import { runFFmpeg } from './ffmpeg';

const mb = () => import('mediabunny');

// 讀取影片／音訊資訊（時長、解析度、編碼）；AVI 等 Mediabunny 不支援的格式回傳空物件
export async function analyzeMedia(file) {
  const M = await mb();
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    const info = {};
    info.duration = await input.computeDuration();
    const v = await input.getPrimaryVideoTrack();
    if (v) {
      info.width = await v.getDisplayWidth(); info.height = await v.getDisplayHeight();
      info.videoCodec = await (v.getCodec ? v.getCodec() : v.codec);
    }
    const a = await input.getPrimaryAudioTrack();
    if (a) {
      info.sampleRate = await (a.getSampleRate ? a.getSampleRate() : a.sampleRate);
      info.channels = await (a.getNumberOfChannels ? a.getNumberOfChannels() : a.numberOfChannels);
      info.audioCodec = await (a.getCodec ? a.getCodec() : a.codec);
    }
    info.hasAudio = !!a; info.hasVideo = !!v;
    return info;
  } catch { return {}; } finally { input.dispose?.(); }
}

const evenRound = (n) => Math.max(2, Math.round(n / 2) * 2);

async function checkDuration(blob, info, warnings) {
  if (!info?.duration) return;
  try {
    const out = await analyzeMedia(blob);
    if (out.duration && out.duration < info.duration * 0.9 - 0.5) {
      warnings.push(`轉出的長度（${out.duration.toFixed(1)} 秒）比來源短（${info.duration.toFixed(1)} 秒），來源檔可能不完整或部分損毀。`);
    }
  } catch { /* 無法分析時略過 */ }
}

// ── 影片 ─────────────────────────────────────────────
async function videoWithMediabunny({ file, target, params, info, onProgress, signal }) {
  const M = await mb();
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error('這個檔案沒有影像軌');
    const dw = await vt.getDisplayWidth(); const dh = await vt.getDisplayHeight();
    const H = params.resolution && params.resolution !== 'original' ? +params.resolution : 0;
    const resize = H && H < dh;
    const quality = { high: M.QUALITY_HIGH, medium: M.QUALITY_MEDIUM, low: M.QUALITY_LOW }[params.quality];
    const bitrate = +params.bitrate > 0 ? +params.bitrate * 1000 : quality;
    const transcode = resize || params.quality !== 'original' || +params.bitrate > 0;
    // 指定相容性最好的編碼：MP4 / MOV 用 H.264 + AAC，WEBM 用 VP9 + Opus（相同編碼且不需重新壓縮時直接複製）
    const vcodec = target === 'webm' ? 'vp9' : 'avc';
    const acodec = target === 'webm' ? 'opus' : 'aac';
    const video = {
      codec: vcodec,
      ...(resize ? { width: evenRound(dw * H / dh), height: evenRound(H), fit: 'contain' } : {}),
      ...(transcode ? { bitrate: bitrate || M.QUALITY_HIGH, forceTranscode: true } : {}),
    };
    const audio = params.audio === 'remove' ? { discard: true } : { codec: acodec, ...(transcode ? { bitrate: M.QUALITY_MEDIUM } : {}) };
    const format = { mp4: () => new M.Mp4OutputFormat({ fastStart: 'in-memory' }), mov: () => new M.MovOutputFormat(), webm: () => new M.WebMOutputFormat() }[target]();
    const output = new M.Output({ format, target: new M.BufferTarget() });
    const conversion = await M.Conversion.init({ input, output, video, audio, showWarnings: false });
    const lostAudio = params.audio !== 'remove' && info?.hasAudio !== false
      && conversion.discardedTracks.some((d) => d.track.type === 'audio' && d.reason !== 'discarded_by_user');
    if (!conversion.isValid || lostAudio) return null; // 交給 FFmpeg
    conversion.onProgress = (p) => onProgress(Math.min(0.99, p));
    const cancel = () => conversion.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try { await conversion.execute(); } finally { signal?.removeEventListener('abort', cancel); }
    throwIfAborted(signal);
    return new Blob([output.target.buffer], { type: FORMATS[target].mime });
  } finally { input.dispose?.(); }
}

function videoArgs(target, params) {
  const H = params.resolution && params.resolution !== 'original' ? +params.resolution : 0;
  const q = params.quality === 'original' ? 'high' : params.quality || 'medium';
  const kbps = +params.bitrate > 0 ? +params.bitrate : 0;
  const args = ['-i', '{in}', '-map', '0:v:0', '-map', '0:a:0?'];
  if (H) args.push('-vf', `scale=-2:'min(${H},ih)'`);
  if (target === 'webm') {
    args.push('-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', `${kbps || { high: 2500, medium: 1200, low: 600 }[q]}k`);
  } else if (target === 'avi') {
    args.push('-c:v', 'mpeg4', '-vtag', 'xvid', ...(kbps ? ['-b:v', `${kbps}k`] : ['-q:v', String({ high: 3, medium: 6, low: 10 }[q])]));
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', ...(kbps ? ['-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`] : ['-crf', String({ high: 20, medium: 26, low: 32 }[q])]));
  }
  if (params.audio === 'remove') args.push('-an');
  else if (target === 'webm') args.push('-c:a', 'libvorbis', '-q:a', '4');
  else if (target === 'avi') args.push('-c:a', 'libmp3lame', '-b:a', '160k');
  else args.push('-c:a', 'aac', '-b:a', '128k');
  if (target === 'mp4' || target === 'mov') args.push('-movflags', '+faststart');
  args.push('{out}');
  return args;
}

export async function convertVideo({ file, src, target, params, info, onProgress, onStage, signal }) {
  const warnings = [];
  if (src !== 'avi' && target !== 'avi' && typeof VideoEncoder !== 'undefined') {
    try {
      onStage?.('convert');
      const blob = await videoWithMediabunny({ file, target, params, info, onProgress, signal });
      if (blob) { await checkDuration(blob, info, warnings); return { blob, warnings, preview: { kind: 'video' }, engine: 'WebCodecs' }; }
    } catch (e) {
      if (e?.name === 'AbortError' || signal?.aborted) throw new DOMException('已取消', 'AbortError');
      if (/沒有影像軌/.test(e.message)) throw e;
      // 其他錯誤改用 FFmpeg 再試一次
    }
    warnings.push('這個瀏覽器不支援所需的影音編碼，已改用 FFmpeg 轉檔（速度較慢）。');
  }
  onProgress(0);
  const data = await runFFmpeg({ file, outExt: FORMATS[target].ext, args: videoArgs(target, params), onProgress, onStage, signal, duration: info?.duration });
  const blob = new Blob([data], { type: FORMATS[target].mime });
  if (target !== 'avi') await checkDuration(blob, info, warnings);
  return { blob, warnings, preview: { kind: target === 'avi' ? 'none' : 'video' }, engine: 'FFmpeg' };
}

// ── 音訊 ─────────────────────────────────────────────
function writeWav(buffer) {
  const ch = buffer.numberOfChannels; const sr = buffer.sampleRate; const n = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i += 1) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true);
  out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i += 1) for (let c = 0; c < ch; c += 1) { const s = Math.max(-1, Math.min(1, chans[c][i])); out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
async function wavWithWebAudio(file, params, onProgress, signal) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Ctx) return null;
  let decoded;
  try { decoded = await new Ctx(1, 1, 44100).decodeAudioData(await file.arrayBuffer()); } catch { return null; }
  throwIfAborted(signal);
  onProgress(0.5);
  const sr = params.sampleRate && params.sampleRate !== 'original' ? +params.sampleRate : decoded.sampleRate;
  const ch = params.channels && params.channels !== 'original' ? +params.channels : decoded.numberOfChannels;
  let buf = decoded;
  if (sr !== decoded.sampleRate || ch !== decoded.numberOfChannels) {
    const ctx = new Ctx(ch, Math.ceil(decoded.duration * sr), sr);
    const node = ctx.createBufferSource(); node.buffer = decoded; node.connect(ctx.destination); node.start();
    buf = await ctx.startRendering();
  }
  throwIfAborted(signal);
  onProgress(0.85);
  return writeWav(buf);
}

function audioArgs(target, params) {
  const q = params.quality || 'medium';
  const kbps = +params.bitrate > 0 ? +params.bitrate : 0;
  const args = ['-i', '{in}', '-vn', '-map', '0:a:0'];
  if (params.sampleRate && params.sampleRate !== 'original') args.push('-ar', String(params.sampleRate));
  if (params.channels && params.channels !== 'original') args.push('-ac', String(params.channels));
  const br = kbps || { high: 256, medium: 160, low: 96 }[q];
  if (target === 'mp3') args.push('-c:a', 'libmp3lame', ...(kbps ? ['-b:a', `${kbps}k`] : ['-q:a', String({ high: 0, medium: 3, low: 6 }[q])]));
  else if (target === 'aac') args.push('-c:a', 'aac', '-b:a', `${br}k`, '-f', 'adts');
  else if (target === 'm4a') args.push('-c:a', 'aac', '-b:a', `${br}k`, '-movflags', '+faststart');
  else if (target === 'ogg') args.push('-c:a', 'libvorbis', ...(kbps ? ['-b:a', `${kbps}k`] : ['-q:a', String({ high: 7, medium: 5, low: 2 }[q])]));
  else if (target === 'wav') args.push('-c:a', 'pcm_s16le');
  args.push('{out}');
  return args;
}

export async function convertAudio({ file, target, params, info, onProgress, onStage, signal }) {
  if (target === 'wav') {
    onStage?.('convert');
    const blob = await wavWithWebAudio(file, params, onProgress, signal);
    if (blob) { const warnings = []; await checkDuration(blob, info, warnings); return { blob, warnings, preview: { kind: 'audio' }, engine: 'Web Audio' }; }
  }
  const data = await runFFmpeg({ file, outExt: FORMATS[target].ext, args: audioArgs(target, params), onProgress, onStage, signal, duration: info?.duration });
  const blob = new Blob([data], { type: FORMATS[target].mime });
  const warnings = [];
  await checkDuration(blob, info, warnings);
  return { blob, warnings, preview: { kind: 'audio' }, engine: 'FFmpeg' };
}
