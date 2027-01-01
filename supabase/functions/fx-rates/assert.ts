// 不依賴外部套件的簡單斷言（與 image-studio 測試相同做法）
const show = (v: unknown) => JSON.stringify(v);
export function assert(c: unknown, msg = '斷言失敗'): asserts c { if (!c) throw new Error(msg); }
export function assertEquals(a: unknown, b: unknown) { if (show(a) !== show(b)) throw new Error(`預期 ${show(b)}，實際 ${show(a)}`); }
export function assertMatch(s: string, re: RegExp) { if (!re.test(s)) throw new Error(`「${s}」不符合 ${re}`); }
export function assertThrows(fn: () => unknown, _e: unknown, includes: string) {
  try { fn(); } catch (e) { if (String((e as Error).message).includes(includes)) return; throw new Error(`錯誤訊息不含「${includes}」：${(e as Error).message}`); }
  throw new Error('預期丟出錯誤');
}
export async function assertRejects(fn: () => Promise<unknown>, _e: unknown, includes: string) {
  try { await fn(); } catch (e) { if (String((e as Error).message).includes(includes)) return; throw new Error(`錯誤訊息不含「${includes}」：${(e as Error).message}`); }
  throw new Error('預期丟出錯誤');
}
