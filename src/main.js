const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, nativeTheme, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

let win = null;
let accounts = [];
let settings = { theme: 'dark', defaultUrl: '', startup: 'empty', downloadDir: '', openTabs: [] };
let extensions = []; // {id, name, version, path, enabled}
const views = new Map(); // accountId -> WebContentsView
const sessionsReady = new Set(); // partition yang sudah dipasangi handler unduhan
const loadedExt = new Map(); // partition -> Map(extRecordId -> electronExtId)
let activeId = null;
const overlaySources = new Set(); // sumber overlay aktif: 'renderer' (dialog/halaman internal), 'dialog' (dialog file sistem)
const overlayOpen = () => overlaySources.size > 0;
let webBounds = { x: 260, y: 84, width: 900, height: 600 };

const PLATFORM_URLS = {
  Muse: 'https://muse.ai',
  Facebook: 'https://www.facebook.com',
  Threads: 'https://www.threads.net',
  Instagram: 'https://www.instagram.com',
  X: 'https://x.com',
  Custom: ''
};

function userFile(name) { return path.join(app.getPath('userData'), name); }
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function loadState() {
  const savedAccounts = readJson(userFile('accounts.json'), null);
  // Tanpa akun bawaan: instalasi baru mulai kosong, user menambah sendiri.
  // Daftar tersimpan yang sudah berisi tidak pernah dihapus atau ditimpa.
  accounts = Array.isArray(savedAccounts) ? savedAccounts : [];
  for (const a of accounts) if (!PLATFORM_URLS.hasOwnProperty(a.platform)) a.platform = 'Custom';
  if (!savedAccounts) saveAccounts();
  settings = { ...settings, ...readJson(userFile('settings.json'), {}) };
  const savedExt = readJson(userFile('extensions.json'), []);
  extensions = Array.isArray(savedExt) ? savedExt.filter(e => e && e.path && fs.existsSync(path.join(e.path, 'manifest.json'))) : [];
  applyTheme();
}
function saveAccounts() { writeJson(userFile('accounts.json'), accounts); }
function saveSettings() { writeJson(userFile('settings.json'), settings); }
function saveExtensions() { writeJson(userFile('extensions.json'), extensions); }
function applyTheme() {
  nativeTheme.themeSource = ['system', 'light', 'dark'].includes(settings.theme) ? settings.theme : 'system';
  if (win && !win.isDestroyed() && win.setTitleBarOverlay) {
    const dark = nativeTheme.shouldUseDarkColors;
    try { win.setTitleBarOverlay({ color: dark ? '#171717' : '#f3f3f3', symbolColor: dark ? '#f0f0f0' : '#1b1b1b', height: 36 }); } catch { /* platform tanpa overlay */ }
  }
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
function toast(message) { send('app:toast', message); }

// ---- Foto profil akun ----
// Setelah login, avatar inisial di sidebar diganti foto profil akun.
// Gambar diambil dari halaman yang sedang login memakai sesi akun itu
// sendiri, disimpan lokal di userData/avatars, tidak dikirim ke mana pun.
// Bila deteksi gagal, renderer tetap menampilkan avatar inisial.
const avatarInFlight = new Set();
const avatarLastTry = new Map();
function avatarDir() { return path.join(app.getPath('userData'), 'avatars'); }
function publicAccount(account) {
  const { avatarFile, ...rest } = account;
  let avatarDataUrl = null;
  if (avatarFile && /^[a-zA-Z0-9-]+\.(png|jpg|webp|gif)$/.test(avatarFile)) {
    try {
      const file = path.join(avatarDir(), avatarFile);
      const data = fs.readFileSync(file);
      const mime = avatarFile.endsWith('.jpg') ? 'image/jpeg'
        : avatarFile.endsWith('.webp') ? 'image/webp'
        : avatarFile.endsWith('.gif') ? 'image/gif' : 'image/png';
      avatarDataUrl = `data:${mime};base64,${data.toString('base64')}`;
    } catch { /* file hilang, kembali ke inisial */ }
  }
  return { ...rest, hasAvatar: Boolean(avatarDataUrl), avatarDataUrl };
}
function publicAccounts() { return accounts.map(publicAccount); }
function removeAvatarFile(account) {
  if (!account || !account.avatarFile) return;
  try { fs.rmSync(path.join(avatarDir(), path.basename(account.avatarFile)), { force: true }); } catch { /* abaikan */ }
  account.avatarFile = null;
  account.avatarUpdatedAt = null;
}
function avatarCandidateScript(platform) {
  return `(() => {
    const platform = ${JSON.stringify(platform)};
    const bad = /(logo|sprite|emoji|icon[-_]?\\d|favicon|placeholder|default[-_]?avatar|blank)/i;
    const good = /(profile|profil|avatar|foto profil|profile picture|profile photo|user[-_]?pic|account)/i;
    const scored = [];
    const seen = new Set();
    const push = (url, score) => {
      if (!url || seen.has(url)) return;
      try { url = new URL(url, location.href).href; } catch { return; }
      if (!/^https?:/i.test(url) || seen.has(url)) return;
      seen.add(url);
      scored.push({ url, score });
    };
    for (const img of document.querySelectorAll('img')) {
      const url = img.currentSrc || img.src || '';
      if (!url || url.startsWith('data:')) continue;
      const rect = img.getBoundingClientRect();
      const w = rect.width, h = rect.height;
      if (w < 18 || h < 18 || w > 420 || h > 420) continue;
      const ratio = w / h;
      if (ratio < 0.55 || ratio > 1.8) continue;
      const label = [img.alt || '', img.className || '', img.id || '',
        img.getAttribute('aria-label') || '', img.title || ''].join(' ');
      const parent = img.closest('a,button,[role="button"],header,nav');
      const parentLabel = parent ? [parent.getAttribute('aria-label') || '', parent.title || '',
        parent.getAttribute('href') || ''].join(' ') : '';
      let score = 0;
      if (good.test(label)) score += 50;
      if (good.test(parentLabel)) score += 30;
      if (/(profile|avatar|scontent|pbs\\.twimg|profile_images|fbcdn|cdninstagram)/i.test(url)) score += 25;
      if (rect.top < 260) score += 12;
      if (rect.left < 380) score += 10;
      if (w >= 28 && w <= 180) score += 10;
      if (ratio > 0.8 && ratio < 1.25) score += 10;
      if (img.closest('header,nav,[role="banner"],[role="navigation"]')) score += 14;
      if (platform === 'Instagram' || platform === 'Threads') {
        if (/profile picture|foto profil/i.test(label)) score += 40;
        if (parent && /\\/(accounts|direct|explore|reels)\\b/.test(parentLabel)) score -= 25;
      }
      if (platform === 'Facebook' && /(profile|profil)/i.test(label)) score += 35;
      if (platform === 'X' && /(profile_images|avatar)/i.test(url)) score += 35;
      if (platform === 'Muse' && /(avatar|account|profile)/i.test(label + parentLabel)) score += 35;
      if (bad.test(label) || bad.test(url)) score -= 60;
      push(url, score);
    }
    // Fallback terakhir, terutama untuk Custom: og:image lalu favicon besar.
    const og = document.querySelector('meta[property="og:image"]');
    if (og) push(og.content, platform === 'Custom' ? 22 : 4);
    const icons = [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')]
      .sort((a, b) => (parseInt(b.sizes?.[0]) || 0) - (parseInt(a.sizes?.[0]) || 0));
    if (icons.length) push(icons[0].href, platform === 'Custom' ? 18 : 2);
    scored.sort((a, b) => b.score - a.score);
    return scored.length ? scored[0] : null;
  })()`;
}
function imageExt(buffer, contentType) {
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50) return 'png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg';
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buffer.length > 6 && buffer.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (/image\/png/.test(contentType || '')) return 'png';
  if (/image\/jpe?g/.test(contentType || '')) return 'jpg';
  if (/image\/webp/.test(contentType || '')) return 'webp';
  return null;
}
async function captureAvatar(account, force = false) {
  const view = views.get(account.id);
  if (!view || view.webContents.isDestroyed()) return { ok: false, error: 'Buka tab akun dulu, login, lalu perbarui foto profil.' };
  const now = Date.now();
  const fresh = account.avatarFile && account.avatarUpdatedAt && (now - account.avatarUpdatedAt < 24 * 60 * 60 * 1000);
  if (!force && fresh) return { ok: true, skipped: true };
  if (!force && now - (avatarLastTry.get(account.id) || 0) < 30000) return { ok: false, skipped: true };
  if (avatarInFlight.has(account.id)) return { ok: false, skipped: true };
  avatarInFlight.add(account.id);
  avatarLastTry.set(account.id, now);
  try {
    const wc = view.webContents;
    const candidate = await wc.executeJavaScript(avatarCandidateScript(account.platform), true);
    const threshold = account.platform === 'Custom' ? 15 : 45;
    if (!candidate || candidate.score < threshold) {
      return { ok: false, error: 'Foto profil belum terdeteksi. Pastikan sudah login, lalu coba lagi.' };
    }
    const sess = session.fromPartition(`persist:account-${account.id}`);
    const response = await sess.fetch(candidate.url);
    if (!response.ok) return { ok: false, error: `Unduh foto profil gagal (${response.status}).` };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) return { ok: false, error: 'Ukuran foto profil tidak wajar.' };
    const ext = imageExt(buffer, response.headers.get('content-type'));
    if (!ext) return { ok: false, error: 'File foto profil bukan gambar yang didukung.' };
    fs.mkdirSync(avatarDir(), { recursive: true });
    const filename = `${account.id}.${ext}`;
    for (const old of ['png', 'jpg', 'webp', 'gif']) {
      if (old !== ext) fs.rmSync(path.join(avatarDir(), `${account.id}.${old}`), { force: true });
    }
    fs.writeFileSync(path.join(avatarDir(), filename), buffer);
    account.avatarFile = filename;
    account.avatarUpdatedAt = now;
    saveAccounts();
    send('accounts:changed', publicAccounts());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Foto profil gagal diambil: ${err.message}` };
  } finally {
    avatarInFlight.delete(account.id);
  }
}
function scheduleAvatarCapture(account, delay = 2500) {
  setTimeout(() => { captureAvatar(account).catch(() => { /* fallback inisial */ }); }, delay);
}

// ---- Auto update (GitHub Releases, hanya di build terpasang) ----
// Di mode pengembangan updater tidak dijalankan agar tidak error dan tidak
// mengganggu. Pemeriksaan otomatis saat aplikasi dibuka gagal diam-diam
// bila offline; pemeriksaan manual melaporkan hasilnya ke renderer.
let updateState = { status: 'idle', version: null, percent: null, message: '' };
let manualCheck = false;
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  send('update:state', { ...updateState });
  return { ...updateState };
}
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); }
  catch { return; }
  autoUpdater.autoDownload = false; // unduh setelah user menekan tombol di aplikasi
  autoUpdater.autoInstallOnAppQuit = false; // pasang hanya lewat tombol Pasang dan mulai ulang
  autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking', percent: null, message: 'Memeriksa update...' }));
  autoUpdater.on('update-available', (info) => {
    setUpdateState({ status: 'available', version: info.version, percent: null, message: `Versi baru ${info.version} tersedia.` });
    if (Notification.isSupported()) {
      new Notification({ title: 'Athar Multi Login', body: `Update versi ${info.version} tersedia. Buka aplikasi untuk mengunduhnya.` }).show();
    }
  });
  autoUpdater.on('update-not-available', (info) => {
    setUpdateState({ status: 'uptodate', version: info ? info.version : app.getVersion(), percent: null, message: 'Aplikasi sudah versi terbaru.' });
    if (manualCheck) toast('Aplikasi sudah versi terbaru.');
    manualCheck = false;
  });
  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.round(progress.percent || 0);
    setUpdateState({ status: 'downloading', percent, message: `Mengunduh update ${percent}%...` });
  });
  autoUpdater.on('update-downloaded', (info) => {
    setUpdateState({ status: 'downloaded', version: info.version, percent: 100, message: `Update versi ${info.version} selesai diunduh dan siap dipasang.` });
    toast(`Update versi ${info.version} siap dipasang.`);
  });
  autoUpdater.on('error', (err) => {
    setUpdateState({ status: 'error', percent: null, message: `Pemeriksaan update gagal: ${err && err.message ? err.message : err}` });
    if (manualCheck) toast('Pemeriksaan update gagal. Periksa koneksi internet lalu coba lagi.');
    manualCheck = false;
  });
  // Cek otomatis beberapa detik setelah jendela terbuka, tidak mengganggu.
  setTimeout(() => { autoUpdater.checkForUpdates().catch(() => { /* offline, diam saja */ }); }, 4000);
}
async function checkForUpdates(manual) {
  if (!app.isPackaged) {
    return setUpdateState({ status: 'dev', version: null, percent: null, message: 'Auto update hanya aktif di aplikasi terpasang, bukan mode pengembangan.' });
  }
  manualCheck = Boolean(manual);
  const { autoUpdater } = require('electron-updater');
  try { await autoUpdater.checkForUpdates(); }
  catch { /* error dilaporkan lewat event error */ }
  return { ...updateState };
}

function tabState(id) {
  const view = views.get(id);
  if (!view) return null;
  const wc = view.webContents;
  const nav = wc.navigationHistory;
  return {
    id, url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(),
    canGoBack: nav ? nav.canGoBack() : false,
    canGoForward: nav ? nav.canGoForward() : false
  };
}

function layoutViews() {
  for (const [id, view] of views) {
    const visible = id === activeId && !overlayOpen();
    view.setVisible(visible);
    if (visible) view.setBounds(webBounds);
  }
}

function rememberOpenTabs() {
  settings.openTabs = [...views.keys()];
  saveSettings();
}

async function applyProxy(sess, proxy) {
  if (!proxy) { await sess.setProxy({ mode: 'system' }); return; }
  const rule = proxy.includes('://') ? proxy : `http://${proxy}`;
  await sess.setProxy({ proxyRules: rule });
}

// ---- Unduhan ----
function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  for (let i = 1; fs.existsSync(candidate); i++) candidate = path.join(dir, `${base} (${i})${ext}`);
  return candidate;
}
function setupDownloads(sess, partition) {
  if (sessionsReady.has(partition)) return;
  sessionsReady.add(partition);
  sess.on('will-download', (_e, item) => {
    const dir = settings.downloadDir || app.getPath('downloads');
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* abaikan */ }
    const target = uniquePath(dir, item.getFilename());
    item.setSavePath(target);
    item.once('done', (_ev, state) => {
      const name = path.basename(target);
      const message = state === 'completed' ? `Unduhan selesai: ${name}` : `Unduhan ${state}: ${name}`;
      toast(message);
      if (Notification.isSupported()) new Notification({ title: 'Athar Multi Login', body: message }).show();
    });
  });
}

// ---- Ekstensi Chrome ----
function extApi(sess) { return sess.extensions || sess; }
async function loadExtensionsInto(sess, partition) {
  if (!loadedExt.has(partition)) loadedExt.set(partition, new Map());
  const loaded = loadedExt.get(partition);
  for (const ext of extensions) {
    if (!ext.enabled || loaded.has(ext.id)) continue;
    try {
      const loadedExtObj = await extApi(sess).loadExtension(ext.path, { allowFileAccess: true });
      loaded.set(ext.id, loadedExtObj.id);
    } catch (err) {
      toast(`Ekstensi ${ext.name} gagal dimuat: ${err.message}`);
    }
  }
}
async function unloadExtensionEverywhere(record) {
  for (const [partition, loaded] of loadedExt) {
    const electronId = loaded.get(record.id);
    if (!electronId) continue;
    try { await extApi(session.fromPartition(partition)).removeExtension(electronId); } catch { /* sudah lepas */ }
    loaded.delete(record.id);
  }
}
async function loadExtensionEverywhere(record) {
  for (const accountId of views.keys()) {
    const partition = `persist:account-${accountId}`;
    await loadExtensionsInto(session.fromPartition(partition), partition);
  }
}

function readManifest(dir) {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('manifest.json tidak ditemukan. Pilih folder ekstensi unpacked yang benar.');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch { throw new Error('manifest.json tidak valid (bukan JSON yang benar).'); }
  let name = manifest.name || path.basename(dir);
  const msgMatch = /^__MSG_(.+)__$/.exec(name);
  if (msgMatch) {
    const locales = [manifest.default_locale, 'en', 'id'].filter(Boolean);
    for (const locale of locales) {
      const messages = readJson(path.join(dir, '_locales', locale, 'messages.json'), null);
      const entry = messages && (messages[msgMatch[1]] || messages[msgMatch[1].toLowerCase()]);
      if (entry && entry.message) { name = entry.message; break; }
    }
    if (name.startsWith('__MSG_')) name = path.basename(dir);
  }
  return { name: String(name).slice(0, 80), version: String(manifest.version || '').slice(0, 30) };
}

// Ekstraktor zip minimal (store + deflate) untuk file .zip dan .crx.
function extractZip(buffer, destDir) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i >= buffer.length - 22 - 65536; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('File bukan zip/crx yang valid.');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  fs.mkdirSync(destDir, { recursive: true });
  const destRoot = path.resolve(destDir);
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Struktur zip rusak.');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen);
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const target = path.resolve(destRoot, name);
    if (!target.startsWith(destRoot + path.sep)) continue; // cegah path traversal
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) data = zlib.inflateRawSync(compressed);
    else throw new Error(`Metode kompresi zip ${method} tidak didukung.`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}
function zipPayload(buffer) {
  if (buffer.length > 16 && buffer.toString('ascii', 0, 4) === 'Cr24') {
    const version = buffer.readUInt32LE(4);
    if (version === 3) return buffer.subarray(12 + buffer.readUInt32LE(8));
    if (version === 2) return buffer.subarray(16 + buffer.readUInt32LE(8) + buffer.readUInt32LE(12));
    throw new Error(`Format CRX versi ${version} tidak didukung.`);
  }
  return buffer;
}
function findManifestDir(dir) {
  if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, 'manifest.json'))) {
      return path.join(dir, entry.name);
    }
  }
  return null;
}
function registerExtension(sourceDir) {
  const manifestDir = findManifestDir(sourceDir);
  if (!manifestDir) throw new Error('manifest.json tidak ditemukan di dalam paket ekstensi.');
  const info = readManifest(manifestDir);
  const id = crypto.randomUUID();
  const dest = path.join(app.getPath('userData'), 'extensions', id);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(manifestDir, dest, { recursive: true });
  const record = { id, name: info.name, version: info.version, path: dest, enabled: true };
  extensions.push(record);
  saveExtensions();
  return record;
}

// ---- Tab akun ----
async function openTab(account) {
  if (views.has(account.id)) { activeId = account.id; layoutViews(); return tabState(account.id); }
  const partition = `persist:account-${account.id}`;
  const sess = session.fromPartition(partition);
  setupDownloads(sess, partition);
  await applyProxy(sess, (account.proxy || '').trim());
  await loadExtensionsInto(sess, partition);
  const view = new WebContentsView({
    webPreferences: { session: sess, contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  if (account.userAgent) view.webContents.setUserAgent(account.userAgent);
  win.contentView.addChildView(view);
  views.set(account.id, view);
  activeId = account.id;
  rememberOpenTabs();

  const wc = view.webContents;
  const emit = () => send('tab:state', tabState(account.id));
  wc.on('did-navigate', emit);
  wc.on('did-finish-load', () => scheduleAvatarCapture(account));
  wc.on('did-navigate-in-page', () => { emit(); scheduleAvatarCapture(account, 3000); });
  wc.on('page-title-updated', emit);
  wc.on('did-start-loading', emit);
  wc.on('did-stop-loading', emit);
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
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
  rememberOpenTabs();
  layoutViews();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 560,
    title: 'Athar Multi Login',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#171717', symbolColor: '#f0f0f0', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  applyTheme();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  loadState();
  createWindow();
  setupAutoUpdate();
  nativeTheme.on('updated', () => send('theme:system', nativeTheme.shouldUseDarkColors));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---- IPC akun dan tab ----
ipcMain.handle('accounts:list', () => publicAccounts());
ipcMain.handle('accounts:add', (_e, data) => {
  const platform = PLATFORM_URLS.hasOwnProperty(data.platform) ? data.platform : 'Custom';
  const account = {
    id: crypto.randomUUID(),
    name: String(data.name || 'Akun baru').slice(0, 60),
    platform,
    url: String(data.url || PLATFORM_URLS[platform] || settings.defaultUrl || '').slice(0, 500),
    proxy: String(data.proxy || '').slice(0, 200),
    userAgent: String(data.userAgent || '').slice(0, 300),
    note: String(data.note || '').slice(0, 300)
  };
  accounts.push(account); saveAccounts(); return publicAccount(account);
});
ipcMain.handle('accounts:update', (_e, data) => {
  const i = accounts.findIndex(a => a.id === data.id);
  if (i < 0) return null;
  const { avatarFile, avatarDataUrl, hasAvatar, avatarUpdatedAt, ...safe } = data;
  accounts[i] = { ...accounts[i], ...safe, id: accounts[i].id };
  saveAccounts();
  return publicAccount(accounts[i]);
});
ipcMain.handle('accounts:delete', async (_e, id) => {
  closeTab(id);
  removeAvatarFile(accounts.find(a => a.id === id));
  accounts = accounts.filter(a => a.id !== id);
  saveAccounts();
  const sess = session.fromPartition(`persist:account-${id}`);
  await sess.clearStorageData();
  await sess.clearCache();
  return true;
});
ipcMain.handle('avatar:refresh', async (_e, id) => {
  const account = accounts.find(a => a.id === id);
  if (!account) return { ok: false, error: 'Akun tidak ditemukan.' };
  const result = await captureAvatar(account, true);
  if (result.ok) toast(`Foto profil ${account.name} diperbarui.`);
  return result;
});
ipcMain.handle('avatar:remove', (_e, id) => {
  const account = accounts.find(a => a.id === id);
  if (!account) return false;
  removeAvatarFile(account);
  saveAccounts();
  send('accounts:changed', publicAccounts());
  return true;
});
ipcMain.handle('tab:open', async (_e, id) => {
  const account = accounts.find(a => a.id === id);
  return account ? openTab(account) : null;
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
// Perbaikan bug dialog tertutup view: renderer memberi tahu saat dialog atau
// halaman internal terbuka, view browsing disembunyikan selama itu.
ipcMain.on('view:overlay', (_e, open) => { if (open) overlaySources.add('renderer'); else overlaySources.delete('renderer'); layoutViews(); });
ipcMain.handle('theme:system', () => nativeTheme.shouldUseDarkColors);

// ---- IPC pengaturan ----
ipcMain.handle('settings:get', () => ({ ...settings }));
ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = {};
  if (['system', 'light', 'dark'].includes(patch.theme)) allowed.theme = patch.theme;
  if (typeof patch.defaultUrl === 'string') allowed.defaultUrl = patch.defaultUrl.slice(0, 500);
  if (['empty', 'restore'].includes(patch.startup)) allowed.startup = patch.startup;
  if (typeof patch.downloadDir === 'string') allowed.downloadDir = patch.downloadDir.slice(0, 500);
  settings = { ...settings, ...allowed };
  saveSettings();
  applyTheme();
  return { ...settings };
});
ipcMain.handle('settings:chooseDownloadDir', async () => {
  overlaySources.add('dialog'); layoutViews();
  try {
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Pilih folder unduhan' });
    if (result.canceled || !result.filePaths.length) return null;
    settings.downloadDir = result.filePaths[0];
    saveSettings();
    return settings.downloadDir;
  } finally { overlaySources.delete('dialog'); layoutViews(); }
});
ipcMain.handle('privacy:clearCache', async (_e, id) => {
  await session.fromPartition(`persist:account-${id}`).clearCache();
  return true;
});
ipcMain.handle('privacy:clearSession', async (_e, id) => {
  closeTab(id);
  removeAvatarFile(accounts.find(a => a.id === id));
  saveAccounts();
  send('accounts:changed', publicAccounts());
  const sess = session.fromPartition(`persist:account-${id}`);
  await sess.clearStorageData();
  await sess.clearCache();
  return true;
});
ipcMain.handle('update:state', () => ({ ...updateState }));
ipcMain.handle('update:check', () => checkForUpdates(true));
ipcMain.handle('update:download', async () => {
  if (!app.isPackaged) return { ...updateState };
  const { autoUpdater } = require('electron-updater');
  setUpdateState({ status: 'downloading', percent: 0, message: 'Mengunduh update 0%...' });
  try { await autoUpdater.downloadUpdate(); }
  catch { /* error dilaporkan lewat event error */ }
  return { ...updateState };
});
ipcMain.handle('update:install', () => {
  if (!app.isPackaged || updateState.status !== 'downloaded') return false;
  const { autoUpdater } = require('electron-updater');
  // quitAndInstall menutup aplikasi, memasang versi baru, lalu membukanya lagi.
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return true;
});
ipcMain.handle('app:about', () => ({
  name: 'Athar Multi Login',
  version: app.getVersion(),
  userData: app.getPath('userData'),
  downloads: settings.downloadDir || app.getPath('downloads')
}));

// ---- IPC ekstensi ----
ipcMain.handle('ext:list', () => extensions.map(({ id, name, version, enabled }) => ({ id, name, version, enabled })));
ipcMain.handle('ext:addFolder', async () => {
  overlaySources.add('dialog'); layoutViews();
  try {
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Pilih folder ekstensi unpacked' });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const record = registerExtension(result.filePaths[0]);
    await loadExtensionEverywhere(record);
    return { ok: true, ext: { id: record.id, name: record.name, version: record.version, enabled: record.enabled } };
  } catch (err) { return { ok: false, error: err.message }; }
  finally { overlaySources.delete('dialog'); layoutViews(); }
});
ipcMain.handle('ext:addFile', async () => {
  overlaySources.add('dialog'); layoutViews();
  try {
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'], title: 'Pilih file ekstensi .zip atau .crx',
      filters: [{ name: 'Ekstensi Chrome', extensions: ['zip', 'crx'] }]
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const tmp = path.join(app.getPath('userData'), 'extensions', `.tmp-${crypto.randomUUID()}`);
    try {
      extractZip(zipPayload(fs.readFileSync(result.filePaths[0])), tmp);
      const record = registerExtension(tmp);
      await loadExtensionEverywhere(record);
      return { ok: true, ext: { id: record.id, name: record.name, version: record.version, enabled: record.enabled } };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  } catch (err) { return { ok: false, error: err.message }; }
  finally { overlaySources.delete('dialog'); layoutViews(); }
});
ipcMain.handle('ext:toggle', async (_e, id, enabled) => {
  const record = extensions.find(e => e.id === id);
  if (!record) return false;
  record.enabled = Boolean(enabled);
  saveExtensions();
  if (record.enabled) await loadExtensionEverywhere(record);
  else await unloadExtensionEverywhere(record);
  return true;
});
ipcMain.handle('ext:delete', async (_e, id) => {
  const record = extensions.find(e => e.id === id);
  if (!record) return false;
  await unloadExtensionEverywhere(record);
  extensions = extensions.filter(e => e.id !== id);
  saveExtensions();
  const extRoot = path.resolve(app.getPath('userData'), 'extensions');
  if (path.resolve(record.path).startsWith(extRoot + path.sep)) {
    fs.rmSync(record.path, { recursive: true, force: true });
  }
  return true;
});
