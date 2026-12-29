/* RmdZip — 归档浏览 frontend.
   Talks to the Rust backend through Tauri commands. The UI follows the Figma
   "7-Zip 文件管理器" frames (macOS + Windows) and the finalized password rules:
   - only a user-chosen password is ever passed to the engine (never auto-try
     other saved records);
   - a manually entered password is offered for saving only after it has been
     verified by a successful extraction;
   - wrong passwords keep the destination and overwrite settings for a retry;
   - when the OS credential store is unavailable, manual input still works and
     nothing is saved. */
(() => {
  'use strict';

  const TAURI = window.__TAURI__ || {};
  const invoke = TAURI.core && TAURI.core.invoke
    ? TAURI.core.invoke
    : async () => { throw new Error('请通过 RmdZip 应用运行'); };
  const listen = TAURI.event && TAURI.event.listen ? TAURI.event.listen : async () => () => {};
  const $ = (sel) => document.querySelector(sel);

  const IS_MAC = document.documentElement.classList.contains('mac');
  const APP_VERSION = '1.0.2';
  const GITHUB_URL = 'https://github.com/Rmd3179/RmdZip';

  // Show keyboard focus rings only after keyboard interaction, so dialogs that
  // programmatically focus their primary button after a click stay calm (Figma).
  document.addEventListener('keydown', () => document.documentElement.classList.add('kbd'), true);
  document.addEventListener('pointerdown', () => document.documentElement.classList.remove('kbd'), true);

  // ---------------------------------------------------------------- elements
  const appEl = $('#app');
  const titlebar = $('#titlebar');
  const appVersionEl = $('#app-version');
  const btnWinMin = $('#win-min');
  const btnWinMax = $('#win-max');
  const btnWinClose = $('#win-close');
  const menubar = $('#menubar');

  const btnOpen = $('#btn-open');
  const btnNew = $('#btn-new');
  const btnAdd = $('#btn-add');
  const btnExtract = $('#btn-extract');
  const btnExtractMenu = $('#btn-extract-menu');
  const btnTest = $('#btn-test');
  const btnMore = $('#btn-more');
  const btnRename = $('#btn-rename');
  const btnDelete = $('#btn-delete');
  const searchBox = $('#tb-search');
  const searchInput = $('#search-input');
  const searchClear = $('#search-clear');

  const btnBack = $('#btn-back');
  const pathFolder = $('#path-folder');
  const breadcrumb = $('#breadcrumb');
  const encBadge = $('#enc-badge');
  const encBadgeText = $('#enc-badge-text');

  const colHead = $('#col-head');
  const sidebar = $('#sidebar');
  const folderTree = $('#folder-tree');
  const entryList = $('#entry-list');
  const emptyState = $('#empty-state');
  const titleVersion = $('#title-version');
  const emptyOpen = $('#empty-open');
  const emptyCreate = $('#empty-create');
  const recentBox = $('#recent-box');
  const recentList = $('#recent-list');
  const recentClear = $('#recent-clear');

  const statusLeft = $('#status-left');
  const statusRight = $('#status-right');
  const menu = $('#menu');
  const toastEl = $('#toast');

  // extract / open / test gate
  const exOverlay = $('#ex-overlay');
  const exIcon = $('#ex-icon');
  const exTitle = $('#ex-title');
  const exSub = $('#ex-sub');
  const exX = $('#ex-x');
  const exDestRow = $('#ex-dest-row');
  const exDest = $('#ex-dest');
  const exBrowse = $('#ex-browse');
  const exOverwriteCol = $('#ex-overwrite-col');
  const exOverwrite = $('#ex-overwrite');
  const exOpenRow = $('#ex-open-row');
  const exOpenAfter = $('#ex-open-after');
  const exCallout = $('#ex-callout');
  const exPw = $('#ex-pw');
  const exModes = $('#ex-modes');
  const exSavedRow = $('#ex-saved-row');
  const exSaved = $('#ex-saved');
  const exManualRow = $('#ex-manual-row');
  const exPwInput = $('#ex-pw-input');
  const exHint = $('#ex-hint');
  const exCancel = $('#ex-cancel');
  const exOk = $('#ex-ok');

  // success → save password
  const successOverlay = $('#success-overlay');
  const successSub = $('#success-sub');
  const successName = $('#success-name');
  const successError = $('#success-error');
  const successHint = $('#success-hint');
  const successSkip = $('#success-skip');
  const successSave = $('#success-save');

  // create archive
  const createOverlay = $('#create-overlay');
  const createX = $('#create-x');
  const createSub = $('#create-sub');
  const createBody = createOverlay.querySelector('.create-body');
  const createAddFilesBtn = $('#create-add-files');
  const createAddFolderBtn = $('#create-add-folder');
  const createFilesEl = $('#create-files');
  const createDest = $('#create-dest');
  const createBrowse = $('#create-browse');
  const createFormats = $('#create-formats');
  const createPwHint = $('#create-pw-hint');
  const createPassword = $('#create-password');
  const createAdvanced = $('#create-advanced');
  const advLevel = $('#adv-level');
  const advDict = $('#adv-dict');
  const advThreads = $('#adv-threads');
  const advSolid = $('#adv-solid');
  const advVolume = $('#adv-volume');
  const createError = $('#create-error');
  const createCancel = $('#create-cancel');
  const createOk = $('#create-ok');

  // password manager
  const vaultOverlay = $('#vault-overlay');
  const vaultX = $('#vault-x');
  const vaultWarn = $('#vault-warn');
  const vaultList = $('#vault-list');
  const vaultEmpty = $('#vault-empty');
  const vaultRefresh = $('#vault-refresh');
  const vaultClose = $('#vault-close');
  const vaultAdd = $('#vault-add');

  // add-password dialog
  const addPwOverlay = $('#addpw-overlay');
  const addPwName = $('#addpw-name');
  const addPwSecret = $('#addpw-secret');
  const addPwHint = $('#addpw-hint');
  const addPwError = $('#addpw-error');
  const addPwCancel = $('#addpw-cancel');
  const addPwOk = $('#addpw-ok');
  const addPwX = $('#addpw-x');

  // prompt + confirm
  const promptOverlay = $('#prompt-overlay');
  const promptTitle = $('#prompt-title');
  const promptSub = $('#prompt-sub');
  const promptX = $('#prompt-x');
  const promptLabel = $('#prompt-label');
  const promptInput = $('#prompt-input');
  const promptError = $('#prompt-error');
  const promptCancel = $('#prompt-cancel');
  const promptOk = $('#prompt-ok');

  const confirmOverlay = $('#confirm-overlay');
  const confirmIcon = $('#confirm-icon');
  const confirmTitle = $('#confirm-title');
  const confirmMsg = $('#confirm-msg');
  const confirmDetail = $('#confirm-detail');
  const confirmActions = $('#confirm-actions');

  const aboutOverlay = $('#about-overlay');
  const aboutOk = $('#about-ok');
  const aboutGithub = $('#about-github');
  const aboutVersion = $('#about-version');

  // ---------------------------------------------------------------- constants
  const EXT = { '7z': '.7z', zip: '.zip', tar: '.tar', 'tar.gz': '.tar.gz', gzip: '.gz' };
  const ARCHIVE_RE = /\.(7z|zip|rar|tar|gz|tgz|tbz2|bz2|xz|txz|zst|cab|iso|arj|lzh|lha|wim|dmg|cpio|rpm|deb|jar)$/i;
  const ARCHIVE_EXT_RE = /\.(7z|zip|rar|tar\.gz|tgz|tar|gz|bz2|xz|zst)$/i;
  const ARCHIVE_ICON_EXT = /^(7z|zip|rar|tar|gz|tgz|tbz2|bz2|xz|txz|zst|cab|iso|jar|wim)$/;

  const TYPE_MAP = {
    pdf: 'PDF 文档', xlsx: 'Excel 工作簿', xls: 'Excel 工作簿', csv: 'CSV 文件',
    docx: 'Word 文档', doc: 'Word 文档', pptx: '演示文稿', ppt: '演示文稿',
    png: 'PNG 图像', jpg: 'JPEG 图像', jpeg: 'JPEG 图像', gif: 'GIF 图像', webp: 'WebP 图像',
    svg: 'SVG 图像', heic: 'HEIC 图像', bmp: 'BMP 图像', ico: '图标', tif: 'TIFF 图像', tiff: 'TIFF 图像',
    txt: '文本文档', md: 'Markdown', markdown: 'Markdown', rtf: 'RTF 文档',
    json: 'JSON 文件', xml: 'XML 文件', html: 'HTML 文档', htm: 'HTML 文档', css: '样式表',
    js: 'JavaScript 文件', mjs: 'JavaScript 文件', ts: 'TypeScript 文件', py: 'Python 脚本',
    rs: 'Rust 源码', c: 'C 源码', cpp: 'C++ 源码', h: '头文件', sh: 'Shell 脚本',
    yml: 'YAML 文件', yaml: 'YAML 文件', ini: '配置文件', toml: 'TOML 文件',
    zip: 'ZIP 归档', '7z': '7z 归档', rar: 'RAR 归档', tar: 'TAR 归档', gz: 'GZIP 归档',
    tgz: 'TAR.GZ 归档', bz2: 'BZIP2 归档', xz: 'XZ 归档', zst: 'Zstandard 归档',
    mp3: 'MP3 音频', wav: 'WAV 音频', flac: 'FLAC 音频', m4a: 'M4A 音频', aac: 'AAC 音频',
    mp4: 'MP4 视频', mov: 'QuickTime 视频', mkv: 'MKV 视频', avi: 'AVI 视频', webm: 'WebM 视频',
    exe: '应用程序', dmg: '磁盘映像', iso: '光盘映像', dll: '应用程序扩展',
    ttf: '字体', otf: '字体', log: '日志文件', bak: '备份文件',
  };

  // ---------------------------------------------------------------- state
  const state = {
    archive: null,            // ArchiveInfo + localPath
    archivePassword: null,    // password in memory for this session (never shown)
    archivePasswordSource: null,
    archivePasswordRecordId: null,
    cwd: '',                  // folder inside archive, '' or 'a/b'
    rows: [],                 // rows of the current folder
    treeCollapsed: new Set(), // folder paths collapsed in the sidebar tree
    selected: new Set(),
    anchor: null,
    busy: false,
    busyLabel: '',
    vault: { available: true, store: IS_MAC ? 'macOS 钥匙串' : 'Windows 凭据管理器', message: '' },
    records: [],
    vaultLoaded: false,
    recent: [],               // recently opened archives: {path,name,opened_at,exists}
    search: { query: '', sortKey: 'name', sortDir: 1 }, // archive-wide search + result sorting
    createFiles: [],
    createFormat: '7z',
  };

  let gate = null;            // active password gate session
  let createPending = false;
  let successSaving = false;

  // ---------------------------------------------------------------- helpers
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  const iconSvg = (name, cls = 'icon') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  function vaultStoreName() {
    return IS_MAC ? 'macOS 钥匙串' : 'Windows 凭据管理器';
  }

  function parseErr(e) {
    if (e && typeof e === 'object' && typeof e.code === 'string') {
      return { code: e.code, message: e.message || '' };
    }
    let raw = e && e.message != null ? e.message : e;
    if (raw && typeof raw === 'object' && typeof raw.code === 'string') {
      return { code: raw.code, message: raw.message || '' };
    }
    const s = String(raw == null ? '' : raw);
    try {
      const o = JSON.parse(s);
      if (o && typeof o === 'object' && typeof o.code === 'string') return { code: o.code, message: o.message || '' };
    } catch (_) { /* not JSON */ }
    if (/密码错误/.test(s)) return { code: 'wrong_password', message: '密码错误' };
    if (/已取消/.test(s)) return { code: 'cancelled', message: s };
    return { code: 'failed', message: s };
  }

  function fmtSize(bytes) {
    if (bytes == null) return '—';
    const n = Number(bytes) || 0;
    if (n <= 0) return n === 0 ? '0 B' : '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n; let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
    if (i === 0) return `${Math.round(v)} B`;
    const s = v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v));
    return `${s} ${units[i]}`;
  }

  function dateParts(raw) {
    const m = String(raw || '').match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (!m) return null;
    const h = m[4] || '';
    const mi = m[5] || '';
    return { y: m[1], mo: m[2], d: m[3], h, mi, key: `${m[1]}${m[2]}${m[3]}${h || '00'}${mi || '00'}` };
  }

  function fmtDate(raw) {
    const p = dateParts(raw);
    if (!p) return '';
    return p.h ? `${p.y}/${p.mo}/${p.d} ${p.h}:${p.mi}` : `${p.y}/${p.mo}/${p.d}`;
  }

  function baseName(p) {
    const s = String(p || '').replace(/[\\/]+$/, '');
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function dirName(p) {
    const s = String(p || '').replace(/[\\/]+$/, '');
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return i > 0 ? s.slice(0, i) : '';
  }

  function joinPath(dir, name) {
    if (!dir) return name;
    const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
    return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`;
  }

  function relBase(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').replace(/\/+$/, '');
  }

  function extOf(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function stripExt(name) {
    return String(name || '').replace(ARCHIVE_EXT_RE, '') || String(name || '');
  }

  function replaceExt(p, fmt) {
    const ext = EXT[fmt] || '';
    return `${String(p || '').replace(ARCHIVE_EXT_RE, '')}${ext}`;
  }

  function ensureExt(p, fmt) {
    const ext = EXT[fmt] || '';
    const low = String(p || '').toLowerCase();
    if (ext && low.endsWith(ext)) return p;
    return `${p}${ext}`;
  }

  /** Last two path segments joined with " / " (Figma shows "下载 / 项目交付"). */
  function shortDir(p) {
    const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
    if (!parts.length) return String(p || '');
    return parts.slice(-2).join(' / ');
  }

  function prettyDest(p) {
    return shortDir(p);
  }

  function isArchiveName(name) {
    return ARCHIVE_RE.test(String(name || ''));
  }

  function typeLabel(name, isDir) {
    if (isDir) return '文件夹';
    const ext = extOf(name);
    if (ext && TYPE_MAP[ext]) return TYPE_MAP[ext];
    if (!ext) return '文件';
    return `${ext.toUpperCase()} 文件`;
  }

  function archiveTypeLabel(type) {
    const t = String(type || '').trim();
    if (!t) return '归档';
    if (/^7z/i.test(t)) return '7z 归档';
    if (/zip/i.test(t)) return 'ZIP 归档';
    if (/rar/i.test(t)) return 'RAR 归档';
    if (/tar/i.test(t) && !/gz/i.test(t)) return 'TAR 归档';
    if (/gzip|gz/i.test(t)) return 'GZIP 归档';
    if (/bzip/i.test(t)) return 'BZIP2 归档';
    if (/xz/i.test(t)) return 'XZ 归档';
    if (/zst/i.test(t)) return 'Zstandard 归档';
    if (/cab/i.test(t)) return 'CAB 归档';
    if (/iso/i.test(t)) return 'ISO 映像';
    if (/wim/i.test(t)) return 'WIM 映像';
    return `${t.toUpperCase()} 归档`;
  }

  let toastTimer = 0;
  function toast(message, isError = false) {
    toastEl.textContent = message;
    toastEl.classList.toggle('error', Boolean(isError));
    toastEl.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 3400);
  }

  function anyOverlayOpen() {
    return !exOverlay.hidden || !successOverlay.hidden || !createOverlay.hidden
      || !vaultOverlay.hidden || !addPwOverlay.hidden || !promptOverlay.hidden || !confirmOverlay.hidden
      || !aboutOverlay.hidden;
  }

  function setBusy(value, label = '') {
    state.busy = Boolean(value);
    state.busyLabel = state.busy ? label : '';
    updateToolbar();
    renderStatus();
  }

  async function windowAction(action) {
    try {
      if (TAURI.core && TAURI.core.invoke) await invoke('window_action', { action });
    } catch (e) {
      toast(parseErr(e).message || '窗口操作失败', true);
    }
  }

  async function cancelRunningTask() {
    try {
      const ok = await invoke('cancel_task');
      if (!ok) toast('当前没有可取消的任务');
    } catch (e) {
      toast(parseErr(e).message, true);
    }
  }

  // ---------------------------------------------------------------- vault
  async function ensureVault(force = false) {
    if (state.vaultLoaded && !force) return;
    try {
      const st = await invoke('vault_status');
      state.vault = {
        available: Boolean(st && st.available),
        store: (st && st.store) || vaultStoreName(),
        message: (st && st.message) || '',
      };
    } catch (e) {
      state.vault = { available: false, store: vaultStoreName(), message: parseErr(e).message };
    }
    if (state.vault.available) {
      try {
        const rows = await invoke('list_saved_passwords');
        state.records = Array.isArray(rows)
          ? rows
            .filter((r) => r && r.id && typeof r.name === 'string')
            .map((r) => ({ id: r.id, name: r.name, hint: typeof r.hint === 'string' ? r.hint : '' }))
          : [];
      } catch (e) {
        state.records = [];
      }
    } else {
      state.records = [];
    }
    state.vaultLoaded = true;
  }

  // ---------------------------------------------------------------- recent files
  function normalizeRecent(rows) {
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r && typeof r.path === 'string' && r.path)
      .map((r) => ({
        path: r.path,
        name: (typeof r.name === 'string' && r.name) ? r.name : (baseName(r.path) || r.path),
        opened_at: Number(r.opened_at) || 0,
        exists: r.exists !== false,
      }));
  }

  function recentTime(ts) {
    const secs = Number(ts) || 0;
    if (!secs) return '';
    const then = new Date(secs * 1000);
    const now = new Date();
    const diff = now.getTime() - then.getTime();
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
    const pad = (n) => String(n).padStart(2, '0');
    const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (sameDay(then, now)) return `今天 ${pad(then.getHours())}:${pad(then.getMinutes())}`;
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(then, yesterday)) return '昨天';
    if (then.getFullYear() === now.getFullYear()) return `${then.getMonth() + 1}月${then.getDate()}日`;
    return `${then.getFullYear()}/${then.getMonth() + 1}/${then.getDate()}`;
  }

  function renderRecent() {
    const rows = state.recent;
    const show = rows.length > 0;
    recentBox.hidden = !show;
    emptyState.classList.toggle('has-recent', show);
    if (!show) {
      recentList.innerHTML = '';
      recentClear.disabled = true;
      return;
    }
    recentClear.disabled = state.busy;
    recentList.innerHTML = rows.map((r) => {
      const parent = dirName(r.path) || r.path;
      const when = r.exists ? recentTime(r.opened_at) : '找不到文件';
      return `<div class="recent-row${r.exists ? '' : ' missing'}" role="listitem">`
        + `<button type="button" class="recent-open" data-path="${esc(r.path)}" title="${esc(r.path)}"${state.busy ? ' disabled' : ''}>`
        + `<span class="recent-ic">${iconSvg(r.exists ? 'file-archive' : 'file')}</span>`
        + `<span class="recent-text"><span class="recent-name">${esc(r.name)}</span><span class="recent-path">${esc(parent)}</span></span>`
        + `<span class="recent-time">${esc(when)}</span>`
        + `</button>`
        + `<button type="button" class="recent-remove" data-remove="${esc(r.path)}" title="从最近列表中移除" aria-label="从最近列表中移除 ${esc(r.name)}"${state.busy ? ' disabled' : ''}>${iconSvg('x')}</button>`
        + `</div>`;
    }).join('');
  }

  async function loadRecent() {
    try {
      state.recent = normalizeRecent(await invoke('list_recent_files'));
    } catch (e) {
      state.recent = [];
    }
    renderRecent();
  }

  async function recordRecent(path) {
    if (!path) return;
    try {
      state.recent = normalizeRecent(await invoke('add_recent_file', { path: String(path) }));
    } catch (e) {
      return; // recent list is a convenience; never blocks opening
    }
    renderRecent();
  }

  async function removeRecent(path) {
    try {
      state.recent = normalizeRecent(await invoke('remove_recent_file', { path: String(path) }));
    } catch (e) {
      state.recent = state.recent.filter((r) => r.path !== path);
    }
    renderRecent();
  }

  async function clearRecent() {
    try {
      await invoke('clear_recent_files');
    } catch (e) {
      toast(parseErr(e).message || '无法清除最近记录', true);
      return;
    }
    state.recent = [];
    renderRecent();
    toast('已清除最近打开列表');
  }

  async function openRecent(path) {
    if (state.busy || gate || anyOverlayOpen()) return;
    const row = state.recent.find((r) => r.path === path);
    if (!row) return;
    if (!row.exists) {
      await removeRecent(path);
      toast('找不到该文件，已从最近列表中移除', true);
      return;
    }
    await openArchive(path);
  }

  function recentMenuItems(limit) {
    const rows = state.recent.filter((r) => r.exists).slice(0, limit);
    if (!rows.length) return [];
    const items = [{ sep: true }, { header: '最近打开' }];
    for (const r of rows) {
      items.push({
        label: r.name,
        icon: 'file-archive',
        hint: baseName(dirName(r.path)) || dirName(r.path),
        title: r.path,
        action: () => openRecent(r.path),
      });
    }
    return items;
  }

  // ---------------------------------------------------------------- search + sorting
  const SORT_COLLATOR = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  const SEARCH_DEBOUNCE_MS = 80;
  let searchTimer = 0;
  let searchComposing = false;
  let tokenCacheRaw = null;
  let tokenCache = [];

  function searchTokens(query) {
    const raw = String(query || '');
    if (raw === tokenCacheRaw) return tokenCache;
    tokenCacheRaw = raw;
    const low = raw.trim().toLowerCase();
    tokenCache = low ? low.split(/\s+/).filter(Boolean) : [];
    return tokenCache;
  }

  function isSearchActive() {
    return Boolean(state.archive) && searchTokens(state.search.query).length > 0;
  }

  function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Build a reusable escaper/highlighter for the current query tokens. */
  function buildHighlighter(tokens) {
    const list = (tokens || []).filter(Boolean);
    if (!list.length) return (text) => esc(text);
    const re = new RegExp(`(${list.map(escapeRegExp).join('|')})`, 'gi');
    return (text) => {
      const raw = String(text == null ? '' : text);
      const parts = raw.split(re);
      let out = '';
      for (let i = 0; i < parts.length; i += 1) {
        out += (i % 2 === 1) ? `<mark>${esc(parts[i])}</mark>` : esc(parts[i]);
      }
      return out;
    };
  }

  function syncSearchControls() {
    const hasValue = Boolean(searchInput.value);
    searchClear.hidden = !hasValue;
    searchBox.classList.toggle('has-value', hasValue);
  }

  function cancelPendingSearch() {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = 0;
    }
  }

  function resetSearchInput() {
    cancelPendingSearch();
    searchComposing = false;
    state.search.query = '';
    searchInput.value = '';
    syncSearchControls();
  }

  function resetSearchState() {
    resetSearchInput();
    state.search.sortKey = 'name';
    state.search.sortDir = 1;
  }

  function rerenderForSearch() {
    renderBreadcrumb();
    renderColHead();
    renderEntries();
    renderTree();
    updateToolbar();
    renderStatus();
    entryList.scrollTop = 0;
  }

  /** Apply whatever is currently in the search box right now (flushes debounce). */
  function runPendingSearchNow() {
    cancelPendingSearch();
    const next = searchInput.value;
    syncSearchControls();
    if (!state.archive || next === state.search.query) return false;
    state.search.query = next;
    rerenderForSearch();
    return true;
  }

  /**
   * Typing is debounced (and IME composition is left alone until it commits);
   * the actual filtering runs against cached, pre-lowercased archive rows.
   */
  function scheduleSearch(delay = SEARCH_DEBOUNCE_MS) {
    syncSearchControls();
    cancelPendingSearch();
    if (searchComposing) return;
    searchTimer = setTimeout(() => {
      searchTimer = 0;
      runPendingSearchNow();
    }, delay);
  }

  function clearSearch(opts = {}) {
    cancelPendingSearch();
    searchComposing = false;
    const hadResults = isSearchActive();
    state.search.query = '';
    searchInput.value = '';
    syncSearchControls();
    if (state.archive && hadResults) {
      state.anchor = null;
      rerenderForSearch();
    }
    if (opts.focus && !searchInput.disabled) {
      try { searchInput.focus(); } catch (_) { /* noop */ }
    }
  }

  function focusSearch() {
    if (searchInput.disabled) return;
    try {
      searchInput.focus();
      searchInput.select();
    } catch (_) { /* noop */ }
  }

  function setSearchSort(key) {
    if (!['name', 'location', 'size', 'modified'].includes(key)) return;
    if (searchTimer && !searchComposing) runPendingSearchNow();
    const st = state.search;
    if (st.sortKey === key) st.sortDir = -st.sortDir;
    else {
      st.sortKey = key;
      st.sortDir = (key === 'size' || key === 'modified') ? -1 : 1;
    }
    if (!isSearchActive()) return;
    renderColHead(true);
    renderEntries();
    renderStatus();
  }

  // ---------------------------------------------------------------- main render
  function updateToolbar() {
    const has = Boolean(state.archive);
    btnOpen.disabled = state.busy;
    btnOpen.title = `打开压缩包（${IS_MAC ? '⌘O' : 'Ctrl+O'}）`;
    btnNew.disabled = state.busy;
    btnNew.title = `新建压缩包（${IS_MAC ? '⇧⌘N' : 'Ctrl+Shift+N'}）`;
    btnAdd.disabled = state.busy;
    btnAdd.title = has ? '添加文件到当前归档' : '新建压缩包：选择要压缩的文件';
    btnExtract.disabled = state.busy || !has || state.rows.length === 0;
    btnExtractMenu.disabled = btnExtract.disabled;
    btnTest.disabled = state.busy || !has;
    const selCount = state.selected.size;
    btnRename.disabled = state.busy || !has || selCount !== 1;
    btnDelete.disabled = state.busy || !has || selCount === 0;
    btnRename.title = '重命名（F2）';
    btnDelete.title = IS_MAC ? '删除（⌫）' : '删除（Del）';
    btnMore.disabled = state.busy;
    const canSearch = has && !state.busy;
    searchInput.disabled = !canSearch;
    searchBox.classList.toggle('disabled', !canSearch);
    searchInput.title = !has ? '打开压缩包后可搜索文件' : `在归档中搜索文件（${IS_MAC ? '⌘F' : 'Ctrl+F'}）`;
    searchClear.disabled = !canSearch;
    syncSearchControls();
    emptyOpen.disabled = state.busy;
    emptyCreate.disabled = state.busy;
    recentClear.disabled = state.busy || !state.recent.length;
    recentList.querySelectorAll('button').forEach((b) => { b.disabled = state.busy; });
    btnBack.disabled = state.busy || !has || !state.cwd;
  }

  function renderStatus() {
    const info = state.archive;
    if (state.busy) {
      const label = state.busyLabel || '正在处理…';
      statusLeft.innerHTML = `<span class="spinner"></span><span>${esc(label)}</span>`;
    } else if (!info) {
      statusLeft.textContent = '0 个项目';
      statusRight.innerHTML = '';
      return;
    } else {
      const total = state.rows.length;
      const sel = state.selected.size;
      if (isSearchActive()) {
        statusLeft.textContent = sel > 0
          ? `找到 ${total} 个结果 · 已选 ${sel} 项`
          : (total > 0 ? `找到 ${total} 个结果` : '未找到匹配的项目');
      } else {
        statusLeft.textContent = sel > 0 ? `${total} 个项目 · 已选 ${sel} 项` : `${total} 个项目`;
      }
    }
    if (!info) { statusRight.innerHTML = ''; return; }
    const ic = info.encrypted ? 'lock' : 'archive';
    statusRight.innerHTML = `${iconSvg(ic)}<span>${esc(archiveTypeLabel(info.archive_type))}</span>`;
  }

  function renderEncBadge() {
    const info = state.archive;
    if (!info) { encBadge.hidden = true; return; }
    if (info.encrypted) {
      encBadge.hidden = false;
      encBadgeText.textContent = '已加密';
      encBadge.title = '此归档已加密，解压时需要密码';
    } else {
      encBadge.hidden = false;
      encBadgeText.textContent = '未加密';
      encBadge.title = '此归档未加密';
      encBadge.style.background = '#F0F3F7';
    }
    if (info.encrypted) encBadge.style.background = '';
  }

  function renderBreadcrumb() {
    const info = state.archive;
    pathFolder.classList.toggle('muted', !info);
    if (!info) {
      breadcrumb.innerHTML = '<span class="crumb current">未打开压缩包</span>';
      return;
    }
    const local = info.localPath;
    const parent = dirName(local);
    const parentName = baseName(parent) || parent;
    const archiveName = baseName(local);
    const crumbs = [];
    if (parentName) crumbs.push({ label: parentName, title: parent, reveal: true });
    crumbs.push({ label: archiveName, title: local, cwd: '' });
    if (isSearchActive()) {
      const q = state.search.query.trim();
      crumbs.push({ label: `搜索 “${q}”`, title: `在 ${archiveName} 中搜索：${q}`, current: true });
    } else if (state.cwd) {
      const parts = state.cwd.split('/').filter(Boolean);
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        crumbs.push({ label: part, title: acc, cwd: acc });
      }
    }
    breadcrumb.innerHTML = crumbs.map((c, i) => {
      const last = i === crumbs.length - 1;
      const current = last || Boolean(c.current);
      const sep = i > 0 ? `<svg class="icon crumb-sep" aria-hidden="true"><use href="#i-chevron-right"/></svg>` : '';
      const attrs = c.reveal ? 'data-reveal="1"' : (c.current ? '' : `data-cwd="${esc(c.cwd || '')}"`);
      return `${sep}<button type="button" class="crumb${current ? ' current' : ''}" ${attrs} title="${esc(c.title)}"${current ? ' aria-current="location"' : ''}>${esc(c.label)}</button>`;
    }).join('');
  }

  function buildRows() {
    const info = state.archive;
    if (!info) return [];
    const cwd = state.cwd;
    const map = new Map();
    const order = [];
    for (const e of info.entries || []) {
      const rel = relBase(e.path);
      if (!rel) continue;
      let sub = rel;
      if (cwd) {
        if (rel === cwd || !rel.startsWith(`${cwd}/`)) continue;
        sub = rel.slice(cwd.length + 1);
      }
      if (!sub) continue;
      const slash = sub.indexOf('/');
      const seg = slash >= 0 ? sub.slice(0, slash) : sub;
      if (!seg) continue;
      const full = cwd ? `${cwd}/${seg}` : seg;
      const asDir = slash >= 0 || Boolean(e.is_dir);
      let row = map.get(full);
      if (!row) {
        row = {
          path: full, name: seg, isDir: asDir, size: 0,
          encrypted: Boolean(e.encrypted), modified: e.modified || '',
        };
        map.set(full, row);
        order.push(row);
      }
      if (asDir) {
        row.isDir = true;
        if (e.encrypted) row.encrypted = true;
        const em = e.modified || '';
        if (em && (!row.modified || em > row.modified)) row.modified = em;
      } else {
        row.size = Number(e.size) || 0;
        if (e.encrypted) row.encrypted = true;
        if (e.modified) row.modified = e.modified;
      }
    }
    order.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      const da = dateParts(a.modified);
      const db = dateParts(b.modified);
      if (da && db && da.key !== db.key) return db.key.localeCompare(da.key);
      return SORT_COLLATOR.compare(String(a.name), String(b.name));
    });
    return order;
  }

  // Flat archive index (cached per archive object) + precomputed sort keys, so
  // filtering and sorting never re-walk the entry tree while the user types.
  const RENDER_CHUNK = 200;
  const SORT_COLS = [
    { key: 'name', label: '名称', cls: 'c-name' },
    { key: 'location', label: '位置', cls: 'c-loc' },
    { key: 'size', label: '大小', cls: 'c-size' },
    { key: 'modified', label: '修改日期', cls: 'c-date' },
  ];
  const STATIC_COL_HTML = '<span class="c-name">名称</span><span class="c-type">类型</span><span class="c-size">大小</span><span class="c-date">修改日期</span>';
  let archiveCache = { info: null, rows: [] };
  let renderedCount = 0;

  /** Flatten the whole archive (files + explicit/implicit folders), cached until the archive object changes. */
  function getArchiveRows() {
    const info = state.archive;
    if (!info) return [];
    if (archiveCache.info === info) return archiveCache.rows;
    const map = new Map();
    const rows = [];
    const dirRow = (full, name) => {
      let row = map.get(full);
      if (!row) {
        row = { path: full, name, loc: dirName(full), isDir: true, size: 0, encrypted: false, modified: '' };
        map.set(full, row);
        rows.push(row);
      }
      return row;
    };
    const touchDir = (row, e) => {
      if (e.encrypted) row.encrypted = true;
      const em = e.modified || '';
      if (em && (!row.modified || em > row.modified)) row.modified = em;
    };
    const entries = info.entries || [];
    for (let k = 0; k < entries.length; k += 1) {
      const e = entries[k];
      const rel = relBase(e.path);
      if (!rel) continue;
      const parts = rel.split('/').filter(Boolean);
      const n = parts.length;
      if (!n) continue;
      let prefix = '';
      for (let i = 0; i < n - 1; i += 1) {
        prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
        touchDir(dirRow(prefix, parts[i]), e);
      }
      const leaf = parts[n - 1];
      const full = prefix ? `${prefix}/${leaf}` : leaf;
      if (e.is_dir) {
        touchDir(dirRow(full, leaf), e);
      } else {
        let row = map.get(full);
        if (!row) {
          row = { path: full, name: leaf, loc: prefix, isDir: false, size: 0, encrypted: false, modified: '' };
          map.set(full, row);
          rows.push(row);
        }
        row.isDir = false;
        row.size = Number(e.size) || 0;
        if (e.encrypted) row.encrypted = true;
        if (e.modified) row.modified = e.modified;
      }
    }
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      r.pathLower = r.path.toLowerCase();
      r.locLower = r.loc.toLowerCase();
      r.dateKey = (dateParts(r.modified) || {}).key || '';
      r.sizeText = r.isDir ? '—' : fmtSize(r.size);
      r.dateText = fmtDate(r.modified);
    }
    archiveCache = { info, rows };
    return rows;
  }

  // ---------------------------------------------------------------- folder tree (sidebar)
  /** Build the full folder hierarchy of the open archive (root = the archive itself). */
  function buildTreeNodes() {
    const info = state.archive;
    if (!info) return null;
    const root = {
      path: '', name: baseName(info.localPath) || '归档', children: [], isRoot: true,
    };
    const map = new Map([['', root]]);
    for (const r of getArchiveRows()) {
      if (!r.isDir) continue;
      const parts = r.path.split('/').filter(Boolean);
      let acc = '';
      let parent = root;
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        let node = map.get(acc);
        if (!node) {
          node = { path: acc, name: part, children: [] };
          map.set(acc, node);
          parent.children.push(node);
        }
        parent = node;
      }
    }
    const sortNodes = (node) => {
      node.children.sort((a, b) => SORT_COLLATOR.compare(a.name, b.name));
      node.children.forEach(sortNodes);
    };
    sortNodes(root);
    return root;
  }

  function expandTreeFor(path) {
    const parts = String(path || '').split('/').filter(Boolean);
    let acc = '';
    state.treeCollapsed.delete('');
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      state.treeCollapsed.delete(acc);
    }
  }

  function renderTree() {
    const has = Boolean(state.archive);
    sidebar.hidden = !has;
    if (!has) {
      folderTree.innerHTML = '';
      return;
    }
    const root = buildTreeNodes();
    if (!root) return;
    const out = [];
    const walk = (node, depth) => {
      const collapsed = state.treeCollapsed.has(node.path);
      const hasChildren = node.children.length > 0;
      const current = state.cwd === node.path;
      const pad = 6 + depth * 14;
      let html = `<div class="tree-item${node.isRoot ? ' tree-root' : ''}${current ? ' current' : ''}${collapsed ? ' collapsed' : ''}" role="treeitem" aria-selected="${current ? 'true' : 'false'}" data-path="${esc(node.path)}" style="padding-left:${pad}px">`;
      if (hasChildren) {
        html += `<button type="button" class="tree-toggle" data-toggle="${esc(node.path)}" title="${collapsed ? '展开' : '折叠'}" aria-label="${collapsed ? '展开' : '折叠'}" aria-expanded="${collapsed ? 'false' : 'true'}">${iconSvg('chevron-down')}</button>`;
      } else {
        html += '<span class="tree-toggle-spacer"></span>';
      }
      html += iconSvg(node.isRoot ? 'archive' : 'folder', 'icon tree-ic');
      html += `<span class="tree-label" title="${esc(node.isRoot ? node.name : node.path)}">${esc(node.name)}</span></div>`;
      out.push(html);
      if (hasChildren && !collapsed) node.children.forEach((child) => walk(child, depth + 1));
    };
    walk(root, 0);
    folderTree.innerHTML = out.join('');
    const cur = folderTree.querySelector('.tree-item.current');
    if (cur && cur.scrollIntoView) {
      try { cur.scrollIntoView({ block: 'nearest' }); } catch (_) { /* noop */ }
    }
  }

  /** Rows matching the current query across the whole archive, sorted per state.search. */
  function buildSearchRows() {
    const tokens = searchTokens(state.search.query);
    if (!tokens.length) return [];
    const all = getArchiveRows();
    const matched = [];
    const first = tokens[0];
    for (let i = 0; i < all.length; i += 1) {
      const r = all[i];
      if (!r.pathLower.includes(first)) continue;
      let ok = true;
      for (let j = 1; j < tokens.length; j += 1) {
        if (!r.pathLower.includes(tokens[j])) { ok = false; break; }
      }
      if (ok) matched.push(r);
    }
    const key = state.search.sortKey;
    const dir = state.search.sortDir < 0 ? -1 : 1;
    const byName = (a, b) => SORT_COLLATOR.compare(a.name, b.name);
    if (key === 'name') {
      matched.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return byName(a, b) * dir;
      });
    } else if (key === 'location') {
      matched.sort((a, b) => {
        let c = SORT_COLLATOR.compare(a.loc, b.loc);
        if (c === 0) c = byName(a, b);
        return c * dir;
      });
    } else if (key === 'size') {
      matched.sort((a, b) => {
        let c = (a.isDir ? -1 : a.size) - (b.isDir ? -1 : b.size);
        if (c === 0) c = byName(a, b);
        return c * dir;
      });
    } else {
      // modified date: entries without a date always sink to the bottom
      matched.sort((a, b) => {
        const ka = a.dateKey;
        const kb = b.dateKey;
        if (!ka && !kb) return byName(a, b) * dir;
        if (!ka) return 1;
        if (!kb) return -1;
        let c = ka < kb ? -1 : (ka > kb ? 1 : 0);
        if (c === 0) c = byName(a, b);
        return c * dir;
      });
    }
    return matched;
  }

  function currentRows() {
    return isSearchActive() ? buildSearchRows() : buildRows();
  }

  function rowHtml(row, searching = false, highlight = null) {
    const selected = state.selected.has(row.path);
    const ext = extOf(row.name);
    const ic = row.isDir ? 'folder' : (ARCHIVE_ICON_EXT.test(ext) ? 'file-archive' : 'file');
    const sizeText = row.sizeText != null ? row.sizeText : (row.isDir ? '—' : fmtSize(row.size));
    const dateText = row.dateText != null ? row.dateText : fmtDate(row.modified);
    const labelHtml = highlight ? highlight(row.name) : esc(row.name);
    const mid = searching
      ? `<span class="e-loc" title="${esc(row.loc || '根目录')}">${highlight ? highlight(row.loc || '根目录') : esc(row.loc || '根目录')}</span>`
      : `<span class="e-type">${esc(typeLabel(row.name, row.isDir))}</span>`;
    return `<div class="entry${row.isDir ? ' is-dir' : ''}${selected ? ' selected' : ''}" role="option" aria-selected="${selected ? 'true' : 'false'}" data-path="${esc(row.path)}">`
      + `<span class="e-name">${iconSvg(ic, 'icon e-icon')}`
      + `<span class="e-label" title="${esc(row.path)}">${labelHtml}</span>`
      + (row.encrypted ? iconSvg('lock', 'icon e-lock') : '')
      + `</span>`
      + mid
      + `<span class="e-size">${esc(sizeText)}</span>`
      + `<span class="e-date">${esc(dateText)}</span>`
      + `</div>`;
  }

  function renderColHead(force = false) {
    const has = Boolean(state.archive);
    colHead.hidden = !has;
    if (!has) return;
    if (!isSearchActive()) {
      if (colHead.classList.contains('is-search')) {
        colHead.classList.remove('is-search');
        colHead.innerHTML = STATIC_COL_HTML;
      }
      return;
    }
    // Already built: update sort state in place instead of replacing the DOM.
    if (!force && colHead.classList.contains('is-search') && colHead.querySelector('.col-sort')) {
      const st = state.search;
      colHead.querySelectorAll('.col-sort').forEach((btn) => {
        const c = SORT_COLS.find((x) => x.key === btn.dataset.sort);
        if (!c) return;
        const active = st.sortKey === c.key;
        const asc = active && st.sortDir > 0;
        btn.classList.toggle('active', active);
        const ic = btn.querySelector('.sort-ic');
        if (ic) ic.classList.toggle('asc', asc);
        btn.setAttribute('aria-label', active
          ? `按${c.label}排序，当前${asc ? '升序' : '降序'}，点击切换`
          : `按${c.label}排序`);
      });
      return;
    }
    colHead.classList.add('is-search');
    const st = state.search;
    colHead.innerHTML = SORT_COLS.map((c) => {
      const active = st.sortKey === c.key;
      const asc = active && st.sortDir > 0;
      const arrow = `<svg class="icon sort-ic${asc ? ' asc' : ''}" aria-hidden="true"><use href="#i-chevron-down"/></svg>`;
      const aria = active ? ` aria-label="按${c.label}排序，当前${asc ? '升序' : '降序'}，点击切换"` : ` aria-label="按${c.label}排序"`;
      return `<button type="button" class="col-sort ${c.cls}${active ? ' active' : ''}" data-sort="${c.key}" title="按${c.label}排序"${aria}>`
        + `<span>${c.label}</span>${arrow}</button>`;
    }).join('');
  }

  /** Append rows [from, to) to the list (chunked rendering keeps huge result sets fast). */
  function appendRows(from, to, searching, highlight) {
    let html = '';
    const rows = state.rows;
    for (let i = from; i < to; i += 1) html += rowHtml(rows[i], searching, highlight);
    if (html) entryList.insertAdjacentHTML('beforeend', html);
    renderedCount = to;
  }

  function ensureRowsRendered(uptoIndex) {
    const total = state.rows.length;
    if (uptoIndex >= total) uptoIndex = total - 1;
    if (uptoIndex < renderedCount || uptoIndex < 0) return;
    const searching = isSearchActive();
    const highlight = searching ? buildHighlighter(searchTokens(state.search.query)) : null;
    const to = Math.min(total, Math.max(renderedCount + RENDER_CHUNK, uptoIndex + 1));
    appendRows(renderedCount, to, searching, highlight);
  }

  function renderMoreRows() {
    if (renderedCount >= state.rows.length) return;
    const searching = isSearchActive();
    const highlight = searching ? buildHighlighter(searchTokens(state.search.query)) : null;
    const to = Math.min(state.rows.length, renderedCount + RENDER_CHUNK);
    appendRows(renderedCount, to, searching, highlight);
  }

  function renderEntries() {
    const searching = isSearchActive();
    entryList.classList.toggle('searching', searching);
    const rows = currentRows();
    state.rows = rows;
    // Drop selections that are no longer visible in the current view.
    if (state.selected.size || state.anchor) {
      const visible = new Set(rows.map((r) => r.path));
      for (const p of [...state.selected]) if (!visible.has(p)) state.selected.delete(p);
      if (state.anchor && !visible.has(state.anchor)) state.anchor = null;
    }
    renderedCount = 0;
    if (!rows.length) {
      if (searching) {
        const q = state.search.query.trim();
        entryList.innerHTML = `<div class="list-note">${iconSvg('search', 'icon')}<span>未找到匹配“${esc(q)}”的项目</span><span class="list-note-sub">试试更短的关键词，或用空格分隔多个关键词</span></div>`;
      } else {
        const cwd = state.cwd;
        entryList.innerHTML = `<div class="list-note">${iconSvg('folder-open', 'icon')}<span>${cwd ? '此文件夹中没有项目' : '此归档中没有项目'}</span></div>`;
      }
      entryList.scrollTop = 0;
      return;
    }
    const highlight = searching ? buildHighlighter(searchTokens(state.search.query)) : null;
    const to = Math.min(rows.length, RENDER_CHUNK);
    let html = '';
    for (let i = 0; i < to; i += 1) html += rowHtml(rows[i], searching, highlight);
    entryList.innerHTML = html;
    renderedCount = to;
    entryList.scrollTop = 0;
  }

  function updateSelectionUI() {
    entryList.querySelectorAll('.entry').forEach((el) => {
      const on = state.selected.has(el.dataset.path);
      el.classList.toggle('selected', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderStatus();
  }

  function renderAll() {
    const has = Boolean(state.archive);
    emptyState.hidden = has;
    entryList.hidden = !has;
    renderTree();
    if (!has) {
      state.rows = [];
      state.selected = new Set();
      state.anchor = null;
      renderedCount = 0;
      entryList.innerHTML = '';
      encBadge.hidden = true;
      resetSearchInput();
      renderBreadcrumb();
    } else {
      renderBreadcrumb();
      renderEncBadge();
    }
    renderColHead();
    if (has) renderEntries();
    updateToolbar();
    renderStatus();
  }

  // ---------------------------------------------------------------- selection & navigation
  function selectSingle(path) {
    state.selected = new Set([path]);
    state.anchor = path;
    updateSelectionUI();
  }

  function clearSelection() {
    if (!state.selected.size) return;
    state.selected = new Set();
    state.anchor = null;
    updateSelectionUI();
  }

  function selectAllRows() {
    if (!state.archive || !state.rows.length) return;
    state.selected = new Set(state.rows.map((r) => r.path));
    updateSelectionUI();
  }

  function moveSelection(delta, extend) {
    const rows = state.rows;
    if (!rows.length) return;
    let idx = rows.findIndex((r) => state.selected.has(r.path));
    if (idx < 0) idx = delta > 0 ? -1 : rows.length;
    let next = idx + delta;
    if (next < 0) next = 0;
    if (next >= rows.length) next = rows.length - 1;
    const target = rows[next];
    if (!target) return;
    ensureRowsRendered(next);
    if (extend && state.anchor) {
      const ai = Math.max(0, rows.findIndex((r) => r.path === state.anchor));
      const [a, b] = ai < next ? [ai, next] : [next, ai];
      state.selected = new Set(rows.slice(a, b + 1).map((r) => r.path));
      updateSelectionUI();
    } else {
      selectSingle(target.path);
    }
    const el = entryList.querySelector(`.entry[data-path="${CSS.escape(target.path)}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }

  function navigateTo(cwd) {
    if (!state.archive) return;
    resetSearchInput();
    state.cwd = cwd || '';
    state.selected = new Set();
    state.anchor = null;
    expandTreeFor(state.cwd);
    closeMenu();
    renderBreadcrumb();
    renderColHead();
    renderEntries();
    renderTree();
    updateToolbar();
    renderStatus();
    entryList.scrollTop = 0;
  }

  function enterDir(path) {
    navigateTo(path);
  }

  function goUp() {
    if (!state.archive || !state.cwd) return;
    const i = state.cwd.lastIndexOf('/');
    navigateTo(i >= 0 ? state.cwd.slice(0, i) : '');
  }

  // ---------------------------------------------------------------- menus
  let menuItems = [];

  function openMenu(items, anchor, align = 'left') {
    menuItems = items;
    menu.innerHTML = items.map((it, i) => {
      if (it.sep) return '<div class="menu-sep" role="separator"></div>';
      if (it.header) return `<div class="menu-label" role="presentation">${esc(it.header)}</div>`;
      return `<button type="button" class="menu-item${it.danger ? ' danger' : ''}" role="menuitem" data-i="${i}"${it.disabled ? ' disabled' : ''}${it.title ? ` title="${esc(it.title)}"` : ''}>`
        + (it.icon ? iconSvg(it.icon) : '')
        + `<span class="menu-label-text">${esc(it.label)}</span>`
        + (it.hint ? `<span class="menu-sub">${esc(it.hint)}</span>` : '')
        + (it.key ? `<span class="menu-key">${esc(it.key)}</span>` : '')
        + `</button>`;
    }).join('');
    menu.hidden = false;
    const appRect = appEl.getBoundingClientRect();
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = align === 'right' ? r.right - appRect.left - mw : r.left - appRect.left;
    left = Math.max(8, Math.min(left, appRect.width - mw - 8));
    let top = r.bottom - appRect.top + 4;
    if (top + mh > appRect.height - 8) top = Math.max(8, r.top - appRect.top - mh - 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu._anchor = anchor;
    if (anchor && anchor.dataset && anchor.dataset.menu) anchor.classList.add('open');
  }

  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    if (menu._anchor && menu._anchor.classList && menu._anchor.dataset && menu._anchor.dataset.menu) {
      menu._anchor.classList.remove('open');
    }
    menu._anchor = null;
  }

  function moreMenuItems() {
    const has = Boolean(state.archive);
    const selRows = state.rows.filter((r) => state.selected.has(r.path));
    const single = selRows.length === 1 ? selRows[0] : null;
    const recent = recentMenuItems(3);
    return [
      ...recent,
      ...(recent.length ? [{ sep: true }] : []),
      { label: '添加文件到压缩包…', icon: 'plus', disabled: !has || state.busy, action: () => addFilesToArchive() },
      { label: '用默认应用打开', icon: 'folder-open', disabled: !single || single.isDir || state.busy, action: () => openEntry(single) },
      { sep: true },
      { label: '测试归档', icon: 'shield', disabled: !has || state.busy, action: runTest },
      { label: '在文件夹中显示', icon: 'folder', disabled: !has || state.busy, action: revealArchive },
      { sep: true },
      { label: '密码管理…', icon: 'key', action: openVaultModal },
      { sep: true },
      { label: '关于 RmdZip', icon: 'archive', action: showAbout },
    ];
  }

  function menuBarItems(name) {
    const has = Boolean(state.archive);
    const sel = state.selected.size;
    const mod = 'Ctrl+';
    switch (name) {
      case 'file':
        return [
          { label: '打开压缩包…', icon: 'folder-open', key: `${mod}O`, action: pickAndOpen },
          { label: '新建压缩包…', icon: 'plus', key: 'Ctrl+Shift+N', action: () => openCreateDialog() },
          ...recentMenuItems(3),
          { sep: true },
          { label: '解压…', icon: 'download', key: `${mod}E`, disabled: !has, action: openExtractDialog },
          { label: '测试归档', icon: 'shield', disabled: !has, action: runTest },
          { sep: true },
          { label: '退出', icon: 'x', key: 'Alt+F4', action: () => windowAction('close') },
        ];
      case 'edit':
        return [
          { label: '全选', key: 'Ctrl+A', disabled: !has || !state.rows.length, action: selectAllRows },
          { label: '清除选择', key: 'Esc', disabled: !sel, action: clearSelection },
          { sep: true },
          { label: '重命名', icon: 'pencil', key: 'F2', disabled: sel !== 1, action: renameSelected },
          { label: '删除', icon: 'trash', danger: true, key: 'Del', disabled: !sel, action: deleteSelected },
        ];
      case 'view':
        return [
          { label: '搜索文件…', icon: 'search', key: 'Ctrl+F', disabled: !has, action: focusSearch },
          { sep: true },
          { label: '返回上级', icon: 'chevron-left', key: 'Backspace', disabled: !has || !state.cwd, action: goUp },
          { label: '刷新', icon: 'archive', key: 'F5', disabled: !has, action: () => reloadArchive() },
          { sep: true },
          { label: '在文件夹中显示', icon: 'folder', disabled: !has, action: revealArchive },
        ];
      case 'tools':
        return [
          { label: '添加文件到归档…', icon: 'plus', disabled: !has, action: () => addFilesToArchive() },
          { label: '测试归档', icon: 'shield', disabled: !has, action: runTest },
          { sep: true },
          { label: '密码管理…', icon: 'key', action: openVaultModal },
          { label: '键盘快捷键', icon: 'file', action: showShortcuts },
        ];
      case 'help':
        return [
          { label: '关于 RmdZip', icon: 'archive', action: showAbout },
          { label: '7-Zip 官方网站', icon: 'folder-open', action: () => toast('7-Zip 官方网站：https://www.7-zip.org') },
        ];
      default:
        return [];
    }
  }

  // ---------------------------------------------------------------- open archive
  async function pickAndOpen() {
    if (state.busy || gate) return;
    closeMenu();
    let picked = null;
    try {
      picked = await invoke('pick_file');
    } catch (e) {
      toast(parseErr(e).message || '无法打开文件选择器', true);
      return;
    }
    if (picked) await openArchive(picked);
  }

  async function openArchive(path, opts = {}) {
    if (state.busy || gate) return false;
    const target = String(path || '');
    if (!target) return false;
    closeMenu();
    setBusy(true, '正在读取归档…');
    let info = null;
    try {
      info = await invoke('list_archive', { archive: target, password: opts.password || null });
    } catch (e) {
      setBusy(false);
      notifyDialog({ title: '无法打开归档', message: parseErr(e).message || '读取归档失败', tone: 'error' });
      return false;
    }
    let password = opts.password || null;
    let mode = opts.password ? (opts.mode || 'manual') : null;
    let recordId = null;

    if (info && info.needs_password) {
      setBusy(false);
      await ensureVault();
      const res = await openGate({
        kind: 'open',
        archivePath: target,
        archiveName: baseName(target),
        encrypted: true,
        vaultAvailable: state.vault.available,
        vaultStore: state.vault.store || vaultStoreName(),
        records: state.records,
        recordId: null,
        mode: undefined,
        password: '',
        dest: '', overwrite: '', entries: null,
        attempted: false, failed: null,
      });
      if (!res) return false; // cancelled — keep the previous view
      info = res.info;
      password = res.password;
      mode = res.mode;
      recordId = res.recordId;
    }
    setBusy(false);
    if (!info) return false;
    const entries = Array.isArray(info.entries) ? info.entries : [];
    if (info.error && info.exit_code !== 0 && !(info.exit_code === 1 && entries.length)) {
      notifyDialog({ title: '无法打开归档', message: info.error || '归档可能已损坏，或格式不受支持。', tone: 'error' });
      return false;
    }
    state.archive = { ...info, entries, localPath: target };
    state.archivePassword = password;
    state.archivePasswordSource = mode;
    state.archivePasswordRecordId = recordId;
    state.cwd = '';
    state.treeCollapsed = new Set();
    state.selected = new Set();
    state.anchor = null;
    resetSearchState();
    renderAll();
    if (info.exit_code === 1) toast(info.error || '归档已打开，但存在部分警告');
    await recordRecent(target);
    return true;
  }

  async function reloadArchive(opts = {}) {
    const arch = state.archive;
    if (!arch) return false;
    let info = null;
    try {
      info = await invoke('list_archive', { archive: arch.localPath, password: state.archivePassword || null });
    } catch (e) {
      toast(parseErr(e).message || '读取归档失败', true);
      return false;
    }
    if (!info || info.needs_password) {
      toast('无法刷新归档：需要重新打开并提供密码', true);
      return false;
    }
    const entries = Array.isArray(info.entries) ? info.entries : [];
    if (info.error && info.exit_code !== 0 && !(info.exit_code === 1 && entries.length)) {
      notifyDialog({ title: '无法读取归档', message: info.error || '归档可能已损坏。', tone: 'error' });
      return false;
    }
    state.archive = { ...arch, ...info, entries, localPath: arch.localPath };
    if (opts.resetCwd) {
      state.cwd = '';
      state.treeCollapsed = new Set();
      state.selected = new Set();
      state.anchor = null;
    } else if (state.cwd) {
      const prefix = `${state.cwd}/`;
      const stillThere = entries.some((e) => {
        const r = relBase(e.path);
        return r === state.cwd || r.startsWith(prefix);
      });
      if (!stillThere) state.cwd = '';
    }
    // Prune the selection against the refreshed list (search results or current folder).
    state.rows = currentRows();
    const rowSet = new Set(state.rows.map((r) => r.path));
    for (const p of [...state.selected]) if (!rowSet.has(p)) state.selected.delete(p);
    if (state.anchor && !rowSet.has(state.anchor)) state.anchor = null;
    renderAll();
    return true;
  }

  function revealArchive() {
    const arch = state.archive;
    if (!arch) return;
    invoke('reveal_in_folder', { path: arch.localPath }).catch((e) => toast(parseErr(e).message, true));
  }

  // ---------------------------------------------------------------- generic dialogs
  let confirmState = null;

  function confirmDialog(opts) {
    return new Promise((resolve) => {
      const buttons = opts.buttons || [{ label: '取消', value: false }, { label: '确定', value: true, variant: 'primary' }];
      confirmState = { resolve, buttons, cancelValue: opts.cancelValue === undefined ? null : opts.cancelValue };
      confirmTitle.textContent = opts.title || '确认';
      confirmMsg.textContent = opts.message || '';
      confirmMsg.hidden = !opts.message;
      if (opts.icon === 'green' || opts.icon === 'red') {
        confirmIcon.hidden = false;
        confirmIcon.className = `modal-icon ${opts.icon}`;
        confirmIcon.innerHTML = iconSvg(opts.icon === 'green' ? 'check' : 'alert');
      } else {
        confirmIcon.hidden = true;
      }
      if (opts.detail && opts.detail.html) {
        confirmDetail.hidden = false;
        confirmDetail.className = `callout ${opts.detail.cls || 'warning'}`;
        confirmDetail.innerHTML = opts.detail.html;
      } else {
        confirmDetail.hidden = true;
        confirmDetail.className = 'callout';
        confirmDetail.innerHTML = '';
      }
      confirmActions.innerHTML = buttons.map((b, i) => `<button type="button" class="btn${b.variant ? ` ${b.variant}` : ''}" data-ci="${i}">${esc(b.label)}</button>`).join('');
      confirmOverlay.hidden = false;
      setTimeout(() => {
        const target = confirmActions.querySelector('button.primary') || confirmActions.querySelector('button.danger') || confirmActions.querySelector('button');
        if (target) target.focus();
      }, 30);
    });
  }

  function closeConfirm(value) {
    const st = confirmState;
    confirmState = null;
    confirmOverlay.hidden = true;
    if (st) st.resolve(value);
  }

  function notifyDialog({ title, message, tone = 'info', okLabel = '好' }) {
    return confirmDialog({
      title,
      message,
      icon: tone === 'success' ? 'green' : (tone === 'error' ? 'red' : undefined),
      buttons: [{ label: okLabel, value: true, variant: 'primary' }],
      cancelValue: true,
    });
  }

  let promptState = null;

  function openPrompt(opts) {
    const token = {};
    promptState = { token, opts };
    promptTitle.textContent = opts.title || '输入';
    promptSub.textContent = opts.subtitle || '';
    promptSub.hidden = !opts.subtitle;
    promptLabel.textContent = opts.label || '名称';
    promptInput.type = opts.type || 'text';
    promptInput.value = opts.value || '';
    promptInput.placeholder = opts.placeholder || '';
    promptInput.maxLength = opts.maxLength || 255;
    promptInput.disabled = false;
    promptInput.classList.remove('invalid');
    promptError.hidden = true;
    promptError.innerHTML = '';
    promptOk.disabled = false;
    promptOk.textContent = opts.okLabel || '确定';
    promptCancel.disabled = false;
    promptOverlay.hidden = false;
    setTimeout(() => {
      if (promptState && promptState.token === token) {
        promptInput.focus();
        try { promptInput.select(); } catch (_) { /* noop */ }
      }
    }, 30);
  }

  function closePrompt() {
    if (!promptState) return;
    promptState = null;
    promptOverlay.hidden = true;
    promptInput.value = '';
  }

  function showPromptError(message) {
    promptError.hidden = false;
    promptError.className = 'callout error';
    promptError.innerHTML = `<strong>${esc(message)}</strong>`;
    promptInput.classList.add('invalid');
  }

  async function submitPrompt() {
    if (!promptState) return;
    const { token, opts } = promptState;
    const value = promptInput.value.trim();
    let err = null;
    if (opts.validate) err = opts.validate(value);
    if (!err) {
      promptOk.disabled = true;
      promptCancel.disabled = true;
      promptInput.disabled = true;
      promptOk.innerHTML = '<span class="spinner"></span><span>请稍候…</span>';
      try {
        err = await opts.onSubmit(value);
      } catch (e) {
        err = parseErr(e).message || '操作失败';
      }
      if (!promptState || promptState.token !== token) return;
      promptOk.disabled = false;
      promptCancel.disabled = false;
      promptInput.disabled = false;
      promptOk.textContent = opts.okLabel || '确定';
    }
    if (err) {
      showPromptError(typeof err === 'string' ? err : '操作失败');
      promptInput.focus();
      try { promptInput.select(); } catch (_) { /* noop */ }
      return;
    }
    if (promptState && promptState.token === token) closePrompt();
  }

  // ---------------------------------------------------------------- password gate
  const isHardFailure = (g) => Boolean(g && g.failed && ['wrong', 'uncertain', 'failed', 'vault'].includes(g.failed.type));

  function openGate(cfg) {
    if (gate) return Promise.resolve(null);
    return new Promise((resolve) => {
      const records = (cfg.records || []).slice();
      const va = Boolean(cfg.vaultAvailable);
      const initialMode = cfg.mode || (va && records.length ? 'saved' : 'manual');
      let recordId = cfg.recordId || null;
      if (recordId && !records.some((r) => r.id === recordId)) recordId = null;
      if (!recordId && initialMode === 'saved' && records.length) recordId = records[0].id;
      gate = {
        kind: cfg.kind,
        archivePath: cfg.archivePath,
        archiveName: cfg.archiveName,
        encrypted: Boolean(cfg.encrypted),
        vaultAvailable: va,
        vaultStore: cfg.vaultStore || vaultStoreName(),
        records,
        mode: initialMode,
        recordId,
        manualValue: cfg.password || '',
        dest: cfg.dest || '',
        overwrite: cfg.overwrite || 'ask',
        openAfter: Boolean(cfg.openAfter),
        autoStart: Boolean(cfg.autoStart),
        autoStarted: false,
        entries: cfg.entries === undefined ? null : cfg.entries,
        entryPath: cfg.entryPath || null,
        entryName: cfg.entryName || '',
        scopeLabel: cfg.scopeLabel || '',
        doneLabel: cfg.doneLabel || '',
        count: cfg.count || 0,
        attempted: Boolean(cfg.attempted),
        failed: cfg.failed || null,
        retryInfo: false,
        manualInvalid: false,
        wrongRecordId: null,
        pending: false,
        resolve,
      };
      exSaved._sig = null;
      exOk._label = null;
      exOverlay.hidden = false;
      renderGate();
      const g = gate;
      if (g.autoStart && !g.encrypted) {
        // One-click extraction (context menu / "extract here" verbs): show the
        // progress state immediately, unless a password is needed first.
        setTimeout(() => {
          if (gate !== g || g.pending || g.encrypted) return;
          g.autoStarted = true;
          submitGate();
        }, 0);
        return;
      }
      setTimeout(() => {
        if (!gate) return;
        if (gate.kind !== 'extract' || !gate.encrypted) { exOk.focus(); return; }
        if (gate.mode === 'saved' && gate.recordId) exSaved.focus();
        else exPwInput.focus();
      }, 40);
    });
  }

  function closeGate(value) {
    if (!gate) return;
    const g = gate;
    gate = null;
    exOverlay.hidden = true;
    exCallout.hidden = true;
    exDest.disabled = false;
    exOverwrite.disabled = false;
    if (document.activeElement && exOverlay.contains(document.activeElement)) document.activeElement.blur();
    g.resolve(value === undefined ? null : value);
  }

  function cancelGate() {
    if (!gate || gate.pending) return;
    closeGate(null);
  }

  function gateKindLabel(g) {
    if (g.kind === 'open') return { verb: '打开', title: '打开加密归档', retry: '可以重新打开', fail: '无法打开', icon: 'lock' };
    if (g.kind === 'unlock') return { verb: '打开', title: '打开归档中的文件', retry: '可以重新打开', fail: '无法打开', icon: 'lock' };
    if (g.kind === 'test') return { verb: '测试', title: '测试加密归档', retry: '可以重新测试', fail: '无法测试', icon: 'shield' };
    if (!g.encrypted) return { verb: '解压', title: '解压归档', retry: '可以重新解压', fail: '无法解压', icon: 'download' };
    return { verb: '解压', title: '解压加密归档', retry: '可以重新解压', fail: '无法解压', icon: 'lock' };
  }

  function gatePasswordChosen(g) {
    if (!g.encrypted) return true;
    if (g.mode === 'saved') return Boolean(g.recordId) && g.records.some((r) => r.id === g.recordId);
    return g.manualValue.length > 0;
  }

  function gateWrongRecordChosen(g) {
    return g.encrypted && g.mode === 'saved' && g.failed && g.failed.type === 'wrong'
      && g.wrongRecordId != null && g.recordId === g.wrongRecordId;
  }

  function gateCanSubmit(g) {
    if (g.pending) return false;
    if (g.kind === 'extract' && !String(g.dest || '').trim()) return false;
    if (!gatePasswordChosen(g)) return false;
    if (gateWrongRecordChosen(g)) return false;
    return true;
  }

  function gateSingleColumn(g) {
    if (g.kind !== 'extract') return false;
    if (!g.encrypted) return false;
    return g.mode === 'saved' && g.vaultAvailable && g.records.length > 0
      && !g.attempted && !g.pending;
  }

  function gateSubtitle(g) {
    const k = gateKindLabel(g);
    if (g.kind === 'open') return `${g.archiveName} · 请选择本次打开使用的密码`;
    if (g.kind === 'unlock') return `${g.archiveName}${g.entryName ? ` / ${g.entryName}` : ''} · 请选择本次打开使用的密码`;
    const initialSaved = g.encrypted && !g.attempted && g.mode === 'saved' && g.vaultAvailable;
    return initialSaved
      ? `${g.archiveName} · 请选择本次${k.verb}使用的密码`
      : `${g.archiveName} · ${g.scopeLabel}`;
  }

  function renderGate() {
    const g = gate;
    if (!g) return;
    const k = gateKindLabel(g);
    exTitle.textContent = k.title;
    exIcon.innerHTML = iconSvg(k.icon);
    exSub.textContent = gateSubtitle(g);

    // Destination + overwrite (extract only). The initial saved-password state
    // shows only the destination (single column); overwrite appears once the
    // user switches to manual input, the vault is unavailable, or an attempt
    // has been made (so the setting can be kept for a retry).
    const isExtract = g.kind === 'extract';
    const single = gateSingleColumn(g);
    exDestRow.hidden = !isExtract;
    exDestRow.classList.toggle('single', single);
    exOverwriteCol.hidden = single;
    exDest.value = prettyDest(g.dest);
    exDest.title = g.dest || '';
    exOverwrite.value = g.overwrite;
    exOpenRow.hidden = !isExtract;
    exOpenAfter.checked = Boolean(g.openAfter);
    exOpenAfter.disabled = g.pending;
    exPw.hidden = !g.encrypted;

    exModes.classList.toggle('manual', g.mode === 'manual' || g.attempted);
    document.querySelectorAll('#ex-modes button').forEach((b) => {
      const mode = b.dataset.mode;
      b.setAttribute('aria-selected', g.mode === mode ? 'true' : 'false');
      b.disabled = g.pending || (mode === 'saved' && (!g.vaultAvailable || !g.records.length));
    });

    const sig = `${g.records.map((r) => `${r.id}\u0001${r.name}`).join('\u0002')}\u0003${g.recordId || ''}`;
    if (exSaved._sig !== sig) {
      exSaved._sig = sig;
      exSaved.innerHTML = g.records.length
        ? g.records.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')
        : '<option value="">没有已保存的密码</option>';
    }
    exSaved.value = g.recordId || '';
    if (exPwInput.value !== g.manualValue) exPwInput.value = g.manualValue;
    updateGateDynamic();
  }

  function renderGateCallout() {
    const g = gate;
    const k = gateKindLabel(g);
    let cls = ''; let title = ''; let body = '';
    if (g.pending) {
      cls = '';
    } else if (gateWrongRecordChosen(g)) {
      cls = 'error'; title = '密码错误'; body = '请选择另一条记录，或手动输入密码。';
    } else if (g.retryInfo) {
      cls = 'info';
      title = k.retry;
      body = g.kind === 'extract'
        ? '目标目录和覆盖选项已保留；只会使用本次输入的密码。'
        : '只会使用本次输入的密码，不会尝试其他记录。';
    } else if (g.failed) {
      const f = g.failed;
      if (f.type === 'wrong') {
        cls = 'error'; title = '密码错误'; body = '请选择另一条记录，或手动输入密码。';
      } else if (f.type === 'uncertain') {
        cls = 'error'; title = k.fail; body = '请检查密码或归档是否损坏。';
      } else if (f.type === 'partial') {
        cls = 'warning';
        title = g.kind === 'test' ? '测试完成，但发现部分问题' : (g.kind === 'open' ? '已打开，但有部分项目未能读取' : '解压完成，但有部分项目未处理');
        body = f.message || '';
      } else if (f.type === 'vault') {
        cls = 'error'; title = '无法读取已保存的密码'; body = f.message || '请手动输入密码，或检查系统凭据库。';
      } else {
        cls = 'error'; title = k.fail; body = f.message || '操作失败';
      }
    } else if (g.encrypted && g.mode === 'manual' && !g.vaultAvailable) {
      cls = 'warning';
      title = `无法访问 ${g.vaultStore}`;
      body = '暂时无法读取或保存密码。你可以手动输入后继续。';
    }
    if (!cls) {
      exCallout.hidden = true;
      exCallout.className = 'callout';
      exCallout.innerHTML = '';
      return;
    }
    exCallout.hidden = false;
    exCallout.className = `callout ${cls}`;
    exCallout.innerHTML = `<strong>${esc(title)}</strong><p>${esc(body)}</p>`;
  }

  function updateGateDynamic() {
    const g = gate;
    if (!g) return;
    const k = gateKindLabel(g);
    exSub.textContent = gateSubtitle(g);
    exModes.classList.toggle('manual', g.mode === 'manual' || g.attempted);
    const single = gateSingleColumn(g);
    if (g.kind === 'extract') {
      exDestRow.classList.toggle('single', single);
      exOverwriteCol.hidden = single;
    }
    const saved = g.encrypted && g.mode === 'saved';
    const manual = g.encrypted && g.mode === 'manual';
    exSavedRow.hidden = !saved;
    exManualRow.hidden = !manual;

    const wrongSaved = gateWrongRecordChosen(g);
    const wrongManual = manual && g.manualInvalid;
    const wrap = exSavedRow.querySelector('.select-wrap');
    if (wrap) wrap.classList.toggle('invalid', wrongSaved);
    exSaved.classList.toggle('invalid', wrongSaved);
    exPwInput.classList.toggle('invalid', wrongManual);

    renderGateCallout();

    let hint = '';
    if (g.encrypted) {
      if (manual) hint = !g.vaultAvailable ? '手动输入不会保存密码，也不会尝试其他记录。' : '不会自动尝试其他已保存的密码。';
      else if (saved) hint = g.attempted ? '不会自动尝试其他已保存的密码。' : '只使用所选密码，不会自动尝试其他记录。';
    }
    exHint.textContent = hint;
    exHint.hidden = !hint;

    document.querySelectorAll('#ex-modes button').forEach((b) => {
      const mode = b.dataset.mode;
      b.setAttribute('aria-selected', g.mode === mode ? 'true' : 'false');
      b.disabled = g.pending || (mode === 'saved' && (!g.vaultAvailable || !g.records.length));
    });

    exCancel.textContent = g.pending ? '取消任务' : '取消';
    exCancel.disabled = false;
    let label;
    if (g.pending) label = `正在${k.verb}…`;
    else label = g.attempted ? `重试${k.verb}` : k.verb;
    const sig = `${label}|${g.pending ? '1' : '0'}`;
    if (exOk._label !== sig) {
      exOk._label = sig;
      exOk.innerHTML = g.pending ? `<span class="spinner"></span><span>${esc(label)}</span>` : esc(label);
    }
    exOk.disabled = !gateCanSubmit(g);

    exPwInput.disabled = g.pending;
    exPwInput.placeholder = '输入归档密码';
    exSaved.disabled = g.pending || !g.records.length;
    exBrowse.disabled = g.pending;
    exDest.disabled = g.pending;
    exOverwrite.disabled = g.pending;
    exOpenAfter.disabled = g.pending;
  }

  function gateSetMode(mode) {
    const g = gate;
    if (!g || g.pending || g.mode === mode) return;
    if (mode === 'saved' && (!g.vaultAvailable || !g.records.length)) return;
    const hadHard = isHardFailure(g);
    g.mode = mode;
    g.manualInvalid = false;
    if (mode === 'saved') {
      if (!g.recordId || !g.records.some((r) => r.id === g.recordId)) g.recordId = g.records[0] ? g.records[0].id : null;
    }
    if (hadHard) g.retryInfo = true;
    renderGate();
    if (mode === 'manual') {
      setTimeout(() => { if (gate === g) exPwInput.focus(); }, 20);
    } else {
      setTimeout(() => { if (gate === g) exSaved.focus(); }, 20);
    }
  }

  function gateSavedChanged(value) {
    const g = gate;
    if (!g || g.pending) return;
    g.recordId = value || null;
    g.manualInvalid = false;
    const hadHard = isHardFailure(g);
    if (hadHard) g.retryInfo = true;
    updateGateDynamic();
  }

  function gateManualInput(value) {
    const g = gate;
    if (!g || g.pending) return;
    g.manualValue = value;
    g.manualInvalid = false;
    if (isHardFailure(g)) g.retryInfo = true;
    updateGateDynamic();
  }

  async function gatePickDest() {
    const g = gate;
    if (!g || g.pending) return;
    let picked = null;
    try {
      picked = await invoke('pick_folder', { startDir: g.dest || null });
    } catch (e) {
      toast(parseErr(e).message || '无法打开文件夹选择器', true);
      return;
    }
    if (!picked || gate !== g) return;
    g.dest = picked;
    exDest.value = prettyDest(picked);
    exDest.title = picked;
    updateGateDynamic();
  }

  function failGate(g, failed) {
    g.pending = false;
    g.failed = failed;
    g.attempted = true;
    g.retryInfo = false;
    if (failed.type === 'wrong') {
      if (g.mode === 'saved') g.wrongRecordId = g.recordId;
      else g.manualInvalid = true;
    }
    updateGateDynamic();
  }

  function handleGateInvokeError(g, err) {
    const code = err.code || 'failed';
    if (code === 'cancelled') {
      g.pending = false; g.failed = null; g.retryInfo = false; g.manualInvalid = false;
      updateGateDynamic();
      toast('操作已取消');
      return;
    }
    if (code === 'wrong_password' || code === 'needs_password') { failGate(g, { type: 'wrong', message: err.message }); return; }
    if (code === 'uncertain') { failGate(g, { type: 'uncertain', message: err.message }); return; }
    if (code === 'partial') { failGate(g, { type: 'partial', message: err.message }); return; }
    failGate(g, { type: 'failed', message: err.message || '操作失败' });
  }

  async function askConflict(g, conflicts) {
    const shown = conflicts.slice(0, 5);
    const more = conflicts.length - shown.length;
    const list = `<ul>${shown.map((p) => `<li>${esc(p)}</li>`).join('')}${more > 0 ? `<li>… 等共 ${conflicts.length} 项</li>` : ''}</ul>`;
    const choice = await confirmDialog({
      title: '目标位置已存在同名项目',
      message: `解压到「${shortDir(g.dest)}」前，请选择如何处理已存在的 ${conflicts.length} 个项目：`,
      detail: { cls: 'warning', html: list },
      buttons: [
        { label: '取消', value: null },
        { label: '跳过已存在', value: 'skip' },
        { label: '覆盖已有文件', value: 'overwrite', variant: 'primary' },
      ],
      cancelValue: null,
    });
    return choice;
  }

  function infoLooksWrongPassword(info) {
    const err = String((info && info.error) || '');
    if (!err) return false;
    if (/损坏|corrupt|data error|crc/i.test(err)) return false;
    if (/密码|password/i.test(err)) return true;
    return false;
  }

  async function submitGate() {
    const g = gate;
    if (!g || g.pending || !gateCanSubmit(g)) return;
    g.pending = true;
    g.failed = null;
    g.retryInfo = false;
    g.manualInvalid = false;
    updateGateDynamic();

    // Resolve the one password the user explicitly chose (never loop others).
    let pw = null;
    if (g.encrypted) {
      if (g.mode === 'saved') {
        try {
          pw = await invoke('get_password', { id: g.recordId });
        } catch (e) {
          if (gate !== g) return;
          failGate(g, { type: 'vault', message: parseErr(e).message || '无法读取该密码记录' });
          return;
        }
        if (gate !== g) return;
        if (!pw) { failGate(g, { type: 'wrong', message: '密码为空' }); return; }
      } else {
        pw = g.manualValue;
      }
    }

    if (g.kind === 'unlock') {
      try {
        await invoke('open_archive_entry', {
          archive: g.archivePath,
          entry: g.entryPath,
          password: pw,
        });
      } catch (e) {
        if (gate !== g) return;
        handleGateInvokeError(g, parseErr(e));
        return;
      }
      if (gate !== g) return;
      closeGate({ ok: true, password: pw, mode: g.mode, recordId: g.mode === 'saved' ? g.recordId : null });
      return;
    }

    if (g.kind === 'open') {
      let info = null;
      try {
        info = await invoke('list_archive', { archive: g.archivePath, password: pw });
      } catch (e) {
        if (gate !== g) return;
        failGate(g, { type: 'failed', message: parseErr(e).message || '读取失败' });
        return;
      }
      if (gate !== g) return;
      g.pending = false;
      if (!info || info.needs_password || infoLooksWrongPassword(info)) {
        failGate(g, { type: 'wrong' });
        return;
      }
      const entries = Array.isArray(info.entries) ? info.entries : [];
      if (info.error && info.exit_code !== 0 && !(info.exit_code === 1 && entries.length)) {
        const uncertain = /损坏|corrupt|data error|crc/i.test(String(info.error));
        failGate(g, { type: uncertain ? 'uncertain' : 'failed', message: info.error });
        return;
      }
      closeGate({ info, password: pw, mode: g.mode, recordId: g.mode === 'saved' ? g.recordId : null });
      return;
    }

    if (g.kind === 'test') {
      try {
        await invoke('test_archive', { archive: g.archivePath, password: pw });
      } catch (e) {
        if (gate !== g) return;
        handleGateInvokeError(g, parseErr(e));
        return;
      }
      if (gate !== g) return;
      closeGate({ ok: true, password: pw, mode: g.mode, recordId: g.mode === 'saved' ? g.recordId : null });
      return;
    }

    // Extract: honour the overwrite policy. "ask" is resolved by a preflight
    // conflict check → confirm dialog → explicit -aoa / -aos on the engine.
    let policy = g.overwrite;
    if (policy === 'ask') {
      let conflicts = [];
      try {
        conflicts = await invoke('find_conflicts', { archive: g.archivePath, dest: g.dest, password: pw, entries: g.entries });
      } catch (e) {
        conflicts = [];
      }
      if (gate !== g) return;
      conflicts = Array.isArray(conflicts) ? conflicts : [];
      if (conflicts.length) {
        g.pending = false;
        updateGateDynamic();
        const choice = await askConflict(g, conflicts);
        if (gate !== g) return;
        if (!choice) {
          if (g.autoStarted) { closeGate(null); return; }
          updateGateDynamic();
          return;
        }
        policy = choice;
        g.pending = true;
        updateGateDynamic();
      }
    }

    try {
      await invoke('extract_archive', {
        archive: g.archivePath,
        dest: g.dest,
        password: pw,
        entries: g.entries,
        overwrite: policy === 'overwrite' || policy === 'skip' ? policy : 'ask',
      });
    } catch (e) {
      if (gate !== g) return;
      handleGateInvokeError(g, parseErr(e));
      return;
    }
    if (gate !== g) return;
    closeGate({
      ok: true, password: pw, mode: g.mode,
      recordId: g.mode === 'saved' ? g.recordId : null,
      dest: g.dest, openAfter: g.openAfter,
    });
  }

  // ---------------------------------------------------------------- extract flow
  function computeScope() {
    const rows = state.rows || [];
    const sel = [...state.selected];
    if (sel.length) {
      return {
        entries: sel,
        scopeLabel: `${sel.length} 个选中项目`,
        doneLabel: `${sel.length} 个选中项目已解压`,
        count: sel.length,
      };
    }
    if (isSearchActive()) {
      const n = rows.length;
      return {
        entries: rows.map((r) => r.path),
        scopeLabel: `搜索结果的 ${n} 个项目`,
        doneLabel: `搜索结果的 ${n} 个项目已解压`,
        count: n,
      };
    }
    if (state.cwd) {
      const n = rows.length;
      return {
        entries: n ? rows.map((r) => r.path) : null,
        scopeLabel: `当前文件夹中的 ${n} 个项目`,
        doneLabel: `${n} 个项目已解压`,
        count: n,
      };
    }
    const n = rows.length;
    return {
      entries: null,
      scopeLabel: `全部 ${n} 个项目`,
      doneLabel: `${n} 个项目已解压`,
      count: n,
    };
  }

  function archiveStemOf(arch) {
    const name = baseName(arch.localPath);
    return stripExt(name) || name;
  }

  function canQuickExtract() {
    if (!state.archive || state.busy || gate) return false;
    if (isSearchActive() && state.rows.length === 0) return false;
    return true;
  }

  /** Bandizip-style quick extraction without the full options dialog.
   *  Non-encrypted archives start right away (with progress + cancel); encrypted
   *  ones open the password gate first with the destination pre-filled. */
  function quickExtract(dest, opts = {}) {
    return openExtractDialog({ dest, autoStart: true, ...opts });
  }

  /** Bandizip-style extraction choices shared by the toolbar menu and the
   *  file-list context menus. `解压到当前文件夹` uses the archive's own folder;
   *  `解压到 “<name>” 文件夹` uses a sibling folder named after the archive. */
  function extractMenuItems() {
    const arch = state.archive;
    if (!arch) return [];
    const mod = IS_MAC ? '⌘' : 'Ctrl+';
    const parent = dirName(arch.localPath) || '.';
    const stem = archiveStemOf(arch);
    const stemDest = joinPath(dirName(arch.localPath), stem);
    const disabled = !canQuickExtract();
    return [
      { label: '解压到当前文件夹', icon: 'download', disabled, action: () => quickExtract(parent) },
      { label: `解压到 “${stem}” 文件夹`, icon: 'folder', disabled, action: () => quickExtract(stemDest) },
      { label: '解压到…', icon: 'folder-open', key: `${mod}E`, disabled, action: () => openExtractDialog() },
      { label: '解压并打开', icon: 'folder-open', title: `解压到 “${stem}” 文件夹并打开`, disabled, action: () => quickExtract(stemDest, { openAfter: true }) },
    ];
  }

  function archiveContextMenuItems() {
    return [
      ...extractMenuItems(),
      { sep: true },
      { label: '测试压缩包', icon: 'shield', disabled: state.busy, action: runTest },
      { label: '刷新', icon: 'archive', key: 'F5', disabled: state.busy, action: () => reloadArchive() },
      { sep: true },
      { label: '在文件夹中显示', icon: 'folder', disabled: state.busy, action: revealArchive },
    ];
  }

  async function openExtractDialog(opts = {}) {
    if (!state.archive || state.busy || gate) return;
    if (isSearchActive() && state.rows.length === 0) return;
    closeMenu();
    await ensureVault();
    const arch = state.archive;
    const name = baseName(arch.localPath);
    const scope = computeScope();
    const encrypted = Boolean(arch.encrypted || arch.needs_password);
    const defaultDest = opts.dest || joinPath(dirName(arch.localPath), archiveStemOf(arch));
    const res = await openGate({
      kind: 'extract',
      archivePath: arch.localPath,
      archiveName: name,
      encrypted,
      vaultAvailable: state.vault.available,
      vaultStore: state.vault.store || vaultStoreName(),
      records: state.records,
      recordId: state.archivePasswordRecordId || null,
      mode: undefined,
      password: '',
      dest: defaultDest,
      overwrite: opts.overwrite || 'ask',
      openAfter: Boolean(opts.openAfter),
      autoStart: Boolean(opts.autoStart),
      entries: scope.entries,
      scopeLabel: scope.scopeLabel,
      doneLabel: scope.doneLabel,
      count: scope.count,
      attempted: false,
      failed: null,
    });
    if (!res || !res.ok) return;
    if (res.openAfter && res.dest) {
      try {
        await invoke('open_folder', { path: res.dest });
      } catch (e) {
        toast(parseErr(e).message || '无法打开目标文件夹', true);
      }
    }
    const manual = res.mode === 'manual' && res.password;
    if (manual && state.vault.available) {
      const saved = await successSaveFlow({ archiveName: name, doneLabel: scope.doneLabel, password: res.password, dest: res.dest });
      if (saved) toast('已保存到本机凭据库，解压完成');
      else toast(`已解压 ${scope.count} 个项目到 ${shortDir(res.dest)}`);
    } else {
      toast(`已解压 ${scope.count} 个项目到 ${shortDir(res.dest)}`);
    }
  }

  // ---------------------------------------------------------------- in-archive file operations
  /** Open one file from the archive with the OS default application.
   *  The backend extracts only that entry into a private temp folder under
   *  <temp>/rmdzip-preview/ — nothing is written outside the OS temp directory. */
  async function openEntry(row) {
    if (!state.archive || state.busy || gate || !row || row.isDir) return;
    closeMenu();
    const arch = state.archive;
    const pw = state.archivePassword || null;
    if (arch.encrypted && !pw) {
      await ensureVault();
      const res = await openGate({
        kind: 'unlock',
        archivePath: arch.localPath,
        archiveName: baseName(arch.localPath),
        encrypted: true,
        vaultAvailable: state.vault.available,
        vaultStore: state.vault.store || vaultStoreName(),
        records: state.records,
        recordId: state.archivePasswordRecordId || null,
        mode: undefined,
        password: '',
        dest: '', overwrite: 'ask', entries: null,
        entryPath: row.path, entryName: row.name,
        scopeLabel: `打开「${row.name}」`,
        attempted: false, failed: null,
      });
      if (!res || !res.ok) return;
      state.archivePassword = res.password || null;
      state.archivePasswordSource = res.mode;
      state.archivePasswordRecordId = res.recordId;
      toast(`已用默认应用打开「${row.name}」`);
      return;
    }
    setBusy(true, `正在打开「${row.name}」…`);
    try {
      await invoke('open_archive_entry', { archive: arch.localPath, entry: row.path, password: pw });
      setBusy(false);
      toast(`已用默认应用打开「${row.name}」`);
    } catch (e) {
      setBusy(false);
      const err = parseErr(e);
      if (err.code === 'wrong_password' || err.code === 'needs_password') {
        state.archivePassword = null;
        state.archivePasswordSource = null;
        state.archivePasswordRecordId = null;
        toast('密码错误，无法打开该文件。请重试并输入正确的密码。', true);
      } else if (err.code === 'uncertain') {
        notifyDialog({ title: '无法打开文件', message: '无法打开：请检查密码或归档是否损坏。', tone: 'error' });
      } else if (err.code !== 'cancelled') {
        notifyDialog({ title: '无法打开文件', message: err.message || '无法打开所选项目。', tone: 'error' });
      }
    }
  }

  function showEntryProperties(row) {
    if (!row) return;
    closeMenu();
    const arch = state.archive;
    const lines = [
      `名称　　${row.name}`,
      `位置　　${row.path}`,
      `类型　　${typeLabel(row.name, row.isDir)}`,
      `大小　　${row.isDir ? '—' : fmtSize(row.size)}`,
      `修改日期　${fmtDate(row.modified) || '未知'}`,
      `加密　　${row.encrypted ? '是' : '否'}`,
      `归档　　${arch ? baseName(arch.localPath) : ''}`,
    ];
    notifyDialog({ title: '属性', message: lines.join('\n'), okLabel: '好' });
  }

  // ---------------------------------------------------------------- Explorer context-menu actions
  /** Run a CLI action received from Windows Explorer verbs (or a path passed on launch). */
  async function runCliAction(a) {
    if (!a || typeof a !== 'object') return;
    const action = String(a.action || '');
    const paths = Array.isArray(a.paths) ? a.paths.filter((p) => typeof p === 'string' && p) : [];
    const first = paths[0] || '';
    if (action === 'compress') {
      if (!paths.length) return;
      setBusy(true, '正在压缩…');
      try {
        const dest = await invoke('quick_compress', { files: paths, format: a.format === '7z' ? '7z' : 'zip' });
        setBusy(false);
        toast(`已压缩为 ${baseName(dest || '') || '压缩包'}`);
      } catch (e) {
        setBusy(false);
        const err = parseErr(e);
        if (err.code !== 'cancelled') notifyDialog({ title: '压缩失败', message: err.message || '无法压缩所选项目。', tone: 'error' });
      }
      return;
    }
    if (action === 'new-archive') {
      openCreateDialog(paths.length ? paths : undefined);
      return;
    }
    if (action === 'add-to') {
      if (!paths.length) return;
      openCreateDialog(paths);
      return;
    }
    if (!first) return;
    if (action === 'open') {
      await openArchive(first);
      return;
    }
    if (!['extract-here', 'extract-to', 'extract-ask', 'extract-open', 'test'].includes(action)) return;
    if (!(await openArchive(first))) return;
    if (action === 'test') {
      await runTest();
      return;
    }
    const arch = state.archive;
    const name = baseName(arch.localPath);
    let dest = joinPath(dirName(arch.localPath), stripExt(name) || name);
    if (action === 'extract-here') dest = dirName(arch.localPath) || '.';
    const autoStart = action === 'extract-here' || action === 'extract-to' || action === 'extract-open';
    await openExtractDialog({ dest, autoStart, openAfter: action === 'extract-open' });
  }

  async function consumeCliAction() {
    let action = null;
    try {
      action = await invoke('take_cli_action');
    } catch (e) {
      return;
    }
    if (!action) return;
    try {
      await runCliAction(action);
    } catch (e) {
      toast(parseErr(e).message || '无法执行该操作', true);
    }
  }

  // ---------------------------------------------------------------- success → save password
  let successState = null;

  function successSaveFlow(ctx) {
    return new Promise((resolve) => {
      successState = { ctx, resolve };
      successSaving = false;
      successSub.textContent = `${ctx.archiveName} · ${ctx.doneLabel}`;
      successHint.textContent = IS_MAC ? '仅保存在此 Mac 的钥匙串中。' : '仅保存在此 Windows 帐户的凭据管理器中。';
      successName.value = stripExt(ctx.archiveName) || '';
      successError.hidden = true;
      successError.innerHTML = '';
      successName.disabled = false;
      successSkip.disabled = false;
      successSave.disabled = false;
      successSave.textContent = '保存到本机';
      successOverlay.hidden = false;
      setTimeout(() => {
        if (!successState) return;
        successName.focus();
        successName.select();
      }, 40);
    });
  }

  function closeSuccess(saved) {
    if (!successState || successSaving) return;
    const { resolve } = successState;
    successState = null;
    successOverlay.hidden = true;
    resolve(Boolean(saved));
  }

  async function onSuccessSave() {
    if (!successState || successSaving) return;
    const name = successName.value.trim();
    const showErr = (msg) => {
      successError.hidden = false;
      successError.className = 'callout error';
      successError.innerHTML = `<strong>无法保存</strong><p>${esc(msg)}</p>`;
    };
    if (!name) {
      showErr('请填写密码名称');
      successName.classList.add('invalid');
      successName.focus();
      return;
    }
    if (name.length > 40) {
      showErr('密码名称过长（最多 40 个字符）');
      successName.classList.add('invalid');
      successName.focus();
      return;
    }
    if (state.records.some((r) => r.name === name)) {
      showErr(`已存在名为“${name}”的记录，请换一个名称`);
      successName.classList.add('invalid');
      successName.focus();
      successName.select();
      return;
    }
    successSaving = true;
    successName.disabled = true;
    successSkip.disabled = true;
    successSave.disabled = true;
    successSave.innerHTML = '<span class="spinner"></span><span>正在保存…</span>';
    try {
      const rec = await invoke('save_password', { name, password: successState.ctx.password });
      if (rec && rec.id) state.records.push({ id: rec.id, name: rec.name || name });
      successSaving = false;
      closeSuccess(true);
    } catch (e) {
      successSaving = false;
      successName.disabled = false;
      successSkip.disabled = false;
      successSave.disabled = false;
      successSave.textContent = '保存到本机';
      showErr(parseErr(e).message || '保存失败');
      successName.focus();
    }
  }

  // ---------------------------------------------------------------- test / add / rename / delete
  async function runTest() {
    if (!state.archive || state.busy || gate) return;
    closeMenu();
    const arch = state.archive;
    const name = baseName(arch.localPath);
    if (arch.encrypted && !state.archivePassword) {
      await ensureVault();
      const res = await openGate({
        kind: 'test',
        archivePath: arch.localPath,
        archiveName: name,
        encrypted: true,
        vaultAvailable: state.vault.available,
        vaultStore: state.vault.store || vaultStoreName(),
        records: state.records,
        recordId: state.archivePasswordRecordId || null,
        mode: undefined,
        password: '',
        dest: '', overwrite: '', entries: null,
        scopeLabel: `全部 ${state.rows.length} 个项目`,
        attempted: false, failed: null,
      });
      if (!res) return;
      notifyDialog({ title: '测试完成', message: `${name}：归档完整，未发现错误。`, tone: 'success' });
      return;
    }
    setBusy(true, '正在测试归档…');
    try {
      await invoke('test_archive', { archive: arch.localPath, password: state.archivePassword || null });
      setBusy(false);
      notifyDialog({ title: '测试完成', message: `${name}：归档完整，未发现错误。`, tone: 'success' });
    } catch (e) {
      setBusy(false);
      const err = parseErr(e);
      let message = err.message || '测试失败';
      let title = '测试未通过';
      if (err.code === 'wrong_password' || err.code === 'needs_password') {
        message = '密码错误，无法测试该归档。请重新打开归档并输入正确的密码。';
      } else if (err.code === 'uncertain') {
        message = '无法测试：请检查密码或归档是否损坏。';
      } else if (err.code === 'cancelled') {
        message = '测试已取消。';
      } else if (err.code === 'partial') {
        title = '测试完成，但发现问题';
      }
      notifyDialog({ title, message, tone: err.code === 'partial' ? 'warning' : 'error' });
    }
  }

  async function addFilesToArchive(paths) {
    if (!state.archive || state.busy || gate) return;
    closeMenu();
    let files = Array.isArray(paths) ? paths.slice() : null;
    if (!files) {
      try {
        files = await invoke('pick_files');
      } catch (e) {
        toast(parseErr(e).message || '无法选择文件', true);
        return;
      }
    }
    if (!files || !files.length) return;
    const arch = state.archive;
    let pw = state.archivePassword;
    if (arch.encrypted && !pw) {
      pw = await new Promise((resolve) => {
        let got = null;
        openPrompt({
          title: '添加文件到加密归档',
          subtitle: `需要密码才能修改「${baseName(arch.localPath)}」。`,
          label: '密码',
          type: 'password',
          placeholder: '输入归档密码',
          maxLength: 255,
          okLabel: '继续添加',
          validate: (v) => (v ? null : '请输入归档密码'),
          onSubmit: async (v) => { got = v; return null; },
        });
        const timer = setInterval(() => {
          if (promptOverlay.hidden) {
            clearInterval(timer);
            resolve(got);
          }
        }, 60);
      });
      if (!pw) return;
    }
    setBusy(true, '正在添加到归档…');
    try {
      await invoke('add_to_archive', { archive: arch.localPath, files, password: pw || null });
      setBusy(false);
      toast(`已添加 ${files.length} 个项目到归档`);
      await reloadArchive({ resetCwd: true });
    } catch (e) {
      setBusy(false);
      const err = parseErr(e);
      if (err.code === 'cancelled') {
        toast('已取消');
        return;
      }
      if (err.code === 'wrong_password' || err.code === 'needs_password') {
        notifyDialog({ title: '无法添加：密码错误', message: '请重新打开归档并输入正确的密码后再添加。', tone: 'error' });
      } else {
        notifyDialog({ title: '添加失败', message: err.message || '无法添加所选项目。', tone: 'error' });
      }
    }
  }

  function renameSelected() {
    if (!state.archive || state.busy || gate) return;
    closeMenu();
    const sel = [...state.selected];
    if (sel.length !== 1) return;
    const row = state.rows.find((r) => r.path === sel[0]);
    if (!row) return;
    const arch = state.archive;
    if (arch.encrypted && !state.archivePassword) {
      toast('请先重新打开归档并提供密码，再重命名项目。', true);
      return;
    }
    openPrompt({
      title: '重命名',
      subtitle: `${baseName(arch.localPath)} / ${row.path}`,
      label: '新名称',
      value: row.name,
      maxLength: 255,
      okLabel: '重命名',
      validate: (v) => {
        if (!v) return '请输入新名称';
        if (/[\\/]/.test(v)) return '名称中不能包含斜杠';
        if (v === '.' || v === '..') return '名称无效';
        if (v === row.name) return '新名称与原名称相同';
        const slash = row.path.lastIndexOf('/');
        const to = slash >= 0 ? `${row.path.slice(0, slash + 1)}${v}` : v;
        if (state.rows.some((r) => r.path !== row.path && r.path === to)) return '当前文件夹中已存在同名项目';
        return null;
      },
      onSubmit: async (v) => {
        const slash = row.path.lastIndexOf('/');
        const to = slash >= 0 ? `${row.path.slice(0, slash + 1)}${v}` : v;
        try {
          await invoke('rename_entry', { archive: arch.localPath, from: row.path, to, password: state.archivePassword || null });
        } catch (e) {
          const err = parseErr(e);
          if (err.code === 'wrong_password' || err.code === 'needs_password') return '密码错误，无法重命名。请重新打开归档。';
          return err.message || '重命名失败';
        }
        state.selected = new Set([to]);
        state.anchor = to;
        toast('已重命名');
        await reloadArchive();
        state.selected = new Set([to]);
        state.anchor = to;
        updateSelectionUI();
        return null;
      },
    });
  }

  async function deleteSelected() {
    if (!state.archive || state.busy || gate) return;
    closeMenu();
    const sel = [...state.selected];
    if (!sel.length) return;
    const arch = state.archive;
    if (arch.encrypted && !state.archivePassword) {
      toast('请先重新打开归档并提供密码，再删除项目。', true);
      return;
    }
    const names = sel.slice(0, 5).map((p) => `「${baseName(p)}」`).join('、');
    const more = sel.length > 5 ? ` 等共 ${sel.length} 项` : '';
    const ok = await confirmDialog({
      title: sel.length === 1 ? '删除项目' : `删除 ${sel.length} 个项目`,
      message: `将从归档「${baseName(arch.localPath)}」中永久删除：\n${names}${more}\n此操作无法撤销。`,
      buttons: [
        { label: '取消', value: false },
        { label: '删除', value: true, variant: 'danger' },
      ],
      cancelValue: false,
    });
    if (!ok) return;
    setBusy(true, '正在删除项目…');
    try {
      await invoke('delete_entry', { archive: arch.localPath, entries: sel, password: state.archivePassword || null });
      state.selected = new Set();
      state.anchor = null;
      setBusy(false);
      toast(sel.length === 1 ? '已删除 1 个项目' : `已删除 ${sel.length} 个项目`);
      await reloadArchive();
    } catch (e) {
      setBusy(false);
      const err = parseErr(e);
      if (err.code === 'cancelled') {
        toast('已取消');
        return;
      }
      const msg = err.code === 'wrong_password' || err.code === 'needs_password'
        ? '密码错误，无法删除项目。请重新打开归档并输入正确的密码。'
        : (err.message || '删除失败');
      notifyDialog({ title: '无法删除', message: msg, tone: 'error' });
    }
  }

  // ---------------------------------------------------------------- create archive
  function renderCreateFiles() {
    if (!state.createFiles.length) {
      createFilesEl.innerHTML = '<span class="chip-empty">尚未添加文件。点击上方链接选择文件或文件夹。</span>';
      return;
    }
    createFilesEl.innerHTML = state.createFiles.map((p, i) => {
      const nm = baseName(p) || p;
      const ic = ARCHIVE_ICON_EXT.test(extOf(nm)) ? 'file-archive' : 'file';
      return `<span class="chip" title="${esc(p)}">${iconSvg(ic)}<span class="chip-name">${esc(nm)}</span>`
        + `<button type="button" class="chip-remove" data-index="${i}" title="移除" aria-label="移除 ${esc(nm)}">${iconSvg('x')}</button></span>`;
    }).join('');
  }

  function suggestDest() {
    const files = state.createFiles;
    const ext = EXT[state.createFormat] || '';
    if (!files.length) return `archive${ext}`;
    const first = files[0];
    const base = baseName(first).replace(/\.[^.]+$/, '') || 'archive';
    return joinPath(dirName(first), `${base}${ext}`);
  }

  function addCreatePaths(paths, silent) {
    let added = 0;
    for (const p of paths || []) {
      if (p && !state.createFiles.includes(p)) {
        state.createFiles.push(p);
        added += 1;
      }
    }
    if (added) {
      renderCreateFiles();
      if (!createDest.value.trim() || createDest.dataset.auto === '1') {
        createDest.value = suggestDest();
        createDest.dataset.auto = '1';
      }
      if (!silent) toast(`已添加 ${added} 个项目`);
    }
  }

  function openCreateDialog(paths) {
    if (!createOverlay.hidden) {
      if (paths && paths.length && !createPending) addCreatePaths(paths);
      return;
    }
    if (state.busy) return;
    closeMenu();
    createError.hidden = true;
    createError.innerHTML = '';
    createDest.classList.remove('invalid');
    renderCreateFiles();
    if (paths && paths.length) addCreatePaths(paths, true);
    if (!createDest.value.trim() && state.createFiles.length) {
      createDest.value = suggestDest();
      createDest.dataset.auto = '1';
    }
    setFormat(state.createFormat);
    createOverlay.hidden = false;
    setTimeout(() => {
      if (createOverlay.hidden) return;
      if (!state.createFiles.length) createAddFilesBtn.focus();
      else createDest.focus();
    }, 40);
  }

  function closeCreateDialog() {
    if (createPending) return;
    createOverlay.hidden = true;
    createError.hidden = true;
  }

  function setFormat(fmt) {
    state.createFormat = fmt;
    if (createSub) createSub.textContent = `选择文件与保存位置，打包为 ${fmt} 归档`;
    createFormats.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.format === fmt));
    const enc = fmt === '7z' || fmt === 'zip';
    if (!createPending) {
      createPassword.disabled = !enc;
      advDict.disabled = fmt !== '7z';
      advSolid.disabled = fmt !== '7z';
      advVolume.disabled = !(fmt === '7z' || fmt === 'zip');
    }
    if (!enc) createPassword.value = '';
    createPassword.placeholder = enc ? '留空表示不加密' : '该格式不支持密码';
    createPwHint.textContent = fmt === '7z'
      ? '7z 支持 AES-256 加密并加密文件名。'
      : fmt === 'zip'
        ? 'zip 使用 ZipCrypto 加密，文件名保持可见。'
        : '该格式不支持密码加密。';
    const cur = createDest.value.trim();
    if (cur) createDest.value = replaceExt(cur, fmt);
    createDest.dataset.auto = '';
  }

  function refreshAutoDest() {
    if (createDest.dataset.auto === '1' || !createDest.value.trim()) {
      createDest.value = suggestDest();
      createDest.dataset.auto = '1';
    }
  }

  async function pickCreateFiles() {
    if (createPending) return;
    try {
      const files = await invoke('pick_files');
      if (files && files.length) {
        addCreatePaths(files);
        refreshAutoDest();
      }
    } catch (e) {
      toast(parseErr(e).message || '无法选择文件', true);
    }
  }

  async function pickCreateFolder() {
    if (createPending) return;
    try {
      const dir = await invoke('pick_folder', { startDir: null });
      if (dir) {
        addCreatePaths([dir]);
        refreshAutoDest();
      }
    } catch (e) {
      toast(parseErr(e).message || '无法选择文件夹', true);
    }
  }

  async function pickCreateDest() {
    if (createPending) return;
    const fallback = createDest.value.trim() || suggestDest();
    try {
      const picked = await invoke('save_file_dialog', {
        defaultName: baseName(fallback) || `archive${EXT[state.createFormat] || ''}`,
        startDir: dirName(fallback) || dirName(state.createFiles[0] || '') || null,
      });
      if (picked) {
        createDest.value = ensureExt(picked, state.createFormat);
        createDest.dataset.auto = '';
        createDest.classList.remove('invalid');
        createError.hidden = true;
      }
    } catch (e) {
      toast(parseErr(e).message || '无法打开保存对话框', true);
    }
  }

  function showCreateError(title, message) {
    createError.hidden = false;
    createError.className = 'callout error';
    createError.innerHTML = `<strong>${esc(title)}</strong><p>${esc(message)}</p>`;
  }

  function setCreateBusy(busy) {
    createPending = busy;
    createBody.querySelectorAll('input, select, button').forEach((el) => {
      if (busy) {
        el.dataset.prevDis = el.disabled ? '1' : '';
        el.disabled = true;
      } else {
        el.disabled = el.dataset.prevDis === '1';
        delete el.dataset.prevDis;
      }
    });
    createCancel.textContent = busy ? '取消任务' : '取消';
    createOk.disabled = busy;
    createOk.innerHTML = busy ? '<span class="spinner"></span><span>正在压缩…</span>' : '开始压缩';
    if (!busy) {
      const fmt = state.createFormat;
      const enc = fmt === '7z' || fmt === 'zip';
      createPassword.disabled = !enc;
      advDict.disabled = fmt !== '7z';
      advSolid.disabled = fmt !== '7z';
      advVolume.disabled = !(fmt === '7z' || fmt === 'zip');
      createAddFilesBtn.disabled = false;
      createAddFolderBtn.disabled = false;
      createBrowse.disabled = false;
    }
  }

  async function doCreate() {
    if (createPending) return;
    if (!state.createFiles.length) {
      showCreateError('还没有要压缩的文件', '请先添加至少一个文件或文件夹。');
      createAddFilesBtn.focus();
      return;
    }
    let dest = createDest.value.trim();
    if (!dest) {
      createDest.classList.add('invalid');
      showCreateError('请选择保存位置', '请填写或浏览选择归档保存的位置与文件名。');
      createDest.focus();
      return;
    }
    const fmt = state.createFormat;
    dest = ensureExt(dest, fmt);
    createDest.value = dest;
    createDest.dataset.auto = '';
    const enc = fmt === '7z' || fmt === 'zip';
    const pw = enc ? createPassword.value : '';
    const files = state.createFiles.slice();
    createError.hidden = true;
    createDest.classList.remove('invalid');
    setCreateBusy(true);
    try {
      await invoke('create_archive', {
        files,
        dest,
        format: fmt === 'tar.gz' ? 'gzip' : fmt,
        password: pw || null,
        level: advLevel.value,
        dict: advDict.value,
        threads: advThreads.value,
        solid: advSolid.checked,
        volume: advVolume.value,
      });
    } catch (e) {
      setCreateBusy(false);
      const err = parseErr(e);
      if (err.code === 'cancelled') toast('已取消压缩');
      else showCreateError(err.code === 'uncertain' ? '压缩失败' : '压缩失败', err.message || '无法创建归档。');
      return;
    }
    setCreateBusy(false);
    createOverlay.hidden = true;
    state.createFiles = [];
    renderCreateFiles();
    createDest.value = '';
    createDest.dataset.auto = '';
    createPassword.value = '';
    createAdvanced.open = false;
    advLevel.value = '5';
    advDict.value = 'auto';
    advThreads.value = 'auto';
    advVolume.value = 'off';
    advSolid.checked = true;
    setFormat(fmt);
    createDest.value = '';
    toast('压缩完成');
    await openArchive(dest, { password: pw || null, mode: pw ? 'manual' : null });
  }

  // ---------------------------------------------------------------- password manager
  async function openVaultModal() {
    if (state.busy || gate) return;
    closeMenu();
    vaultOverlay.hidden = false;
    vaultWarn.hidden = true;
    vaultEmpty.hidden = true;
    vaultList.hidden = false;
    vaultList.innerHTML = '<div class="list-note"><span class="spinner"></span><span>正在检查系统凭据库…</span></div>';
    await ensureVault(true);
    renderVault();
    setTimeout(() => { if (!vaultOverlay.hidden) vaultClose.focus(); }, 30);
  }

  function closeVaultModal() {
    vaultOverlay.hidden = true;
  }

  function renderVault() {
    const v = state.vault;
    const available = Boolean(v.available);
    vaultAdd.disabled = !available;
    vaultAdd.title = available ? '手动添加密码和提示' : '系统凭据库不可用，暂时无法添加密码';
    if (!available) {
      vaultWarn.hidden = false;
      vaultWarn.className = 'callout warning';
      vaultWarn.innerHTML = `<strong>无法访问 ${esc(v.store || vaultStoreName())}</strong><p>暂时无法读取或保存密码。你仍然可以在解压时手动输入密码后继续。</p>`;
      vaultList.hidden = true;
      vaultList.innerHTML = '';
      vaultEmpty.hidden = true;
      return;
    }
    vaultWarn.hidden = true;
    if (!state.records.length) {
      vaultList.hidden = true;
      vaultList.innerHTML = '';
      vaultEmpty.hidden = false;
      return;
    }
    vaultEmpty.hidden = true;
    vaultList.hidden = false;
    vaultList.innerHTML = state.records.map((r) => {
      const hint = typeof r.hint === 'string' ? r.hint.trim() : '';
      const hintText = hint ? `提示：${hint}` : '未设置提示';
      return `
      <div class="vault-row" data-id="${esc(r.id)}">
        <span class="vault-row-icon">${iconSvg('key')}</span>
        <span class="vault-row-text">
          <span class="vault-row-name" title="${esc(r.name)}">${esc(r.name)}</span>
          <span class="vault-row-hint${hint ? '' : ' no-hint'}" title="${esc(hintText)}">${esc(hintText)}</span>
        </span>
        <button type="button" class="row-btn" data-act="rename" data-id="${esc(r.id)}" title="重命名" aria-label="重命名 ${esc(r.name)}">${iconSvg('pencil')}</button>
        <button type="button" class="row-btn danger" data-act="delete" data-id="${esc(r.id)}" title="删除" aria-label="删除 ${esc(r.name)}">${iconSvg('trash')}</button>
      </div>`;
    }).join('');
  }

  // ---------------------------------------------------------------- add password (manual)
  let addPwPending = false;

  function resetAddPwForm() {
    addPwName.value = '';
    addPwSecret.value = '';
    addPwHint.value = '';
    addPwName.classList.remove('invalid');
    addPwSecret.classList.remove('invalid');
    addPwHint.classList.remove('invalid');
    addPwError.hidden = true;
    addPwError.innerHTML = '';
    addPwName.disabled = false;
    addPwSecret.disabled = false;
    addPwHint.disabled = false;
    addPwOk.disabled = false;
    addPwCancel.disabled = false;
    addPwOk.textContent = '添加密码';
  }

  function openAddPassword() {
    if (addPwPending) return;
    if (!state.vault.available) {
      toast('系统凭据库不可用，暂时无法添加密码', true);
      return;
    }
    resetAddPwForm();
    addPwOverlay.hidden = false;
    setTimeout(() => { if (!addPwOverlay.hidden && !addPwPending) addPwName.focus(); }, 40);
  }

  function closeAddPassword() {
    if (addPwPending) return;
    addPwOverlay.hidden = true;
    resetAddPwForm();
  }

  function showAddPwError(message, field) {
    addPwError.innerHTML = `<strong>${esc(message)}</strong>`;
    addPwError.hidden = false;
    if (field) {
      field.classList.add('invalid');
      field.focus();
    }
  }

  async function submitAddPassword() {
    if (addPwPending || addPwOverlay.hidden) return;
    addPwName.classList.remove('invalid');
    addPwSecret.classList.remove('invalid');
    addPwHint.classList.remove('invalid');
    addPwError.hidden = true;
    const name = addPwName.value.trim();
    const password = addPwSecret.value;
    const hint = addPwHint.value.trim();
    if (!name) { showAddPwError('请填写密码名称', addPwName); return; }
    if (name.length > 40) { showAddPwError('密码名称过长（最多 40 个字符）', addPwName); return; }
    if (state.records.some((r) => r.name === name)) {
      showAddPwError(`已存在名为“${name}”的记录，请换一个名称`, addPwName);
      return;
    }
    if (!password) { showAddPwError('请填写要保存的密码', addPwSecret); return; }
    if (hint.length > 80) { showAddPwError('提示过长（最多 80 个字符）', addPwHint); return; }
    if (hint && hint.toLowerCase().includes(password.toLowerCase())) {
      showAddPwError('提示不能包含密码本身，请换一个提示', addPwHint);
      return;
    }
    addPwPending = true;
    addPwName.disabled = true;
    addPwSecret.disabled = true;
    addPwHint.disabled = true;
    addPwOk.disabled = true;
    addPwCancel.disabled = true;
    addPwOk.innerHTML = '<span class="spinner"></span><span>正在保存…</span>';
    let rec = null;
    try {
      rec = await invoke('save_password', { name, password, hint });
    } catch (e) {
      addPwPending = false;
      addPwName.disabled = false;
      addPwSecret.disabled = false;
      addPwHint.disabled = false;
      addPwOk.disabled = false;
      addPwCancel.disabled = false;
      addPwOk.textContent = '添加密码';
      const err = parseErr(e);
      showAddPwError(err.message || '无法保存密码');
      if (err.code === 'vault_unavailable' || /凭据库|钥匙串/.test(err.message || '')) {
        state.vault = { ...state.vault, available: false, message: err.message || '' };
        state.vaultLoaded = false;
        addPwPending = false;
        addPwOverlay.hidden = true;
        resetAddPwForm();
        await ensureVault(true);
        renderVault();
        toast(err.message || '系统凭据库不可用', true);
      }
      return;
    }
    addPwPending = false;
    const saved = {
      id: (rec && rec.id) || `pw-${Date.now()}`,
      name: (rec && typeof rec.name === 'string' && rec.name) ? rec.name : name,
      hint: (rec && typeof rec.hint === 'string') ? rec.hint : hint,
    };
    state.records = state.records.concat(saved);
    addPwOverlay.hidden = true;
    resetAddPwForm();
    renderVault();
    toast(`已添加密码记录「${saved.name}」`);
  }

  function renameVaultRecord(id) {
    const rec = state.records.find((r) => r.id === id);
    if (!rec) return;
    openPrompt({
      title: '重命名密码记录',
      subtitle: '只修改显示名称，不会改变密码本身。',
      label: '密码名称',
      value: rec.name,
      maxLength: 40,
      okLabel: '保存',
      validate: (v) => {
        if (!v) return '请填写密码名称';
        if (v.length > 40) return '密码名称过长（最多 40 个字符）';
        if (state.records.some((r) => r.id !== id && r.name === v)) return `已存在名为“${v}”的记录`;
        return null;
      },
      onSubmit: async (v) => {
        try {
          await invoke('rename_password', { id, name: v });
        } catch (e) {
          return parseErr(e).message || '重命名失败';
        }
        state.records = state.records.map((r) => (r.id === id ? { ...r, name: v } : r));
        if (state.archivePasswordRecordId === id) { /* id unchanged */ }
        renderVault();
        toast('已重命名密码记录');
        return null;
      },
    });
  }

  async function deleteVaultRecord(id) {
    const rec = state.records.find((r) => r.id === id);
    if (!rec) return;
    const ok = await confirmDialog({
      title: '删除保存的密码',
      message: `将从${IS_MAC ? ' macOS 钥匙串' : ' Windows 凭据管理器'}中删除密码记录：\n「${rec.name}」\n\n只会移除已保存的密码，不会删除任何归档文件。`,
      buttons: [
        { label: '取消', value: false },
        { label: '删除', value: true, variant: 'danger' },
      ],
      cancelValue: false,
    });
    if (!ok) return;
    try {
      await invoke('delete_password', { id });
      state.records = state.records.filter((r) => r.id !== id);
      if (state.archivePasswordRecordId === id) state.archivePasswordRecordId = null;
      renderVault();
      toast('已删除密码记录');
    } catch (e) {
      toast(parseErr(e).message || '删除失败', true);
    }
  }

  // ---------------------------------------------------------------- about / shortcuts
  function showAbout() {
    aboutVersion.textContent = `版本 ${APP_VERSION} · MIT 许可证`;
    aboutOverlay.hidden = false;
    setTimeout(() => { if (!aboutOverlay.hidden) aboutOk.focus(); }, 30);
  }

  function closeAbout() {
    aboutOverlay.hidden = true;
  }

  function openExternalUrl(url) {
    invoke('open_external_url', { url })
      .catch((e) => toast(parseErr(e).message || '无法打开链接', true));
  }

  function showShortcuts() {
    const mod = IS_MAC ? '⌘' : 'Ctrl+';
    const rows = [
      ['打开压缩包', `${mod}O`],
      ['新建压缩包', IS_MAC ? '⇧⌘N' : 'Ctrl+Shift+N'],
      ['解压…', `${mod}E`],
      ['搜索文件', `${mod}F`],
      ['全选', `${mod}A`],
      ['重命名所选项目', 'F2'],
      ['删除所选项目', IS_MAC ? '⌫' : 'Delete'],
      ['返回上级文件夹', 'Backspace / Esc'],
    ];
    notifyDialog({
      title: '键盘快捷键',
      okLabel: '好',
      message: rows.map(([label, key]) => `${label}　　${key}`).join('\n'),
    });
  }

  // ---------------------------------------------------------------- drag & drop
  async function onDrop(event) {
    appEl.classList.remove('drag-over');
    if (state.busy) return;
    if (!confirmOverlay.hidden || !promptOverlay.hidden) return;
    const payload = (event && event.payload) || {};
    const paths = Array.isArray(payload.paths) ? payload.paths : [];
    if (!paths.length) return;
    if (!createOverlay.hidden) {
      if (!createPending) {
        addCreatePaths(paths);
        refreshAutoDest();
      }
      return;
    }
    if (anyOverlayOpen()) return;
    const archive = paths.find((p) => isArchiveName(baseName(p)));
    if (archive) {
      await openArchive(archive);
      return;
    }
    if (state.archive) {
      await addFilesToArchive(paths);
      return;
    }
    openCreateDialog(paths);
  }

  // ---------------------------------------------------------------- keyboard (global)
  function onGlobalKeydown(e) {
    // Confirm (also hosts notify + conflict dialogs) is top-most.
    if (!confirmOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeConfirm(confirmState ? confirmState.cancelValue : null);
      } else if (e.key === 'Enter' && !e.isComposing) {
        const st = confirmState;
        if (!st) return;
        const primary = confirmState ? (confirmActions.querySelector('button.primary') || confirmActions.querySelector('button.danger') || (st.buttons.length === 1 ? confirmActions.querySelector('button') : null)) : null;
        if (primary) { e.preventDefault(); primary.click(); }
      }
      return;
    }
    if (!aboutOverlay.hidden) {
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.isComposing)) {
        e.preventDefault();
        closeAbout();
      }
      return;
    }
    if (!promptOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!promptOk.disabled) closePrompt();
      }
      return;
    }
    if (!successOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!successSaving) closeSuccess(false);
      }
      return;
    }
    if (!exOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (gate && !gate.pending) cancelGate();
      }
      return;
    }
    if (!createOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!createPending) closeCreateDialog();
      } else if (e.key === 'Enter' && !e.isComposing && !createPending) {
        const t = e.target;
        if (t === createDest || t === createPassword || t === createDest) {
          e.preventDefault();
          doCreate();
        }
      }
      return;
    }
    if (!addPwOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!addPwPending) closeAddPassword();
      } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        if (!addPwPending) submitAddPassword();
      }
      return;
    }
    if (!vaultOverlay.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeVaultModal();
      }
      return;
    }
    if (!menu.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu();
      }
      return;
    }

    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    const mod = e.metaKey || e.ctrlKey;
    const lowKey = String(e.key || '').toLowerCase();
    if (mod && lowKey === 'f') {
      if (state.archive && !state.busy) { e.preventDefault(); focusSearch(); }
      return;
    }
    if (typing) return;

    if (mod && lowKey === 'o') { e.preventDefault(); pickAndOpen(); return; }
    if (mod && lowKey === 'e') { e.preventDefault(); openExtractDialog(); return; }
    if (mod && lowKey === 'n' && e.shiftKey) { e.preventDefault(); openCreateDialog(); return; }
    if (mod && lowKey === 'a') {
      if (state.archive && !state.busy) { e.preventDefault(); selectAllRows(); }
      return;
    }
    if (state.busy) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!state.archive || anyOverlayOpen()) return;
      e.preventDefault();
      moveSelection(e.key === 'ArrowDown' ? 1 : -1, e.shiftKey);
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      if (!state.archive) return;
      e.preventDefault();
      const idx = e.key === 'Home' ? 0 : state.rows.length - 1;
      if (state.rows[idx]) {
        ensureRowsRendered(idx);
        selectSingle(state.rows[idx].path);
        const el = entryList.querySelector(`.entry[data-path="${CSS.escape(state.rows[idx].path)}"]`);
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (e.key === 'Enter') {
      if (!state.archive) return;
      const sel = [...state.selected];
      if (sel.length === 1) {
        const row = state.rows.find((r) => r.path === sel[0]);
        if (row && row.isDir) { e.preventDefault(); enterDir(row.path); }
        else if (row && !row.isDir) { e.preventDefault(); openEntry(row); }
      }
      return;
    }
    if (e.key === 'Backspace') {
      if (!state.archive) return;
      if (state.cwd) { e.preventDefault(); goUp(); return; }
      if (state.selected.size) { e.preventDefault(); deleteSelected(); }
      return;
    }
    if (e.key === 'Delete') {
      if (state.archive && state.selected.size) { e.preventDefault(); deleteSelected(); }
      return;
    }
    if (e.key === 'F2') {
      if (state.archive) { e.preventDefault(); renameSelected(); }
      return;
    }
    if (e.key === 'F5') {
      if (state.archive) { e.preventDefault(); reloadArchive(); }
      return;
    }
    if (e.key === 'Escape') {
      if (state.selected.size) clearSelection();
      else if (state.archive && state.cwd) goUp();
    }
  }

  // ---------------------------------------------------------------- init
  function init() {
    appVersionEl.textContent = APP_VERSION;
    if (titleVersion) titleVersion.textContent = `v${APP_VERSION}`;

    // window controls (Windows custom caption; hidden on macOS)
    btnWinMin.addEventListener('click', () => windowAction('minimize'));
    btnWinMax.addEventListener('click', () => windowAction('toggle-maximize'));
    btnWinClose.addEventListener('click', () => windowAction('close'));

    // toolbar
    btnOpen.addEventListener('click', pickAndOpen);
    btnNew.addEventListener('click', () => openCreateDialog());
    btnAdd.addEventListener('click', () => {
      if (state.archive) addFilesToArchive();
      else openCreateDialog();
    });
    btnExtract.addEventListener('click', openExtractDialog);
    btnExtractMenu.addEventListener('click', () => {
      if (!menu.hidden && menu._anchor === btnExtractMenu) { closeMenu(); return; }
      if (state.busy || !state.archive) return;
      openMenu([
        ...extractMenuItems(),
        { sep: true },
        { label: '测试压缩包', icon: 'shield', disabled: state.busy, action: runTest },
      ], btnExtractMenu, 'left');
    });
    btnTest.addEventListener('click', runTest);
    btnRename.addEventListener('click', () => { if (!btnRename.disabled) renameSelected(); });
    btnDelete.addEventListener('click', () => { if (!btnDelete.disabled) deleteSelected(); });
    btnMore.addEventListener('click', () => {
      if (!menu.hidden && menu._anchor === btnMore) { closeMenu(); return; }
      if (state.busy) return;
      openMenu(moreMenuItems(), btnMore, 'left');
    });

    // toolbar search + sortable results (debounced; IME composition waits for commit)
    searchInput.addEventListener('compositionstart', () => { searchComposing = true; });
    searchInput.addEventListener('compositionend', () => {
      searchComposing = false;
      scheduleSearch(0);
    });
    searchInput.addEventListener('input', (e) => {
      if (e.isComposing || searchComposing) { syncSearchControls(); return; }
      scheduleSearch();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (searchInput.value) clearSearch({ focus: true });
        else searchInput.blur();
        return;
      }
      if (e.key === 'Enter' && !e.isComposing && !searchComposing) {
        runPendingSearchNow();
        if (!isSearchActive() || !state.rows.length) return;
        e.preventDefault();
        const sel = [...state.selected];
        if (!sel.length) {
          selectSingle(state.rows[0].path);
        } else if (sel.length === 1) {
          const row = state.rows.find((r) => r.path === sel[0]);
          if (row && row.isDir) enterDir(row.path);
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        if (e.isComposing || searchComposing) return;
        runPendingSearchNow();
        if (!isSearchActive() || !state.rows.length) return;
        e.preventDefault();
        if (!state.selected.size) selectSingle(state.rows[0].path);
        searchInput.blur();
      }
    });
    searchClear.addEventListener('mousedown', (e) => e.preventDefault());
    searchClear.addEventListener('click', () => {
      if (!searchClear.disabled) clearSearch({ focus: true });
    });
    colHead.addEventListener('click', (e) => {
      const btn = e.target.closest('.col-sort');
      if (!btn || !isSearchActive()) return;
      setSearchSort(btn.dataset.sort);
    });

    menubar.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-menu]');
      if (!btn) return;
      if (!menu.hidden && menu._anchor === btn) { closeMenu(); return; }
      if (state.busy) return;
      openMenu(menuBarItems(btn.dataset.menu), btn, 'left');
    });

    menu.addEventListener('click', (e) => {
      const btn = e.target.closest('.menu-item');
      if (!btn || btn.disabled) return;
      const it = menuItems[Number(btn.dataset.i)];
      closeMenu();
      if (it && typeof it.action === 'function') {
        Promise.resolve(it.action()).catch((err) => toast(parseErr(err).message, true));
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (menu.hidden) return;
      if (menu.contains(e.target)) return;
      const anchor = menu._anchor;
      if (anchor && anchor.contains && anchor.contains(e.target)) return;
      if (e.target.closest && e.target.closest('#btn-more')) return;
      closeMenu();
    }, true);

    // path bar + list
    btnBack.addEventListener('click', goUp);
    breadcrumb.addEventListener('click', (e) => {
      const crumb = e.target.closest('.crumb');
      if (!crumb || crumb.classList.contains('current')) return;
      if (crumb.dataset.reveal === '1') { revealArchive(); return; }
      navigateTo(crumb.dataset.cwd || '');
    });

    // folder tree sidebar
    folderTree.addEventListener('click', (e) => {
      const toggle = e.target.closest('.tree-toggle');
      if (toggle) {
        e.stopPropagation();
        const p = toggle.dataset.toggle || '';
        if (state.treeCollapsed.has(p)) state.treeCollapsed.delete(p);
        else state.treeCollapsed.add(p);
        renderTree();
        return;
      }
      const item = e.target.closest('.tree-item');
      if (!item || state.busy) return;
      navigateTo(item.dataset.path || '');
    });

    // Lazily append the next chunk of a long (search) result list near the bottom.
    entryList.addEventListener('scroll', () => {
      if (renderedCount >= state.rows.length) return;
      if (entryList.scrollTop + entryList.clientHeight >= entryList.scrollHeight - 320) renderMoreRows();
    }, { passive: true });

    entryList.addEventListener('click', (e) => {
      const rowEl = e.target.closest('.entry');
      if (!rowEl) { clearSelection(); return; }
      const path = rowEl.dataset.path;
      const rows = state.rows;
      const idx = rows.findIndex((r) => r.path === path);
      if (idx < 0) return;
      if (e.shiftKey && state.anchor != null) {
        const ai = rows.findIndex((r) => r.path === state.anchor);
        if (ai >= 0) {
          const [a, b] = ai < idx ? [ai, idx] : [idx, ai];
          state.selected = new Set(rows.slice(a, b + 1).map((r) => r.path));
          updateSelectionUI();
        } else {
          selectSingle(path);
        }
      } else if (e.metaKey || e.ctrlKey) {
        if (state.selected.has(path)) state.selected.delete(path);
        else state.selected.add(path);
        state.anchor = path;
        updateSelectionUI();
      } else {
        selectSingle(path);
      }
    });
    entryList.addEventListener('dblclick', (e) => {
      const rowEl = e.target.closest('.entry');
      if (!rowEl) return;
      const row = state.rows.find((r) => r.path === rowEl.dataset.path);
      if (!row) return;
      if (row.isDir) enterDir(row.path);
      else openEntry(row);
    });
    entryList.addEventListener('contextmenu', (e) => {
      if (state.busy || gate || state.archive == null) return;
      e.preventDefault();
      const fakeAnchor = {
        getBoundingClientRect: () => ({ left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY }),
        classList: { add() {}, remove() {} },
        dataset: {},
        contains: () => false,
      };
      const rowEl = e.target.closest('.entry');
      if (!rowEl) {
        // Right-click on empty space inside the list: archive-level Bandizip menu.
        clearSelection();
        openMenu(archiveContextMenuItems(), fakeAnchor, 'left');
        return;
      }
      const path = rowEl.dataset.path;
      if (!state.selected.has(path)) selectSingle(path);
      const sel = state.selected.size;
      const selRows = state.rows.filter((r) => state.selected.has(r.path));
      const single = selRows.length === 1 ? selRows[0] : null;
      const items = [];
      if (single && single.isDir) {
        items.push({ label: '打开文件夹', icon: 'folder-open', key: 'Enter', action: () => enterDir(single.path) });
      } else if (single) {
        items.push({ label: '打开', icon: 'folder-open', key: 'Enter', action: () => openEntry(single) });
      }
      if (items.length) items.push({ sep: true });
      items.push(...extractMenuItems());
      items.push({ sep: true });
      items.push({ label: '测试压缩包', icon: 'shield', disabled: state.busy, action: runTest });
      items.push({ sep: true });
      items.push({ label: '重命名', icon: 'pencil', key: 'F2', disabled: sel !== 1, action: renameSelected });
      items.push({ label: '删除', icon: 'trash', danger: true, disabled: state.busy, action: deleteSelected });
      if (single) items.push({ label: '属性', icon: 'info', action: () => showEntryProperties(single) });
      items.push({ sep: true });
      items.push({ label: '在文件夹中显示归档', icon: 'folder', action: revealArchive });
      openMenu(items, fakeAnchor, 'left');
    });
    emptyOpen.addEventListener('click', pickAndOpen);
    emptyCreate.addEventListener('click', () => openCreateDialog());
    recentList.addEventListener('click', (e) => {
      const rm = e.target.closest('.recent-remove');
      if (rm) {
        if (!rm.disabled) removeRecent(rm.dataset.remove);
        return;
      }
      const open = e.target.closest('.recent-open');
      if (!open || open.disabled) return;
      openRecent(open.dataset.path);
    });
    recentClear.addEventListener('click', () => {
      if (!recentClear.disabled) clearRecent();
    });

    // extract gate wiring
    exModes.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => gateSetMode(b.dataset.mode));
    });
    exSaved.addEventListener('change', () => gateSavedChanged(exSaved.value));
    exPwInput.addEventListener('input', () => gateManualInput(exPwInput.value));
    exPwInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitGate(); }
    });
    exOverwrite.addEventListener('change', () => {
      if (gate && !gate.pending) { gate.overwrite = exOverwrite.value; }
    });
    exOpenAfter.addEventListener('change', () => {
      if (gate && !gate.pending) gate.openAfter = exOpenAfter.checked;
    });
    exDest.addEventListener('click', gatePickDest);
    exBrowse.addEventListener('click', gatePickDest);
    exCancel.addEventListener('click', () => {
      if (!gate) return;
      if (gate.pending) cancelRunningTask();
      else cancelGate();
    });
    exOk.addEventListener('click', submitGate);
    exX.addEventListener('click', cancelGate);
    exOverlay.addEventListener('mousedown', (e) => {
      if (e.target === exOverlay && gate && !gate.pending) cancelGate();
    });

    // success → save password
    successSkip.addEventListener('click', () => closeSuccess(false));
    successSave.addEventListener('click', onSuccessSave);
    successName.addEventListener('input', () => {
      successName.classList.remove('invalid');
      successError.hidden = true;
    });
    successName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onSuccessSave(); }
    });
    successOverlay.addEventListener('mousedown', (e) => {
      if (e.target === successOverlay) closeSuccess(false);
    });

    // create archive wiring
    createX.addEventListener('click', closeCreateDialog);
    createCancel.addEventListener('click', () => {
      if (createPending) cancelRunningTask();
      else closeCreateDialog();
    });
    createOk.addEventListener('click', doCreate);
    createAddFilesBtn.addEventListener('click', pickCreateFiles);
    createAddFolderBtn.addEventListener('click', pickCreateFolder);
    createBrowse.addEventListener('click', pickCreateDest);
    createFilesEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-remove');
      if (!btn || createPending) return;
      state.createFiles.splice(Number(btn.dataset.index), 1);
      renderCreateFiles();
      refreshAutoDest();
    });
    createFormats.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-format]');
      if (!btn || createPending) return;
      setFormat(btn.dataset.format);
      refreshAutoDest();
    });
    createDest.addEventListener('input', () => {
      createDest.dataset.auto = '';
      createDest.classList.remove('invalid');
      createError.hidden = true;
    });
    createOverlay.addEventListener('mousedown', (e) => {
      if (e.target === createOverlay && !createPending) closeCreateDialog();
    });

    // vault wiring
    vaultClose.addEventListener('click', closeVaultModal);
    vaultX.addEventListener('click', closeVaultModal);
    vaultAdd.addEventListener('click', openAddPassword);
    addPwOk.addEventListener('click', submitAddPassword);
    addPwCancel.addEventListener('click', closeAddPassword);
    addPwX.addEventListener('click', closeAddPassword);
    [addPwName, addPwSecret, addPwHint].forEach((input) => {
      input.addEventListener('input', () => {
        input.classList.remove('invalid');
        addPwError.hidden = true;
      });
    });
    addPwOverlay.addEventListener('mousedown', (e) => {
      if (e.target === addPwOverlay && !addPwPending) closeAddPassword();
    });
    vaultRefresh.addEventListener('click', async () => {
      vaultRefresh.disabled = true;
      await ensureVault(true);
      renderVault();
      vaultRefresh.disabled = false;
    });
    vaultList.addEventListener('click', (e) => {
      const btn = e.target.closest('.row-btn');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.act === 'rename') renameVaultRecord(id);
      else if (btn.dataset.act === 'delete') deleteVaultRecord(id);
    });
    vaultOverlay.addEventListener('mousedown', (e) => {
      if (e.target === vaultOverlay) closeVaultModal();
    });

    // prompt wiring
    promptOk.addEventListener('click', submitPrompt);
    promptCancel.addEventListener('click', closePrompt);
    promptX.addEventListener('click', closePrompt);
    promptInput.addEventListener('input', () => {
      promptInput.classList.remove('invalid');
      promptError.hidden = true;
    });
    promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitPrompt(); }
    });
    promptOverlay.addEventListener('mousedown', (e) => {
      if (e.target === promptOverlay && !promptOk.disabled) closePrompt();
    });

    // confirm wiring
    confirmActions.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-ci]');
      if (!btn || !confirmState) return;
      const choice = confirmState.buttons[Number(btn.dataset.ci)];
      closeConfirm(choice ? choice.value : null);
    });
    confirmOverlay.addEventListener('mousedown', (e) => {
      if (e.target === confirmOverlay && confirmState) closeConfirm(confirmState.cancelValue);
    });

    // about wiring
    aboutOk.addEventListener('click', closeAbout);
    aboutGithub.addEventListener('click', () => openExternalUrl(GITHUB_URL));
    aboutOverlay.addEventListener('mousedown', (e) => {
      if (e.target === aboutOverlay) closeAbout();
    });

    document.addEventListener('keydown', onGlobalKeydown);

    // backend events (drag & drop)
    listen('tauri://drag-enter', () => {
      if (!anyOverlayOpen() && !state.busy) appEl.classList.add('drag-over');
    }).catch(() => {});
    listen('tauri://drag-leave', () => appEl.classList.remove('drag-over')).catch(() => {});
    listen('tauri://drag-drop', (event) => { onDrop(event); }).catch(() => {});

    renderAll();
    setFormat('7z');
    // Warm up the vault probe and the recent-files list in the background (no UI blocking).
    ensureVault().catch(() => {});
    loadRecent().catch(() => {});
    // Explorer context-menu verbs / archive path passed on the command line.
    consumeCliAction().catch(() => {});
  }

  init();
})();
