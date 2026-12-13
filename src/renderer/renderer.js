const $ = (s) => document.querySelector(s);
const PLATFORMS = ['Muse', 'Facebook', 'Threads', 'Instagram', 'X', 'Custom'];
const PLATFORM_URLS = { Muse: 'https://muse.ai', Facebook: 'https://www.facebook.com', Threads: 'https://www.threads.net', Instagram: 'https://www.instagram.com', X: 'https://x.com', Custom: '' };
let accounts = [];
let settings = { theme: 'system', defaultUrl: '', startup: 'empty', downloadDir: '', openTabs: [] };
const openTabs = new Map(); // id -> state
let activeId = null;
let editingId = null;
let internalPage = null; // null | 'settings' | 'extensions'
let platformFilter = 'Semua';
const BLOB_RADII = { Muse: '45% 55% 60% 40% / 50% 45% 55% 50%', Facebook: '55% 45% 42% 58% / 45% 55% 45% 55%', Threads: '48% 52% 58% 42% / 55% 48% 52% 45%', Instagram: '58% 42% 45% 55% / 42% 58% 42% 58%', X: '42% 58% 50% 50% / 58% 42% 58% 42%', Custom: '50% 50% 42% 58% / 45% 55% 45% 55%' };
const AVATAR_COLORS = { Muse: '#7a5c3e', Facebook: '#3b5bdb', Threads: '#444444', Instagram: '#a03d63', X: '#222222', Custom: '#4a6b57' };

// ---- Overlay: dialog dan halaman internal harus di atas view browsing ----
// WebContentsView native selalu menutupi DOM, jadi selama dialog akun,
// Pengaturan, atau Ekstensi terbuka, view browsing disembunyikan proses utama.
function syncOverlay() {
  window.athar.setOverlay(Boolean(internalPage) || $('#accountDialog').open);
}

// ---- Toast ----
let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
}
window.athar.onToast(toast);

// ---- Tema dari pengaturan ----
async function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && await window.athar.systemDark());
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#setTheme').value = settings.theme;
}
window.athar.onSystemTheme(() => { if (settings.theme === 'system') applyTheme(); });
$('#themeBtn').addEventListener('click', async () => {
  settings = await window.athar.setSettings({
    theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  });
  applyTheme();
});

// ---- Sidebar ----
function initials(name) { return name.trim().slice(0, 2).toUpperCase() || '?'; }
function paintAvatar(el, account) {
  el.innerHTML = '';
  el.style.background = AVATAR_COLORS[account.platform] || '#555555';
  el.style.color = '#ffffff';
  if (account.avatarDataUrl) {
    const img = document.createElement('img');
    img.src = account.avatarDataUrl;
    img.alt = '';
    img.className = 'avatarPhoto';
    el.appendChild(img);
    el.classList.add('hasPhoto');
  } else {
    el.classList.remove('hasPhoto');
    el.textContent = initials(account.name);
  }
}
window.athar.onAccountsChanged((list) => { accounts = list; renderTabs(); });

function renderFilter() {
  const wrap = $('#platformFilter');
  wrap.innerHTML = '';
  for (const name of ['Semua', ...PLATFORMS]) {
    const btn = document.createElement('button');
    btn.textContent = name;
    btn.className = 'chip' + (platformFilter === name ? ' active' : '');
    btn.setAttribute('role', 'tab');
    btn.addEventListener('click', () => { platformFilter = name; renderSidebar(); });
    wrap.appendChild(btn);
  }
}
function renderSidebar() {
  renderFilter();
  const q = $('#search').value.trim().toLowerCase();
  const list = $('#accountList');
  list.innerHTML = '';
  for (const platform of PLATFORMS) {
    const group = accounts.filter(a => a.platform === platform &&
      (platformFilter === 'Semua' || platformFilter === platform) &&
      (!q || a.name.toLowerCase().includes(q) || (a.note || '').toLowerCase().includes(q)));
    if (!group.length) continue;
    const h = document.createElement('h3');
    const activeInGroup = group.filter(a => openTabs.has(a.id)).length;
    h.innerHTML = '<span></span>';
    h.querySelector('span').textContent = platform;
    if (activeInGroup) {
      const badge = document.createElement('span');
      badge.className = 'groupBadge';
      badge.textContent = activeInGroup;
      badge.title = `${activeInGroup} sesi aktif`;
      h.appendChild(badge);
    }
    list.appendChild(h);
    for (const a of group) {
      const row = document.createElement('div');
      row.className = 'account' + (openTabs.has(a.id) ? ' open' : '') + (a.id === activeId && !internalPage ? ' selected' : '');
      const status = openTabs.has(a.id) ? 'Sesi aktif' : 'Belum dibuka';
      const proxy = a.proxy ? `, proxy ${a.proxy.split('://')[0]}` : '';
      row.dataset.platform = a.platform;
      row.innerHTML = `<span class="avatar"></span>
        <span class="meta"><span class="name"></span><span class="sub"></span></span>
        <span class="rowInfo"></span>
        <button class="edit" title="Ubah akun" aria-label="Ubah akun">&#8942;</button>`;
      const avatar = row.querySelector('.avatar');
      paintAvatar(avatar, a);
      avatar.style.borderRadius = BLOB_RADII[a.platform] || '42% 58% 55% 45% / 48% 42% 58% 52%';
      row.querySelector('.rowInfo').textContent = openTabs.has(a.id) ? 'Aktif' : '';
      row.querySelector('.name').textContent = a.name;
      row.querySelector('.sub').textContent = `${a.platform}, ${status}${proxy}`;
      row.title = a.note || a.url;
      row.addEventListener('click', () => openAccount(a.id));
      row.querySelector('.edit').addEventListener('click', (e) => { e.stopPropagation(); showDialog(a); });
      list.appendChild(row);
    }
  }
  if (!accounts.length) list.innerHTML = '<p style="padding:8px;color:var(--muted)">Belum ada akun. Klik Tambah akun untuk membuat akun pertama, misalnya Muse, Facebook, Threads, Instagram, X, atau Custom.</p>';
  else if (!list.children.length) list.innerHTML = '<p style="padding:8px;color:var(--muted)">Tidak ada akun cocok. Ubah kata pencarian atau tambah akun baru.</p>';
  $('#summary').textContent = `${accounts.length} akun, ${openTabs.size} sesi aktif`;
}

// ---- Tab dan toolbar ----
function renderTabs() {
  const strip = $('#tabStrip');
  strip.innerHTML = '';
  for (const [id, state] of openTabs) {
    const account = accounts.find(a => a.id === id);
    if (!account) continue;
    const tab = document.createElement('div');
    tab.className = 'tab' + (id === activeId && !internalPage ? ' active' : '');
    tab.setAttribute('role', 'tab');
    tab.innerHTML = '<span class="tabAvatar"></span><span class="label"></span><button class="close" title="Tutup tab" aria-label="Tutup tab">&times;</button>';
    const tabAvatar = tab.querySelector('.tabAvatar');
    paintAvatar(tabAvatar, account);
    tab.querySelector('.label').textContent = account.name + (state.loading ? ' ...' : '');
    tab.addEventListener('click', () => activate(id));
    tab.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); closeAccount(id); });
    strip.appendChild(tab);
  }
  const newTabBtn = document.createElement('button');
  newTabBtn.className = 'newTab';
  newTabBtn.textContent = '+';
  newTabBtn.title = 'Tambah akun baru';
  newTabBtn.setAttribute('aria-label', 'Tambah akun baru');
  newTabBtn.addEventListener('click', () => showDialog(null));
  strip.appendChild(newTabBtn);
  $('#empty').style.display = openTabs.size ? 'none' : 'block';
  const state = openTabs.get(activeId);
  $('#backBtn').disabled = !state || !state.canGoBack;
  $('#fwdBtn').disabled = !state || !state.canGoForward;
  $('#reloadBtn').disabled = !state;
  $('#address').disabled = !state;
  if (state && document.activeElement !== $('#address')) $('#address').value = state.url || '';
  const account = accounts.find(a => a.id === activeId);
  $('#sessionInfo').textContent = account && !internalPage
    ? `Sesi terisolasi: ${account.name}${account.proxy ? ', proxy aktif' : ''}` : '';
  renderSidebar();
  reportBounds();
}

function showInternalPage(page) {
  internalPage = page;
  $('#railAccounts').classList.toggle('active', !page);
  $('#extensionsBtn').classList.toggle('active', page === 'extensions');
  $('#settingsBtn').classList.toggle('active', page === 'settings');
  $('#settingsView').hidden = page !== 'settings';
  $('#extensionsView').hidden = page !== 'extensions';
  $('#webArea').hidden = Boolean(page);
  syncOverlay();
  renderTabs();
}

async function openAccount(id) {
  showInternalPage(null);
  const state = await window.athar.openTab(id);
  if (state) { openTabs.set(id, state); activeId = id; renderTabs(); }
}
async function activate(id) {
  showInternalPage(null);
  const state = await window.athar.activateTab(id);
  if (state) { openTabs.set(id, state); activeId = id; renderTabs(); }
}
async function closeAccount(id) {
  activeId = await window.athar.closeTab(id);
  openTabs.delete(id);
  renderTabs();
}

window.athar.onTabState((state) => {
  if (state && openTabs.has(state.id)) { openTabs.set(state.id, state); renderTabs(); }
});
$('#backBtn').addEventListener('click', () => window.athar.back());
$('#fwdBtn').addEventListener('click', () => window.athar.forward());
$('#reloadBtn').addEventListener('click', () => window.athar.reload());
$('#address').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') window.athar.go(e.target.value);
});
$('#search').addEventListener('input', renderSidebar);
$('#filterToggle').addEventListener('click', () => {
  const el = $('#platformFilter');
  el.hidden = !el.hidden;
});

// Area web: laporkan posisi ke proses utama agar view akun menempel tepat.
function reportBounds() {
  if (internalPage) return;
  const r = $('#webArea').getBoundingClientRect();
  window.athar.setBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
}
new ResizeObserver(reportBounds).observe($('#webArea'));
window.addEventListener('resize', reportBounds);

// ---- Dialog tambah/ubah akun ----
const dialog = $('#accountDialog');
function showDialog(account) {
  editingId = account ? account.id : null;
  $('#dialogTitle').textContent = account ? `Ubah akun ${account.name}` : 'Tambah akun';
  $('#deleteBtn').hidden = !account;
  $('#avatarActions').hidden = !account;
  $('#avatarHint').hidden = !account;
  $('#removeAvatarBtn').disabled = !account || !account.hasAvatar;
  const f = $('#accountForm');
  f.name.value = account ? account.name : '';
  f.platform.value = account ? account.platform : 'Muse';
  f.url.value = account ? account.url : (settings.defaultUrl || PLATFORM_URLS.Muse);
  f.proxy.value = account ? account.proxy : '';
  f.userAgent.value = account ? account.userAgent : '';
  f.note.value = account ? account.note : '';
  dialog.showModal();
  syncOverlay(); // sembunyikan view browsing agar dialog bisa diklik dan diisi
  f.name.focus();
}
dialog.addEventListener('close', syncOverlay); // Batal, Escape, dan Simpan semua lewat sini
$('#addBtn').addEventListener('click', () => showDialog(null));
$('#accountForm').platform.addEventListener('change', (e) => {
  const f = $('#accountForm');
  const known = Object.values(PLATFORM_URLS);
  if (!f.url.value || known.includes(f.url.value)) f.url.value = PLATFORM_URLS[e.target.value] || '';
  if (e.target.value === 'Custom') f.url.focus();
});
$('#cancelBtn').addEventListener('click', () => dialog.close());
$('#refreshAvatarBtn').addEventListener('click', async () => {
  if (!editingId) return;
  const btn = $('#refreshAvatarBtn');
  btn.disabled = true;
  btn.textContent = 'Mengambil foto...';
  try {
    const result = await window.athar.refreshAvatar(editingId);
    accounts = await window.athar.listAccounts();
    renderTabs();
    const account = accounts.find(a => a.id === editingId);
    $('#removeAvatarBtn').disabled = !account || !account.hasAvatar;
    if (!result.ok) toast(result.error || 'Foto profil belum terdeteksi.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Perbarui foto profil';
  }
});
$('#removeAvatarBtn').addEventListener('click', async () => {
  if (!editingId) return;
  await window.athar.removeAvatar(editingId);
  accounts = await window.athar.listAccounts();
  renderTabs();
  $('#removeAvatarBtn').disabled = true;
  toast('Foto profil dihapus, kembali ke inisial.');
});
$('#deleteBtn').addEventListener('click', async () => {
  if (!editingId) return;
  const account = accounts.find(a => a.id === editingId);
  if (!confirm(`Hapus akun ${account.name}? Data sesi login akun ini ikut dihapus dari komputer.`)) return;
  await window.athar.deleteAccount(editingId);
  openTabs.delete(editingId);
  if (activeId === editingId) activeId = null;
  accounts = await window.athar.listAccounts();
  dialog.close(); renderTabs();
  toast(`Akun ${account.name} dihapus.`);
});
$('#accountForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const data = {
    name: f.name.value, platform: f.platform.value, url: f.url.value,
    proxy: f.proxy.value, userAgent: f.userAgent.value, note: f.note.value
  };
  if (data.platform === 'Custom' && !data.url.trim()) { toast('Platform Custom wajib mengisi URL awal.'); f.url.focus(); return; }
  if (editingId) await window.athar.updateAccount({ id: editingId, ...data });
  else await window.athar.addAccount(data);
  accounts = await window.athar.listAccounts();
  dialog.close(); renderTabs();
  toast(editingId ? 'Perubahan akun disimpan.' : `Akun ${data.name} ditambahkan. Klik namanya di sidebar untuk membuka.`);
});

// ---- Pengaturan ----
async function renderSettings() {
  settings = await window.athar.getSettings();
  $('#setTheme').value = settings.theme;
  $('#setDefaultUrl').value = settings.defaultUrl || '';
  $('#setStartup').value = settings.startup;
  $('#setDownloadDir').value = settings.downloadDir || '';
  const select = $('#privacyAccount');
  select.innerHTML = '';
  for (const a of accounts) {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = `${a.name} (${a.platform})`;
    select.appendChild(opt);
  }
  const about = await window.athar.about();
  $('#aboutList').innerHTML = '';
  for (const [label, value] of [
    ['Nama aplikasi', about.name],
    ['Versi', about.version],
    ['Folder data', about.userData],
    ['Folder unduhan aktif', about.downloads]
  ]) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = value;
    $('#aboutList').append(dt, dd);
  }
}
$('#settingsBtn').addEventListener('click', async () => { await renderSettings(); showInternalPage('settings'); });
$('#railAccounts').addEventListener('click', () => showInternalPage(null));
$('#setTheme').addEventListener('change', async (e) => {
  settings = await window.athar.setSettings({ theme: e.target.value });
  applyTheme();
});
$('#setDefaultUrl').addEventListener('change', async (e) => {
  settings = await window.athar.setSettings({ defaultUrl: e.target.value.trim() });
  toast('URL awal default disimpan.');
});
$('#setStartup').addEventListener('change', async (e) => {
  settings = await window.athar.setSettings({ startup: e.target.value });
  toast('Perilaku saat aplikasi dibuka disimpan.');
});
$('#chooseDownloadBtn').addEventListener('click', async () => {
  const dir = await window.athar.chooseDownloadDir();
  if (dir) { $('#setDownloadDir').value = dir; settings.downloadDir = dir; toast('Folder unduhan disimpan.'); }
  syncOverlay();
});
$('#clearCacheBtn').addEventListener('click', async () => {
  const id = $('#privacyAccount').value;
  const account = accounts.find(a => a.id === id);
  if (!account || !confirm(`Hapus cache akun ${account.name}? Login tidak terpengaruh.`)) return;
  await window.athar.clearCache(id);
  toast(`Cache akun ${account.name} dihapus.`);
});
$('#clearSessionBtn').addEventListener('click', async () => {
  const id = $('#privacyAccount').value;
  const account = accounts.find(a => a.id === id);
  if (!account || !confirm(`Hapus data sesi akun ${account.name}? Akun akan keluar dari semua situs dan tab-nya ditutup.`)) return;
  await window.athar.clearSession(id);
  openTabs.delete(id);
  if (activeId === id) activeId = null;
  renderTabs();
  toast(`Data sesi akun ${account.name} dihapus.`);
});

// ---- Ekstensi ----
async function renderExtensions() {
  const list = await window.athar.listExtensions();
  const wrap = $('#extensionList');
  wrap.innerHTML = '';
  if (!list.length) {
    wrap.innerHTML = '<p class="hint">Belum ada ekstensi terpasang.</p>';
    return;
  }
  for (const ext of list) {
    const row = document.createElement('div');
    row.className = 'extRow';
    row.innerHTML = `<span class="meta"><span class="name"></span><span class="sub"></span></span>
      <label class="switch"><input type="checkbox"> Aktif</label>
      <button class="danger" type="button">Hapus</button>`;
    row.querySelector('.name').textContent = ext.name;
    row.querySelector('.sub').textContent = ext.version ? `Versi ${ext.version}` : 'Versi tidak diketahui';
    const checkbox = row.querySelector('input[type="checkbox"]');
    checkbox.checked = ext.enabled;
    checkbox.addEventListener('change', async () => {
      await window.athar.toggleExtension(ext.id, checkbox.checked);
      toast(`Ekstensi ${ext.name} ${checkbox.checked ? 'diaktifkan' : 'dinonaktifkan'}. Muat ulang tab akun untuk menerapkan ke halaman yang sudah terbuka.`);
    });
    row.querySelector('button.danger').addEventListener('click', async () => {
      if (!confirm(`Hapus ekstensi ${ext.name}?`)) return;
      await window.athar.deleteExtension(ext.id);
      renderExtensions();
      toast(`Ekstensi ${ext.name} dihapus.`);
    });
    wrap.appendChild(row);
  }
}
$('#extensionsBtn').addEventListener('click', async () => { await renderExtensions(); showInternalPage('extensions'); });
async function addExtension(kind) {
  const result = kind === 'folder' ? await window.athar.addExtensionFolder() : await window.athar.addExtensionFile();
  syncOverlay();
  if (result.canceled) return;
  if (!result.ok) { toast(`Gagal menambah ekstensi: ${result.error}`); return; }
  await renderExtensions();
  toast(`Ekstensi ${result.ext.name} terpasang dan aktif untuk semua akun.`);
}
$('#addExtFolderBtn').addEventListener('click', () => addExtension('folder'));
$('#addExtFileBtn').addEventListener('click', () => addExtension('file'));

// ---- Auto update ----
// Banner ditaruh di sidebar agar tidak tertutup view browsing native.
let updateDismissedFor = null; // versi yang ditunda user lewat tombol Nanti
function renderUpdate(state) {
  if (!state) return;
  const banner = $('#updateBanner');
  const actionable = ['available', 'downloading', 'downloaded'].includes(state.status);
  const dismissed = state.version && updateDismissedFor === state.version && state.status !== 'downloading';
  banner.hidden = !actionable || dismissed;
  if (actionable) {
    $('#updateBannerTitle').textContent = state.status === 'downloaded'
      ? `Update ${state.version} siap dipasang`
      : `Update versi ${state.version} tersedia`;
    $('#updateBannerText').textContent = state.message || '';
    const action = $('#updateBannerAction');
    action.textContent = state.status === 'downloaded' ? 'Pasang dan mulai ulang' : 'Unduh sekarang';
    action.disabled = state.status === 'downloading';
    if (state.status === 'downloading') action.textContent = `Mengunduh ${state.percent || 0}%`;
    $('#updateBannerLater').hidden = state.status === 'downloading';
  }
  const percent = typeof state.percent === 'number' ? state.percent : null;
  for (const [wrap, bar] of [['#updateProgressWrap', '#updateProgressBar'], ['#settingsProgressWrap', '#settingsProgressBar']]) {
    $(wrap).hidden = !(state.status === 'downloading' && percent !== null);
    if (percent !== null) $(bar).style.width = `${percent}%`;
  }
  $('#updateStatusText').textContent = state.message || 'Aplikasi memeriksa update otomatis saat dibuka.';
  $('#checkUpdateBtn').disabled = ['checking', 'downloading'].includes(state.status);
  $('#downloadUpdateBtn').hidden = state.status !== 'available';
  $('#installUpdateBtn').hidden = state.status !== 'downloaded';
}
window.athar.onUpdateState(renderUpdate);
$('#checkUpdateBtn').addEventListener('click', async () => {
  $('#updateStatusText').textContent = 'Memeriksa update...';
  renderUpdate(await window.athar.checkUpdate());
});
$('#downloadUpdateBtn').addEventListener('click', async () => renderUpdate(await window.athar.downloadUpdate()));
$('#installUpdateBtn').addEventListener('click', () => window.athar.installUpdate());
$('#updateBannerAction').addEventListener('click', async () => {
  const state = await window.athar.updateState();
  if (state.status === 'downloaded') window.athar.installUpdate();
  else if (state.status === 'available') renderUpdate(await window.athar.downloadUpdate());
});
$('#updateBannerLater').addEventListener('click', async () => {
  const state = await window.athar.updateState();
  updateDismissedFor = state.version;
  $('#updateBanner').hidden = true;
  toast('Update ditunda. Periksa lagi kapan saja lewat Pengaturan, bagian Pembaruan.');
});

// ---- Mulai ----
(async () => {
  settings = await window.athar.getSettings();
  await applyTheme();
  accounts = await window.athar.listAccounts();
  renderTabs();
  renderUpdate(await window.athar.updateState());
  if (settings.startup === 'restore' && Array.isArray(settings.openTabs)) {
    for (const id of settings.openTabs) {
      if (accounts.some(a => a.id === id)) await openAccount(id);
    }
  }
})();
