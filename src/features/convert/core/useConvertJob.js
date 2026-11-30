// 轉檔流程狀態：尚未上傳 → 已上傳（分析中／待選格式）→ 準備轉檔 → 轉檔中 → 成功／失敗／已取消
// 負責：檔案檢查與格式辨識、執行與取消、進度、結果的 Blob URL 建立與釋放
import { useCallback, useEffect, useRef, useState } from 'react';
import { CATEGORIES, FORMATS, categoryOf, fmtBytes, outputName } from './formats';
import { detectFormat } from './detect';
import { isAbort } from './text';
import { analyzeFile, convertFile } from '../converters';

export const STATUS = {
  empty: '尚未上傳', analyzing: '讀取中', uploaded: '已上傳', ready: '準備轉檔', running: '轉檔中', success: '轉檔成功', error: '轉檔失敗', fileError: '無法轉換', cancelled: '已取消',
};

export function useConvertJob(category) {
  const [state, setState] = useState({ status: 'empty' });
  const ctrl = useRef(null);
  const urlRef = useRef(null);
  const fileSeq = useRef(0);
  const runId = useRef(0); // 每次開始轉檔、換檔、移除都會遞增；舊的轉檔回來時不再更新畫面

  const revoke = () => { if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; } };
  const abortRunning = () => { ctrl.current?.abort(); ctrl.current = null; };
  useEffect(() => () => { abortRunning(); revoke(); }, []);

  const remove = useCallback(() => { fileSeq.current += 1; runId.current += 1; abortRunning(); revoke(); setState({ status: 'empty' }); }, []);
  // 切換類別時清空
  useEffect(() => { remove(); }, [category, remove]);

  const setFile = useCallback(async (file) => {
    abortRunning(); revoke(); runId.current += 1;
    const seq = ++fileSeq.current;
    const cat = categoryOf(category);
    const base = { file, status: 'analyzing' };
    setState(base);
    if (!file.size) { setState({ ...base, status: 'error', phase: 'file', error: '檔案是空的（0 bytes）' }); return; }
    const det = await detectFormat(file);
    if (seq !== fileSeq.current) return;
    if (det.unknown || !FORMATS[det.format]) {
      setState({ ...base, status: 'error', phase: 'file', error: `不支援這個檔案格式${det.byExt ? `（副檔名是 .${det.byExt}，但內容無法辨識，檔案可能已損毀）` : '（無法辨識檔案內容）'}。${cat.label}轉檔支援：${cat.inputs.map((f) => FORMATS[f].label).join('、')}` });
      return;
    }
    const other = FORMATS[det.format].category;
    if (other !== category) {
      setState({ ...base, src: det.format, status: 'error', phase: 'file', suggest: other, error: `這是${FORMATS[det.format].label}檔，屬於「${categoryOf(other).label}」轉檔。` });
      return;
    }
    if (file.size > cat.maxSize) {
      setState({ ...base, src: det.format, status: 'error', phase: 'file', error: `檔案大小 ${fmtBytes(file.size)} 超過${cat.label}轉檔上限 ${fmtBytes(cat.maxSize)}` });
      return;
    }
    setState({ ...base, src: det.format, mismatch: det.mismatch ? det.byExt : null });
    let info = {};
    try { info = await analyzeFile(category, file, det.format); } catch (e) {
      if (seq !== fileSeq.current) return;
      setState({ ...base, src: det.format, status: 'error', phase: 'file', error: e.message || '無法讀取這個檔案' });
      return;
    }
    if (seq !== fileSeq.current) return;
    setState((s) => ({ ...s, status: 'uploaded', info }));
  }, [category]);

  const start = useCallback(async (target, params) => {
    const s0 = state;
    if (!s0.file || !s0.src || ['running', 'analyzing'].includes(s0.status)) return;
    abortRunning(); revoke();
    const id = ++runId.current;
    const c = new AbortController(); ctrl.current = c;
    const t0 = performance.now();
    setState((s) => ({ ...s, status: 'running', progress: 0, stage: 'prepare', error: null, result: null }));
    const onProgress = (p) => setState((s) => (s.status === 'running' ? { ...s, progress: Math.max(s.progress || 0, Math.min(1, p)) } : s));
    const onStage = (stage, p) => setState((s) => (s.status === 'running' ? { ...s, stage, engineProgress: p ?? s.engineProgress } : s));
    try {
      const r = await convertFile(category, { file: s0.file, src: s0.src, target, params, info: s0.info, onProgress, onStage, signal: c.signal });
      if (id !== runId.current) return;
      if (c.signal.aborted) throw new DOMException('已取消', 'AbortError');
      revoke();
      const url = URL.createObjectURL(r.blob);
      urlRef.current = url;
      setState((s) => ({ ...s, status: 'success', progress: 1, result: { ...r, url, target, settings: JSON.stringify({ target, params }), size: r.blob.size, name: outputName(s0.file.name, FORMATS[target].ext), elapsed: performance.now() - t0 } }));
    } catch (e) {
      if (id !== runId.current) return;
      if (isAbort(e) || c.signal.aborted) setState((s) => ({ ...s, status: 'cancelled', progress: 0 }));
      else {
        console.error(e);
        setState((s) => ({ ...s, status: 'error', phase: 'convert', error: e?.message || '轉檔失敗' }));
      }
    } finally { if (ctrl.current === c) ctrl.current = null; }
  }, [category, state]);

  const cancel = useCallback(() => abortRunning(), []);

  return { ...state, setFile, remove, start, cancel };
}

export { CATEGORIES };
