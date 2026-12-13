const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

let win = null;
let accounts = [];
const views = new Map(); // accountId -> WebContentsView
let activeId = null;
let webBounds = { x: 260, y: 84, width: 900, height: 600 };

const PLATFORM_URLS = {
  Muse: 'https://muse.ai',
  Instagram: 'https://www.instagram.com',
  Facebook: 'https://www.facebook.com',
  Gmail: 'https://mail.google.com',
  Lainnya: 'https://duckduckgo.com'
};

function storePath() { return path.join(app.getPath('userData'), 'accounts.json'); }

function seed() {
  const mk = (name, platform) => ({ id: crypto.randomUUID(), name, platform, url: PLATFORM_URLS[platform], proxy: '', userAgent: '', note: '' });
  return [mk('Muse1', 'Muse'), mk('Muse2', 'Muse'), mk('Instagram1', 'Instagram'),
    mk('Instagram2', 'Instagram'), mk('Facebook1', 'Facebook'), mk('Gmail1', 'Gmail')];
}

function loadAccounts() {
  try {
    const data = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    if (Array.isArray(data) && data.length) { accounts = data; return; }
  } catch { /* first run */ }
  accounts = seed();
  saveAccounts();
}

function saveAccounts() {
  fs.mkdirSync(path.dirname(storePath()), { recursive: true });
  fs.writeFileSync(storePath(), JSON.stringify(accounts, null, 2));
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function tabState(id) {
  const view = views.get(id);
  if (!view) return null;
  const wc = view.webContents;
  const nav = wc.navigationHistory;
  return {
    id,
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canGoBack: nav ? nav.canGoBack() : wc.canGoBack(),
    canGoForward: nav ? nav.canGoForward() : wc.canGoForward()
  };
}

function layoutViews() {
  for (const [id, view] of views) {
    const visible = id === activeId;
    view.setVisible(visible);
    if (visible) view.setBounds(webBounds);
  }
}

async function applyProxy(sess, proxy) {
  if (!proxy) { await sess.setProxy({ mode: 'system' }); return; }
  // Terima "socks5://host:port", "http://host:port", atau "host:port".
  const rule = proxy.includes('://') ? proxy : `http://${proxy}`;
  await sess.setProxy({ proxyRules: rule });
}

async function openTab(account) {
  if (views.has(account.id)) { activeId = account.id; layoutViews(); return tabState(account.id); }
  const sess = session.fromPartition(`persist:account-${account.id}`);
  await applyProxy(sess, (account.proxy || '').trim());
  const view = new WebContentsView({
    webPreferences: { session: sess, contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  if (account.userAgent) view.webContents.setUserAgent(account.userAgent);
  win.contentView.addChildView(view);
  views.set(account.id, view);
  activeId = account.id;

  const wc = view.webContents;
  const emit = () => send('tab:state', tabState(account.id));
  wc.on('did-navigate', emit);
  wc.on('did-navigate-in-page', emit);
  wc.on('page-title-updated', emit);
  wc.on('did-start-loading', emit);
  wc.on('did-stop-loading', emit);
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      // Popup login dibuka sebagai jendela anak dengan sesi akun yang sama.
      return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { session: sess, contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  layoutViews();
  wc.loadURL(account.url || PLATFORM_URLS[account.platform] || 'about:blank');
  return tabState(account.id);
}

function closeTab(id) {
  const view = views.get(id);
  if (!view) return;
  win.contentView.removeChildView(view);
  view.webContents.close();
  views.delete(id);
  if (activeId === id) activeId = views.size ? [...views.keys()].pop() : null;
  layoutViews();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 560,
    title: 'Athar Multi Login',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  loadAccounts();
  createWindow();
  nativeTheme.on('updated', () => send('theme:system', nativeTheme.shouldUseDarkColors));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---- IPC ----
ipcMain.handle('accounts:list', () => accounts);
ipcMain.handle('accounts:add', (_e, data) => {
  const account = {
    id: crypto.randomUUID(),
    name: String(data.name || 'Akun baru').slice(0, 60),
    platform: PLATFORM_URLS[data.platform] ? data.platform : 'Lainnya',
    url: String(data.url || PLATFORM_URLS[data.platform] || '').slice(0, 500),
    proxy: String(data.proxy || '').slice(0, 200),
    userAgent: String(data.userAgent || '').slice(0, 300),
    note: String(data.note || '').slice(0, 300)
  };
  accounts.push(account); saveAccounts(); return account;
});
ipcMain.handle('accounts:update', async (_e, data) => {
  const i = accounts.findIndex(a => a.id === data.id);
  if (i < 0) return null;
  accounts[i] = { ...accounts[i], ...data, id: accounts[i].id };
  saveAccounts();
  // Proxy/UA baru berlaku saat tab dibuka ulang.
  return accounts[i];
});
ipcMain.handle('accounts:delete', async (_e, id) => {
  closeTab(id);
  accounts = accounts.filter(a => a.id !== id);
  saveAccounts();
  // Hapus data sesi akun dari disk.
  const sess = session.fromPartition(`persist:account-${id}`);
  await sess.clearStorageData();
  await sess.clearCache();
  return true;
});
ipcMain.handle('tab:open', async (_e, id) => {
  const account = accounts.find(a => a.id === id);
  if (!account) return null;
  return openTab(account);
});
ipcMain.handle('tab:close', (_e, id) => { closeTab(id); return activeId; });
ipcMain.handle('tab:activate', (_e, id) => {
  if (views.has(id)) { activeId = id; layoutViews(); }
  return tabState(id);
});
ipcMain.handle('nav:back', () => { const v = views.get(activeId); if (v) v.webContents.navigationHistory.goBack(); });
ipcMain.handle('nav:forward', () => { const v = views.get(activeId); if (v) v.webContents.navigationHistory.goForward(); });
ipcMain.handle('nav:reload', () => { const v = views.get(activeId); if (v) v.webContents.reload(); });
ipcMain.handle('nav:go', (_e, url) => {
  const v = views.get(activeId);
  if (!v) return;
  let target = String(url || '').trim();
  if (!target) return;
  if (!/^[a-z]+:\/\//i.test(target)) {
    target = /\./.test(target) && !/\s/.test(target)
      ? `https://${target}`
      : `https://duckduckgo.com/?q=${encodeURIComponent(target)}`;
  }
  v.webContents.loadURL(target);
});
ipcMain.on('layout:bounds', (_e, bounds) => {
  webBounds = {
    x: Math.round(bounds.x), y: Math.round(bounds.y),
    width: Math.max(0, Math.round(bounds.width)), height: Math.max(0, Math.round(bounds.height))
  };
  layoutViews();
});
ipcMain.handle('theme:system', () => nativeTheme.shouldUseDarkColors);
