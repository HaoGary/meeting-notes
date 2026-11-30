// FFmpeg.wasm（單執行緒核心）：影片 AVI、音訊轉檔使用
// - 核心檔約 31 MB，第一次使用時下載並顯示進度；之後由瀏覽器快取
// - 輸入檔以 WORKERFS 掛載，不複製進 WASM 記憶體，可處理較大的檔案
// - 取消時直接終止 Worker，記憶體立即釋放；下次使用重新初始化
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

const base = () => new URL(`${import.meta.env.BASE_URL}ffmpeg/`, window.location.href).href;
let instance = null; // { ffmpeg, ready }
let wasmUrl = null;

async function getFFmpeg(onStage) {
  if (instance) return instance.ready;
  const ffmpeg = new FFmpeg();
  const ready = (async () => {
    if (!wasmUrl) {
      onStage?.('engine', 0);
      wasmUrl = await toBlobURL(`${base()}ffmpeg-core.wasm`, 'application/wasm', true, (e) => {
        if (e.total > 0) onStage?.('engine', e.received / e.total);
      }).catch(() => { throw new Error('轉檔引擎下載失敗，請檢查網路後再試一次'); });
    }
    await ffmpeg.load({ coreURL: `${base()}ffmpeg-core.js`, wasmURL: wasmUrl });
    return ffmpeg;
  })();
  instance = { ffmpeg, ready };
  ready.catch(() => { instance = null; });
  return ready;
}
export function resetFFmpeg() {
  if (instance) { instance.ready.then((f) => f.terminate()).catch(() => {}); instance = null; }
}

// 執行一次轉檔：args 中以 {in} / {out} 代表輸入、輸出路徑
export async function runFFmpeg({ file, outExt, args, onProgress, onStage, signal, duration }) {
  const ffmpeg = await getFFmpeg(onStage);
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  onStage?.('convert');
  const dir = `/in${Date.now()}`;
  const inName = `${dir}/${file.name}`;
  const outName = `/out${Date.now()}.${outExt}`;
  const logs = [];
  const onLog = ({ message }) => {
    logs.push(message); if (logs.length > 40) logs.shift();
    // 備援進度：從 log 的 time= 推算（部分格式 progress 事件不準）
    const m = duration && /time=(\d+):(\d+):(\d+\.\d+)/.exec(message);
    if (m) onProgress(Math.min(0.99, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / duration));
  };
  const onProg = ({ progress }) => { if (progress > 0 && progress <= 1 && !duration) onProgress(Math.min(0.99, progress)); };
  const abort = () => resetFFmpeg();
  signal?.addEventListener('abort', abort, { once: true });
  ffmpeg.on('log', onLog); ffmpeg.on('progress', onProg);
  try {
    await ffmpeg.createDir(dir);
    await ffmpeg.mount('WORKERFS', { files: [file] }, dir);
    const code = await ffmpeg.exec(['-hide_banner', '-y', ...args.map((a) => (a === '{in}' ? inName : a === '{out}' ? outName : a))]);
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (code !== 0) throw new Error(explain(logs));
    const data = await ffmpeg.readFile(outName);
    if (!data?.length) throw new Error('轉檔沒有產生任何內容，來源檔可能不含可轉換的音訊或影像');
    await ffmpeg.deleteFile(outName).catch(() => {});
    return data;
  } catch (e) {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
    if (/memory|OOM|Aborted\(\)/i.test(e?.message || '')) { resetFFmpeg(); throw new Error('檔案太大，瀏覽器記憶體不足。請改用較小的檔案或降低解析度。'); }
    throw e;
  } finally {
    signal?.removeEventListener('abort', abort);
    {
      ffmpeg.off('log', onLog); ffmpeg.off('progress', onProg);
      await ffmpeg.unmount(dir).catch(() => {});
      await ffmpeg.deleteDir(dir).catch(() => {});
    }
  }
}

// 把 FFmpeg 的錯誤訊息翻成看得懂的原因
function explain(logs) {
  const t = logs.join('\n');
  if (/Invalid data found|moov atom not found|could not find codec parameters/i.test(t)) return '檔案內容無法解析，可能已損毀或格式不正確';
  if (/does not contain any stream|Output file does not contain any stream|matches no streams/i.test(t)) return '來源檔沒有可轉換的音訊或影像';
  if (/Unknown encoder|Encoder not found/i.test(t)) return '這個瀏覽器版本的轉檔引擎不支援所選的編碼';
  if (/Decoder .* not found|unsupported codec/i.test(t)) return '來源檔使用的編碼不支援';
  const last = logs.filter((l) => /error|invalid|failed/i.test(l)).pop();
  return `轉檔失敗${last ? `：${last.trim().slice(0, 160)}` : ''}`;
}
