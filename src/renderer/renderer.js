const $ = (s) => document.querySelector(s);
const PLATFORMS = ['Muse', 'Instagram', 'Facebook', 'Gmail', 'Lainnya'];
let accounts = [];
const openTabs = new Map(); // id -> state
let activeId = null;
let editingId = null;

// ---- Tema: ikut sistem, toggle manual disimpan lokal ----
async function initTheme() {
  const saved = localStorage.getItem('theme');
  const dark = saved ? saved === 'dark' : await window.athar.systemDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  window.athar.onSystemTheme((isDark) => {
    if (!localStorage.getItem('theme')) document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  });
}
$('#themeBtn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
});

// ---- Sidebar ----
function initials(name) { return name.trim().slice(0, 2).toUpperCase() || '?'; }

function renderSidebar() {
  const q = $('#search').value.trim().toLowerCase();
  const list = $('#accountList');
  list.innerHTML = '';
  for (const platform of PLATFORMS) {
    const group = accounts.filter(a => a.platform === platform &&
      (!q || a.name.toLowerCase().includes(q) || (a.note || '').toLowerCase().includes(q)));
    if (!group.length) continue;
    const h = document.createElement('h3');
    h.textContent = `${platform} (${group.length})`;
    list.appendChild(h);
    for (const a of group) {
      const row = document.createElement('div');
      row.className = 'account' + (openTabs.has(a.id) ? ' open' : '');
      const status = openTabs.has(a.id) ? 'Sesi aktif' : 'Belum dibuka';
      const proxy = a.proxy ? `, proxy ${a.proxy.split('://')[0]}` : '';
      row.innerHTML = `<span class="avatar"></span>
        <span class="meta"><span class="name"></span><span class="sub"></span></span>
        <button class="edit" title="Ubah akun" aria-label="Ubah akun">&#8942;</button>`;
      row.querySelector('.avatar').textContent = initials(a.name);
      row.querySelector('.name').textContent = a.name;
      row.querySelector('.sub').textContent = status + proxy;
      row.title = a.note || a.url;
      row.addEventListener('click', () => openAccount(a.id));
      row.querySelector('.edit').addEventListener('click', (e) => { e.stopPropagation(); showDialog(a); });
      list.appendChild(row);
    }
  }
  if (!list.children.length) list.innerHTML = '<p style="padding:8px;color:var(--muted)">Tidak ada akun cocok. Ubah kata pencarian atau tambah akun baru.</p>';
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
    tab.className = 'tab' + (id === activeId ? ' active' : '');
    tab.setAttribute('role', 'tab');
    tab.innerHTML = '<span class="label"></span><button class="close" title="Tutup tab" aria-label="Tutup tab">&times;</button>';
    tab.querySelector('.label').textContent = account.name + (state.loading ? ' ...' : '');
    tab.addEventListener('click', () => activate(id));
    tab.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); closeAccount(id); });
    strip.appendChild(tab);
  }
  $('#empty').style.display = openTabs.size ? 'none' : 'block';
  const state = openTabs.get(activeId);
  $('#backBtn').disabled = !state || !state.canGoBack;
  $('#fwdBtn').disabled = !state || !state.canGoForward;
  $('#reloadBtn').disabled = !state;
  $('#address').disabled = !state;
  if (state && document.activeElement !== $('#address')) $('#address').value = state.url || '';
  const account = accounts.find(a => a.id === activeId);
  $('#sessionInfo').textContent = account
    ? `Sesi terisolasi: ${account.name}${account.proxy ? ', proxy aktif' : ''}` : '';
  renderSidebar();
  reportBounds();
}

async function openAccount(id) {
  const state = await window.athar.openTab(id);
  if (state) { openTabs.set(id, state); activeId = id; renderTabs(); }
}
async function activate(id) {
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

// Area web: laporkan posisi ke proses utama agar view akun menempel tepat.
function reportBounds() {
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
  const f = $('#accountForm');
  f.name.value = account ? account.name : '';
  f.platform.value = account ? account.platform : 'Muse';
  f.url.value = account ? account.url : '';
  f.proxy.value = account ? account.proxy : '';
  f.userAgent.value = account ? account.userAgent : '';
  f.note.value = account ? account.note : '';
  dialog.showModal();
}
$('#addBtn').addEventListener('click', () => showDialog(null));
$('#cancelBtn').addEventListener('click', () => dialog.close());
$('#deleteBtn').addEventListener('click', async () => {
  if (!editingId) return;
  const account = accounts.find(a => a.id === editingId);
  if (!confirm(`Hapus akun ${account.name}? Data sesi login akun ini ikut dihapus dari komputer.`)) return;
  await window.athar.deleteAccount(editingId);
  openTabs.delete(editingId);
  if (activeId === editingId) activeId = null;
  accounts = await window.athar.listAccounts();
  dialog.close(); renderTabs();
});
$('#accountForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const data = {
    name: f.name.value, platform: f.platform.value, url: f.url.value,
    proxy: f.proxy.value, userAgent: f.userAgent.value, note: f.note.value
  };
  if (editingId) await window.athar.updateAccount({ id: editingId, ...data });
  else await window.athar.addAccount(data);
  accounts = await window.athar.listAccounts();
  dialog.close(); renderTabs();
});

(async () => {
  await initTheme();
  accounts = await window.athar.listAccounts();
  renderTabs();
})();
