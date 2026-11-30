// 復原／重做：保存版面快照（最多 100 步）
// - set(next, { key })：相同 key 在 1 秒內連續修改（例如打字）合併成一步
// - begin() / preview(next) / commit()：拖拉或調整寬高時，過程中即時更新畫面，放開後才記為一步
import { useCallback, useRef, useState } from 'react';

const LIMIT = 100;
export default function useHistory(initial) {
  const [state, setState] = useState({ past: [], present: initial, future: [] });
  const last = useRef({ key: null, at: 0 });
  const snapshot = useRef(null);

  const set = useCallback((next, { key } = {}) => {
    setState((h) => {
      const value = typeof next === 'function' ? next(h.present) : next;
      if (value === h.present) return h;
      const now = Date.now();
      const merge = key && last.current.key === key && now - last.current.at < 1000;
      last.current = { key, at: now };
      return { past: merge ? h.past : [...h.past, h.present].slice(-LIMIT), present: value, future: [] };
    });
  }, []);
  const begin = useCallback(() => { setState((h) => { snapshot.current = h.present; return h; }); }, []);
  const preview = useCallback((next) => setState((h) => ({ ...h, present: typeof next === 'function' ? next(h.present) : next })), []);
  const commit = useCallback(() => {
    setState((h) => {
      const base = snapshot.current; snapshot.current = null; last.current = { key: null, at: 0 };
      if (!base || base === h.present || JSON.stringify(base) === JSON.stringify(h.present)) return base ? { ...h, present: h.present } : h;
      return { past: [...h.past, base].slice(-LIMIT), present: h.present, future: [] };
    });
  }, []);
  const cancel = useCallback(() => { setState((h) => { const base = snapshot.current; snapshot.current = null; return base ? { ...h, present: base } : h; }); }, []);
  const undo = useCallback(() => setState((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h)), []);
  const redo = useCallback(() => setState((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h)), []);
  const reset = useCallback((value) => setState({ past: [], present: value, future: [] }), []);
  return { schema: state.present, set, begin, preview, commit, cancel, undo, redo, reset, canUndo: state.past.length > 0, canRedo: state.future.length > 0 };
}
