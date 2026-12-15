/* ============================================================================
   智慧工作综合系统 · 手机版 2.0.0 · 主逻辑
   ---------------------------------------------------------------------------
   2.0.0 变化（对应需求 2.0.0 文档）：
     · 底部导航四项：首页 / 密码中心 / 工作中心 / 设置
     · 首页：标题单行、全内容模糊搜索并跳转、移除"今日更新/本机存放"、
             "最近更新"改为"经常浏览"（按浏览次数排序，全部→TOP10 热搜样式）
     · 工作中心：见 work.js
     · 安全：支持 Face ID（WebAuthn）便捷解锁
     · 机型基准改为 iPhone 16 Pro（402 × 874）
   数据安全：vault（密码）文档格式与 1.0.x 完全一致，升级不动老数据；
             新增 work / stats 两份独立加密文档。
   ========================================================================= */
(function () {
  'use strict';

  const C = window.VaultCrypto;
  const L = window.LocalStore;
  const APP_VERSION = '3.2.4';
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
    hide_password: true, font_scale: 'normal', sort: 'created_desc',
    clip_clear: 30, lock_minutes: 5, gen_length: 16,
  };

  const S = {
    version: APP_VERSION,
    settings: Object.assign({}, DEFAULT_SETTINGS),
    entries: [],
    key: null,
    salt: '',
    stats: { views: {}, searches: {}, history: [] },
    tab: 'home',
    vault: { q: '', sort: 'created_desc' },
    saveState: '本机已保存',
    sync: { pcUrl: '', token: '', lastSync: 0, state: '未连接电脑' },
    onPc: false,
    face: false,
    editingId: null,
    clipTimer: null,
    lockTimer: null,
    sheetMode: 'add',
    revealed: new Set(),
    searchMode: 'home',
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
    // 3.1.0：排序只有 最近添加 / 最近浏览 / 名称 三种，老版本存的 updated_desc 归到最近添加
    if (['created_desc', 'viewed_desc', 'name_asc'].indexOf(S.settings.sort) < 0) {
      S.settings.sort = 'created_desc';
    }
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

  /* ------------------------------------------------------------------ 提示 / 对话框 */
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
      const inputHtml = opt.input
        ? '<input id="dialogInput" type="' + (opt.input.type || 'text') + '" placeholder="' +
          esc(opt.input.placeholder || '') + '" value="' +
          esc(opt.input.value == null ? '' : opt.input.value) + '" style="width:100%;margin-top:12px;height:42px;' +
          'padding:0 12px;border-radius:12px;border:1px solid #E8EEF9;background:#F3F7FF;' +
          'font-size:14.5px">'
        : '';
      textEl.innerHTML = esc(opt.text || '').replace(/\n/g, '<br>') + inputHtml;
      // 3.0.0：支持一组输入框（改标签名之类，原名称 + 新名称）
      const fieldsEl = $('#dialogFields');
      if (fieldsEl) {
        const fields = Array.isArray(opt.fields) ? opt.fields : [];
        if (fields.length) {
          fieldsEl.hidden = false;
          fieldsEl.innerHTML = fields.map((f, i) =>
            '<label><span>' + esc(f.label || '') + '</span>' +
            '<input data-fk="' + esc(f.key || ('f' + i)) + '" type="' + (f.type || 'text') +
            '" value="' + esc(f.value == null ? '' : f.value) +
            '" placeholder="' + esc(f.placeholder || '') + '" maxlength="' + (f.maxlength || 40) + '"' +
            (f.readonly ? ' readonly' : '') + '></label>').join('');
        } else {
          fieldsEl.hidden = true;
          fieldsEl.innerHTML = '';
        }
      }
      okBtn.textContent = opt.okText || '确定';
      cancelBtn.textContent = opt.cancelText || '取消';
      okBtn.className = 'btn ' + (opt.danger ? 'btn--danger' : 'btn--primary');
      mask.hidden = false;
      const done = (v) => {
        mask.hidden = true;
        okBtn.onclick = null; cancelBtn.onclick = null; mask.onclick = null;
        resolve(v);
      };
      okBtn.onclick = () => {
        const fields = Array.isArray(opt.fields) ? opt.fields : [];
        if (fields.length) {
          const out = {};
          Array.from(fieldsEl.querySelectorAll('input')).forEach((box) => {
            out[box.dataset.fk] = box.value.trim();
          });
          const firstKey = fields[0].key || 'f0';
          if (!out[firstKey]) { toast('请填写' + (fields[0].label || '内容')); return; }
          done(out);
          return;
        }
        if (opt.input) {
          const box = $('#dialogInput');
          const v = box ? box.value.trim() : '';
          if (!v) { toast('请填写内容'); return; }
          done(v);
        } else done(true);
      };
      cancelBtn.onclick = () => done(false);
      mask.onclick = (e) => { if (e.target === mask) done(false); };
      if (Array.isArray(opt.fields) && opt.fields.length) {
        setTimeout(() => {
          const b = fieldsEl.querySelector('input');
          if (b) { b.focus(); b.select(); }
        }, 90);
      } else if (opt.input) setTimeout(() => { const b = $('#dialogInput'); if (b) b.focus(); }, 80);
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

  /* ------------------------------------------------------------------ 加密文档（work / stats 用） */
  async function loadEncDoc(name) {
    const raw = await L.get(name);
    if (!raw || !raw.enc) return null;
    try {
      return JSON.parse(await C.decryptText(S.key, raw.enc));
    } catch (e) {
      return null;
    }
  }

  async function saveEncDoc(name, obj) {
    const enc = await C.encryptText(S.key, JSON.stringify(obj));
    await L.putWithBackup(name, { v: 1, enc, updated_at: new Date().toISOString() });
  }

  /* ------------------------------------------------------------------ 密码条目（vault 文档，格式与 1.0.x 一致） */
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

  async function saveVault() {
    const rows = [];
    for (const e of S.entries) rows.push(await encryptEntry(e));
    await L.putWithBackup('vault', { v: 1, updated_at: new Date().toISOString(), entries: rows });
    S.saveState = '已保存 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return true;
  }

  async function loadVaultData() {
    const doc = await L.get('vault');
    const out = [];
    const rows = (doc && doc.entries) || [];
    for (const r of rows) {
      try { out.push(await decryptEntry(r)); } catch (e) { /* 解不开就跳过 */ }
    }
    S.entries = out;
  }

  async function loadStats() {
    const doc = await loadEncDoc('stats');
    S.stats = (doc && doc.views) ? doc : { views: {} };
    if (!S.stats.searches) S.stats.searches = {};
    if (!Array.isArray(S.stats.history)) S.stats.history = [];
  }

  async function saveStats() {
    await saveEncDoc('stats', S.stats);
  }

  async function bumpView(kind, id, title) {
    const key = kind + ':' + id;
    const cur = S.stats.views[key] || { n: 0, t: 0 };
    S.stats.views[key] = { n: cur.n + 1, t: Date.now(), kind, title: title || cur.title || '' };
    try { await saveStats(); } catch (e) { /* 忽略 */ }
    renderHome();
  }

  /* ------------------------------------------------------------------ 门槛页 */
  function showGate(mode) {
    $('#main').hidden = true;
    $('#gate').hidden = false;
    $('#gateCreate').hidden = mode !== 'create';
    $('#gateUnlock').hidden = mode !== 'unlock';
    if (mode === 'unlock') {
      setTimeout(() => $('#gUnlockPass').focus(), 160);
    } else {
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
      await loadAllData();
      enterMain();
      const wantFace = await dialog({
        title: '密码库已创建',
        text: '数据存在手机的加密库里；我更新应用不会动它。\n\n要不要开启「Face ID 登录」？之后刷脸就能进，不用每次输主密码。',
        okText: '开启 Face ID', cancelText: '以后再说',
      });
      if (wantFace) await enableFace(true);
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
    btn.textContent = '正在登录…';
    try {
      const meta = await L.get('meta');
      if (!meta || !meta.salt) throw new Error('本机找不到密码库（可能被清理了），可尝试导入备份文件');
      const key = await C.deriveKey(pass, meta.salt);
      let ok = false;
      try {
        ok = (await C.decryptText(key, meta.verifier)) === C.VERIFY_TEXT;
      } catch (e) { ok = false; }
      if (!ok) throw new Error('主密码不对');
      S.key = key;
      S.salt = meta.salt;
      $('#gUnlockPass').value = '';
      await loadAllData();
      enterMain();
      L.requestPersist();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '登录';
    }
  }

  async function loadAllData() {
    await loadVaultData();
    await loadStats();
    if (window.WorkCenter) await WorkCenter.init();
    if (window.TodoCenter) await TodoCenter.init();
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
    S.stats = { views: {} };
    S.revealed.clear();
    clearTimeout(S.lockTimer);
    $('#page-work-detail').hidden = true;
    $('#page-work-edit').hidden = true;
    $('#searchOverlay').hidden = true;
    showGate('unlock');
    refreshFaceButton();
    if (msg) toast(msg);
  }

  function armLockTimer() {
    clearTimeout(S.lockTimer);
    const mins = Number(S.settings.lock_minutes || 0);
    if (!mins) return;
    S.lockTimer = setTimeout(() => lockVault('已自动锁定，请重新解锁'), mins * 60000);
  }

  /* ------------------------------------------------------------------ Face ID（WebAuthn 便捷解锁） */
  function b64url(buf) {
    return C.b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromB64url(s) {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const pad = t + '==='.slice((t.length + 3) % 4);
    return C.unb64(pad);
  }

  function hostIsIp() {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(location.hostname);
  }

  async function faceAvailable() {
    try {
      if (!window.PublicKeyCredential || !navigator.credentials) return false;
      // Face ID/指纹这类认证器要求 https + 域名；用 IP（如 192.168.x.x）打开时系统不接受
      if (hostIsIp()) return false;
      if (PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
        return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      }
      return false;
    } catch (e) { return false; }
  }

  async function refreshFaceButton() {
    const bio = await L.get('bio');
    S.face = !!bio;
    const btn = $('#gFaceBtn');
    if (btn) btn.hidden = !bio;
    const sw = $('#setFace');
    if (sw) sw.checked = !!bio;
    const hint = $('#faceHint');
    if (hint) {
      hint.textContent = bio
        ? '已开启：登录页可直接刷脸；主密码仍是最强钥匙'
        : '开启后可直接刷脸进入，不用每次输主密码';
    }
  }

  async function enableFace(askPassword) {
    if (hostIsIp()) {
      toast('Face ID 需要域名 + https 打开（IP 地址和 http 系统不允许）。请用部署好的网址，例如 https://xxx.github.io/…');
      return false;
    }
    if (!(await faceAvailable())) {
      toast('这台设备/浏览器不支持 Face ID 登录');
      return false;
    }
    let pass = null;
    if (askPassword) {
      pass = await dialog({
        title: '开启 Face ID 登录',
        text: '请输入主密码确认。\nFace ID 只是本机的便捷门禁，主密码才是真正的钥匙。',
        okText: '确认',
        input: { placeholder: '主密码', type: 'password' },
      });
    } else {
      pass = await dialog({
        title: '开启 Face ID 登录',
        text: '请输入主密码确认。',
        okText: '确认',
        input: { placeholder: '主密码', type: 'password' },
      });
    }
    if (!pass) return false;
    const meta = await L.get('meta');
    let ok = false;
    try {
      const check = await C.deriveKey(pass, meta.salt);
      ok = (await C.decryptText(check, meta.verifier)) === C.VERIFY_TEXT;
    } catch (e) { ok = false; }
    if (!ok) { toast('主密码不对'); return false; }

    try {
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          rp: { name: '智慧工作综合系统' },
          user: {
            id: crypto.getRandomValues(new Uint8Array(16)),
            name: 'vault',
            displayName: '我的密码库',
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60000,
          attestation: 'none',
        },
      });
      if (!cred) throw new Error('没有拿到 Face ID 凭据');
      const devKeyB64 = C.randomKeyB64();
      const devKey = await C.importRawKey(devKeyB64);
      const wrapped = await C.encryptText(devKey, pass);
      await L.put('bio', {
        v: 1, credId: b64url(cred.rawId), devKey: devKeyB64, wrapped,
        created_at: nowText(),
      });
      await refreshFaceButton();
      toast('已开启 Face ID 登录');
      return true;
    } catch (e) {
      toast('没有完成 Face ID 授权：' + (e.message || '已取消'));
      await refreshFaceButton();
      return false;
    }
  }

  async function disableFace() {
    await L.del('bio');
    await refreshFaceButton();
    toast('已关闭 Face ID 登录');
  }

  async function unlockWithFace() {
    const bio = await L.get('bio');
    if (!bio) { toast('还没有开启 Face ID 登录'); return; }
    let assertion = null;
    try {
      assertion = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ id: fromB64url(bio.credId), type: 'public-key' }],
          userVerification: 'required',
          timeout: 60000,
        },
      });
    } catch (e) {
      toast('Face ID 没有通过（' + (e.message || '已取消') + '）');
      return;
    }
    if (!assertion) return;
    try {
      const devKey = await C.importRawKey(bio.devKey);
      const pass = await C.decryptText(devKey, bio.wrapped);
      const meta = await L.get('meta');
      const key = await C.deriveKey(pass, meta.salt);
      const ok = (await C.decryptText(key, meta.verifier)) === C.VERIFY_TEXT;
      if (!ok) throw new Error('凭据已失效');
      S.key = key;
      S.salt = meta.salt;
      await loadAllData();
      enterMain();
      toast('已通过 Face ID 登录');
    } catch (e) {
      toast('刷脸登录失败，请用主密码：' + e.message);
    }
  }

  /* ------------------------------------------------------------------ 页面切换 */
  function switchTab(tab) {
    S.tab = tab;
    $$('.page').forEach((p) => { p.hidden = p.dataset.page !== tab; });
    $$('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
    if (tab !== 'work') {
      $('#page-work-detail').hidden = true;
      $('#page-work-edit').hidden = true;
    }
    window.scrollTo({ top: 0 });
    if (tab === 'home') renderHome();
    if (tab === 'vault') renderVault();
    if (tab === 'work' && window.WorkCenter) WorkCenter.render();
    if (tab === 'todo' && window.TodoCenter) TodoCenter.render();
    if (tab === 'settings') renderSettings();
  }

  /* ------------------------------------------------------------------ 首页 */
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

  function freqList(limit) {
    const rows = Object.keys(S.stats.views).map((key) => {
      const v = S.stats.views[key] || {};
      const kind = v.kind || (key.indexOf('wk:') === 0 ? 'wk' : 'pw');
      const id = key.slice(key.indexOf(':') + 1);
      return { key, kind, id, title: v.title || '', n: v.n || 0, t: v.t || 0 };
    }).filter((row) => {
      // 3.0.0：已经删除的内容不再继续显示在浏览热榜
      if (row.kind === 'wk') {
        return !!(window.WorkCenter && WorkCenter.hasItem && WorkCenter.hasItem(row.id));
      }
      return S.entries.some((e) => e.id === row.id && !e.deleted_at);
    }).sort((a, b) => (b.n - a.n) || (b.t - a.t));
    return limit ? rows.slice(0, limit) : rows;
  }

  function freqRowHtml(row, idx) {
    const top = idx < 3 ? ' is-top' + (idx + 1) : '';
    const typeText = row.kind === 'wk' ? '工作' : '密码';
    const title = row.title || (row.kind === 'wk' ? '工作帖子' : '密码');
    return '' +
      '<button class="freq-row' + top + '" data-freq="' + esc(row.key) + '" type="button">' +
        '<span class="freq-rank">' + (idx + 1) + '</span>' +
        '<span class="freq-title">' + esc(title) + '</span>' +
        '<span class="freq-num">' + row.n + '</span>' +
        '<span class="freq-type' + (row.kind === 'wk' ? ' is-work' : '') + '">' + typeText + '</span>' +
      '</button>';
  }

  /* 首页「我的待办」：传达 / 自办 用图标区分，右边是期限 */
  const TODO_ICONS = {
    chuanda: '<svg viewBox="0 0 24 24"><path d="M4 9.6v4.8l11 4.2V5.4L4 9.6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 14.2v3.6a1.6 1.6 0 0 0 3.2 0v-2.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    ziban: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.6" r="3.3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.6 20c.5-3.4 2.9-5.2 6.4-5.2s5.9 1.8 6.4 5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  };

  function todoMiniHtml(r) {
    const ico = r.typeClass === 'is-ziban' ? TODO_ICONS.ziban : TODO_ICONS.chuanda;
    return '' +
      '<button class="mt-row" data-todo="' + esc(r.id) + '" type="button">' +
        '<span class="mt-ico ' + esc(r.typeClass) + '" aria-hidden="true">' + ico + '</span>' +
        '<span class="mt-title">' + esc(r.title) + '</span>' +
        '<span class="mt-due' + (r.dueUrgent ? ' is-urgent' : '') + '">' + esc(r.dueText) + '</span>' +
      '</button>';
  }

  function renderHomeTodo() {
    const listEl = $('#homeTodoList');
    const emptyEl = $('#homeTodoEmpty');
    if (!listEl) return;
    const rows = (window.TodoCenter && TodoCenter.pendingTop) ? TodoCenter.pendingTop(3) : [];
    if (!rows.length) {
      listEl.innerHTML = '';
      listEl.hidden = true;
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    listEl.hidden = false;
    if (emptyEl) emptyEl.hidden = true;
    listEl.innerHTML = rows.map(todoMiniHtml).join('');
  }

  function renderHome() {
    renderHomeTodo();
    const rows = freqList(5);
    const listEl = $('#homeFreqList');
    const emptyEl = $('#homeFreqEmpty');
    if (!rows.length) {
      listEl.innerHTML = '';
      listEl.hidden = true;
      emptyEl.hidden = false;
    } else {
      emptyEl.hidden = true;
      listEl.hidden = false;
      listEl.innerHTML = rows.map(freqRowHtml).join('');
    }
  }

  function openFreqAll() {
    const rows = freqList(10);
    const body = rows.length
      ? '<div class="freq-list">' + rows.map(freqRowHtml).join('') + '</div>' +
        '<p class="pane-hint">按浏览次数排序，最多显示 10 条；前三名做了高亮。</p>'
      : '<p class="pane-empty">还没有浏览记录</p>';
    $('#paneTitle').textContent = '浏览热榜 · 更多';
    $('#paneBody').innerHTML = body;
    $('#sheetMask').hidden = false;
    $('#paneSheet').hidden = false;
  }

  function openFreqTarget(key) {
    const kind = key.indexOf('wk:') === 0 ? 'wk' : 'pw';
    const id = key.slice(key.indexOf(':') + 1);
    $('#sheetMask').hidden = true;
    $('#paneSheet').hidden = true;
    if (kind === 'wk') {
      switchTab('work');
      if (window.WorkCenter) WorkCenter.focusItem(id);
    } else {
      const e = S.entries.find((x) => x.id === id && !x.deleted_at);
      if (!e) { toast('这条密码已不存在'); return; }
      switchTab('vault');
      openDetail(id);
    }
  }

  /* ------------------------------------------------------------------ 密码中心 */
  function sortEntries(list, mode) {
    const arr = list.slice();
    if (mode === 'name_asc') {
      arr.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
    } else if (mode === 'viewed_desc') {
      // 最近浏览：按这条密码最后一次被打开的时间排（没有浏览记录的排最后）
      const t = (e) => {
        const v = S.stats.views['pw:' + e.id];
        return v && v.t ? v.t : 0;
      };
      arr.sort((a, b) => (t(b) - t(a)) ||
        String(b.created_at).localeCompare(String(a.created_at)));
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

  function renderVault() {
    const q = (S.vault.q || '').trim();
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

  /* ------------------------------------------------------------------ 设置页 */
  async function renderSettings() {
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
    const installHint = document.querySelector('#btnInstallHelp i');
    if (installHint) {
      installHint.textContent = isStandalone()
        ? '当前已是主屏幕图标方式打开 ✅ 点我看细节'
        : '装好后像 App 一样打开、没网也能用（iPhone Safari）';
    }
    setText('#updateHint', updateInfo.hasNew
      ? '发现新版本 v' + (updateInfo.remote || '?') + '，点这里更新'
      : '点一下看看线上有没有新版本（当前 v' + S.version + '）');
    await refreshFaceButton();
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

  /* ------------------------------------------------------------------ 弹层基础 */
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

  /* ------------------------------------------------------------------ 密码表单 */
  function openForm(entry) {
    S.sheetMode = entry ? 'edit' : 'add';
    S.editingId = entry ? entry.id : null;
    $('#formTitle').textContent = entry ? '编辑密钥' : '登记密钥';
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
    bumpView('pw', id, e.name);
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
      case 'show-pw': S.revealed.add(id); repaint(id); break;
      case 'hide-pw': S.revealed.delete(id); repaint(id); break;
      case 'copy-account': if (e) await copyText(e.account || '', '账号'); break;
      case 'copy-pw':
        if (!e || !e.password) { toast('这条没有填写密码'); return; }
        await copyText(e.password, '密码');
        break;
      case 'menu': openMenu(id); break;
      case 'view': closePane(); setTimeout(() => openDetail(id), 120); break;
      case 'edit': closePane(); setTimeout(() => openForm(e), 150); break;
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
          renderHome(); renderVault(); renderSettings();
          toast('已移到最近删除');
        } catch (err) { toast(err.message); }
        break;
      }
      default: break;
    }
  }

  function repaint(id) {
    renderVault();
    if (!$('#paneSheet').hidden && ($('#paneTitle').textContent === '密码详情')) {
      openDetail(id);
    }
  }

  /* ------------------------------------------------------------------ 最近删除 / 备份 */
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

  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function exportPayload() {
    return {
      app: '慧农活',
      version: S.version,
      exported_at: nowText(),
      count: active().length,
      passwords: active().map((e) => ({
        name: e.name, account: e.account, password: e.password, note: e.note,
        created_at: e.created_at, updated_at: e.updated_at,
      })),
      work: window.WorkCenter ? WorkCenter.exportDoc() : { categories: [], items: [] },
      todo: window.TodoCenter ? TodoCenter.exportDoc() : { items: [] },
    };
  }

  function exportCsv() {
    const rows = [['名称', '账号', '密码', '备注', '创建时间', '最后编辑']];
    active().forEach((e) => rows.push([e.name, e.account, e.password, e.note, e.created_at, e.updated_at]));
    const csv = rows.map((r) => r.map((c) => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    download('passwords-' + Date.now() + '.csv', '\ufeff' + csv, 'text/csv;charset=utf-8');
  }

  async function handleImportFile(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) { toast('文件不是合法的 JSON'); return; }
    const items = Array.isArray(data) ? data : (Array.isArray(data.passwords) ? data.passwords : null);
    if (!items && !(data && (data.work || data.todo))) { toast('JSON 里没有可导入的数据'); return; }
    const ok = await dialog({
      title: '导入备份',
      text: '将导入 ' + (items ? items.length : 0) + ' 条密码' +
        (data && data.work && data.work.items ? '、' + data.work.items.length + ' 条帖子' : '') +
        (data && data.todo && data.todo.items ? '、' + data.todo.items.length + ' 条待办' : '') +
        '。\n名称与账号都相同的密码会自动跳过，帖子与待办按 id 去重。',
      okText: '开始导入',
    });
    if (!ok) return;
    const ts = nowText();
    let added = 0;
    let skipped = 0;
    (items || []).forEach((raw) => {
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
    let workAdded = 0;
    let todoAdded = 0;
    try {
      await saveVault();
      if (data && data.work && window.WorkCenter) {
        workAdded = await WorkCenter.importInto(data.work);
      }
      if (data && data.todo && window.TodoCenter) {
        todoAdded = await TodoCenter.importInto(data.todo);
      }
      renderHome(); renderVault(); renderSettings();
      if (window.WorkCenter) WorkCenter.render();
      if (window.TodoCenter) TodoCenter.render();
      toast('导入完成：密码 +' + added + '，帖子 +' + workAdded +
        (todoAdded ? '，待办 +' + todoAdded : '') +
        (skipped ? '，跳过 ' + skipped : ''));
    } catch (e) { toast(e.message); }
  }

  async function openSnapshots() {
    const list = await L.listBackups('vault');
    const workList = await L.listBackups('work');
    const rowHtml = (b, doc) =>
      '<div class="pane-row">' +
        '<span class="pane-row-main"><b>' + esc(b.at.replace('T', ' ').slice(0, 19)) + '</b>' +
        '<i>' + (doc === 'work' ? '工作中心' : '密码') + ' · ' + b.entries + ' 条</i></span>' +
        '<button class="mini-btn" data-act="restore-snap" data-key="' + esc(b.key) + '">恢复</button>' +
      '</div>';
    const body = (list.length ? '<p class="pane-title-sm">密码库快照</p>' + list.map((b) => rowHtml(b, 'vault')).join('') : '')
      + (workList.length ? '<p class="pane-title-sm" style="margin-top:12px">工作中心快照</p>' +
        workList.map((b) => rowHtml(b, 'work')).join('') : '');
    openPane('本机快照', (body || '<p class="pane-empty">还没有快照</p>') +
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
      if (String(key).indexOf('bak:work:') === 0) {
        await L.putWithBackup('work', doc);
        if (window.WorkCenter) await WorkCenter.reload();
      } else {
        await L.putWithBackup('vault', doc);
        await loadVaultData();
      }
      closePane();
      renderHome(); renderVault(); renderSettings();
      toast('已恢复到该快照');
    } catch (e) { toast(e.message); }
  }

  function openChangePass() {
    openPane('修改主密码', '' +
      '<p class="pane-hint">修改后会用新主密码重新加密整份数据（密码与工作资料）；主密码不上传。</p>' +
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
      const meta = await L.get('meta');
      const testKey = await C.deriveKey(oldPass, S.salt);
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
      await saveStats();
      if (window.WorkCenter) await WorkCenter.persistAll();
      if (S.face) await L.del('bio');       // 换钥匙后旧的刷脸凭据作废
      await refreshFaceButton();
      closePane();
      toast('主密码已修改' + (S.face ? '，Face ID 需重新开启' : ''));
      renderSettings();
    } catch (e) {
      toast(e.message);
    }
  }

  async function wipeAll() {
    const ok = await dialog({
      title: '清空本机数据？',
      text: '会删除手机上的密码库、工作中心与所有快照，无法恢复。建议先「导出 JSON」备份。',
      okText: '确认清空', danger: true,
    });
    if (!ok) return;
    const sure = await dialog({
      title: '再确认一次', text: '真的要清空吗？清空后只能靠备份文件恢复。',
      okText: '清空', danger: true,
    });
    if (!sure) return;
    try {
      await L.wipe();
      S.key = null;
      S.entries = [];
      S.stats = { views: {} };
      showGate('create');
      refreshFaceButton();
      toast('已清空本机数据');
    } catch (e) { toast(e.message); }
  }

  /* ------------------------------------------------------------------ 搜索浮层 */
  function openSearch(mode) {
    S.searchMode = mode === 'work' ? 'work' : 'home';
    $('#soInput').placeholder = S.searchMode === 'work'
      ? '在工作响应里搜索（标题 / 正文 / 标签）'
      : '搜索密码、工作帖子';
    $('#soInput').value = '';
    renderSearchSuggest();
    $('#searchOverlay').hidden = false;
    setTimeout(() => $('#soInput').focus(), 120);
  }

  function closeSearch() {
    $('#searchOverlay').hidden = true;
  }

  /* 3.0.0：历史搜索（最近 10 条，最新的在最前）+ 热门搜索（前 5，按次数） */
  function renderSearchSuggest() {
    const listEl = $('#soList');
    if (!listEl) return;
    const hist = (S.stats.history || []).slice(0, 10);
    const hot = Object.keys(S.stats.searches || {})
      .map((k) => ({ k, n: Number(S.stats.searches[k]) || 0 }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 5);
    const parts = [];
    if (hist.length) {
      parts.push('<div class="so-block">' +
        '<div class="so-block-head"><b>历史搜索</b>' +
        '<button class="so-clear" data-hist="clear" type="button">清空</button></div>' +
        '<div class="so-chips">' + hist.map((k) =>
          '<button class="so-chip" data-kw="' + esc(k) + '" type="button">' + esc(k) + '</button>').join('') +
        '</div></div>');
    }
    if (hot.length) {
      parts.push('<div class="so-block"><div class="so-block-head"><b>热门搜索</b></div>' +
        '<div class="so-hots">' + hot.map((h, i) =>
          '<button class="so-hot" data-kw="' + esc(h.k) + '" type="button">' +
            '<span class="so-hot-rank' + (i < 3 ? ' is-top' : '') + '">' + (i + 1) + '</span>' +
            '<span class="so-hot-t">' + esc(h.k) + '</span>' +
            '<span class="so-hot-n">' + h.n + '</span>' +
          '</button>').join('') + '</div></div>');
    }
    if (!parts.length) {
      parts.push('<p class="so-empty">输入关键词开始搜索（支持模糊）：密码 + 工作帖子</p>');
    }
    listEl.innerHTML = parts.join('');
  }

  async function recordSearch(kw) {
    const k = String(kw || '').trim();
    if (!k) return;
    if (!S.stats.searches) S.stats.searches = {};
    if (!Array.isArray(S.stats.history)) S.stats.history = [];
    S.stats.searches[k] = (Number(S.stats.searches[k]) || 0) + 1;
    S.stats.history = [k].concat(S.stats.history.filter((x) => x !== k)).slice(0, 10);
    try { await saveStats(); } catch (e) { /* 忽略 */ }
  }

  function fuzzyMatch(text, q) {
    const t = String(text || '').toLowerCase();
    const k = String(q || '').toLowerCase().trim();
    if (!k) return false;
    if (t.includes(k)) return true;
    let i = 0;
    for (const ch of t) {
      if (ch === k[i]) i++;
      if (i >= k.length) return true;
    }
    return false;
  }

  function highlight(text, q) {
    const t = String(text || '');
    const k = String(q || '').trim();
    if (!k) return esc(t);
    const idx = t.toLowerCase().indexOf(k.toLowerCase());
    if (idx < 0) return esc(t);
    return esc(t.slice(0, idx)) + '<mark>' + esc(t.slice(idx, idx + k.length)) + '</mark>' +
      esc(t.slice(idx + k.length));
  }

  let searchTimer = null;
  function runSearch(q) {
    const listEl = $('#soList');
    const key = String(q || '').trim();
    if (!key) {
      renderSearchSuggest();
      return;
    }
    const pwRows = S.searchMode === 'work' ? [] : active()
      .filter((e) => fuzzyMatch(e.name, key) || fuzzyMatch(e.account, key) || fuzzyMatch(e.note, key))
      .slice(0, 30);
    const workRows = window.WorkCenter ? WorkCenter.search(key).slice(0, 30) : [];
    if (!pwRows.length && !workRows.length) {
      listEl.innerHTML = '<p class="so-empty">没有找到包含「' + esc(key) + '」的内容</p>';
      return;
    }
    const parts = [];
    if (pwRows.length) {
      parts.push('<p class="so-group-title">密码（' + pwRows.length + '）</p>');
      parts.push(pwRows.map((e) =>
        '<button class="so-row" data-jump="pw:' + esc(e.id) + '" type="button">' +
          '<span class="so-badge">' + esc(badgeChar(e.name)) + '</span>' +
          '<span class="so-main"><span class="so-title">' + highlight(e.name, key) + '</span>' +
          '<span class="so-sub">' + (e.account ? highlight(e.account, key) : '密码条目') + '</span></span>' +
        '</button>').join(''));
    }
    if (workRows.length) {
      parts.push('<p class="so-group-title">工作帖子（' + workRows.length + '）</p>');
      parts.push(workRows.map((r) =>
        '<button class="so-row" data-jump="wk:' + esc(r.id) + '" type="button">' +
          '<span class="so-badge is-work">工</span>' +
          '<span class="so-main"><span class="so-title">' + highlight(r.title, key) + '</span>' +
          '<span class="so-sub">' + highlight(r.sub, key) + '</span></span>' +
        '</button>').join(''));
    }
    listEl.innerHTML = parts.join('');
  }

  /* ------------------------------------------------------------------ 同步到电脑 */
  /* 3.1.1：临时隧道地址每次重启电脑都会变。
     电脑端一拿到新地址就把它写到 sync.json（就在这个网页旁边），
     手机同步前先读一下，地址变了自动换，不用再手填。 */
  async function refreshPcUrl(force) {
    const cur = (S.sync.pcUrl || '').trim();
    const isTunnel = /trycloudflare\.com/i.test(cur) || /ngrok|loca\.lt/i.test(cur) || !cur;
    if (!isTunnel && !force) return false;
    try {
      const res = await fetch('sync.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      const url = String((data && data.url) || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(url)) return false;
      if (url === cur) return false;
      saveSyncCfg({ pcUrl: url });
      return true;
    } catch (e) {
      return false;
    }
  }

  function pcBase() {
    let u = (S.sync.pcUrl || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u.replace(/\/+$/, '');
  }

  function mixedContentBlocked() {
    return location.protocol === 'https:' && /^http:/i.test(S.sync.pcUrl || '');
  }

  /* 3.0.0 修复「连不上电脑（超时）」：
     · 老代码是 12 秒固定超时 —— 公网隧道实测只有 50KB/s 左右，帖子一带图片，
       一份备份就好几 MB，必然超时；而且电脑端原来 2MB 上限会直接 413 掐断上传。
     · 现在改成「无进展超时」：只要还在传就不算超时，连续 stallMs 没有任何进展才失败；
     · 过程里用 XHR 的上传/下载进度把百分比显示在设置页，让用户知道没卡死。 */
  function setSyncState(text) {
    S.sync.state = text;
    const el = $('#pcState');
    if (el) el.textContent = text;
  }

  /* 访问令不对时：弹输入框重填；返回 true 表示已经更新，可以重试 */
  async function askPcToken() {
    const v = await dialog({
      title: '访问令不对',
      text: '请重新填一次电脑上的访问令（10 位，在电脑端「设置 → 远程访问 → 访问令」里看）。\n也可以在电脑端「分享给手机」里复制「手机同步链接」，在手机上点开会自动填好地址和访问令。',
      okText: '保存并重试',
      input: { placeholder: '10 位访问令', value: S.sync.token || '' },
    });
    if (!v) return false;
    const tk = normToken(v);
    if (!tk) { toast('访问令不能为空'); return false; }
    saveSyncCfg({ token: tk });
    return true;
  }

  /* 「测试连接」：只问一句 hello，不上传任何数据，用来自查地址 / 访问令对不对 */
  async function testPcConn() {
    try {
      setSyncState('正在测试连接…');
      if (await refreshPcUrl()) toast('电脑地址已自动更新');
      const res = await pcRequest('GET', '/api/phone/hello', null, { stallMs: 25000 });
      setSyncState('连接正常：' + (res.app || '慧农活') + ' v' + (res.version || '?'));
      toast('连得上电脑 ✅ 版本 ' + (res.version || '?'));
    } catch (e) {
      if (e && e.code === 'BAD_TOKEN') {
        if (await askPcToken()) { testPcConn(); return; }
        setSyncState('访问令不对：请重新填访问令');
        return;
      }
      setSyncState('连接失败：' + e.message);
      toast(e.message);
    }
  }

  /* 3.1.2：访问令归一化 + 401 自愈
     · 有的输入法会带全角字符 / 空格 / 自动大写，访问令是 10 位小写字母数字，
       统一在这里去空格 + 转小写，避免"看着一样其实不一样"。
     · 电脑回 401（访问令不对）时给一个明确的错误码 BAD_TOKEN，
       上层会弹输入框让用户重填并自动重试一次。 */
  function normToken(raw) {
    return String(raw == null ? '' : raw)
      .replace(/[\s\u200b-\u200d\u3000]/g, '')
      .toLowerCase()
      .slice(0, 32);
  }

  function badTokenError(msg) {
    const e = new Error(msg || '访问令不对');
    e.code = 'BAD_TOKEN';
    return e;
  }

  function pcRequest(method, path, body, opt) {
    const o = opt || {};
    return new Promise((resolve, reject) => {
      const base = pcBase();
      if (!base) { reject(new Error('还没填电脑地址')); return; }
      if (mixedContentBlocked()) {
        reject(new Error('当前页面是 https，浏览器会拦下对 http 电脑地址的请求。请改用：①电脑的 https 隧道地址；②或用「导出 JSON → 传到电脑 → 电脑导入」'));
        return;
      }
      const xhr = new XMLHttpRequest();
      let lastTick = Date.now();
      let watched = true;
      let aborted = false;
      xhr.open(method, base + path, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      const tk = normToken(S.sync.token);
      if (tk) xhr.setRequestHeader('X-Phone-Token', tk);
      const tick = () => { lastTick = Date.now(); };
      xhr.upload.onprogress = (ev) => {
        tick();
        if (o.onProgress && ev.lengthComputable) o.onProgress(ev.loaded, ev.total, 'up');
      };
      xhr.onprogress = (ev) => {
        tick();
        if (o.onProgress) o.onProgress(ev.loaded, ev.lengthComputable ? ev.total : 0, 'down');
      };
      const watch = setInterval(() => {
        if (!watched) return;
        if (Date.now() - lastTick > (o.stallMs || 45000)) {
          watched = false;
          aborted = true;
          clearInterval(watch);
          try { xhr.abort(); } catch (e) { /* 忽略 */ }
          reject(new Error('连不上电脑（超时）：电脑可能没开、隧道地址过期，或网络太慢'));
        }
      }, 2000);
      xhr.onload = () => {
        watched = false;
        clearInterval(watch);
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { data = {}; }
        if (xhr.status >= 200 && xhr.status < 300) { resolve(data); return; }
        if (xhr.status === 401) {
          const msg = data.error || '访问令不对';
          if (/访问令/.test(msg)) { reject(badTokenError(msg)); return; }
          reject(new Error(msg));
          return;
        }
        reject(new Error(data.error || ('电脑返回 ' + xhr.status)));
      };
      xhr.onerror = () => {
        watched = false;
        clearInterval(watch);
        if (aborted) return;
        reject(new Error('连不上电脑：检查电脑地址 / 访问令是否正确，电脑上的应用要开着'));
      };
      xhr.ontimeout = () => { watched = false; clearInterval(watch); reject(new Error('连不上电脑（超时）')); };
      xhr.onabort = () => { watched = false; clearInterval(watch); };
      xhr.send(body ? JSON.stringify(body) : null);
    });
  }

  async function syncToPc(retried) {
    if (!S.key) { toast('请先登录'); return false; }
    try {
      setSyncState('准备中…');
      if (await refreshPcUrl()) toast('电脑地址已自动更新（隧道地址变了）');
      await saveVault();
      const vault = (await L.get('vault')) || { entries: [] };
      const meta = (await L.get('meta')) || {};
      const work = await L.get('work');
      const stats = await L.get('stats');
      const todo = await L.get('todo');
      const payload = {
        doc: vault,
        meta: { salt: meta.salt, verifier: meta.verifier },
        work: work || null,
        stats: stats || null,
        todo: todo || null,
      };
      const bytes = JSON.stringify(payload).length;
      const mb = bytes / 1048576;
      if (mb > 1.2) {
        const ok = await dialog({
          title: '这次要上传约 ' + mb.toFixed(1) + ' MB',
          text: '帖子的图片和文件都在里面。公网隧道比较慢（1 MB 大约 20 秒），请保持手机亮屏、留在本页，进度会显示在这里。\n\n要现在同步吗？',
          okText: '开始同步',
        });
        if (!ok) { setSyncState('未连接电脑'); return false; }
      }
      let lastPct = -1;
      await pcRequest('POST', '/api/phone/vault', payload, {
        stallMs: 60000,
        onProgress: (loaded, total) => {
          if (!total) {
            setSyncState('正在上传… ' + (loaded / 1048576).toFixed(1) + ' MB');
            return;
          }
          const pct = Math.min(99, Math.round((loaded / total) * 100));
          if (pct !== lastPct) {
            lastPct = pct;
            setSyncState('正在上传 ' + pct + '%（共 ' + mb.toFixed(1) + ' MB）');
          }
        },
      });
      saveSyncCfg({
        lastSync: Date.now(),
        state: '已同步到电脑 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
      });
      renderSettings();
      toast('已同步到电脑：密码 ' + active().length + ' 条' +
        (window.WorkCenter ? '、帖子 ' + WorkCenter.total() + ' 条' : '') +
        (window.TodoCenter ? '、待办 ' + TodoCenter.total() + ' 条' : ''));
      return true;
    } catch (e) {
      if (e && e.code === 'BAD_TOKEN' && !retried) {
        if (await askPcToken()) return syncToPc(true);
        saveSyncCfg({ state: '访问令不对：请在电脑端复制访问令' });
        return false;
      }
      saveSyncCfg({ state: '同步失败：' + e.message });
      toast(e.message);
      return false;
    }
  }

  async function pullFromPc(retried) {
    if (!S.key) { toast('请先登录'); return false; }
    try {
      setSyncState('正在读取电脑上的备份…');
      if (await refreshPcUrl()) toast('电脑地址已自动更新（隧道地址变了）');
      const res = await pcRequest('GET', '/api/phone/vault', null, {
        stallMs: 60000,
        onProgress: (loaded, total) => {
          if (total) {
            setSyncState('正在下载 ' + Math.min(99, Math.round((loaded / total) * 100)) + '%');
          } else {
            setSyncState('正在下载… ' + (loaded / 1048576).toFixed(1) + ' MB');
          }
        },
      });
      if (!res || !res.doc) { setSyncState('电脑上还没有备份'); toast('电脑上还没有备份'); return false; }
      if (res.meta && res.meta.salt && S.salt && res.meta.salt !== S.salt) {
        setSyncState('备份属于另一套主密码');
        toast('电脑上这份备份属于另一套主密码 → 请在「新建密码库」页用「从电脑备份恢复」');
        return false;
      }
      const ok = await dialog({
        title: '从电脑合并回来？',
        text: '把电脑上那份合并进手机（同一条以更新时间较新的为准），不会丢数据。',
        okText: '开始合并',
      });
      if (!ok) { setSyncState('未连接电脑'); return false; }
      setSyncState('正在合并…');
      const rows = (res.doc.entries || []);
      const map = new Map(S.entries.map((e) => [e.id, e]));
      for (const r of rows) {
        try {
          const dec = await decryptEntry(r);
          const old = map.get(dec.id);
          if (!old || String(dec.updated_at) > String(old.updated_at)) map.set(dec.id, dec);
        } catch (e) { /* 解不开（别人密码库的）跳过 */ }
      }
      S.entries = Array.from(map.values());
      await saveVault();
      // 工作帖子 / 待办只用本机那份：整份覆盖会把手机上更新的内容冲掉
      await loadAllData();
      saveSyncCfg({ lastSync: Date.now(), state: '已从电脑合并' });
      renderHome(); renderVault(); renderSettings();
      toast('已从电脑合并：密码 ' + active().length + ' 条');
      return true;
    } catch (e) {
      if (e && e.code === 'BAD_TOKEN' && !retried) {
        if (await askPcToken()) return pullFromPc(true);
        saveSyncCfg({ state: '访问令不对：请在电脑端复制访问令' });
        return false;
      }
      saveSyncCfg({ state: '合并失败：' + e.message });
      toast(e.message);
      return false;
    }
  }

  /* 换手机 / 清了浏览器：在「新建密码库」页用电脑上的备份整份恢复 */
  async function restoreFromPc(retried) {
    try { await refreshPcUrl(true); } catch (e) { /* 忽略 */ }
    let url = (S.sync.pcUrl || '').trim();
    if (!url) {
      url = await dialog({
        title: '从电脑备份恢复',
        text: '先填电脑地址。\n同一 Wi-Fi 下可填局域网地址；如果你是用 https 网址打开本页的，必须填电脑的 https 隧道地址。',
        okText: '下一步',
        input: { placeholder: 'http://192.168.3.4:8771 或 https://xxx.trycloudflare.com' },
      });
      if (!url) return;
    }
    let token = (S.sync.token || '').trim();
    if (!token) {
      token = await dialog({
        title: '访问令',
        text: '在电脑端「设置 → 远程访问 → 访问令」里复制（10 位）。',
        okText: '下一步',
        input: { placeholder: '10 位访问令' },
      });
      if (!token) return;
    }
    saveSyncCfg({ pcUrl: url, token: normToken(token) });
    try {
      S.sync.state = '正在连接电脑…';
      renderSettings();
      const res = await pcRequest('GET', '/api/phone/vault');
      if (!res || !res.doc || !(res.doc.entries || []).length) {
        toast('电脑上还没有备份，先在手机上点一次「立即同步到电脑」');
        return;
      }
      if (!res.meta || !res.meta.salt) {
        toast('这份备份是旧版格式（没有主密码盐），请在原来那台设备「导出 JSON」再导入');
        return;
      }
      const pass = await dialog({
        title: '输入主密码',
        text: '要输原来那台手机设置的主密码（当初同步到电脑时用的那个）。',
        okText: '解锁并恢复',
        input: { placeholder: '主密码', type: 'password' },
      });
      if (!pass) return;
      const key = await C.deriveKey(pass, res.meta.salt);
      let okPass = false;
      try {
        okPass = (await C.decryptText(key, res.meta.verifier)) === C.VERIFY_TEXT;
      } catch (e) { okPass = false; }
      if (!okPass) { toast('主密码不对'); return; }
      S.key = key;
      S.salt = res.meta.salt;
      await L.put('meta', {
        v: 1, salt: res.meta.salt, verifier: res.meta.verifier, created_at: nowText(),
      });
      await L.putWithBackup('vault', res.doc);
      if (res.work) await L.putWithBackup('work', res.work);
      if (res.todo) await L.putWithBackup('todo', res.todo);
      if (res.stats) await L.put('stats', res.stats);
      await loadAllData();
      await L.requestPersist();
      enterMain();
      saveSyncCfg({ lastSync: Date.now(), state: '已从电脑备份恢复' });
      toast('已从电脑恢复：密码 ' + active().length + ' 条' +
        (window.WorkCenter ? '、工作资料 ' + WorkCenter.total() + ' 条' : ''));
    } catch (e) {
      if (e && e.code === 'BAD_TOKEN' && !retried) {
        if (await askPcToken()) return restoreFromPc(true);
        S.sync.state = '访问令不对：请在电脑端复制访问令';
        renderSettings();
        return;
      }
      S.sync.state = '恢复失败：' + e.message;
      renderSettings();
      toast(e.message);
    }
  }

  /* ------------------------------------------------------------------ 检查更新 */
  const BUILD_KEY = 'dsw_build_seen';
  let updateInfo = { remote: '', built: '', hasNew: false };

  async function fetchRemoteBuild() {
    try {
      const res = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.built) return null;
      return data;
    } catch (e) { return null; }
  }

  function cmpVer(a, b) {
    const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  function evalUpdate(remote) {
    const seen = localStorage.getItem(BUILD_KEY) || '';
    const versionNewer = cmpVer(remote.version, APP_VERSION) > 0;
    const builtChanged = !!seen && seen !== remote.built;
    return { versionNewer, builtChanged, hasNew: versionNewer || builtChanged };
  }

  /* 启动时悄悄看一眼线上版本：发现更新就在设置里标记 + 提示一次 */
  async function initUpdateWatch() {
    const remote = await fetchRemoteBuild();
    if (!remote) return;
    const seen = localStorage.getItem(BUILD_KEY) || '';
    const ev = evalUpdate(remote);
    if (!seen) localStorage.setItem(BUILD_KEY, remote.built);   // 建立基线
    updateInfo = { remote: remote.version || '', built: remote.built, hasNew: ev.hasNew };
    renderSettings();
    if (ev.hasNew) {
      toast('发现新版本 v' + (remote.version || '?') + '，去「设置 → 关于 → 检查更新」升级');
    }
  }

  async function checkUpdate(silent) {
    const remote = await fetchRemoteBuild();
    if (!remote) {
      if (!silent) toast('检查失败：连不上网络，稍后再试');
      return { ok: false };
    }
    const ev = evalUpdate(remote);
    updateInfo = { remote: remote.version || '', built: remote.built, hasNew: ev.hasNew };
    renderSettings();
    if (!silent) {
      if (ev.hasNew) {
        const yes = await dialog({
          title: '发现新版本',
          text: '当前版本 v' + S.version + '，线上版本 v' + (remote.version || '?') +
            '。\n更新只换网页文件，你的密码与工作资料不受影响。\n现在更新吗？',
          okText: '立即更新',
        });
        if (yes) await applyUpdate(remote);
      } else {
        toast('已是最新版本 v' + S.version);
      }
    }
    return { ok: true, hasNew: ev.hasNew };
  }

  async function applyUpdate(remote) {
    try {
      // 先记下新版本号，避免刷新后又提示一次
      localStorage.setItem(BUILD_KEY, remote.built);
      // 清掉旧的离线缓存，让新的网页文件进来
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) await r.update().catch(() => {});
      }
      toast('正在更新…');
      // 带上时间戳重新进入，绕开 App 切换器里的旧页面缓存
      setTimeout(() => {
        location.replace(location.pathname + '?u=' + Date.now());
      }, 400);
    } catch (e) {
      toast('更新失败：' + e.message);
    }
  }

  /* ------------------------------------------------------------------ 帮助 */
  /* 是否已经从主屏幕图标打开（standalone） */
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function openInstallHelp() {
    const standalone = isStandalone();
    openPane('添加到主屏幕（iPhone 16 Pro）', '' +
      (standalone
        ? '<p class="pane-hint" style="background:#EAF7EF;color:#146C43">你现在就是「主屏幕图标」方式打开的 ✅ 不用再添加。</p>'
        : '<p class="pane-hint">现在是浏览器里的网页版。装到主屏幕后像 App 一样全屏打开，' +
          '而且系统不会在长期不打开时清理掉你的数据（更稳）。</p>') +
      '<div class="pane-row"><span class="pane-row-main"><b>1. 一定要用 Safari 打开本页</b>' +
        '<i>微信/QQ 内置浏览器不支持添加到主屏幕；如果是微信里点开的，先点右上角「…」→ 在 Safari 中打开</i></span></div>' +
      '<div class="pane-row"><span class="pane-row-main"><b>2. 点「分享」按钮</b>' +
        '<i>图标是方框里一个向上的箭头。iOS 26 的 Safari 里它在地址栏下方/底部工具栏中间；' +
        '如果没看到，点地址栏右侧的「⋯」（更多）→ 里面也有「分享」</i></span></div>' +
      '<div class="pane-row"><span class="pane-row-main"><b>3. 在分享面板里往下滑，找到「添加到主屏幕」</b>' +
        '<i>找不到就滑到最底部点「编辑操作」把「添加到主屏幕」加到常用里</i></span></div>' +
      '<div class="pane-row"><span class="pane-row-main"><b>4. 名字改成「智慧工作」→ 右上角「添加」</b>' +
        '<i>图标会出现在主屏幕，以后点它打开</i></span></div>' +
      '<div class="pane-row"><span class="pane-row-main"><b>5. 从主屏幕图标打开后，去「设置 → 安全 → Face ID 登录」开启刷脸</b>' +
        '<i>主屏幕图标里打开时刷脸最稳，也不需要地址栏</i></span></div>' +
      '<p class="pane-hint warn">关于数据：多数 iOS 版本里，主屏幕图标和 Safari 共用同一份数据，打开就能看到你已有的密码。' +
      '如果打开后是空的（系统把它当成独立存储），按这个顺序搬过来：' +
      '① 先在 Safari 里「设置 → 同步到电脑」或「导出 JSON」；' +
      '② 主屏幕图标里用「从电脑备份恢复」或「导入数据」。搬完之后就一直用主屏幕图标即可。</p>');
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
    /* 门槛页 */
    $('#gpCreateBtn').addEventListener('click', doCreate);
    $('#gpRestoreBtn').addEventListener('click', restoreFromPc);
    $('#gUnlockBtn').addEventListener('click', doUnlock);
    $('#gFaceBtn').addEventListener('click', unlockWithFace);
    [['#gpNew2', doCreate], ['#gUnlockPass', doUnlock]].forEach(([sel, fn]) => {
      $(sel).addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(); });
    });

    /* 导航 */
    $$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    /* 首页 */
    $('#homeSearch').addEventListener('focus', () => {
      $('#homeSearch').blur();
      openSearch('home');
    });
    $('#homeSearch').addEventListener('click', () => openSearch('home'));
    $('#homeFreqMore').addEventListener('click', openFreqAll);
    $('#homeFreqList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-freq]');
      if (row) openFreqTarget(row.dataset.freq);
    });

    /* 首页三个常用功能：记密钥 / 发帖子 / 录待办 */
    $('#btnNewKey').addEventListener('click', () => openForm(null));
    $('#btnNewPost').addEventListener('click', () => {
      if (!window.WorkCenter || !WorkCenter.newPost) { toast('工作响应还没准备好'); return; }
      switchTab('work');
      WorkCenter.newPost();
    });
    $('#btnNewTodo').addEventListener('click', () => {
      if (!window.TodoCenter) { toast('待办事项还没准备好'); return; }
      switchTab('todo');
      TodoCenter.openAdd();
    });

    /* 首页我的待办 */
    const todoMore = $('#homeTodoMore');
    if (todoMore) {
      todoMore.addEventListener('click', () => {
        if (window.TodoCenter) TodoCenter.openPendingAll();
      });
    }
    const todoList = $('#homeTodoList');
    if (todoList) {
      todoList.addEventListener('click', (e) => {
        const row = e.target.closest('[data-todo]');
        if (!row || !window.TodoCenter) return;
        TodoCenter.openDetail(row.dataset.todo);
      });
    }

    /* 密钥库 */
    // 3.1.0：搜索统一成一个（和首页搜索完全一样），密钥库里只是右上角一个图标
    $('#btnVaultSearch').addEventListener('click', () => openSearch('home'));
    $('#btnAddFromVault').addEventListener('click', () => openForm(null));
    $$('#sortSeg button').forEach((b) => b.addEventListener('click', () => {
      S.vault.sort = b.dataset.sort;
      saveSettings({ sort: b.dataset.sort });
      renderVault();
    }));

    /* 全局委托：卡片与弹层动作 */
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
      }
      const card = e.target.closest('.pcard');
      if (card) {
        e.preventDefault();
        openDetail(card.dataset.id);
      }
    });

    /* 搜索浮层 */
    $('#soCancel').addEventListener('click', closeSearch);
    $('#soInput').addEventListener('input', (e) => {
      const q = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(q), 140);
    });
    $('#soInput').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const q = ($('#soInput').value || '').trim();
      if (q) { runSearch(q); recordSearch(q); }
    });
    $('#soList').addEventListener('click', (e) => {
      const clear = e.target.closest('[data-hist="clear"]');
      if (clear) {
        S.stats.history = [];
        saveStats().catch(() => {});
        renderSearchSuggest();
        return;
      }
      const kwBtn = e.target.closest('[data-kw]');
      if (kwBtn) {
        const kw = kwBtn.dataset.kw || '';
        $('#soInput').value = kw;
        runSearch(kw);
        recordSearch(kw);
        return;
      }
      const row = e.target.closest('[data-jump]');
      if (!row) return;
      const jump = row.dataset.jump;
      const kind = jump.slice(0, 2);
      const id = jump.slice(3);
      const q = ($('#soInput').value || '').trim();
      if (q) recordSearch(q);
      closeSearch();
      if (kind === 'wk') {
        switchTab('work');
        if (window.WorkCenter) WorkCenter.focusItem(id);
      } else {
        switchTab('vault');
        openDetail(id);
      }
    });

    /* 密码表单 */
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

    /* 设置项 */
    $('#setHidePassword').addEventListener('change', (e) => {
      saveSettings({ hide_password: e.target.checked });
      renderVault();
    });
    $$('#segFont button').forEach((b) => b.addEventListener('click', () => {
      saveSettings({ font_scale: b.dataset.font });
      renderVault();
      if (window.WorkCenter) WorkCenter.render();
    }));
    $$('#segClip button').forEach((b) => b.addEventListener('click', () => {
      saveSettings({ clip_clear: Number(b.dataset.clip) });
    }));
    $$('#segLock button').forEach((b) => b.addEventListener('click', () => {
      saveSettings({ lock_minutes: Number(b.dataset.lock) });
      armLockTimer();
      toast(Number(b.dataset.lock) ? '自动锁定已设为 ' + b.dataset.lock + ' 分钟' : '已关闭自动锁定');
    }));
    $('#setFace').addEventListener('change', async (e) => {
      if (e.target.checked) {
        const ok = await enableFace(false);
        if (!ok) { e.target.checked = false; await refreshFaceButton(); }
      } else {
        await disableFace();
      }
    });
    $('#btnLock').addEventListener('click', () => lockVault('已锁定'));
    $('#btnChangePass').addEventListener('click', openChangePass);
    $('#btnSnapshots').addEventListener('click', openSnapshots);
    $('#btnInstallHelp').addEventListener('click', openInstallHelp);
    window.__hasUpdateBtn = true;   // 告诉 index.html：新版脚本已加载，兜底重载不用触发
    $('#btnCheckUpdate').addEventListener('click', () => checkUpdate(false));
    $('#btnClassic').addEventListener('click', () => { location.href = '/classic/'; });
    $('#btnPersist').addEventListener('click', async () => {
      const ok = await L.requestPersist();
      toast(ok ? '已申请持久存储，系统不会随便清理数据' : '浏览器暂不支持持久化，建议定期导出备份');
      renderSettings();
    });
    $('#btnWipe').addEventListener('click', wipeAll);
    $('#btnSyncPc').addEventListener('click', syncToPc);
    $('#btnPullPc').addEventListener('click', pullFromPc);
    const testPc = $('#btnTestPc');
    if (testPc) testPc.addEventListener('click', testPcConn);
    $('#btnPcSettings').addEventListener('click', () => {
      openPane('同步到电脑', '' +
        '<p class="pane-hint">把加密后的密码数据同步到电脑（电脑只存密文）。\n手机和电脑要在同一 Wi-Fi；电脑上的「智慧工作综合系统」要开着。</p>' +
        '<div class="detail-field"><div class="detail-field-label">电脑地址</div>' +
        '<div class="detail-field-val" style="padding:6px 10px">' +
        '<input id="pcUrlInput" type="text" inputmode="url" placeholder="http://192.168.3.4:8771" value="' +
        esc(S.sync.pcUrl || '') + '" style="width:100%;border:0;background:none;font-size:13px"></div></div>' +
        '<div class="detail-field"><div class="detail-field-label">访问令（电脑端「设置 → 远程访问」里复制）</div>' +
        '<div class="detail-field-val" style="padding:6px 10px">' +
        '<input id="pcTokenInput" type="text" autocomplete="off" placeholder="10 位访问令" value="' +
        esc(S.sync.token || '') + '" style="width:100%;border:0;background:none;font-size:13px;' +
        'font-family:ui-monospace,Consolas,monospace"></div></div>' +
        '<div class="pane-actions"><button class="btn btn--primary" data-act="pc-save">保存</button></div>');
    });
    $('#paneBody').addEventListener('click', (e) => {
      const freq = e.target.closest('[data-freq]');
      if (freq) { openFreqTarget(freq.dataset.freq); return; }
      const btn = e.target.closest('[data-act="pc-save"]');
      if (!btn) return;
      const url = (($('#pcUrlInput') || {}).value || '').trim();
      const token = normToken((($('#pcTokenInput') || {}).value || ''));
      saveSyncCfg({ pcUrl: url, token });
      closePane();
      toast(url ? (token ? '已保存电脑地址与访问令' : '已保存电脑地址（访问令是空的，会连不上）') : '已清空电脑地址');
    });

    /* 数据导出/导入 */
    $('#btnExportJson').addEventListener('click', async () => {
      const ok = await dialog({
        title: '导出备份？',
        text: '导出内容包含密码与工作资料明文，请保存在自己信任的位置（建议微信「文件传输助手」）。',
        okText: '下载',
      });
      if (!ok) return;
      download('zhihuigongzuo-' + Date.now() + '.json', JSON.stringify(exportPayload(), null, 2));
    });
    $('#btnExportCsv').addEventListener('click', async () => {
      const ok = await dialog({
        title: '导出 CSV？',
        text: 'CSV 只含密码条目，可用 Excel/WPS 打开，注意含明文。',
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

    /* 活动 / 可见性 / 快捷键 */
    ['click', 'keydown', 'touchstart', 'scroll'].forEach((ev) =>
      document.addEventListener(ev, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && S.key) armLockTimer();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('#dialogMask').hidden) return;
      if (!$('#searchOverlay').hidden) { closeSearch(); return; }
      if (!$('#lightbox').hidden) { $('#lightbox').hidden = true; return; }
      if (!$('#page-work-edit').hidden) return;
      if (!$('#page-work-detail').hidden) { $('#page-work-detail').hidden = true; return; }
      closeForm(); closePane();
    });

    if ('serviceWorker' in navigator) {
      // 新的 Service Worker 接管后，自动把旧页面刷一次（首次安装不刷）
      let hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) { hadController = true; return; }
        if (sessionStorage.getItem('dsw_reloaded')) return;
        sessionStorage.setItem('dsw_reloaded', '1');
        location.replace(location.pathname + '?u=' + Date.now());
      });
      navigator.serviceWorker.register('sw.js').catch(() => { /* 离线不可用也不影响主功能 */ });
    }
  }

  /* ------------------------------------------------------------------ 供 work.js 使用 */
  window.AppBridge = {
    enc: (t) => C.encryptText(S.key, t),
    dec: (b) => C.decryptText(S.key, b),
    loadDoc: loadEncDoc,
    saveDoc: saveEncDoc,
    nowText, uid, esc, toast, dialog,
    bumpView,
    openSearch,
    getEntries: () => active(),
    openPassword: (id) => { switchTab('vault'); openDetail(id); },
    onDataChanged: () => { renderHome(); renderSettings(); },
    isLocked: () => !S.key,
    /* 一组输入框的弹窗（改标签名这种），取消时 resolve false */
    dialog2: (opt) => dialog(Object.assign({}, opt, { fields: opt.fields || [] })),
  };

  /* ------------------------------------------------------------------ 启动 */
  async function detectPcMode() {
    try {
      const res = await fetch('api/health', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.app) {
        S.onPc = true;
        const group = $('#pcGroup');
        if (group) group.hidden = true;
        const note = $('#pcNote');
        if (note) note.textContent = '当前页面就跑在这台电脑上，数据已在本机；不需要再同步到电脑。';
        // 公网隧道 / 访问令这些电脑端设置还在旧界面里，给一个入口
        const classic = $('#btnClassic');
        if (classic) classic.hidden = false;
      }
    } catch (e) { /* 不是电脑版环境，正常 */ }
  }

  /* 电脑端给的一条链接：…/#sync=<地址>|<访问令>，打开就自动把同步设置填好 */
  function applySyncFromHash() {
    const raw = String(location.hash || '');
    const m = /[#&]sync=([^&]+)/.exec(raw);
    if (!m) return;
    try {
      const payload = decodeURIComponent(m[1]);
      const cut = payload.indexOf('|');
      const url = (cut < 0 ? payload : payload.slice(0, cut)).trim();
      const token = cut < 0 ? '' : payload.slice(cut + 1).trim();
      if (/^https?:\/\//i.test(url)) {
        const tk = normToken(token) || normToken(S.sync.token);
        saveSyncCfg({
          pcUrl: url.replace(/\/+$/, ''),
          token: tk,
          state: S.sync.state || '未连接电脑',
        });
        toast(tk ? '已填入电脑地址与访问令，去「设置 → 同步到电脑」点立即同步'
                 : '已填入电脑地址（链接里没有访问令，请再填一次访问令）');
      }
    } catch (e) { /* 链接格式不认识，忽略 */ }
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (e) { /* 忽略 */ }
  }

  async function boot() {
    loadSettings();
    applySyncFromHash();
    applyFont();
    bind();
    await detectPcMode();
    let has = false;
    try {
      has = await L.hasVault();
    } catch (e) {
      toast('本地存储不可用（无痕模式？），请用普通窗口打开');
    }
    await refreshFaceButton();
    showGate(has ? 'unlock' : 'create');
    initUpdateWatch();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
