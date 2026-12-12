/* ============================================================================
   智慧工作综合系统 · 手机版 1.0.2 · 前端逻辑
   ---------------------------------------------------------------------------
   三个要求怎么落地的：
   1) 手机在外面用别的网络 → 页面是纯静态的，放哪都能打开（还能"添加到主屏幕"离线用）
   2) 我更新应用时数据不失效 → 数据存在浏览器 IndexedDB（跟网页文件完全分离），
      并且落盘前用主密码加密；滚动保留 6 份快照 + 一键导出
   3) 同一网络下可以同步保存到电脑 → 「设置 → 同步到电脑」填电脑地址 + 访问令，
      把加密后的整份数据推到电脑上（电脑只存密文，解不开也不需要解）
   ========================================================================= */
(function () {
  'use strict';

  const C = window.VaultCrypto;
  const L = window.LocalStore;
  const APP_VERSION = '1.0.2';
  const SET_KEY = 'dsw_phone_settings';
  const SYNC_KEY = 'dsw_phone_sync';
  const MASK = '••••••••••••';

  const SVG = {
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M15 5.6A2.6 2.6 0 0 0 12.4 3H6.6A2.6 2.6 0 0 0 4 5.6v5.8A2.6 2.6 0 0 0 6.6 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.6 12S6 6.4 12 6.4 21.4 12 21.4 12 18 17.6 12 17.6 2.6 12 2.6 12z" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="2.7" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M9.6 6.9A9.4 9.4 0 0 1 12 6.4c6 0 9.4 5.6 9.4 5.6a17 17 0 0 1-2.7 3.4M6.5 8.4A16.6 16.6 0 0 0 2.6 12S6 17.6 12 17.6c1 0 1.9-.15 2.7-.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7M6.6 7l.8 11.2A1.8 1.8 0 0 0 9.2 20h5.6a1.8 1.8 0 0 0 1.8-1.8L17.4 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4.2l9.4-9.4a2.3 2.3 0 0 0 0-3.2l-1.6-1.6a2.3 2.3 0 0 0-3.2 0L4 15.2V20z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  };

  const DEFAULT_SETTINGS = {
    hide_password: true, font_scale: 'normal', sort: 'updated_desc',
    clip_clear: 30, lock_minutes: 5, gen_length: 16,
  };

  const S = {
    version: APP_VERSION,
    settings: Object.assign({}, DEFAULT_SETTINGS),
    entries: [],
    key: null,
    salt: '',
    tab: 'home',
    home: { q: '' },
    vault: { q: '', sort: 'updated_desc' },
    saveState: '本机已保存',
    sync: { pcUrl: '', token: '', lastSync: 0, state: '未连接电脑' },
    editingId: null,
    clipTimer: null,
    lockTimer: null,
    sheetMode: 'add',
    revealed: new Set(),
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const nowText = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };
  const uid = () => 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ------------------------------------------------------------------ 设置 */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SET_KEY);
      if (raw) Object.assign(S.settings, JSON.parse(raw) || {});
      const rawSync = localStorage.getItem(SYNC_KEY);
      if (rawSync) Object.assign(S.sync, JSON.parse(rawSync) || {});
    } catch (e) { /* 忽略 */ }
    S.vault.sort = S.settings.sort;
  }

  function saveSettings(patch) {
    Object.assign(S.settings, patch || {});
    try { localStorage.setItem(SET_KEY, JSON.stringify(S.settings)); } catch (e) { /* 忽略 */ }
    applyFont();
    renderSettings();
  }

  function saveSyncCfg(patch) {
    Object.assign(S.sync, patch || {});
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(S.sync)); } catch (e) { /* 忽略 */ }
    renderSettings();
  }

  function applyFont() {
    document.documentElement.dataset.font = S.settings.font_scale === 'large' ? 'large' : 'normal';
  }

  /* ------------------------------------------------------------------ 提示 */
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('is-show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('is-show');
      setTimeout(() => { el.hidden = true; }, 220);
    }, 2300);
  }

  function dialog(opt) {
    return new Promise((resolve) => {
      const mask = $('#dialogMask'), titleEl = $('#dialogTitle'), textEl = $('#dialogText');
      const okBtn = $('#dialogOk'), cancelBtn = $('#dialogCancel');
      titleEl.textContent = opt.title || '提示';
      textEl.innerHTML = esc(opt.text || '').replace(/\n/g, '<br>');
      okBtn.textContent = opt.okText || '确定';
      cancelBtn.textContent = opt.cancelText || '取消';
      okBtn.className = 'btn ' + (opt.danger ? 'btn--danger' : 'btn--primary');
      mask.hidden = false;
      const done = (v) => {
        mask.hidden = true;
        okBtn.onclick = null; cancelBtn.onclick = null; mask.onclick = null;
        resolve(v);
      };
      okBtn.onclick = () => done(true);
      cancelBtn.onclick = () => done(false);
      mask.onclick = (e) => { if (e.target === mask) done(false); };
    });
  }

  /* ------------------------------------------------------------------ 剪贴板 */
  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  async function copyText(text, label) {
    let ok = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    }
    if (!ok) ok = fallbackCopy(text);
    if (!ok) { toast('浏览器不允许自动复制，请长按手动复制'); return false; }
    const sec = Number(S.settings.clip_clear || 0);
    toast(sec > 0 ? label + '已复制，' + sec + ' 秒后自动清空' : label + '已复制');
    clearTimeout(S.clipTimer);
    if (sec > 0) {
      S.clipTimer = setTimeout(async () => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText('');
          }
        } catch (e) { /* 忽略 */ }
      }, Math.max(5, sec) * 1000);
    }
    return true;
  }

  /* ------------------------------------------------------------------ 加密 */
  async function encryptEntry(e) {
    return {
      id: e.id,
      n: await C.encryptText(S.key, e.name || ''),
      a: await C.encryptText(S.key, e.account || ''),
      p: await C.encryptText(S.key, e.password || ''),
      o: await C.encryptText(S.key, e.note || ''),
      c: e.created_at,
      u: e.updated_at,
      d: e.deleted_at || null,
    };
  }

  async function decryptEntry(r) {
    return {
      id: r.id,
      name: await C.decryptText(S.key, r.n),
      account: await C.decryptText(S.key, r.a),
      password: await C.decryptText(S.key, r.p),
      note: await C.decryptText(S.key, r.o),
      created_at: r.c || '',
      updated_at: r.u || '',
      deleted_at: r.d || null,
    };
  }

  async function encryptVault(entries) {
    const rows = [];
    for (const e of entries) rows.push(await encryptEntry(e));
    return { v: 1, updated_at: new Date().toISOString(), entries: rows };
  }

  let decryptFailures = 0;

  async function decryptVault(doc) {
    const out = [];
    decryptFailures = 0;
    const rows = (doc && doc.entries) || [];
    for (const r of rows) {
      try {
        out.push(await decryptEntry(r));
      } catch (e) {
        // 解不开的条目（换过主密码、或是另一份密码库的残留）一律跳过，
        // 绝不能混进当前密码库，否则会冒出"无法解密"的空卡片。
        decryptFailures++;
      }
    }
    return out;
  }

  /** 落盘：加密 + 滚动快照（数据在 IndexedDB，和应用文件完全分开） */
  async function saveVault() {
    const doc = await encryptVault(S.entries);
    await L.putWithBackup('vault', doc);
    S.saveState = '已保存 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return doc;
  }

  /* ------------------------------------------------------------------ 同步到电脑 */
  const PC_TIMEOUT = 12000;

  function pcBase() {
    let u = (S.sync.pcUrl || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u.replace(/\/+$/, '');
  }

  function mixedContentBlocked() {
    return location.protocol === 'https:' && /^http:/i.test(S.sync.pcUrl || '');
  }

  async function pcRequest(method, path, body) {
    const base = pcBase();
    if (!base) throw new Error('还没填电脑地址');
    if (mixedContentBlocked()) {
      throw new Error('当前页面是 https，浏览器会拦下对 http 的电脑请求：请把电脑地址改成它的 https 隧道地址，或直接在电脑上打开本页面');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PC_TIMEOUT);
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: Object.assign({ 'Content-Type': 'application/json' },
          S.sync.token ? { 'X-Phone-Token': S.sync.token } : {}),
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      throw new Error(e.name === 'AbortError'
        ? '连不上电脑（超时）。确认电脑开着、和手机在同一 Wi-Fi，地址填对'
        : '连不上电脑：' + e.message);
    }
    clearTimeout(timer);
    let data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.error || ('电脑返回 ' + res.status));
    return data;
  }

  function mergeEntries(local, remote) {
    const map = new Map();
    const put = (e) => {
      if (!e || !e.id) return;
      const old = map.get(e.id);
      if (!old || String(e.updated_at) > String(old.updated_at)) map.set(e.id, e);
    };
    (remote || []).forEach(put);
    (local || []).forEach(put);
    return Array.from(map.values());
  }

  /** 双向合并同步：手机 ↔ 电脑（电脑只存密文） */
  async function syncToPc(quiet) {
    if (!S.key) { toast('请先解锁'); return false; }
    try {
      S.sync.state = '同步中…';
      renderSettings();
      const res = await pcRequest('GET', '/api/phone/vault');
      let remoteDoc = res && res.doc ? res.doc : null;
      let remoteEntries = [];
      if (remoteDoc && remoteDoc.entries) {
        try { remoteEntries = await decryptVault(remoteDoc); } catch (e) { remoteEntries = []; }
      }
      const skipped = decryptFailures;
      const merged = mergeEntries(S.entries, remoteEntries);
      const localDoc = await encryptVault(merged);
      await L.putWithBackup('vault', localDoc);
      S.entries = merged;
      const up = await pcRequest('POST', '/api/phone/vault', { doc: localDoc });
      saveSyncCfg({
        lastSync: Date.now(),
        state: '已同步到电脑 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
      });
      renderHome(); renderVault(); renderSettings();
      if (!quiet) {
        toast('已同步：本机 ' + merged.filter((x) => !x.deleted_at).length +
          ' 条，电脑 ' + ((up && up.entries) || merged.length) + ' 条' +
          (skipped ? '（跳过 ' + skipped + ' 条解不开的旧数据）' : ''));
      }
      return true;
    } catch (e) {
      saveSyncCfg({ state: '同步失败：' + e.message });
      if (!quiet) toast(e.message);
      return false;
    }
  }

  /** 只从电脑拉回（电脑数据比手机新时用） */
  async function pullFromPc() {
    if (!S.key) { toast('请先解锁'); return false; }
    try {
      const res = await pcRequest('GET', '/api/phone/vault');
      if (!res || !res.doc) { toast('电脑上还没有备份'); return false; }
      const ok = await dialog({
        title: '用电脑上的数据合并进手机？',
        text: '会把电脑上那份合并进手机（同一条以更新时间较新的为准），不会丢数据。',
        okText: '开始合并',
      });
      if (!ok) return false;
      const remoteEntries = await decryptVault(res.doc);
      const skipped = decryptFailures;
      const merged = mergeEntries(S.entries, remoteEntries);
      S.entries = merged;
      await saveVault();
      renderHome(); renderVault(); renderSettings();
      toast('已从电脑合并：' + merged.filter((x) => !x.deleted_at).length + ' 条' +
        (skipped ? '（跳过 ' + skipped + ' 条解不开的旧数据）' : ''));
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    }
  }

  async function testPc() {
    try {
      const info = await pcRequest('GET', '/api/phone/hello');
      saveSyncCfg({ state: '已连接电脑（' + (info.app || '智慧工作') + ' v' + (info.version || '?') + '）' });
      toast('连接正常');
    } catch (e) {
      saveSyncCfg({ state: '连接失败：' + e.message });
      toast(e.message);
    }
  }

  /* ------------------------------------------------------------------ 门槛页 */
  function showGate(mode) {
    $('#main').hidden = true;
    $('#gate').hidden = false;
    $('#gateCreate').hidden = mode !== 'create';
    $('#gateUnlock').hidden = mode !== 'unlock';
    if (mode === 'unlock') {
      $('#gateSub').textContent = '输入主密码解锁手机里的密码库';
      setTimeout(() => $('#gUnlockPass').focus(), 160);
    } else {
      $('#gateSub').textContent = '第一次使用，先建一个只属于你的密码库';
      setTimeout(() => $('#gpNew').focus(), 160);
    }
  }

  async function doCreate() {
    const p1 = $('#gpNew').value;
    const p2 = $('#gpNew2').value;
    if (p1.length < 8) { toast('主密码至少 8 位'); return; }
    if (p1 !== p2) { toast('两次输入不一致'); return; }
    const btn = $('#gpCreateBtn');
    btn.disabled = true;
    btn.textContent = '正在创建…';
    try {
      const salt = C.randomB64(16);
      S.key = await C.deriveKey(p1, salt);
      S.salt = salt;
      await L.put('meta', {
        v: 1, salt, verifier: await C.encryptText(S.key, C.VERIFY_TEXT),
        created_at: new Date().toISOString(),
      });
      S.entries = [];
      await saveVault();
      await L.requestPersist();
      enterMain();
      await dialog({
        title: '密码库已创建',
        text: '数据存在手机的加密库里；我更新应用时不会动它。\n\n建议做两件事：\n' +
          '1）浏览器菜单 →「添加到主屏幕」，以后像 App 一样打开，没网也能看；\n' +
          '2）主密码记牢——它不上传，忘了就打不开数据。',
        okText: '知道了',
      });
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '创建我的密码库';
    }
  }

  async function doUnlock() {
    const pass = $('#gUnlockPass').value;
    if (!pass) { toast('请输入主密码'); return; }
    const btn = $('#gUnlockBtn');
    btn.disabled = true;
    btn.textContent = '正在解锁…';
    try {
      const meta = await L.get('meta');
      if (!meta || !meta.salt) throw new Error('本机找不到密码库（可能被清理了），可尝试导入备份文件');
      S.key = await C.deriveKey(pass, meta.salt);
      let ok = false;
      try {
        ok = (await C.decryptText(S.key, meta.verifier)) === C.VERIFY_TEXT;
      } catch (e) { ok = false; }
      if (!ok) { S.key = null; throw new Error('主密码不对'); }
      S.salt = meta.salt;
      const doc = await L.get('vault');
      S.entries = doc ? await decryptVault(doc) : [];
      $('#gUnlockPass').value = '';
      enterMain();
      L.requestPersist();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '解锁';
    }
  }

  function enterMain() {
    $('#gate').hidden = true;
    $('#main').hidden = false;
    applyFont();
    renderHome();
    renderVault();
    renderSettings();
    switchTab('home');
    armLockTimer();
  }

  function lockVault(msg) {
    if (!S.key) return;
    S.key = null;
    S.entries = [];
    S.revealed.clear();
    clearTimeout(S.lockTimer);
    showGate('unlock');
    if (msg) toast(msg);
  }

  function armLockTimer() {
    clearTimeout(S.lockTimer);
    const mins = Number(S.settings.lock_minutes || 0);
    if (!mins) return;
    S.lockTimer = setTimeout(() => lockVault('已自动锁定，请重新输入主密码'), mins * 60000);
  }

  /* ------------------------------------------------------------------ 页面 */
  function switchTab(tab) {
    S.tab = tab;
    $$('.page').forEach((p) => { p.hidden = p.dataset.page !== tab; });
    $$('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
    window.scrollTo({ top: 0 });
    if (tab === 'home') renderHome();
    if (tab === 'vault') renderVault();
    if (tab === 'settings') renderSettings();
  }

  function todayText() {
    const d = new Date();
    const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + w[d.getDay()];
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 6) return '夜深了，注意休息';
    if (h < 9) return '早上好，新的一天开始';
    if (h < 12) return '上午好，专注工作吧';
    if (h < 14) return '中午好，别忘了休息';
    if (h < 18) return '下午好，继续加油';
    return '晚上好，今天辛苦了';
  }

  const active = () => S.entries.filter((e) => !e.deleted_at);
  const trashed = () => S.entries.filter((e) => !!e.deleted_at);

  function sortEntries(list, mode) {
    const arr = list.slice();
    if (mode === 'name_asc') {
      arr.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
    } else if (mode === 'created_desc') {
      arr.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    } else {
      arr.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    }
    return arr;
  }

  function matchQuery(e, q) {
    if (!q) return true;
    const s = q.toLowerCase();
    return (e.name || '').toLowerCase().includes(s) ||
      (e.account || '').toLowerCase().includes(s) ||
      (e.note || '').toLowerCase().includes(s);
  }

  function dateHint(text) {
    if (!text) return '';
    const d = new Date(String(text).replace(' ', 'T'));
    if (isNaN(d.getTime())) return text;
    const today = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const hm = p(d.getHours()) + ':' + p(d.getMinutes());
    if (d.toDateString() === today.toDateString()) return '今天 ' + hm;
    const yest = new Date(today.getTime() - 86400000);
    if (d.toDateString() === yest.toDateString()) return '昨天 ' + hm;
    if (d.getFullYear() === today.getFullYear()) return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + hm;
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function badgeChar(name) {
    const s = String(name || '').trim();
    if (!s) return '·';
    const ch = Array.from(s)[0];
    return /[a-zA-Z0-9]/.test(ch) ? ch.toUpperCase() : ch;
  }

  function pwText(e) {
    if (!e.password) return { text: '（未填写）', empty: true };
    if (!S.settings.hide_password || S.revealed.has(e.id)) return { text: e.password, empty: false };
    return { text: MASK, empty: false };
  }

  function cardHtml(e) {
    const pw = pwText(e);
    const shown = S.revealed.has(e.id);
    return '' +
      '<article class="pcard" data-id="' + e.id + '">' +
        '<div class="pcard-top">' +
          '<span class="pcard-badge">' + esc(badgeChar(e.name)) + '</span>' +
          '<h3 class="pcard-title">' + esc(e.name) + '</h3>' +
          '<button class="pcard-more" data-act="menu" data-id="' + e.id + '" aria-label="更多操作">⋯</button>' +
        '</div>' +
        '<div class="pcard-rows">' +
          '<div class="prow">' +
            '<span class="prow-label">账号</span>' +
            '<span class="prow-value' + (e.account ? '' : ' is-empty') + '">' +
              (e.account ? esc(e.account) : '未填写') + '</span>' +
            (e.account ? '<span class="prow-actions"><button class="icon-btn" data-act="copy-account" ' +
              'data-id="' + e.id + '" aria-label="复制账号">' + SVG.copy + '</button></span>' : '') +
          '</div>' +
          '<div class="prow">' +
            '<span class="prow-label">密码</span>' +
            '<span class="prow-value mono' + (pw.empty ? ' is-empty' : '') + '">' + esc(pw.text) + '</span>' +
            '<span class="prow-actions">' +
              '<button class="icon-btn" data-act="' + (shown ? 'hide-pw' : 'show-pw') + '" ' +
                'data-id="' + e.id + '" aria-label="' + (shown ? '隐藏密码' : '显示密码') + '">' +
                (shown ? SVG.eyeOff : SVG.eye) + '</button>' +
              '<button class="icon-btn" data-act="copy-pw" data-id="' + e.id + '" aria-label="复制密码">' +
                SVG.copy + '</button>' +
            '</span>' +
          '</div>' +
          (e.note ? '<div class="prow"><span class="prow-label">备注</span>' +
            '<span class="prow-value">' + esc(e.note) + '</span></div>' : '') +
        '</div>' +
        '<div class="pcard-foot"><span class="pdate">' + esc(dateHint(e.updated_at)) + '</span></div>' +
      '</article>';
  }

  function renderHome() {
    $('#heroDate').textContent = todayText();
    $('#heroSub').textContent = greeting();
    const list = active();
    const today = new Date().toDateString();
    const todayN = list.filter((e) => {
      const d = new Date(String(e.updated_at).replace(' ', 'T'));
      return !isNaN(d.getTime()) && d.toDateString() === today;
    }).length;
    $('#statTotal').textContent = list.length;
    $('#statToday').textContent = todayN;
    $('#syncState').textContent = S.sync.pcUrl && S.sync.lastSync ? '已连电脑' : '本机';

    const q = S.home.q.trim();
    const matched = sortEntries(list.filter((e) => matchQuery(e, q)), S.settings.sort);
    const show = q ? matched : matched.slice(0, 5);
    const listEl = $('#homeList'), emptyEl = $('#homeEmpty');
    $('#homeListTitle').textContent = q ? '搜索结果（' + matched.length + '）' : '最近更新';
    $('#homeMore').textContent = q ? '在密码中心查看 ›' : '全部 ›';
    if (!show.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      $('#homeEmptyText').textContent = q
        ? '没有找到包含「' + q + '」的密码'
        : '还没有密码，点上面「快速添加密码」开始';
    } else {
      emptyEl.hidden = true;
      listEl.innerHTML = show.map(cardHtml).join('');
    }
  }

  function renderVault() {
    const q = S.vault.q.trim();
    const matched = sortEntries(active().filter((e) => matchQuery(e, q)), S.vault.sort);
    $('#vaultMeta').textContent = q
      ? '「' + q + '」共 ' + matched.length + ' 条'
      : '共 ' + matched.length + ' 条密码';
    const listEl = $('#vaultList'), emptyEl = $('#vaultEmpty');
    if (!matched.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      $('#vaultEmptyText').textContent = q ? '没有匹配的密码' : '还没有密码，点右上角 ＋ 添加';
    } else {
      emptyEl.hidden = true;
      listEl.innerHTML = matched.map(cardHtml).join('');
    }
    $$('#sortSeg button').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.sort === S.vault.sort);
    });
  }

  async function renderSettings() {
    // 用 setText 而不是直接取元素：某个元素万一被改名/删掉，也不会让整个设置页崩掉
    const setText = (sel, text) => {
      const el = $(sel);
      if (el) el.textContent = text;
    };
    const hide = $('#setHidePassword');
    if (hide) hide.checked = !!S.settings.hide_password;
    setText('#aboutVersion', 'v' + S.version);
    setText('#trashMeta', trashed().length
      ? '有 ' + trashed().length + ' 条可恢复或彻底删除' : '删掉的密码还能找回来');
    $$('#segFont button').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.font === S.settings.font_scale);
    });
    $$('#segClip button').forEach((b) => {
      b.classList.toggle('is-active', Number(b.dataset.clip) === Number(S.settings.clip_clear));
    });
    $$('#segLock button').forEach((b) => {
      b.classList.toggle('is-active', Number(b.dataset.lock) === Number(S.settings.lock_minutes));
    });
    setText('#pcUrlText', S.sync.pcUrl || '未设置');
    setText('#pcState', S.sync.state || '未连接电脑');
    if (S.key) {
      let usageText = '';
      try {
        const u = await L.usage();
        usageText = u.quota
          ? ('占用 ' + (u.used / 1024).toFixed(1) + ' MB / 可用 ' + u.quota + ' MB' +
            (u.persisted ? ' · 已持久化' : ''))
          : '本机加密存储';
      } catch (e) {
        usageText = '本机加密存储';
      }
      setText('#storeUsage', S.saveState + ' · ' + usageText);
    }
  }

  /* ------------------------------------------------------------------ 弹层 */
  function openPane(title, html) {
    $('#paneTitle').textContent = title;
    $('#paneBody').innerHTML = html;
    $('#sheetMask').hidden = false;
    $('#paneSheet').hidden = false;
    return $('#paneBody');
  }

  function closePane() {
    $('#sheetMask').hidden = true;
    $('#paneSheet').hidden = true;
  }

  function openForm(entry) {
    S.sheetMode = entry ? 'edit' : 'add';
    S.editingId = entry ? entry.id : null;
    $('#formTitle').textContent = entry ? '编辑密码' : '快速添加密码';
    $('#fName').value = entry ? entry.name : '';
    $('#fAccount').value = entry ? entry.account : '';
    $('#fNote').value = entry ? (entry.note || '') : '';
    $('#fPassword').type = 'password';
    $('#fPassword').value = '';
    $('#fPassword').placeholder = entry ? '不修改请留空' : '输入或点右侧生成';
    $('#formDateHint').textContent = entry
      ? '最后编辑：' + (entry.updated_at || '') + '　保存后日期会自动更新'
      : '保存时自动记录日期';
    $('#sheetMask').hidden = false;
    $('#formSheet').hidden = false;
    setTimeout(() => { if (!entry) $('#fName').focus(); }, 200);
  }

  function closeForm() {
    $('#sheetMask').hidden = true;
    $('#formSheet').hidden = true;
    S.editingId = null;
  }

  async function saveForm() {
    const name = $('#fName').value.trim();
    const account = $('#fAccount').value.trim();
    const password = $('#fPassword').value;
    const note = $('#fNote').value.trim();
    if (!name) { toast('请填写名称'); $('#fName').focus(); return; }
    const btn = $('#formSave');
    btn.disabled = true;
    btn.textContent = '保存中…';
    const ts = nowText();
    const wasEdit = S.sheetMode === 'edit';
    try {
      if (wasEdit) {
        const cur = S.entries.find((x) => x.id === S.editingId);
        if (!cur) throw new Error('条目不存在');
        cur.name = name;
        cur.account = account;
        cur.note = note;
        if (password !== '') cur.password = password;
        cur.updated_at = ts;
      } else {
        S.entries.push({
          id: uid(), name, account, password, note,
          created_at: ts, updated_at: ts, deleted_at: null,
        });
      }
      await saveVault();
      closeForm();
      renderHome();
      renderVault();
      renderSettings();
      toast(wasEdit ? '已保存' : '已添加「' + name + '」');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '保存';
    }
  }

  const findEntry = (id) => S.entries.find((x) => x.id === id);

  function openDetail(id) {
    const e = findEntry(id);
    if (!e) return;
    const shown = S.revealed.has(id);
    openPane('密码详情', '' +
      '<div class="detail-hero">' +
        '<span class="pcard-badge">' + esc(badgeChar(e.name)) + '</span>' +
        '<div><h3>' + esc(e.name) + '</h3><p>最后编辑 ' + esc(e.updated_at || '') + '</p></div>' +
      '</div>' +
      '<div class="detail-field"><div class="detail-field-label">账号</div>' +
        '<div class="detail-field-val"><span>' + (e.account ? esc(e.account) : '未填写') + '</span>' +
        (e.account ? '<button class="icon-btn" data-act="copy-account" data-id="' + id + '">' + SVG.copy + '</button>' : '') +
        '</div></div>' +
      '<div class="detail-field"><div class="detail-field-label">密码</div>' +
        '<div class="detail-field-val"><span class="mono">' +
          (e.password ? (shown ? esc(e.password) : MASK) : '未填写') + '</span>' +
          (e.password ? '<button class="icon-btn" data-act="' + (shown ? 'hide-pw' : 'show-pw') +
            '" data-id="' + id + '">' + (shown ? SVG.eyeOff : SVG.eye) + '</button>' +
            '<button class="icon-btn" data-act="copy-pw" data-id="' + id + '">' + SVG.copy + '</button>' : '') +
        '</div></div>' +
      (e.note ? '<div class="detail-field"><div class="detail-field-label">备注</div>' +
        '<div class="detail-field-val"><span>' + esc(e.note) + '</span></div></div>' : '') +
      '<div class="pane-actions">' +
        '<button class="btn btn--ghost" data-act="edit" data-id="' + id + '">编辑</button>' +
        '<button class="btn btn--danger" data-act="delete" data-id="' + id + '">删除</button>' +
      '</div>' +
      '<p class="pane-hint">删除后进入「设置 → 最近删除」，随时可以找回。</p>');
  }

  function openMenu(id) {
    const e = findEntry(id);
    if (!e) return;
    openPane('「' + e.name + '」', '' +
      '<button class="pane-row" data-act="copy-account" data-id="' + id + '">' +
        '<span class="pane-row-main"><b>复制账号</b><i>' + esc(e.account || '未填写') + '</i></span>' +
        '<span class="icon-btn">' + SVG.copy + '</span></button>' +
      '<button class="pane-row" data-act="copy-pw" data-id="' + id + '">' +
        '<span class="pane-row-main"><b>复制密码</b><i>复制后按设置自动清空剪贴板</i></span>' +
        '<span class="icon-btn">' + SVG.copy + '</span></button>' +
      '<button class="pane-row" data-act="view" data-id="' + id + '">' +
        '<span class="pane-row-main"><b>查看详情</b><i>账号、密码、备注</i></span>' +
        '<span class="icon-btn">' + SVG.edit + '</span></button>' +
      '<button class="pane-row" data-act="edit" data-id="' + id + '">' +
        '<span class="pane-row-main"><b>编辑</b><i>修改后日期自动更新</i></span>' +
        '<span class="icon-btn">' + SVG.edit + '</span></button>' +
      '<button class="pane-row" data-act="delete" data-id="' + id + '">' +
        '<span class="pane-row-main"><b style="color:#F04438">删除</b><i>移到「最近删除」，可恢复</i></span>' +
        '<span class="icon-btn danger">' + SVG.trash + '</span></button>');
  }

  /* ------------------------------------------------------------------ 动作 */
  async function doAction(act, id) {
    const e = findEntry(id);
    switch (act) {
      case 'show-pw':
        S.revealed.add(id);
        repaint(id);
        break;
      case 'hide-pw':
        S.revealed.delete(id);
        repaint(id);
        break;
      case 'copy-account':
        if (e) await copyText(e.account || '', '账号');
        break;
      case 'copy-pw':
        if (!e || !e.password) { toast('这条没有填写密码'); return; }
        await copyText(e.password, '密码');
        break;
      case 'menu':
        openMenu(id);
        break;
      case 'view':
        closePane();
        setTimeout(() => openDetail(id), 120);
        break;
      case 'edit':
        closePane();
        setTimeout(() => openForm(e), 150);
        break;
      case 'delete': {
        if (!e) return;
        const ok = await dialog({
          title: '删除「' + e.name + '」？',
          text: '会移到「设置 → 最近删除」，数据不会立刻消失，可随时恢复。',
          okText: '删除', danger: true,
        });
        if (!ok) return;
        const ts = nowText();
        e.deleted_at = ts;
        e.updated_at = ts;
        try {
          await saveVault();
          S.revealed.delete(id);
          closePane();
          renderHome();
          renderVault();
          renderSettings();
          toast('已移到最近删除');
        } catch (err) { toast(err.message); }
        break;
      }
    }
  }

  function repaint(id) {
    renderHome();
    renderVault();
    if (!$('#paneSheet').hidden && ($('#paneTitle').textContent === '密码详情')) {
      openDetail(id);
    }
  }

  /* ------------------------------------------------------------------ 最近删除 */
  function openTrash() {
    const items = trashed().sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
    const body = items.length ? items.map((e) =>
      '<div class="pane-row">' +
        '<span class="pane-row-main"><b>' + esc(e.name) + '</b>' +
        '<i>' + esc(e.account || '无账号') + ' · 删除于 ' + esc(dateHint(e.deleted_at)) + '</i></span>' +
        '<button class="mini-btn" data-act="restore" data-id="' + e.id + '">恢复</button>' +
        '<button class="mini-btn" data-act="purge" data-id="' + e.id +
        '" style="color:#F04438;background:#FEF1F0">彻底</button>' +
      '</div>').join('')
      : '<p class="pane-empty">「最近删除」是空的</p>';
    openPane('最近删除', body +
      (items.length ? '<div class="pane-actions"><button class="btn btn--danger" data-act="empty-trash">清空最近删除</button></div>' : '') +
      '<p class="pane-hint danger">「彻底删除」会真正移除数据，无法恢复。</p>');
  }

  async function trashAction(act, el) {
    const id = el.dataset.id;
    if (act === 'restore') {
      const e = findEntry(id);
      if (!e) return;
      e.deleted_at = null;
      e.updated_at = nowText();
      try {
        await saveVault();
        closePane();
        renderHome(); renderVault(); renderSettings();
        toast('已恢复');
      } catch (err) { toast(err.message); }
      return;
    }
    if (act === 'purge') {
      const ok = await dialog({
        title: '彻底删除？', text: '这条密码将从本机永久移除，无法恢复。',
        okText: '彻底删除', danger: true,
      });
      if (!ok) return;
      S.entries = S.entries.filter((x) => x.id !== id);
      try {
        await saveVault();
        openTrash();
        renderHome(); renderVault(); renderSettings();
        toast('已彻底删除');
      } catch (err) { toast(err.message); }
      return;
    }
    if (act === 'empty-trash') {
      const ok = await dialog({
        title: '清空最近删除？', text: '所有已删除条目将被永久移除，无法恢复。',
        okText: '清空', danger: true,
      });
      if (!ok) return;
      S.entries = S.entries.filter((x) => !x.deleted_at);
      try {
        await saveVault();
        closePane();
        renderHome(); renderVault(); renderSettings();
        toast('已清空');
      } catch (err) { toast(err.message); }
    }
  }

  /* ------------------------------------------------------------------ 备份 */
  function plainExport() {
    return active().map((e) => ({
      name: e.name, account: e.account, password: e.password,
      note: e.note, created_at: e.created_at, updated_at: e.updated_at,
    }));
  }

  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function exportCsv() {
    const rows = [['名称', '账号', '密码', '备注', '创建时间', '最后编辑']];
    plainExport().forEach((e) => rows.push([e.name, e.account, e.password, e.note, e.created_at, e.updated_at]));
    const csv = rows.map((r) => r.map((c) => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    download('passwords-' + Date.now() + '.csv', '\ufeff' + csv, 'text/csv;charset=utf-8');
  }

  async function handleImportFile(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) { toast('文件不是合法的 JSON'); return; }
    const items = Array.isArray(data) ? data : (Array.isArray(data.passwords) ? data.passwords : null);
    if (!items) { toast('JSON 里没有 passwords 数组'); return; }
    const ok = await dialog({
      title: '导入 ' + items.length + ' 条',
      text: '名称和账号都相同的条目会自动跳过，其余追加到当前密码库。',
      okText: '开始导入',
    });
    if (!ok) return;
    const ts = nowText();
    let added = 0;
    let skipped = 0;
    items.forEach((raw) => {
      if (!raw || typeof raw !== 'object') { skipped++; return; }
      const name = String(raw.name || '').trim();
      if (!name) { skipped++; return; }
      const account = String(raw.account || '').trim();
      if (S.entries.some((x) => !x.deleted_at && x.name === name && x.account === account)) {
        skipped++;
        return;
      }
      S.entries.push({
        id: uid(), name, account,
        password: String(raw.password || ''),
        note: String(raw.note || ''),
        created_at: String(raw.created_at || ts),
        updated_at: String(raw.updated_at || ts),
        deleted_at: null,
      });
      added++;
    });
    try {
      await saveVault();
      renderHome(); renderVault(); renderSettings();
      toast('导入完成：新增 ' + added + ' 条，跳过 ' + skipped + ' 条');
    } catch (e) { toast(e.message); }
  }

  async function openSnapshots() {
    const list = await L.listBackups();
    if (!list.length) {
      openPane('本机快照', '<p class="pane-empty">还没有快照（每次保存会自动留一份，最多 6 份）</p>');
      return;
    }
    const body = list.map((b) =>
      '<div class="pane-row">' +
        '<span class="pane-row-main"><b>' + esc(b.at.replace('T', ' ').slice(0, 19)) + '</b>' +
        '<i>含 ' + b.entries + ' 条数据</i></span>' +
        '<button class="mini-btn" data-act="restore-snap" data-key="' + esc(b.key) + '">恢复</button>' +
      '</div>').join('');
    openPane('本机快照', body +
      '<p class="pane-hint">每次保存都会自动留一份加密快照（最多 6 份），用来防手滑或浏览器异常。</p>');
  }

  async function restoreSnapshot(key) {
    const ok = await dialog({
      title: '恢复这份快照？',
      text: '当前数据会被这份快照覆盖（会先自动留一份当前快照）。',
      okText: '恢复', danger: true,
    });
    if (!ok) return;
    try {
      const doc = await L.get(key);
      if (!doc) throw new Error('快照不存在');
      await L.putWithBackup('vault', doc);
      S.entries = await decryptVault(doc);
      closePane();
      renderHome(); renderVault(); renderSettings();
      toast('已恢复到该快照');
    } catch (e) { toast(e.message); }
  }

  function openPcSettings() {
    openPane('同步到电脑', '' +
      '<p class="pane-hint">把加密后的整份数据同步到电脑（电脑只存密文，解不开）。\n' +
      '手机和电脑要在同一 Wi-Fi；电脑上的「智慧工作综合系统」要开着。</p>' +
      '<div class="detail-field"><div class="detail-field-label">电脑地址</div>' +
      '<div class="detail-field-val" style="padding:6px 10px">' +
      '<input id="pcUrlInput" type="text" inputmode="url" placeholder="http://192.168.3.4:8771" value="' +
      esc(S.sync.pcUrl || '') + '" style="width:100%;border:0;background:none;font-size:13px"></div></div>' +
      '<div class="detail-field"><div class="detail-field-label">访问令（电脑端「设置 → 远程访问」里复制）</div>' +
      '<div class="detail-field-val" style="padding:6px 10px">' +
      '<input id="pcTokenInput" type="text" autocomplete="off" placeholder="10 位访问令" value="' +
      esc(S.sync.token || '') + '" style="width:100%;border:0;background:none;font-size:13px;' +
      'font-family:ui-monospace,Consolas,monospace"></div></div>' +
      '<div class="pane-actions">' +
      '<button class="btn btn--ghost" data-act="pc-test">测试连接</button>' +
      '<button class="btn btn--primary" data-act="pc-save">保存</button></div>' +
      '<p class="pane-hint warn">如果本页面是 https 打开的，浏览器不允许连 http 的电脑地址。' +
      '这种情况请填电脑的 https 隧道地址，或者直接在电脑上打开本页面。</p>');
  }

  async function savePcSettings() {
    const url = (($('#pcUrlInput') || {}).value || '').trim();
    const token = (($('#pcTokenInput') || {}).value || '').trim();
    saveSyncCfg({ pcUrl: url, token });
    closePane();
    toast(url ? '已保存电脑地址' : '已清空电脑地址');
  }

  function openChangePass() {
    openPane('修改主密码', '' +
      '<p class="pane-hint">修改后会用新主密码重新加密整份数据并保存；主密码不上传。</p>' +
      '<div class="detail-field"><div class="detail-field-label">当前主密码</div>' +
      '<div class="detail-field-val" style="padding:6px 10px">' +
      '<input id="cpOld" type="password" placeholder="当前主密码" style="width:100%;border:0;background:none;font-size:14px"></div></div>' +
      '<div class="detail-field"><div class="detail-field-label">新主密码（至少 8 位）</div>' +
      '<div class="detail-field-val" style="padding:6px 10px">' +
      '<input id="cpNew" type="password" placeholder="新主密码" style="width:100%;border:0;background:none;font-size:14px"></div></div>' +
      '<div class="detail-field"><div class="detail-field-label">再输一次</div>' +
      '<div class="detail-field-val" style="padding:6px 10px">' +
      '<input id="cpNew2" type="password" placeholder="重复新主密码" style="width:100%;border:0;background:none;font-size:14px"></div></div>' +
      '<div class="pane-actions"><button class="btn btn--primary" data-act="cp-save">确认修改</button></div>');
  }

  async function changePass() {
    const oldPass = ($('#cpOld') || {}).value || '';
    const p1 = ($('#cpNew') || {}).value || '';
    const p2 = ($('#cpNew2') || {}).value || '';
    if (p1.length < 8) { toast('新主密码至少 8 位'); return; }
    if (p1 !== p2) { toast('两次输入不一致'); return; }
    try {
      const testKey = await C.deriveKey(oldPass, S.salt);
      const meta = await L.get('meta');
      let ok = false;
      try {
        ok = (await C.decryptText(testKey, meta.verifier)) === C.VERIFY_TEXT;
      } catch (e) { ok = false; }
      if (!ok) { toast('当前主密码不对'); return; }
      const salt = C.randomB64(16);
      S.key = await C.deriveKey(p1, salt);
      S.salt = salt;
      await L.put('meta', {
        v: 1, salt, verifier: await C.encryptText(S.key, C.VERIFY_TEXT),
        created_at: (meta && meta.created_at) || new Date().toISOString(),
      });
      await saveVault();
      closePane();
      toast('主密码已修改');
      renderSettings();
    } catch (e) {
      toast(e.message);
    }
  }

  async function wipeAll() {
    const ok = await dialog({
      title: '清空本机数据？',
      text: '会删除手机上的密码库和所有快照，无法恢复。建议先「导出 JSON」备份。',
      okText: '确认清空', danger: true,
    });
    if (!ok) return;
    const sure = await dialog({
      title: '再确认一次',
      text: '真的要清空吗？清空后只能靠备份文件恢复。',
      okText: '清空', danger: true,
    });
    if (!sure) return;
    try {
      await L.wipe();
      S.key = null;
      S.entries = [];
      showGate('create');
      toast('已清空本机数据');
    } catch (e) { toast(e.message); }
  }

  /* ------------------------------------------------------------------ 事件 */
  let lastActivity = 0;
  function onActivity() {
    const t = Date.now();
    if (t - lastActivity > 5000) {
      lastActivity = t;
      if (S.key) armLockTimer();
    }
  }

  function bind() {
    $('#gpCreateBtn').addEventListener('click', doCreate);
    $('#gUnlockBtn').addEventListener('click', doUnlock);
    [['#gpNew2', doCreate], ['#gUnlockPass', doUnlock]].forEach(([sel, fn]) => {
      $(sel).addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(); });
    });

    $$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    let t1 = null;
    $('#homeSearch').addEventListener('input', (e) => {
      S.home.q = e.target.value;
      $('#homeSearchClear').hidden = !S.home.q;
      clearTimeout(t1);
      t1 = setTimeout(renderHome, 150);
    });
    $('#homeSearchClear').addEventListener('click', () => {
      $('#homeSearch').value = '';
      S.home.q = '';
      $('#homeSearchClear').hidden = true;
      renderHome();
    });
    $('#homeMore').addEventListener('click', () => switchTab('vault'));
    $('#btnQuickAdd').addEventListener('click', () => openForm(null));

    let t2 = null;
    $('#vaultSearch').addEventListener('input', (e) => {
      S.vault.q = e.target.value;
      $('#vaultSearchClear').hidden = !S.vault.q;
      clearTimeout(t2);
      t2 = setTimeout(renderVault, 150);
    });
    $('#vaultSearchClear').addEventListener('click', () => {
      $('#vaultSearch').value = '';
      S.vault.q = '';
      $('#vaultSearchClear').hidden = true;
      renderVault();
    });
    $('#btnAddFromVault').addEventListener('click', () => openForm(null));
    $$('#sortSeg button').forEach((b) => b.addEventListener('click', () => {
      S.vault.sort = b.dataset.sort;
      saveSettings({ sort: b.dataset.sort });
      renderVault();
    }));

    document.addEventListener('click', async (e) => {
      const el = e.target.closest('[data-act]');
      if (el) {
        const act = el.dataset.act;
        if (['show-pw', 'hide-pw', 'copy-account', 'copy-pw', 'menu', 'view', 'edit', 'delete'].includes(act)) {
          e.preventDefault(); e.stopPropagation();
          await doAction(act, el.dataset.id);
          return;
        }
        if (act === 'restore' || act === 'purge' || act === 'empty-trash') {
          e.preventDefault(); e.stopPropagation();
          await trashAction(act, el);
          return;
        }
        if (act === 'restore-snap') {
          e.preventDefault(); e.stopPropagation();
          await restoreSnapshot(el.dataset.key);
          return;
        }
        if (act === 'cp-save') {
          e.preventDefault(); e.stopPropagation();
          await changePass();
          return;
        }
        if (act === 'pc-test') {
          e.preventDefault(); e.stopPropagation();
          const url = (($('#pcUrlInput') || {}).value || '').trim();
          const token = (($('#pcTokenInput') || {}).value || '').trim();
          saveSyncCfg({ pcUrl: url, token });
          await testPc();
          return;
        }
        if (act === 'pc-save') {
          e.preventDefault(); e.stopPropagation();
          await savePcSettings();
          return;
        }
      }
      const card = e.target.closest('.pcard');
      if (card) {
        e.preventDefault();
        openDetail(card.dataset.id);
      }
    });

    $('#formCancel').addEventListener('click', closeForm);
    $('#formClose').addEventListener('click', closeForm);
    $('#formSave').addEventListener('click', saveForm);
    $('#fEye').addEventListener('click', () => {
      const f = $('#fPassword');
      f.type = f.type === 'password' ? 'text' : 'password';
    });
    $('#fGen').addEventListener('click', () => {
      const f = $('#fPassword');
      f.value = C.randomPassword(S.settings.gen_length || 16);
      f.type = 'text';
      toast('已生成随机密码');
    });
    $('#fPassword').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveForm(); }
    });
    $('#paneClose').addEventListener('click', closePane);
    $('#sheetMask').addEventListener('click', () => { closeForm(); closePane(); });

    $('#setHidePassword').addEventListener('change', (e) => {
      saveSettings({ hide_password: e.target.checked });
      renderHome(); renderVault();
    });
    $$('#segFont button').forEach((b) => b.addEventListener('click', () => {
      saveSettings({ font_scale: b.dataset.font });
      renderHome(); renderVault();
    }));
    $$('#segClip button').forEach((b) => b.addEventListener('click', () => {
      saveSettings({ clip_clear: Number(b.dataset.clip) });
    }));
    $$('#segLock button').forEach((b) => b.addEventListener('click', () => {
      saveSettings({ lock_minutes: Number(b.dataset.lock) });
      armLockTimer();
      toast(Number(b.dataset.lock) ? '自动锁定已设为 ' + b.dataset.lock + ' 分钟' : '已关闭自动锁定');
    }));

    $('#btnLock').addEventListener('click', () => lockVault('已锁定'));
    $('#btnChangePass').addEventListener('click', openChangePass);
    $('#btnSnapshots').addEventListener('click', openSnapshots);
    $('#btnPersist').addEventListener('click', async () => {
      const ok = await L.requestPersist();
      toast(ok ? '已申请持久存储，系统不会随便清理数据' : '浏览器暂不支持持久化，建议定期导出备份');
      renderSettings();
    });
    $('#btnWipe').addEventListener('click', wipeAll);
    $('#btnPcSettings').addEventListener('click', openPcSettings);
    $('#btnSyncPc').addEventListener('click', () => syncToPc(false));
    $('#btnPullPc').addEventListener('click', () => pullFromPc());

    $('#btnExportJson').addEventListener('click', async () => {
      const ok = await dialog({
        title: '导出 JSON？',
        text: '导出内容包含密码明文，请只保存在自己信任的位置（建议发到微信「文件传输助手」或存网盘私密目录）。',
        okText: '下载',
      });
      if (!ok) return;
      download('passwords-' + Date.now() + '.json', JSON.stringify({
        app: '智慧工作综合系统', exported_at: nowText(),
        count: plainExport().length, passwords: plainExport(),
      }, null, 2));
    });
    $('#btnExportCsv').addEventListener('click', async () => {
      const ok = await dialog({
        title: '导出 CSV？',
        text: 'CSV 可用 Excel/WPS 打开，同样含密码明文，请妥善保管。',
        okText: '下载',
      });
      if (ok) exportCsv();
    });
    $('#btnImport').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) await handleImportFile(f);
    });
    $('#btnTrash').addEventListener('click', openTrash);

    ['click', 'keydown', 'touchstart', 'scroll'].forEach((ev) =>
      document.addEventListener(ev, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && S.key) armLockTimer();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#dialogMask').hidden) return;
      closeForm(); closePane();
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* 离线不可用也不影响主功能 */ });
    }
  }

  /* ------------------------------------------------------------------ 启动 */
  async function boot() {
    loadSettings();
    applyFont();
    bind();
    let has = false;
    try {
      has = await L.hasVault();
    } catch (e) {
      toast('本地存储不可用（无痕模式？），请用普通窗口打开');
    }
    showGate(has ? 'unlock' : 'create');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
