// Google 選擇器（Picker）：讓使用者點選要存放文件的資料夾
// drive.file 授權只能存取「使用者在選擇器點選過」的資料夾，所以即使貼了資料夾網址，也要在這裡點選一次。
// 存取權杖由 Edge Function notion-sync-auth 簽發（約 1 小時失效、範圍只有 drive.file），長期憑證不會到前端。
let loading = null;
function loadPicker() {
  if (window.google?.picker) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://apis.google.com/js/api.js';
      s.async = true;
      s.onload = () => window.gapi.load('picker', { callback: resolve, onerror: reject });
      s.onerror = () => { loading = null; reject(new Error('無法載入 Google 選擇器，請檢查網路連線')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

// 選擇器要顯示在 MUI 對話框（z-index 1300）之上
function ensureStyle() {
  if (document.getElementById('ns-picker-style')) return;
  const st = document.createElement('style');
  st.id = 'ns-picker-style';
  st.textContent = '.picker-dialog-bg{z-index:2000!important}.picker-dialog{z-index:2001!important}';
  document.head.appendChild(st);
}

// 回傳 { folderId, name }；使用者取消時回傳 null
export async function openFolderPicker({ accessToken, apiKey, appId, initialId }) {
  await loadPicker();
  ensureStyle();
  const g = window.google.picker;
  return new Promise((resolve) => {
    const view = new g.DocsView(g.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes('application/vnd.google-apps.folder');
    if (initialId && typeof view.setFileIds === 'function') view.setFileIds(initialId);
    const picker = new g.PickerBuilder()
      .setAppId(appId).setOAuthToken(accessToken).setDeveloperKey(apiKey)
      .addView(view).enableFeature(g.Feature.SUPPORT_DRIVES).setLocale('zh-TW')
      .setTitle('選擇要存放 Google 文件的資料夾')
      .setCallback((data) => {
        const action = data[g.Response.ACTION];
        if (action === g.Action.PICKED) { const d = data[g.Response.DOCUMENTS][0]; resolve({ folderId: d[g.Document.ID], name: d[g.Document.NAME] }); }
        else if (action === g.Action.CANCEL) resolve(null);
      })
      .build();
    picker.setVisible(true);
  });
}
