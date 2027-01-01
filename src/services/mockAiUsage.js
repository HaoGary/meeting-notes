// AI 使用歷程（預覽模式）：規則同 migration 20270110090000_ai_usage_history.sql
// - 合併圖轉向量（db.aiUsage）、AI 圖像工作室（db.imageStudioUsage）、競品分析（db.competitor.agentRuns，以專案建立者歸屬）、
//   AI 市場情報（db.intel.collect、db.intel.research，規則同 migration 20270122090000）
// - 有「檢視 AI 使用歷程」者看所有人，其他人只看自己
// - 預覽資料的使用紀錄沒有對應預扣編號，扣點以目前匯率與倍率換算（正式版取自實際預扣與結算）
import { walletTwd } from './mockWallet';

const dayStart = (d) => Date.parse(`${d}T00:00:00+08:00`);
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const r2 = (n) => Math.round(n * 100) / 100;
const STATUS = { success: 'completed', done: 'completed', skipped: 'canceled', running: 'in_progress', pending: 'in_progress' };
const itemOf = (u) => (u.kind === 'remove_bg' ? '去背' : u.kind === 'upscale' || /upscale/.test(u.model) ? '放大' : /\/layers$/.test(u.model) ? '拆圖層' : /analyze$/.test(u.model) ? '圖片辨識' : '生成圖片');

export function createAiUsageApi({ getDb, me, delay, ApiError, can }) {
  const rows = () => {
    const db = getDb();
    const w = db.wallet; const rate = (db.costs?.rates || []).filter((x) => x.currency === 'USD').sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0]?.rate ?? 33.11;
    const twd = (usd, status) => (!w || status === 'failed' || status === 'canceled' || status === 'error' || status === 'nsfw' ? (w ? 0 : null) : walletTwd(usd, rate, w.cfg.markup));
    const name = (id) => db.users.find((x) => x.id === id)?.name ?? null;
    const out = [];
    (db.aiUsage || []).forEach((v, i) => out.push({ tool: 'vectorize', ref: `v${i}-${v.at}`, user_id: v.userId, at: v.at, item: 'AI 圖片向量化', model: 'recraft/vectorize', qty: 1, tokens: null, status: 'completed', usd: 0.01 }));
    (db.imageStudioUsage || []).forEach((u, i) => {
      const status = STATUS[u.status] || u.status;
      out.push({ tool: 'image_studio', ref: `i${i}-${u.at}`, user_id: u.userId ?? null, at: u.at, item: itemOf(u), model: u.model, qty: u.images || 1,
        tokens: u.inputTokens != null ? u.inputTokens + (u.outputTokens || 0) : null, status, usd: Number(u.usd) || 0 });
    });
    const c = db.competitor;
    (c?.agentRuns || []).forEach((r) => {
      const p = c.projects?.find((x) => x.id === r.projectId);
      out.push({ tool: 'competitor', ref: r.id, user_id: p?.createdBy ?? null, at: r.startedAt || r.finishedAt || p?.createdAt, item: [p?.name || '已刪除專案', r.agent].join('・'),
        model: r.model, qty: 1, tokens: (r.tokensIn || 0) + (r.tokensOut || 0), status: STATUS[r.status] || r.status, usd: Number(r.costUsd) || 0, noCharge: true });
    });
    // AI 市場情報：新聞收集（手動歸送出者、排程歸主題建立者）與深度研究；不扣點
    const it = db.intel; const topicOf = (id) => it?.topics?.find((t) => t.id === id);
    (it?.collect || []).filter((r) => r.status !== 'skipped').forEach((r) => {
      const t = topicOf(r.topicId);
      out.push({ tool: 'market_intel', ref: r.id, user_id: r.requestedBy ?? t?.owner ?? null, at: r.createdAt, item: [t?.name || '已刪除主題', r.trigger === 'manual' ? '新聞收集' : '新聞收集（排程）'].join('・'),
        model: r.model || null, qty: 1, tokens: null, status: STATUS[r.status] || r.status, usd: Number(r.costUsd) || 0, noCharge: true });
    });
    (it?.research?.items || []).forEach((d) => {
      const t = topicOf(d.topicId);
      out.push({ tool: 'market_intel', ref: d.id, user_id: d.requestedById ?? null, at: d.startedAt || d.createdAt, item: `${t?.name || '已刪除主題'}・深度研究：${d.question.slice(0, 40)}`,
        model: d.agent, qty: 1, tokens: null, status: d.status === 'cancelled' ? 'canceled' : d.status === 'queued' || d.status === 'running' ? 'in_progress' : STATUS[d.status] || d.status, usd: Number(d.costUsd) || 0, noCharge: true });
    });
    return out.map(({ noCharge, ...x }) => ({ ...x, twd: noCharge ? null : twd(x.usd, x.status), user_name: name(x.user_id), at: new Date(x.at).toISOString() }));
  };
  const scope = async (userId) => {
    const u = await me(); const all = can(u, 'ai.usage_view');
    if (!all && userId && userId !== u.id) throw new ApiError(403, '沒有「檢視 AI 使用歷程」權限', { code: 'FORBIDDEN' });
    return { target: all ? userId : u.id, all };
  };
  const filter = (list, { target, from, to }) => {
    if (from && to && from > to) throw new ApiError(422, '開始日期不可晚於結束日期', { code: 'BAD_RANGE' });
    const a = from ? dayStart(from) : -Infinity; const b = to ? dayStart(to) + 864e5 : Infinity;
    return list.filter((x) => (!target || x.user_id === target) && Date.parse(x.at) >= a && Date.parse(x.at) < b);
  };
  return {
    async history({ userId = null, tool = null, from = null, to = null, limit = 50, offset = 0 } = {}) {
      await delay(120); const s = await scope(userId);
      if (tool && !['vectorize', 'image_studio', 'competitor', 'market_intel'].includes(tool)) throw new ApiError(422, '不支援的工具', { code: 'BAD_TOOL' });
      const t = filter(rows(), { target: s.target, from, to }).filter((x) => !tool || x.tool === tool).sort((x, y) => y.at.localeCompare(x.at) || x.ref.localeCompare(y.ref));
      const done = t.filter((x) => x.status === 'completed');
      return {
        total: t.length, canViewAll: s.all,
        totals: { count: t.length, images: done.filter((x) => x.tool === 'image_studio').reduce((n, x) => n + x.qty, 0), usd: r4(done.reduce((n, x) => n + x.usd, 0)), twd: r2(t.reduce((n, x) => n + (x.twd || 0), 0)) },
        rows: t.slice(Math.max(offset, 0), Math.max(offset, 0) + Math.min(Math.max(limit, 1), 200)),
      };
    },
    async summary({ from = null, to = null } = {}) {
      await delay(100); const s = await scope(null);
      const by = new Map();
      for (const x of filter(rows(), { target: s.target, from, to })) {
        const k = x.user_id ?? '';
        const g = by.get(k) || { user_id: x.user_id, user_name: x.user_name, count: 0, vectorize: 0, image_studio: 0, competitor: 0, market_intel: 0, usd: 0, twd: 0, last_at: x.at };
        g.count += 1; g[x.tool] += 1; if (x.status === 'completed') g.usd = r4(g.usd + x.usd); g.twd = r2(g.twd + (x.twd || 0)); if (x.at > g.last_at) g.last_at = x.at;
        by.set(k, g);
      }
      return [...by.values()].sort((a, b) => b.twd - a.twd || b.usd - a.usd);
    },
  };
}
