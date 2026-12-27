// AI工具 › 競品分析 › 專案頁：總覽、網站截圖、分析結果、功能流程、報告
import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, Checkbox, CircularProgress, FormControlLabel, IconButton, ListItemIcon, Menu, MenuItem, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import StopCircleOutlined from '@mui/icons-material/StopCircleOutlined';
import MoreVert from '@mui/icons-material/MoreVert';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import RefreshOutlined from '@mui/icons-material/Refresh';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import SmartToyOutlined from '@mui/icons-material/SmartToyOutlined';
import HourglassEmptyOutlined from '@mui/icons-material/HourglassEmptyOutlined';
import ErrorOutline from '@mui/icons-material/ErrorOutline';
import PageHeader from '../../components/common/PageHeader';
import PageError from '../../components/common/PageError';
import { AppDialog, ConfirmDialog, loadErrorMessage, useToast } from '../../components/common/ui';
import { useDevice } from '../../hooks/useDevice';
import { IS_SUPABASE } from '../../services/config';
import { isMarketMode, MAX_KEY_PAGES, MAX_MANUAL_SHOTS, MAX_SHOTS_PER_TARGET, TASK, isShotsProject, cleanFocus, isBusy, missingCoverage, parseKeyPages, quotaFailure, validateSettings } from '../../features/competitor/constants';
import { Empty, FieldList, MissingList, PreviewNotice, ProjectStatusChip } from '../../features/competitor/common';
import { SettingsFields } from '../../features/competitor/dialogs';
import OverviewTab from '../../features/competitor/OverviewTab';
import SitesTab from '../../features/competitor/SitesTab';
import FlowPlanTab from '../../features/competitor/FlowPlan';
import ResultsTab from '../../features/competitor/ResultsTab';
import ReportTab from '../../features/competitor/ReportTab';
import ManualUploadDialog, { ReplaceShotDialog } from '../../features/competitor/ManualUploadDialog';
import ShotsOverview from '../../features/competitor/ShotsOverview';
import MarketTab from '../../features/competitor/MarketTab';
import ThreatTab from '../../features/competitor/ThreatTab';
import { linkThreatActions } from '../../features/competitor/actionPlan';
import { isHidden } from '../../utils/device';

// 順序：總覽 → 網站截圖 → 分析結果（摘要 → 競品比較 → 建議）→ 功能流程 → 報告
const TABS = [
  { key: 'overview', label: '總覽' },
  { key: 'sites', label: '網站截圖', short: '截圖' },
  { key: 'results', label: '分析結果', short: '結果', results: true },
  { key: 'market', label: '市場數據', short: '市場', market: true }, // 不需分析結果；依確認的產業讀取共用市場資料
  { key: 'threats', label: '威脅預警', short: '威脅', threats: true }, // 讀取威脅分析結果（ti_*），不依賴本次分析結果
  { key: 'function', label: '功能流程', short: '流程', agent: 'function' },
  { key: 'report', label: '報告', report: true },
];
// 舊網址相容：原「競品比較」「優化建議」「UI/UX 詳細」併入「分析結果」
const TAB_ALIAS = { compare: 'results', optimize: 'results', uiux: 'results' };
const POLL_MS = 2000;
const PAGES_THROTTLE_MS = 15_000;
const SHOT_URL_REFRESH_MS = 50 * 60_000;

// AI 額度不足提示：同一次失敗在這次開啟期間只跳一次（切換頁籤、重新整理資料不重複跳）
const shownQuota = new Set();

export default function CompetitorProjectPage({ api, projectId, tab: tabKey, canManage, onTab, onBack }) {
  const toast = useToast();
  const { isMobile } = useDevice();
  const [p, setP] = useState(null);
  const [config, setConfig] = useState(null);
  const [pages, setPages] = useState(null);
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null); // 'scope' | 'delete' | 'recrawl' | 'coverage' | 'reanalyze'
  const [quota, setQuota] = useState(null); // AI 額度不足的失敗（quotaFailure）
  const [noCache, setNoCache] = useState(false); // 重新分析：不使用單站分析快取
  const [scope, setScope] = useState(null);
  const [scopeErr, setScopeErr] = useState({});
  const [scopeDesc, setScopeDesc] = useState(''); // 專案說明（分析範圍中可修改）
  const [acting, setActing] = useState(false);
  const [keySite, setKeySite] = useState(null); // 補上關鍵頁面的網站
  const [keyText, setKeyText] = useState('');
  const [keyErr, setKeyErr] = useState('');
  const [manual, setManual] = useState(null); // 手動上傳截圖：{ site, defaults }
  const [delPage, setDelPage] = useState(null); // 刪除手動截圖
  const [editPage, setEditPage] = useState(null); // 編輯手動截圖：{ page, site }
  const [replace, setReplace] = useState(null); // 更換系統擷取的截圖：{ page, site, device }
  const [delCrawled, setDelCrawled] = useState(null); // 刪除系統擷取的頁面
  // 截圖分析：沒有功能流程分頁，「網站截圖」改為「截圖」
  const tabs = p && isShotsProject(p) ? TABS.filter((t) => !['function', 'market', 'threats'].includes(t.key)).map((t) => (t.key === 'sites' ? { ...t, label: '截圖' } : t)) : TABS;
  const tab = tabs.find((t) => t.key === (TAB_ALIAS[tabKey] || tabKey)) ? (TAB_ALIAS[tabKey] || tabKey) : 'overview';
  const lastStatus = useRef(null); // 狀態＋分析次數：改變時重抓頁面與分析結果
  const lastJson = useRef('');
  const lastProgress = useRef(null); // 擷取進度：改變時重抓頁面（節流）
  const pagesAt = useRef(0);
  const seq = useRef({ pages: 0, results: 0 }); // 只套用最新一次請求的回應，避免較舊的回應蓋掉較新的畫面
  // 讀取失敗：還沒有資料時顯示錯誤與「重新載入」（已有資料時保留舊資料，不打斷閱讀）
  const [loadErr, setLoadErr] = useState({ pages: null, results: null });
  const [retrying, setRetrying] = useState(false);
  const setErr = (k, v) => setLoadErr((s) => (s[k] === v ? s : { ...s, [k]: v }));

  const fetchPages = useCallback(() => {
    const n = ++seq.current.pages;
    pagesAt.current = Date.now();
    return api.competitor.pages(projectId)
      .then((x) => { if (n === seq.current.pages) { setPages(x); setErr('pages', null); } })
      .catch((e) => { if (n === seq.current.pages) setErr('pages', loadErrorMessage(e, { forbidden: '沒有權限讀取擷取的頁面' })); });
  }, [api, projectId]);
  const fetchResults = useCallback((runNo) => {
    const n = ++seq.current.results;
    if (!runNo) { setResults({ agents: {}, report: null }); setErr('results', null); return Promise.resolve(); }
    return api.competitor.results(projectId)
      .then((r) => { if (n === seq.current.results) { setResults(r); setErr('results', null); } })
      .catch((e) => { if (n === seq.current.results) setErr('results', loadErrorMessage(e, { forbidden: '沒有權限讀取分析結果' })); });
  }, [api, projectId]);
  const load = useCallback(async () => {
    const proj = await api.competitor.get(projectId);
    // 輪詢時內容沒變就不更新狀態，避免整頁（含市場、威脅等大型分頁）每 2 秒重新渲染
    const json = JSON.stringify(proj);
    if (json !== lastJson.current) { lastJson.current = json; setP(proj); }
    const stateKey = `${proj.status}-${proj.runNo}`;
    const progKey = `${proj.progress.done}-${proj.progress.failed}`;
    const stateChanged = lastStatus.current !== stateKey;
    // 擷取中進度幾乎每次輪詢都在變：頁面清單（含截圖網址）最多每 PAGES_THROTTLE_MS 重抓一次；狀態改變時立即重抓
    if (stateChanged || (lastProgress.current !== progKey && Date.now() - pagesAt.current >= PAGES_THROTTLE_MS)) {
      lastProgress.current = progKey;
      fetchPages();
    }
    if (stateChanged) {
      lastStatus.current = stateKey;
      fetchResults(proj.runNo);
    }
    return proj;
  }, [api, projectId, fetchPages, fetchResults]);
  useEffect(() => {
    Promise.all([load(), api.competitor.config().then(setConfig)])
      .catch((e) => setError(loadErrorMessage(e, { forbidden: '沒有「檢視競品分析」權限', notFound: '找不到這個分析專案，可能已被刪除。' })));
  }, [load, api]);
  const busy = p && isBusy(p.status);
  // 威脅（最新一期）：分析結果的一行結論與整合行動清單使用；讀不到（例如資料庫尚未更新）就當作沒有威脅
  const [threatBrief, setThreatBrief] = useState(null);
  const marketSub = useRef(null); // 前往市場數據時要開啟的分頁（報告頁「各分頁結論」）
  const threatKey = p && !isShotsProject(p) && ['results', 'report', 'market', 'threats'].includes(tabKey) ? `${p.id}-${p.status}-${p.runNo}` : null; // 分析結果（一行結論、整合行動清單）、報告、市場數據（建議已併入）、威脅預警（對應行動）
  useEffect(() => {
    if (!threatKey) return undefined;
    let stop = false;
    api.competitor.threats(projectId).then((d) => { if (!stop) setThreatBrief(d); }).catch(() => { if (!stop) setThreatBrief(null); });
    return () => { stop = true; };
  }, [threatKey, api, projectId]);
  // 輪詢：上一次完成後才排下一次，網路慢時請求不會重疊；分頁在背景時不發請求，回到前景的下一次輪詢就會更新
  useEffect(() => {
    if (!busy) return undefined;
    let stop = false; let t;
    const tick = async () => { if (!isHidden()) await load().catch(() => {}); if (!stop) t = setTimeout(tick, POLL_MS); };
    t = setTimeout(tick, POLL_MS);
    return () => { stop = true; clearTimeout(t); };
  }, [busy, load]);
  // 截圖網址（signed URL）1 小時後失效：頁面長時間開著時，每 50 分鐘重新取得
  useEffect(() => {
    const t = setInterval(fetchPages, SHOT_URL_REFRESH_MS);
    return () => clearInterval(t);
  }, [fetchPages]);

  useEffect(() => {
    const q = p && !p.demo ? quotaFailure(p) : null;
    if (q && !shownQuota.has(q.key)) { shownQuota.add(q.key); setQuota(q); }
  }, [p]);
  const crumbs = [{ label: 'AI工具' }, { label: '競品分析', onClick: onBack }, { label: p?.name || '…' }];
  if (error) return <PageError crumbs={crumbs.slice(0, 2)} title="競品分析" message={error} action={<Button color="inherit" onClick={onBack}>回專案列表</Button>} />;
  if (!p) return <Stack flex={1} alignItems="center" justifyContent="center"><CircularProgress size={28} /></Stack>;

  // 回傳是否成功：失敗時呼叫端不要關閉對話框，保留使用者輸入
  const run = async (fn, msg) => {
    setActing(true);
    try { await fn(); if (msg) toast(msg); await load(); return true; } catch (e) { toast(e.message, e.data?.code === 'AI_DISABLED' ? 'warning' : 'error'); return false; } finally { setActing(false); }
  };
  const aiOn = !!config?.ai.enabled;
  const canCrawl = canManage && !p.demo && !busy;
  const crawled = ['crawled', 'partial', 'completed'].includes(p.status);
  const failedPages = p.sites.reduce((n, s) => n + s.pagesFailed, 0) + p.sites.filter((s) => s.status === 'failed' || s.status === 'cancelled').length;

  const shotsMode = isShotsProject(p);
  const shotsReady = shotsMode && p.sites.every((s) => (pages || []).some((x) => x.siteId === s.id && x.source === 'manual'));
  let primary = null;
  if (canManage && !p.demo && shotsMode && !busy) {
    primary = (
      <Tooltip title={!aiOn ? 'AI 分析尚未啟用：需要部署 Worker 並設定 OpenAI API Key' : !shotsReady ? '每個比較對象至少上傳 1 張截圖' : ''}>
        <span><Button variant="contained" startIcon={<AutoAwesomeOutlined />} disabled={acting || !aiOn || !shotsReady} onClick={() => run(() => api.competitor.startAnalysis(p.id), '已開始分析')}>{p.runNo ? '重新分析' : '分析'}</Button></span>
      </Tooltip>
    );
  } else if (canManage && !p.demo) {
    if (busy) primary = <Button variant="outlined" color="inherit" startIcon={<StopCircleOutlined />} disabled={acting} onClick={() => run(() => api.competitor.cancel(p.id), '已取消')}>取消執行</Button>;
    else if (crawled) {
      primary = (
        <Tooltip title={aiOn ? '' : 'AI 分析尚未啟用：需要部署 Worker 並設定 OpenAI API Key'}>
          <span><Button variant="contained" startIcon={<AutoAwesomeOutlined />} disabled={acting || !aiOn} onClick={() => (p.runNo ? (setNoCache(false), setDialog('reanalyze')) : missingCoverage(p).length ? setDialog('coverage') : run(() => api.competitor.startAnalysis(p.id), '已開始 AI 分析'))}>{p.runNo ? '重新 AI 分析' : '啟動 AI 分析'}</Button></span>
        </Tooltip>
      );
    } else primary = <Button variant="contained" startIcon={<PlayArrowRounded />} disabled={acting} onClick={() => run(() => api.competitor.startCrawl(p.id), '已開始擷取網站')}>{p.status === 'draft' ? '啟動擷取' : '重新擷取'}</Button>;
  }
  const actions = (
    <>
      {primary}
      {canManage && !p.demo && <IconButton onClick={(e) => setMenu(e.currentTarget)} aria-label="更多操作" sx={{ border: 1, borderColor: 'divider', borderRadius: 2 }}><MoreVert /></IconButton>}
    </>
  );

  const agents = results?.agents || {};
  const threatsLinked = linkThreatActions(threatBrief?.run ? (threatBrief.threats || []) : null, agents.threat?.project); // 威脅＋Threat Agent 回報的對應行動
  const tabMeta = tabs.find((t) => t.key === tab);
  const resultEmpty = () => (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, bgcolor: 'background.paper' }}>
      {p.status === 'analyzing'
        ? <Empty icon={HourglassEmptyOutlined} title="AI 分析進行中">完成後會顯示在這裡，可以在「總覽」查看各 Agent 的執行狀態。</Empty>
        : !aiOn && !p.demo
          ? <Empty icon={SmartToyOutlined} title="AI 分析尚未啟用">{config?.ai.reason || '尚未設定 OpenAI API Key。'}系統不會用模擬資料代替分析結果。</Empty>
          : tabMeta.agent && p.runNo && !p.settings.focus.includes(tabMeta.agent) && ['function'].includes(tabMeta.agent)
            ? <Empty icon={SmartToyOutlined} title="這次分析沒有包含此項目">可以在「分析範圍」加入後重新分析。</Empty>
            : <Empty icon={SmartToyOutlined} title="尚未分析">{shotsMode ? '為每個比較對象上傳截圖後，按「分析」產生結果。' : crawled ? '網站擷取完成後，按「啟動 AI 分析」產生結果。' : '請先完成網站擷取，再啟動 AI 分析。'}</Empty>}
    </Box>
  );
  const retry = async (kind) => {
    setRetrying(true);
    try { await (kind === 'pages' ? fetchPages() : fetchResults(p.runNo)); } finally { setRetrying(false); }
  };
  const loadFailed = (kind) => (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, bgcolor: 'background.paper' }} data-testid={`ca-load-error-${kind}`}>
      <Empty icon={ErrorOutline} title={kind === 'pages' ? '無法載入擷取的頁面' : '無法載入分析結果'}
        action={<Button variant="outlined" startIcon={retrying ? <CircularProgress size={16} color="inherit" /> : <RefreshOutlined />} disabled={retrying} onClick={() => retry(kind)}>重新載入</Button>}>
        {loadErr[kind]}
      </Empty>
    </Box>
  );
  const hasResult = tabMeta.report ? !!results?.report : tabMeta.results ? Object.keys(agents).length > 0 : tabMeta.agent ? !!agents[tabMeta.agent] : true;
  const body = () => {
    if (tab === 'overview' && shotsMode) return <ShotsOverview project={p} config={config} pages={pages} onManual={canCrawl ? openManual : null} />;
    if (tab === 'overview') return <OverviewTab project={p} config={config} hasReport={!!results?.report} pages={pages} onAddKeyPages={canCrawl ? openKey : null} onManual={canCrawl ? openManual : null} api={api.competitor} />;
    if (tab === 'sites') return pages ? <SitesTab project={p} pages={pages} onManual={canCrawl ? openManual : null} onRemoveManual={canCrawl ? setDelPage : null}
      onEditManual={canCrawl ? (page, site) => setEditPage({ page, site }) : null} onReplaceShot={canCrawl ? (page, site, device) => setReplace({ page, site, device }) : null} onRemovePage={canCrawl ? setDelCrawled : null} /> : loadErr.pages ? loadFailed('pages') : <CircularProgress size={24} />;
    if (tab === 'market') {
      const insightCtl = {
        canRun: canManage && !p.demo, running: busy && p.status === 'analyzing',
        disabledReason: !aiOn ? 'AI 分析尚未啟用' : !p.runNo ? '請先完成 AI 分析，才能結合競品結果產生市場洞察' : busy ? '專案正在執行中' : '',
        onRun: () => run(() => api.competitor.startMarketInsight(p.id), '已開始產生市場洞察'),
        onGoResults: () => onTab('results'),
      };
      const sub = marketSub.current; marketSub.current = null; // 從報告頁前往品牌定位：只影響這次開啟
      return <MarketTab api={api} project={p} initialTab={sub || undefined} onGoOverview={() => onTab('overview')} insight={agents.market?.project} positioning={agents.positioning?.project} pricing={agents.pricing?.project} pages={pages} insightCtl={insightCtl} actions={agents.optimize?.project && !agents.optimize.project.insufficient ? agents.optimize.project.items || [] : undefined} />;
    }
    if (tab === 'threats') {
      const threatCtl = {
        canRun: canManage && !p.demo, running: busy && p.status === 'analyzing',
        disabledReason: !aiOn ? 'AI 分析尚未啟用' : !p.runNo ? '請先完成 AI 分析' : busy ? '專案正在執行中' : '',
        onRun: () => run(() => api.competitor.startThreatAnalysis(p.id), '已開始分析威脅'),
        onGoMarket: () => onTab('market'),
        onGoResults: () => onTab('results'),
        market: isMarketMode(p),
        threatResult: agents.threat?.project,
        voc: agents.market?.project?.voc || null, // 關聯：相關口碑主題（既有市場洞察結果，不另外呼叫）
        actions: agents.optimize?.project && !agents.optimize.project.insufficient ? agents.optimize.project.items || [] : null,
      };
      return <ThreatTab api={api.competitor} project={p} ctl={threatCtl} pricing={agents.pricing?.project} />;
    }
    if (!results) return loadErr.results ? loadFailed('results') : <CircularProgress size={24} />;
    if (!hasResult) return resultEmpty();
    const props = { project: p, results: agents, pages };
    if (tab === 'function') return <FlowPlanTab {...props} />; // 跨競品整合的建議功能與流程（不再依網站呈現）
    if (tab === 'results') {
      // 跨頁一行結論：市場（AI 市場洞察的第一句）、威脅（優先處理的威脅）；點擊前往該頁
      const links = [];
      const mk = agents.market?.project;
      const firstSentence = (t) => (String(t || '').match(/^[^。！？；]+/) || [''])[0].trim(); // 只取第一個分句，完整內容在市場數據頁
      if (mk && !mk.insufficient && mk.summary) links.push({ key: 'market', label: '市場', page: '市場數據', text: firstSentence(mk.summary), onGo: () => onTab('market') });
      const top = threatBrief?.threats?.[0];
      if (threatBrief?.run) {
        links.push({ key: 'threats', label: '威脅', page: '威脅預警', onGo: () => onTab('threats'),
          text: top ? `優先處理「${top.name}」（${{ high: '高', medium: '中', low: '低' }[top.level]} ${top.score}）；共 ${threatBrief.threats.length} 個威脅` : '最近一次威脅分析沒有偵測到需要注意的威脅' });
      }
      return <ResultsTab {...props} links={links} threats={threatsLinked} />;
    }
    // 各分頁結論：點分頁名稱前往；品牌定位在市場數據的「品牌定位」分頁
    const goTab = (k) => { if (k === 'positioning') { marketSub.current = 'positioning'; onTab('market'); } else onTab(k); };
    return <ReportTab api={api} project={p} pages={pages} results={{ ...agents, digest: agents.report, report: results.report }} threats={threatsLinked} onGoThreats={() => onTab('threats')} onGo={goTab} />;
  };

  function openKey(site) { setKeySite(site); setKeyText(''); setKeyErr(''); setDialog('keys'); }
  const saveKeys = async () => {
    const r = parseKeyPages(keyText, keySite.url);
    if (r.error) { setKeyErr(r.error); return; }
    if (!r.urls.length) { setKeyErr('請輸入至少一個網址'); return; }
    if (new Set([...(keySite.keyPages || []), ...r.urls]).size > MAX_KEY_PAGES) { setKeyErr(`關鍵頁面最多 ${MAX_KEY_PAGES} 個（已設定 ${keySite.keyPages?.length || 0} 個）`); return; }
    if (await run(() => api.competitor.addKeyPages(keySite.id, r.urls), `已開始擷取「${keySite.name}」的關鍵頁面`)) setDialog(null);
  };
  const missing = missingCoverage(p);
  // 手動上傳截圖：預設頁面類型取第一個未擷取任務需要的類型
  const openManual = (site, defaults = {}) => {
    const miss = isShotsProject(p) ? null : missingCoverage(p).find((x) => x.site.id === site.id)?.missing[0];
    setManual({ site, defaults: { category: miss ? TASK[miss.key].cats[0] : 'other', ...defaults } });
  };
  const saveManual = async (items) => {
    const site = manual.site;
    setActing(true);
    try {
      const r = await api.competitor.addManualPages(p.id, site.id, items);
      toast(`已上傳 ${r.added} 張截圖到「${site.name}」${p.runNo ? `，重新${isShotsProject(p) ? '' : ' AI '}分析後納入` : ''}`);
      setManual(null);
      await Promise.all([load(), fetchPages()]);
    } catch (e) { toast(e.message, 'error'); } finally { setActing(false); }
  };
  const removeManual = async () => {
    const pg = delPage; setDelPage(null);
    setActing(true);
    try { await api.competitor.removeManualPage(pg.id); toast('已刪除手動截圖'); await Promise.all([load(), fetchPages()]); } catch (e) { toast(e.message, 'error'); } finally { setActing(false); }
  };
  const reloadAll = () => Promise.all([load(), fetchPages()]);
  const saveEdit = async ({ patch, file }) => {
    const { page: pg, site } = editPage;
    setActing(true);
    try { await api.competitor.updateManualPage(p.id, site.id, pg.id, patch, file); toast(`已更新截圖${p.runNo ? '，重新分析後套用' : ''}`); setEditPage(null); await reloadAll(); }
    catch (e) { toast(e.message, 'error'); } finally { setActing(false); }
  };
  const saveReplace = async (file) => {
    const { page: pg, site, device } = replace;
    setActing(true);
    try { await api.competitor.replacePageShot(p.id, site.id, pg.id, device, file); toast(`已更換截圖${p.runNo ? '，重新分析後套用' : ''}`); setReplace(null); await reloadAll(); }
    catch (e) { toast(e.message, 'error'); } finally { setActing(false); }
  };
  const removeCrawled = async () => {
    const pg = delCrawled; setDelCrawled(null);
    setActing(true);
    try { await api.competitor.removePage(pg.id); toast('已刪除頁面'); await reloadAll(); } catch (e) { toast(e.message, 'error'); } finally { setActing(false); }
  };
  const manualCount = (siteId) => (pages || []).filter((x) => x.siteId === siteId && x.source === 'manual').length;

  const saveScope = async () => {
    const errs = validateSettings(scope);
    setScopeErr(errs);
    if (Object.keys(errs).length) return;
    if (await run(() => api.competitor.update(p.id, { settings: scope, description: scopeDesc }), '已更新分析範圍')) setDialog(null);
  };

  return (
    <Box sx={{ flex: 1, overflow: 'auto' }}>
      <PageHeader crumbs={crumbs} title={p.name} actions={!isMobile && actions}>
        <Stack direction="row" alignItems="center" gap={1} mt={0.5} flexWrap="wrap">
          <ProjectStatusChip status={p.status} />
          <Typography fontSize={12.5} color="text.disabled">{isShotsProject(p) ? `截圖分析・${p.sites.length} 個比較對象・${(pages || []).filter((x) => x.source === 'manual').length} 張截圖` : `${p.sites.length} 個網站・已擷取 ${p.progress.done} 頁`}{p.runNo ? `・第 ${p.runNo} 次分析` : ''}</Typography>
        </Stack>
        {p.description && <Typography fontSize={13.5} color="text.secondary" mt={0.5}>{p.description}</Typography>}
      </PageHeader>
      <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, pb: 12 }}>
        {isMobile && canManage && !p.demo && <Stack direction="row" gap={1} mb={1.5} sx={{ '& > :first-child': { flex: 1 }, '& .MuiButton-root': { width: '100%', minHeight: 40 }, '& > .MuiIconButton-root': { flex: 'none', width: 40, height: 40 } }}>{actions}</Stack>}
        {(p.demo || !IS_SUPABASE) && <Box mb={1.5}><PreviewNotice demo={p.demo} preview={!IS_SUPABASE} /></Box>}
        {/* 手機：分頁用短名稱並平均分配寬度，不需左右滑動 */}
        <Tabs value={tab} onChange={(_, v) => onTab(v)} variant={isMobile ? 'fullWidth' : 'scrollable'} scrollButtons={isMobile ? false : 'auto'}
          sx={{ mb: 2, borderBottom: 1, borderColor: 'divider', minHeight: 44, '& .MuiTab-root': { minHeight: 44, fontSize: 13.5, px: isMobile ? 0.5 : 1.75, minWidth: 0 } }}>
          {tabs.map((t) => <Tab key={t.key} value={t.key} label={isMobile ? (t.short || t.label) : t.label} />)}
        </Tabs>
        {body()}
      </Box>

      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
        {!shotsMode && <MenuItem disabled={!canCrawl || !failedPages} onClick={() => { setMenu(null); run(() => api.competitor.startCrawl(p.id, { retryFailed: true }), '已開始重新擷取失敗的頁面'); }}>
          <ListItemIcon><ReplayOutlined fontSize="small" /></ListItemIcon>重新擷取失敗頁面{failedPages ? `（${failedPages}）` : ''}
        </MenuItem>}
        {!shotsMode && <MenuItem disabled={!canCrawl || p.status === 'draft'} onClick={() => { setMenu(null); setDialog('recrawl'); }}><ListItemIcon><RefreshOutlined fontSize="small" /></ListItemIcon>全部重新擷取</MenuItem>}
        {!shotsMode && <MenuItem disabled={!canCrawl} onClick={() => { setMenu(null); setScope({ ...p.settings, focus: cleanFocus(p.settings.focus) }); setScopeDesc(p.description || ''); setScopeErr({}); setDialog('scope'); }}><ListItemIcon><TuneOutlined fontSize="small" /></ListItemIcon>分析範圍</MenuItem>}
        <MenuItem disabled={busy} onClick={() => { setMenu(null); setDialog('delete'); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>刪除專案</MenuItem>
      </Menu>
      <AppDialog open={dialog === 'scope'} title="分析範圍" onClose={() => setDialog(null)} maxWidth="sm"
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>取消</Button><Button variant="contained" onClick={saveScope} disabled={acting}>儲存</Button></>}>
        <Typography fontSize={13.5} color="text.secondary" mb={2}>修改後需重新擷取或重新分析才會套用。</Typography>
        {/* 說明：AI 分析時作為比較與建議的重點（不影響擷取哪些頁面） */}
        <Typography component="label" htmlFor="ca-scope-desc" fontSize={13.5} fontWeight={600} display="block" mb={0.75}>說明（選填）</Typography>
        <TextField id="ca-scope-desc" fullWidth multiline minRows={2} value={scopeDesc} onChange={(e) => setScopeDesc(e.target.value)} sx={{ mb: 2.5 }}
          placeholder="分析目的或想特別注意的地方，AI 會優先比較" slotProps={{ htmlInput: { maxLength: 200 } }} helperText={`${scopeDesc.length}/200`} />
        {scope && <SettingsFields value={scope} onChange={setScope} errors={scopeErr} canBudget={!!config?.canBudget} />}
      </AppDialog>
      <AppDialog open={dialog === 'keys'} title={`補上關鍵頁面：${keySite?.name || ''}`} onClose={() => setDialog(null)} maxWidth="sm"
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>取消</Button><Button variant="contained" onClick={saveKeys} disabled={acting}>開始擷取</Button></>}>
        <Typography fontSize={13.5} color="text.secondary" mb={1.5}>只擷取這幾頁，完成後重新 AI 分析即可納入。</Typography>
        <TextField fullWidth multiline minRows={3} autoFocus value={keyText} onChange={(e) => { setKeyText(e.target.value); setKeyErr(''); }} error={!!keyErr}
          helperText={keyErr || `搜尋結果、商品或行程詳情、預訂頁；每行一個，最多 ${MAX_KEY_PAGES} 個（已設定 ${keySite?.keyPages?.length || 0} 個），需與 ${keySite?.origin || '網站'} 同網域`}
          slotProps={{ htmlInput: { 'aria-label': '關鍵頁面網址', spellCheck: false, style: { fontFamily: 'ui-monospace, monospace', fontSize: 13.5 } } }} />
      </AppDialog>
      <AppDialog open={dialog === 'coverage'} title="缺少部分頁面" onClose={() => setDialog(null)} maxWidth="sm"
        actions={<>
          <Button color="inherit" onClick={() => { const first = missing[0]?.site; setDialog(null); if (first) openKey(first); }}>關鍵頁面</Button>
          <Button color="inherit" onClick={() => { const first = missing[0]?.site; setDialog(null); if (first) openManual(first); }}>手動上傳</Button>
          <Button variant="contained" disabled={acting} onClick={() => { setDialog(null); run(() => api.competitor.startAnalysis(p.id), '已開始 AI 分析'); }}>仍要分析</Button>
        </>}>
        <MissingList missing={missing} />
        <Typography fontSize={13.5} color="text.secondary" mt={1.5}>仍要分析時，找不到的功能會顯示為「無」。</Typography>
      </AppDialog>
      {/* 重新 AI 分析：同網站內容未變時沿用單站分析結果；可勾選全部重新分析 */}
      <AppDialog open={dialog === 'reanalyze'} title="重新 AI 分析" onClose={() => setDialog(null)} maxWidth="sm"
        actions={<><Button color="inherit" onClick={() => setDialog(null)}>取消</Button>
          <Button variant="contained" disabled={acting} onClick={() => { setDialog(null); run(() => api.competitor.startAnalysis(p.id, { noCache }), '已開始 AI 分析'); }}>開始分析</Button></>}>
        {missing.length > 0 && <Box mb={1.5}><Typography fontSize={13.5} fontWeight={700} mb={0.5}>缺少頁面</Typography><MissingList missing={missing} /></Box>}
        <Typography fontSize={13.5} lineHeight={1.7}>網站內容沒變時，沿用上次的架構與功能分析，不重複計費。</Typography>
        <FormControlLabel sx={{ mt: 1 }} control={<Checkbox checked={noCache} onChange={(e) => setNoCache(e.target.checked)} />} label={<Typography fontSize={13.5}>不使用快取，全部重新分析</Typography>} />
      </AppDialog>
      <ManualUploadDialog open={!!manual} site={manual?.site} defaults={manual?.defaults} existing={manual ? manualCount(manual.site.id) : 0} shots={shotsMode} max={shotsMode ? MAX_SHOTS_PER_TARGET : MAX_MANUAL_SHOTS} busy={acting} onClose={() => setManual(null)} onSubmit={saveManual} />
      <ManualUploadDialog open={!!editPage} site={editPage?.site} page={editPage?.page} preview={editPage ? editPage.page.shotUrls?.[editPage.page.shots?.[0]] : null} shots={shotsMode} busy={acting} onClose={() => setEditPage(null)} onSubmit={saveEdit} />
      <ReplaceShotDialog open={!!replace} page={replace?.page} device={replace?.device} busy={acting} onClose={() => setReplace(null)} onSubmit={saveReplace} />
      <ConfirmDialog open={!!delCrawled} title="刪除頁面" confirmText="刪除" onClose={() => setDelCrawled(null)} onConfirm={removeCrawled}>
        <Typography fontSize={13.5} lineHeight={1.7}>刪除「{delCrawled?.title || delCrawled?.path}」與截圖，無法復原。重新擷取時可能再次擷取到。</Typography>
      </ConfirmDialog>
      <ConfirmDialog open={!!delPage} title="刪除手動截圖" confirmText="刪除" onClose={() => setDelPage(null)} onConfirm={removeManual}>
        <Typography fontSize={13.5} lineHeight={1.7}>刪除「{delPage?.title || delPage?.path}」與截圖檔案，無法復原。已產生的分析結果不受影響。</Typography>
      </ConfirmDialog>
      <AppDialog open={!!quota} title="AI 使用額度不足" onClose={() => setQuota(null)} maxWidth="sm"
        actions={<Button variant="contained" onClick={() => setQuota(null)}>我知道了</Button>}>
        <FieldList data-testid="ca-quota-dialog" items={[
          ['未完成', quota?.items.length ? quota.items.join('、') : 'AI 分析'],
          ['原因', 'OpenAI 帳戶額度不足或已達用量上限'],
          ['處理方式', canManage ? '到 OpenAI Platform 的 Billing 儲值或調高每月上限，再按「重新分析」或「重新產生」' : '請系統管理員處理 OpenAI 帳戶額度，處理前重新分析仍會失敗'],
        ]} note="已完成的分析結果不受影響。" />
      </AppDialog>
      <ConfirmDialog open={dialog === 'recrawl'} title="全部重新擷取" confirmText="重新擷取" onClose={() => setDialog(null)}
        onConfirm={() => { setDialog(null); run(() => api.competitor.startCrawl(p.id), '已開始重新擷取'); }}>
        <Typography fontSize={13.5} lineHeight={1.7}>目前的頁面與截圖會被取代；手動上傳的截圖與歷史報告保留。</Typography>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'delete'} title="刪除分析專案" onClose={() => setDialog(null)} busy={acting}
        onConfirm={async () => {
          if (acting) return; // 防止連點重複刪除
          setActing(true);
          try { await api.competitor.remove(p.id); toast(`已刪除「${p.name}」`); onBack(); } catch (e) { toast(e.message, 'error'); setActing(false); }
        }}>
        <Typography fontSize={13.5} lineHeight={1.7}>刪除「{p.name}」的頁面、截圖、分析結果與報告，無法復原。AI 費用紀錄保留在「平台費用管理」。</Typography>
      </ConfirmDialog>
    </Box>
  );
}
