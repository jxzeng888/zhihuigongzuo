/* ============================================================================
   慧农活 · 手机版 3.0.0 · 工作响应
   ---------------------------------------------------------------------------
   布局参照外卖软件：左侧一级标签（可改宽编辑/删除/拖拽排序/长按改名），
   右侧一行一个帖子卡片（固定高）。
   3.0.0 变化（对应需求 3.0.0 文档）：
     · 「工作中心」更名「工作响应」，卡片在界面里统一叫「帖子」
     · 编辑标签：导航栏自动变宽，右侧出现删除按钮，点删除弹窗确认
     · 长按标签改名（弹窗：原名称 + 新名称，左下取消、右下保存）
     · 卡片左滑出现「移动 / 删除」，点删除弹窗确认；移动可选已有的一级标签
     · 加号移到主内容区最下方居中（悬浮），菜单项改为「新增标签 / 发布新帖」
     · 发布新帖：图片框整宽、字号选择与常规配色、标题正文按华尔街见闻、
       图片下面新增文件上传区（格式图标 + 已上传）
     · 帖子详情：小红书式图文布局 + 华尔街见闻式标题；标题左下「发布：…」、
       右下「上一次浏览：N 天前」（实时算）；正文下方同底色方框显示文件并可分享
   数据：work 文档（加密后存本机），中转站固定不可删不可移。
   ========================================================================= */
(function () {
  'use strict';

  const INBOX = '__inbox__';
  const MAX_IMAGES = 9;
  const IMG_MAX_DIM = 1600;
  const IMG_QUALITY = 0.72;
  const MAX_FILES = 6;
  const MAX_FILE_MB = 3;

  const W = {
    doc: null,
    cat: INBOX,
    viewItem: null,
    edit: null,
    scrollByCat: {},
    lastListScroll: 0,
    selRange: null,
    drawerOpen: false,
    cardMenuId: null,
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const B = () => window.AppBridge;
  const uid = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function parseTime(ts) {
    if (!ts) return null;
    const d = new Date(String(ts).replace(' ', 'T'));
    return isNaN(d.getTime()) ? null : d;
  }

  function todayShort(ts) {
    const d = parseTime(ts);
    if (!d) return ts ? String(ts) : '';
    const p = (n) => String(n).padStart(2, '0');
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return '今天 ' + p(d.getHours()) + ':' + p(d.getMinutes());
    const yest = new Date(now.getTime() - 86400000);
    if (d.toDateString() === yest.toDateString()) return '昨天';
    if (d.getFullYear() === now.getFullYear()) return p(d.getMonth() + 1) + '-' + p(d.getDate());
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* 发布：12-11 15:30 */
  function pubText(ts) {
    const d = parseTime(ts);
    if (!d) return '--';
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* 上一次浏览：3 天前（实时按当前时间算） */
  function seenText(ts) {
    const d = parseTime(ts);
    if (!d) return '第一次浏览';
    const diff = Date.now() - d.getTime();
    if (diff < 60000) return '刚刚';
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return mins + ' 分钟前';
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + ' 小时前';
    return Math.floor(hours / 24) + ' 天前';
  }

  /* ------------------------------------------------------------ 文档读写 */
  const emptyDoc = () => ({ v: 2, categories: [], items: [] });

  async function loadDoc() {
    const raw = await B().loadDoc('work');
    if (!raw || !Array.isArray(raw.items)) {
      W.doc = emptyDoc();
    } else {
      W.doc = {
        v: 2,
        categories: (raw.categories || []).filter((c) => c && c.id && c.id !== INBOX),
        items: (raw.items || []).filter((i) => i && i.id),
      };
    }
    if (!W.doc.categories.length) {
      W.doc.categories = [
        { id: uid(), name: '工作资料', created_at: B().nowText() },
      ];
    }
    if (!W.doc.categories.some((c) => c.id === W.cat)) W.cat = INBOX;
    return W.doc;
  }

  async function persist() {
    await B().saveDoc('work', W.doc);
  }

  /* ------------------------------------------------------------ 数据查询 */
  const catName = (id) => (id === INBOX ? '中转站'
    : (W.doc.categories.find((c) => c.id === id) || {}).name || '未分类');
  const itemsOf = (catId) => W.doc.items
    .filter((i) => (i.catId || INBOX) === catId)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const findItem = (id) => W.doc.items.find((i) => i.id === id);
  const plainBody = (html) => String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  /* ------------------------------------------------------------ 文件图标 */
  const FILE_KINDS = [
    { exts: ['doc', 'docx', 'wps', 'rtf'], label: 'W', color: '#2B579A' },
    { exts: ['xls', 'xlsx', 'csv', 'et'], label: 'X', color: '#1E7145' },
    { exts: ['ppt', 'pptx', 'dps'], label: 'P', color: '#C43E1C' },
    { exts: ['pdf'], label: 'PDF', color: '#D93025' },
    { exts: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic'], label: '图', color: '#0B63F6' },
    { exts: ['zip', 'rar', '7z', 'tar', 'gz'], label: 'ZIP', color: '#8A5A08' },
    { exts: ['txt', 'md', 'log'], label: 'TXT', color: '#5B6B85' },
  ];

  function fileIconHtml(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    const kind = FILE_KINDS.find((k) => k.exts.indexOf(ext) >= 0) || { label: '文', color: '#5B6B85' };
    const fs = kind.label.length >= 3 ? 8.5 : (kind.label.length === 2 ? 10 : 12);
    return '<svg viewBox="0 0 32 32" aria-hidden="true">' +
      '<path d="M8 3.6h11l6 6v18.8H8z" fill="' + kind.color + '" opacity=".13"/>' +
      '<path d="M8 3.6h11l6 6v18.8H8z" fill="none" stroke="' + kind.color + '" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<path d="M19 3.6v6h6" fill="none" stroke="' + kind.color + '" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<text x="16" y="23.4" text-anchor="middle" font-size="' + fs + '" font-weight="700" fill="' + kind.color + '" font-family="system-ui,sans-serif">' + kind.label + '</text>' +
      '</svg>';
  }

  const SHARE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M12 4.2v11.2M8.4 8l3.6-3.8L15.6 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M6.4 13.6v4.6a1.8 1.8 0 0 0 1.8 1.8h7.6a1.8 1.8 0 0 0 1.8-1.8v-4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '</svg>';

  /* ------------------------------------------------------------ 左侧标签栏 */
  function lockIcon() {
    return '<svg class="rail-lock" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="5" y="10.2" width="14" height="9.6" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
      '<path d="M8.4 10.2V8.2a3.6 3.6 0 0 1 7.2 0v2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '</svg>';
  }

  /* 3.1.0：左侧标签栏只做展示与切换，管理统一放到左边滑出的抽屉里 */
  function railChipHtml(id, name, fixed) {
    const cls = 'rail-chip' + (W.cat === id ? ' is-active' : '') + (fixed ? ' is-fixed' : '');
    return '<div class="' + cls + '" data-cat="' + esc(id) + '" role="button" tabindex="0">' +
      (fixed ? lockIcon() : '') +
      '<span class="rail-chip-name">' + esc(name) + '</span>' +
      '</div>';
  }

  function renderRail() {
    const rail = $('#workRail');
    const chips = [railChipHtml(INBOX, '中转站', true)];
    W.doc.categories.forEach((c) => chips.push(railChipHtml(c.id, c.name, false)));
    rail.innerHTML = chips.join('');
  }

  const EDIT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="5.6" r="1.7" fill="currentColor"/>' +
    '<circle cx="12" cy="12" r="1.7" fill="currentColor"/>' +
    '<circle cx="12" cy="18.4" r="1.7" fill="currentColor"/>' +
    '</svg>';

  /* ------------------------------------------------------------ 右侧帖子卡片 */
  function cardHtml(item) {
    const body = plainBody(item.body);
    const imgs = (item.images || []).length;
    const files = (item.files || []).length;
    const extra = (imgs ? ' · ' + imgs + ' 张图' : '') + (files ? ' · ' + files + ' 个文件' : '');
    return '' +
      '<article class="wcard" data-id="' + esc(item.id) + '">' +
        '<h3 class="wcard-title">' + esc(item.title || '未命名') + '</h3>' +
        (body ? '<div class="wcard-body">' + esc(body) + '</div>' : '') +
        '<div class="wcard-foot">' +
          '<div class="wcard-date">' + esc(todayShort(item.updated_at)) + extra + '</div>' +
          '<button class="wcard-edit" data-cardmenu="' + esc(item.id) + '" type="button" aria-label="更多操作">' +
            EDIT_SVG +
          '</button>' +
        '</div>' +
      '</article>';
  }

  function renderCards() {
    const list = itemsOf(W.cat);
    const wrap = $('#workCards');
    const emptyEl = $('#workEmpty');
    if (!list.length) {
      wrap.innerHTML = '';
      if (emptyEl) {
        emptyEl.hidden = false;
        $('#workEmptyText').textContent = W.cat === INBOX
          ? '中转站是空的。删除标签后，该标签下的帖子会自动移到这里'
          : '「' + catName(W.cat) + '」还没有帖子，点下方 ＋ 发布新帖';
      }
    } else {
      if (emptyEl) emptyEl.hidden = true;
      wrap.innerHTML = list.map(cardHtml).join('');
    }
    const sc = $('#workListWrap');
    const keep = W.scrollByCat[W.cat] || 0;
    if (sc) sc.scrollTop = keep;
    W.lastListScroll = keep;
  }

  function render() {
    renderRail();
    renderCards();
  }

  /* ------------------------------------------------------------ 新增 / 改名 / 删除标签 */
  async function addCategory() {
    const name = await B().dialog({
      title: '新增标签',
      text: '给这个标签起个名字（例如：常用技巧、电脑维护）',
      okText: '新增',
      input: { placeholder: '标签名称' },
    });
    if (!name) return;
    const cat = { id: uid(), name: String(name).slice(0, 12), created_at: B().nowText() };
    W.doc.categories.push(cat);
    W.cat = cat.id;
    await persist();
    render();
    B().toast('已新增标签「' + cat.name + '」');
  }

  /* 3.1.0：标签改名改成在抽屉里直接编辑（改完点别处自动保存） */
  async function saveCategoryName(catId, rawName) {
    const cat = W.doc.categories.find((c) => c.id === catId);
    if (!cat) return false;
    const name = String(rawName || '').trim().slice(0, 12);
    if (!name) { B().toast('名称不能为空'); return false; }
    if (name === cat.name) return false;
    cat.name = name;
    await persist();
    renderRail();
    if (W.drawerOpen) renderRailDrawer();
    B().toast('标签已改名为「' + name + '」');
    return true;
  }

  async function deleteCategory(catId) {
    if (catId === INBOX) { B().toast('中转站不能删除'); return; }
    const cat = W.doc.categories.find((c) => c.id === catId);
    if (!cat) return;
    const n = W.doc.items.filter((i) => (i.catId || INBOX) === catId).length;
    const ok = await B().dialog({
      title: '删除标签「' + cat.name + '」？',
      text: n ? '这个标签下的 ' + n + ' 条帖子会自动移到「中转站」，不会丢。' : '这个标签下还没有帖子。',
      okText: '删除', danger: true,
    });
    if (!ok) return;
    W.doc.items.forEach((i) => {
      if ((i.catId || INBOX) === catId) i.catId = INBOX;
    });
    W.doc.categories = W.doc.categories.filter((c) => c.id !== catId);
    await persist();
    if (W.cat === catId) W.cat = INBOX;
    render();
    if (W.drawerOpen) renderRailDrawer();
    B().toast(n ? '已删除标签，' + n + ' 条帖子已进中转站' : '已删除标签');
  }

  /* ------------------------------------------------------------ 帖子详情 */
  function renderDetailFiles(item) {
    const box = $('#wdFiles');
    if (!box) return;
    const files = item.files || [];
    if (!files.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = files.map((f, i) =>
      '<div class="pfile">' +
        '<span class="pfile-ico">' + fileIconHtml(f.name) + '</span>' +
        '<span class="pfile-name">' + (i + 1) + '. ' + esc(f.name) + '</span>' +
        '<button class="pfile-share" data-share="' + i + '" type="button" aria-label="分享文件">' + SHARE_SVG + '</button>' +
      '</div>').join('');
  }

  function openItem(id) {
    const item = findItem(id);
    if (!item) return;
    W.viewItem = item;
    W.scrollByCat[W.cat] = ($('#workListWrap') || {}).scrollTop || 0;

    $('#wdHeadTitle').textContent = '响应你的每一次需求';
    $('#wdTitle').textContent = item.title || '未命名';
    $('#wdPub').textContent = '发布：' + pubText(item.created_at || item.updated_at);
    $('#wdSeen').textContent = '上一次浏览：' + seenText(item.lastViewAt);

    const imgs = item.images || [];
    const strip = $('#wdImages');
    const badge = $('#wdBadge');
    if (imgs.length) {
      strip.hidden = false;
      $('#wdStrip').innerHTML = imgs.map((src) =>
        '<div class="strip-slide"><img src="' + esc(src) + '" alt=""></div>').join('');
      badge.hidden = imgs.length < 2;
      badge.textContent = '1/' + imgs.length;
      $('#wdStrip').scrollLeft = 0;
    } else {
      strip.hidden = true;
      $('#wdStrip').innerHTML = '';
    }
    const textEl = $('#wdText');
    if (textEl) textEl.innerHTML = item.body || '';
    renderDetailFiles(item);
    const bodyScroll = $('#wdBody');
    if (bodyScroll) bodyScroll.scrollTop = 0;
    $('#page-work-detail').hidden = false;

    // 这次的浏览时间记下来，下次进来就显示成「上一次浏览」
    item.lastViewAt = B().nowText();
    persist().catch(() => {});
    B().bumpView('wk', item.id, item.title || '未命名');
  }

  function closeDetail() {
    $('#page-work-detail').hidden = true;
    W.viewItem = null;
    renderCards();
    const sc = $('#workListWrap');
    if (sc) sc.scrollTop = W.scrollByCat[W.cat] || 0;
  }

  /* ------------------------------------------------------------ 文件的读取 / 分享 */
  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('读取文件失败'));
      r.readAsDataURL(file);
    });
  }

  function dataUrlToFile(f) {
    const raw = String(f.data || '');
    const m = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(raw);
    if (!m) return null;
    const mime = f.type || m[1] || 'application/octet-stream';
    try {
      const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
      const len = bin.length;
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
      return new File([buf], f.name || 'file', { type: mime });
    } catch (e) {
      return null;
    }
  }

  async function shareFile(f) {
    const file = dataUrlToFile(f);
    if (!file) { B().toast('这个文件读不出来'); return; }
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: f.name || '文件' });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    try {
      const a = document.createElement('a');
      a.href = f.data;
      a.download = f.name || 'file';
      document.body.appendChild(a);
      a.click();
      a.remove();
      B().toast('当前浏览器不支持直接分享，已改为下载');
    } catch (e) {
      B().toast('分享失败：' + e.message);
    }
  }

  /* ------------------------------------------------------------ 发布新帖（编辑页） */
  function openEdit(item) {
    const base = item || {
      id: null, catId: W.cat === INBOX ? INBOX : W.cat,
      title: '', body: '', images: [], files: [],
    };
    W.edit = {
      id: base.id,
      catId: base.catId || W.cat,
      images: (base.images || []).slice(),
      files: ((base.files || []).slice()).map((f) => Object.assign({}, f)),
      created_at: base.created_at || B().nowText(),
    };
    $('#weTitle').textContent = base.title || '';
    $('#weBody').innerHTML = base.body || '';
    $('#weStrip').scrollLeft = 0;
    renderEditStrip();
    renderEditFiles();
    $('#page-work-edit').hidden = false;
    if (!base.title) setTimeout(() => $('#weTitle').focus(), 220);
  }

  function renderEditStrip() {
    const track = $('#weStrip');
    const tiles = W.edit.images.map((src, idx) =>
      '<div class="etile"><img src="' + esc(src) + '" alt="">' +
      '<button class="etile-del" data-imgdel="' + idx + '" type="button" aria-label="删除图片">×</button></div>');
    const canAdd = W.edit.images.length < MAX_IMAGES;
    const addTile = canAdd
      ? '<button class="etile-add' + (W.edit.images.length ? '' : ' is-compact') +
        '" id="btnAddImage" type="button"><span class="plus">' +
        '<svg viewBox="0 0 24 24"><path d="M12 5.5v13M5.5 12h13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>' +
        '</span>上传图片</button>'
      : '';
    track.innerHTML = tiles.join('') + addTile;
  }

  function renderEditFiles() {
    const box = $('#weFiles');
    if (!box) return;
    const files = (W.edit && W.edit.files) || [];
    if (!files.length) {
      box.innerHTML = '<p class="fempty">还没有文件，点右上角「＋ 上传文件」（Word / PDF / Excel 都行）</p>';
      return;
    }
    box.innerHTML = files.map((f, i) =>
      '<div class="fitem">' +
        '<span class="fitem-ico">' + fileIconHtml(f.name) + '</span>' +
        '<span class="fitem-name">' + (i + 1) + '. ' + esc(f.name) + '</span>' +
        '<span class="fitem-tag">已上传</span>' +
        '<button class="fitem-del" data-filedel="' + i + '" type="button" aria-label="删除文件">×</button>' +
      '</div>').join('');
  }

  function closeEdit() {
    const cur = W.edit ? findItem(W.edit.id) : null;
    const changed = W.edit && (
      ($('#weTitle').textContent || '') !== ((cur && cur.title) || '') ||
      ($('#weBody').innerHTML || '') !== ((cur && cur.body) || '') ||
      (W.edit.images || []).join('|') !== (((cur || {}).images) || []).join('|') ||
      (W.edit.files || []).length !== (((cur || {}).files) || []).length
    );
    const done = async () => {
      $('#page-work-edit').hidden = true;
      W.edit = null;
      if (W.viewItem) {
        const fresh = findItem(W.viewItem.id);
        if (fresh) openItem(fresh.id);
        else { $('#page-work-detail').hidden = true; renderCards(); }
      }
    };
    if (!changed) { done(); return; }
    B().dialog({
      title: '放弃修改？',
      text: '这次的改动还没保存。',
      okText: '放弃', cancelText: '继续编辑', danger: true,
    }).then((yes) => { if (yes) done(); });
  }

  async function saveEdit() {
    if (!W.edit) return;
    const title = ($('#weTitle').textContent || '').trim().slice(0, 60) || '未命名';
    const body = $('#weBody').innerHTML || '';
    const ts = B().nowText();
    let item = W.edit.id ? findItem(W.edit.id) : null;
    if (!item) {
      item = {
        id: uid(), catId: W.edit.catId || INBOX, title, body,
        images: W.edit.images.slice(), files: W.edit.files.slice(),
        created_at: ts, updated_at: ts, lastViewAt: '',
      };
      W.doc.items.push(item);
    } else {
      item.title = title;
      item.body = body;
      item.images = W.edit.images.slice();
      item.files = W.edit.files.slice();
      item.updated_at = ts;
    }
    await persist();
    $('#page-work-edit').hidden = true;
    const savedId = item.id;
    W.edit = null;
    W.cat = item.catId || INBOX;
    render();
    openItem(savedId);
    B().toast('已保存');
  }

  /* ------------------------------------------------------------ 图片处理 */
  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, IMG_MAX_DIM / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', IMG_QUALITY));
          } catch (e) {
            resolve(reader.result);
          }
        };
        img.onerror = () => reject(new Error('这张图片读不出来'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
  }

  async function handleFiles(fileList) {
    if (!W.edit) return;
    const files = Array.from(fileList || []).filter((f) => /^image\//.test(f.type));
    if (!files.length) { B().toast('请选择图片文件'); return; }
    const room = MAX_IMAGES - W.edit.images.length;
    const use = files.slice(0, Math.max(0, room));
    if (!use.length) { B().toast('最多 ' + MAX_IMAGES + ' 张图片'); return; }
    B().toast('正在处理图片…');
    for (const f of use) {
      try {
        W.edit.images.push(await compressImage(f));
      } catch (e) {
        B().toast(e.message);
      }
    }
    renderEditStrip();
  }

  async function handleDocs(fileList) {
    if (!W.edit) return;
    const list = Array.from(fileList || []);
    if (!list.length) return;
    let added = 0;
    for (const f of list) {
      if ((W.edit.files || []).length >= MAX_FILES) {
        B().toast('最多上传 ' + MAX_FILES + ' 个文件');
        break;
      }
      if (f.size > MAX_FILE_MB * 1048576) {
        B().toast('「' + f.name + '」超过 ' + MAX_FILE_MB + ' MB，压缩后再传');
        continue;
      }
      try {
        const data = await readAsDataUrl(f);
        W.edit.files.push({ id: uid(), name: f.name || '文件', type: f.type || '', size: f.size || 0, data });
        added++;
      } catch (e) {
        B().toast('「' + f.name + '」读取失败');
      }
    }
    renderEditFiles();
    if (added) B().toast('已上传 ' + added + ' 个文件');
  }

  /* ------------------------------------------------------------ 富文本命令 */
  const sel = () => window.getSelection();

  function saveSelection() {
    const s = sel();
    W.selRange = (s && s.rangeCount && !s.isCollapsed) ? s.getRangeAt(0).cloneRange() : null;
  }

  function restoreSelection() {
    if (!W.selRange) return false;
    const s = sel();
    if (!s) return false;
    try {
      s.removeAllRanges();
      s.addRange(W.selRange);
      return true;
    } catch (e) { return false; }
  }

  function applyStyle(props) {
    const s = sel();
    if (!s || !s.rangeCount || s.isCollapsed) {
      B().toast('先选中要设置格式的文字');
      return false;
    }
    const range = s.getRangeAt(0);
    const span = document.createElement('span');
    Object.keys(props).forEach((k) => { span.style[k] = props[k]; });
    try {
      span.appendChild(range.extractContents());
      range.insertNode(span);
    } catch (e) {
      B().toast('这段选区的格式暂不支持');
      return false;
    }
    s.removeAllRanges();
    const r2 = document.createRange();
    r2.selectNodeContents(span);
    s.addRange(r2);
    W.selRange = r2.cloneRange();
    $('#weBody').focus();
    return true;
  }

  function currentFontSize() {
    const s = sel();
    let node = s && s.anchorNode;
    if (!node) return 17;
    if (node.nodeType === 3) node = node.parentElement;
    const px = parseFloat(getComputedStyle(node).fontSize) || 17;
    return Math.round(px);
  }

  /* 主流 App 的常规字色 */
  const TEXT_COLORS = [
    { c: '#1B1F24', n: '黑' }, { c: '#5B6B85', n: '深灰' }, { c: '#94A3B8', n: '浅灰' },
    { c: '#0B63F6', n: '蓝' }, { c: '#12B76A', n: '绿' },
    { c: '#F04438', n: '红' }, { c: '#F79009', n: '橙' }, { c: '#7C4DFF', n: '紫' },
    { c: '#C2185B', n: '玫红' }, { c: '#0891B2', n: '青' },
  ];

  const SIZE_OPTIONS = [
    { px: 14, n: '小' }, { px: 16, n: '标准' }, { px: 18, n: '偏大' },
    { px: 20, n: '大' }, { px: 24, n: '很大' }, { px: 28, n: '特大' },
  ];

  function workPane(title, html) {
    $('#paneTitle').textContent = title;
    $('#paneBody').innerHTML = html;
    $('#sheetMask').hidden = false;
    $('#paneSheet').hidden = false;
  }

  function closePane() {
    $('#sheetMask').hidden = true;
    $('#paneSheet').hidden = true;
  }

  function openSizePicker() {
    saveSelection();
    if (!W.selRange) { B().toast('先选中要设置的字号'); return; }
    workPane('选择字号', '<div class="size-grid">' + SIZE_OPTIONS.map((s) =>
      '<button class="size-btn" data-setsize="' + s.px + '" type="button" style="font-size:' + s.px + 'px">' + s.n + '</button>').join('') +
      '</div><p class="pane-hint">当前选中文字约 ' + currentFontSize() + 'px。点一下就应用。</p>');
  }

  function openColorPicker() {
    saveSelection();
    if (!W.selRange) { B().toast('先选中要设置颜色的文字'); return; }
    workPane('字体颜色', '<div class="color-grid">' + TEXT_COLORS.map((c) =>
      '<button class="color-btn" data-setcolor="' + c.c + '" type="button" aria-label="' + c.n + '" style="background:' + c.c + '"></button>').join('') +
      '</div><p class="pane-hint">点一下颜色就应用到选中的文字上。</p>');
  }

  function exec(cmd) {
    const body = $('#weBody');
    if (cmd === 'size') { openSizePicker(); return; }
    if (cmd === 'color') { openColorPicker(); return; }
    body.focus();
    try {
      document.execCommand('styleWithCSS', false, true);
    } catch (e) { /* 某些浏览器不支持也无妨 */ }
    switch (cmd) {
      case 'bold': document.execCommand('bold'); break;
      case 'italic': document.execCommand('italic'); break;
      case 'underline': document.execCommand('underline'); break;
      case 'ul': document.execCommand('insertUnorderedList'); break;
      case 'ol': document.execCommand('insertOrderedList'); break;
      case 'mark': applyStyle({ backgroundColor: '#FFE9A6' }); break;
      case 'clear': {
        const s = sel();
        if (s && !s.isCollapsed) document.execCommand('removeFormat');
        break;
      }
      default: break;
    }
  }

  /* ------------------------------------------------------------ 搜索 */
  function fuzzy(text, q) {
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

  function search(q) {
    const out = [];
    W.doc.items.forEach((item) => {
      const body = plainBody(item.body);
      const cname = catName(item.catId || INBOX);
      const fnames = (item.files || []).map((f) => f.name).join(' ');
      if (fuzzy(item.title, q) || fuzzy(body, q) || fuzzy(cname, q) || fuzzy(fnames, q)) {
        out.push({
          kind: 'work',
          id: item.id,
          title: item.title || '未命名',
          sub: cname + (body ? ' · ' + body.slice(0, 30) : ''),
        });
      }
    });
    return out;
  }

  const openById = (id) => {
    const it = findItem(id);
    if (!it) return;
    W.cat = it.catId || INBOX;
    render();
    $('#page-work-detail').hidden = true;
    openItem(id);
  };

  /* ------------------------------------------------------------ 卡片右下角编辑：移动 / 删除 */
  async function openCardMenu(id) {
    const item = findItem(id);
    if (!item) return;
    W.cardMenuId = id;
    workPane('帖子操作', '' +
      '<p class="pane-hint">「' + esc(item.title || '未命名') + '」目前在「' + esc(catName(item.catId || INBOX)) + '」</p>' +
      '<button class="action-row" data-wact="move-post" type="button">' +
        '<span class="ar-ico"><svg viewBox="0 0 24 24"><path d="M4 7.4h7.4M4 12h7.4M4 16.6h7.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/><path d="M15.2 12h5.4M17.8 8.9l3 3.1-3 3.1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg></span>' +
        '<span><b>移动到其他标签</b><i>可以下拉选择要移动到的分类标签卡</i></span></button>' +
      '<button class="action-row" data-wact="del-post" type="button">' +
        '<span class="ar-ico is-danger"><svg viewBox="0 0 24 24"><path d="M5 7h14M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7M6.6 7l.8 11.2A1.8 1.8 0 0 0 9.2 20h5.6a1.8 1.8 0 0 0 1.8-1.8L17.4 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
        '<span><b>删除这条帖子</b><i>会再确认一次，删除后找不回来</i></span></button>');
  }

  /* 详情页右上角三个点：编辑 / 删除（和卡片右下角的 ⋯ 一致） */
  function openDetailMenu() {
    const item = W.viewItem;
    if (!item) return;
    W.cardMenuId = item.id;
    workPane('帖子操作', '' +
      '<button class="action-row" data-wact="edit-post" type="button">' +
        '<span class="ar-ico"><svg viewBox="0 0 24 24"><path d="M4 20h4.2l9.4-9.4a2.3 2.3 0 0 0 0-3.2l-1.6-1.6a2.3 2.3 0 0 0-3.2 0L4 15.2V20z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></span>' +
        '<span><b>编辑这条帖子</b><i>改标题、正文、图片与文件</i></span></button>' +
      '<button class="action-row" data-wact="del-post" type="button">' +
        '<span class="ar-ico is-danger"><svg viewBox="0 0 24 24"><path d="M5 7h14M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7M6.6 7l.8 11.2A1.8 1.8 0 0 0 9.2 20h5.6a1.8 1.8 0 0 0 1.8-1.8L17.4 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
        '<span><b>删除这条帖子</b><i>会再确认一次，删除后找不回来</i></span></button>');
  }

  /* 移动：弹窗里用下拉选择目标标签卡 */
  function openMoveSheet(id) {
    const item = findItem(id);
    if (!item) return;
    W.cardMenuId = id;
    const cur = item.catId || INBOX;
    const rows = [{ id: INBOX, name: '中转站' }].concat(W.doc.categories.map((c) => ({ id: c.id, name: c.name })));
    workPane('移动到', '' +
      '<label class="field"><span class="field-label">移动到哪个标签卡</span>' +
      '<div class="select-wrap"><select id="moveSelect" class="select">' +
      rows.map((c) => '<option value="' + esc(c.id) + '"' + (c.id === cur ? ' selected' : '') + '>' +
        esc(c.name) + '</option>').join('') +
      '</select></div></label>' +
      '<div class="sheet-actions">' +
      '<button class="btn btn--ghost" data-wact="move-cancel" type="button">取消</button>' +
      '<button class="btn btn--primary" data-wact="move-save" type="button">确定移动</button>' +
      '</div>');
  }

  async function moveItemTo(id, catId) {
    const item = findItem(id);
    if (!item) return;
    const cur = item.catId || INBOX;
    if (cur === catId) { B().toast('已经在这个标签下了'); return; }
    item.catId = catId;
    item.updated_at = item.updated_at || B().nowText();
    await persist();
    render();
    B().toast('已移动到「' + catName(catId) + '」');
  }

  async function removeItem(id) {
    const item = findItem(id);
    if (!item) return;
    const ok = await B().dialog({
      title: '确认删除这条帖子？',
      text: '「' + (item.title || '未命名') + '」删除后找不回来，确定要删掉吗？',
      okText: '确认删除', cancelText: '先留着', danger: true,
    });
    if (!ok) return;
    const el = document.querySelector('.wcard[data-id="' + id + '"]');
    if (el) el.classList.add('is-removing');
    W.doc.items = W.doc.items.filter((i) => i.id !== id);
    await persist();
    setTimeout(() => {
      if (el) el.remove();
      renderCards();
    }, 300);
    if (W.viewItem && W.viewItem.id === id) {
      $('#page-work-detail').hidden = true;
      W.viewItem = null;
    }
    B().toast('已删除「' + (item.title || '未命名') + '」');
  }

  /* ------------------------------------------------------------ 左边滑出的标签管理抽屉 */
  function renderRailDrawer() {
    const list = $('#railDrawerList');
    if (!list) return;
    const items = [{ id: INBOX, name: '中转站', fixed: true }]
      .concat(W.doc.categories.map((c) => ({ id: c.id, name: c.name, fixed: false })));
    list.innerHTML = items.map((c) =>
      '<div class="rd-item' + (c.fixed ? ' is-fixed' : '') + '" data-rd="' + esc(c.id) + '">' +
        '<input class="rd-name" data-rdname="' + esc(c.id) + '" value="' + esc(c.name) + '" maxlength="12"' +
        ' readonly aria-label="' + esc(c.name) + '">' +
        '<button class="rd-more" data-rdmore="' + esc(c.id) + '" type="button" aria-label="更多操作">⋯</button>' +
      '</div>').join('');
  }

  function openRailDrawer() {
    W.drawerOpen = true;
    renderRailDrawer();
    $('#railDrawerMask').hidden = false;
    $('#railDrawer').hidden = false;
    requestAnimationFrame(() => {
      $('#railDrawer').classList.add('is-open');
      $('#railDrawerMask').classList.add('is-open');
    });
  }

  function closeRailDrawer(saveFirst) {
    const drawer = $('#railDrawer');
    if (!drawer || drawer.hidden) { W.drawerOpen = false; return; }
    if (saveFirst) commitOpenRename();
    W.drawerOpen = false;
    drawer.classList.remove('is-open');
    $('#railDrawerMask').classList.remove('is-open');
    setTimeout(() => {
      drawer.hidden = true;
      $('#railDrawerMask').hidden = true;
      closeRailMenu();
    }, 200);
  }

  function closeRailMenu() {
    $$('.rd-menu').forEach((m) => { m.hidden = true; });
    $$('.rd-more').forEach((b) => b.classList.remove('is-on'));
  }

  /* 正在编辑的名称框（改完点别处就保存） */
  let renaming = null;   // { id, input, old }

  function startRename(catId) {
    const input = document.querySelector('.rd-name[data-rdname="' + catId + '"]');
    if (!input) return;
    commitOpenRename();
    renaming = { id: catId, input, old: input.value };
    input.readOnly = false;
    input.classList.add('is-editing');
    input.focus();
    try { input.select(); } catch (e) { /* 忽略 */ }
  }

  function commitOpenRename() {
    if (!renaming) return;
    const { id, input, old } = renaming;
    renaming = null;
    input.readOnly = true;
    input.classList.remove('is-editing');
    const next = String(input.value || '').trim();
    if (!next || next === old) { input.value = old; return; }
    saveCategoryName(id, next);
  }

  /* 抽屉里按住在标签上拖动可以调顺序 */
  let drawerDrag = null;

  function bindDrawerDrag() {
    const list = $('#railDrawerList');
    if (!list) return;
    list.addEventListener('pointerdown', (e) => {
      const row = e.target.closest('.rd-item');
      if (!row || row.classList.contains('is-fixed')) return;
      if (e.target.closest('button') || e.target.closest('input:not([readonly])')) return;
      drawerDrag = { el: row, startY: e.clientY, moved: false };
    }, { passive: true });
    list.addEventListener('pointermove', (e) => {
      if (!drawerDrag) return;
      const dy = e.clientY - drawerDrag.startY;
      if (!drawerDrag.moved && Math.abs(dy) < 10) return;
      drawerDrag.moved = true;
      e.preventDefault();
      drawerDrag.el.style.transform = 'translateY(' + dy + 'px)';
      drawerDrag.el.classList.add('is-dragging');
      const rows = Array.from(list.querySelectorAll('.rd-item:not(.is-fixed)'));
      const dragged = drawerDrag.el;
      const r = dragged.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      rows.forEach((other) => {
        if (other === dragged) return;
        const o = other.getBoundingClientRect();
        const oMid = o.top + o.height / 2;
        if (mid > oMid && dragged.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) {
          list.insertBefore(dragged, other.nextSibling);
          drawerDrag.startY = e.clientY - (dragged.getBoundingClientRect().top - o.top);
        } else if (mid < oMid && dragged.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING) {
          list.insertBefore(dragged, other);
          drawerDrag.startY = e.clientY;
        }
      });
    }, { passive: false });
    const finish = async () => {
      if (!drawerDrag) return;
      const d = drawerDrag;
      drawerDrag = null;
      d.el.style.transform = '';
      d.el.classList.remove('is-dragging');
      if (!d.moved) return;
      const order = Array.from(list.querySelectorAll('.rd-item:not(.is-fixed)')).map((r) => r.dataset.rd);
      const map = new Map(W.doc.categories.map((c) => [c.id, c]));
      const next = order.map((id) => map.get(id)).filter(Boolean);
      const changed = next.some((c, i) => c.id !== W.doc.categories[i].id);
      if (changed) {
        W.doc.categories = next;
        await persist();
        renderRail();
        B().toast('标签顺序已更新');
      }
    };
    list.addEventListener('pointerup', finish);
    list.addEventListener('pointercancel', finish);
  }

  /* ------------------------------------------------------------ 对外接口 */
  let bound = false;

  const WorkCenter = {
    INBOX,

    async init() {
      await loadDoc();
      render();
      if (!bound) { bind(); bound = true; }
    },

    render,

    total() {
      return W.doc ? W.doc.items.length : 0;
    },

    hasItem(id) {
      return !!findItem(id);
    },

    search,

    openById,

    /* 首页「发帖子」：新帖先放中转站 */
    newPost() {
      W.cat = INBOX;
      render();
      openEdit(null);
    },

    /* 导出/导入（备份、跨设备搬运用） */
    exportDoc() {
      return JSON.parse(JSON.stringify({
        categories: W.doc.categories,
        items: W.doc.items,
      }));
    },

    async importInto(obj) {
      if (!obj) return 0;
      let added = 0;
      const catIds = new Set(W.doc.categories.map((c) => c.id));
      (obj.categories || []).forEach((c) => {
        if (!c || !c.id || c.id === INBOX || catIds.has(c.id)) return;
        W.doc.categories.push({
          id: c.id,
          name: String(c.name || '标签').slice(0, 12),
          created_at: c.created_at || B().nowText(),
        });
        catIds.add(c.id);
      });
      const have = new Set(W.doc.items.map((i) => i.id));
      (obj.items || []).forEach((it) => {
        if (!it || !it.id || have.has(it.id)) return;
        W.doc.items.push({
          id: it.id,
          catId: catIds.has(it.catId) ? it.catId : INBOX,
          title: String(it.title || '未命名').slice(0, 60),
          body: String(it.body || ''),
          images: Array.isArray(it.images) ? it.images.slice(0, MAX_IMAGES) : [],
          files: Array.isArray(it.files) ? it.files.slice(0, MAX_FILES) : [],
          created_at: it.created_at || B().nowText(),
          updated_at: it.updated_at || B().nowText(),
          lastViewAt: it.lastViewAt || '',
        });
        added++;
      });
      if (added || (obj.categories || []).length) {
        await persist();
        render();
      }
      return added;
    },

    async reload() {
      await loadDoc();
      if (!W.doc.categories.some((c) => c.id === W.cat)) W.cat = INBOX;
      render();
    },

    async persistAll() {
      await persist();
    },

    /* 首页/搜索跳转过来时用：切到工作响应并打开详情 */
    focusItem(id) {
      const it = findItem(id);
      if (!it) return false;
      W.cat = it.catId || INBOX;
      render();
      openItem(id);
      return true;
    },
  };

  function bind() {
    const rail = $('#workRail');

    rail.addEventListener('click', (e) => {
      const chip = e.target.closest('.rail-chip');
      if (!chip) return;
      W.scrollByCat[W.cat] = ($('#workListWrap') || {}).scrollTop || 0;
      W.cat = chip.dataset.cat;
      render();
    });

    /* 3.1.0：编辑按钮只留图标，点了从左边滑出标签管理抽屉 */
    $('#btnRailEdit').addEventListener('click', () => {
      if (W.drawerOpen) closeRailDrawer(true);
      else openRailDrawer();
    });
    const drawerMask = $('#railDrawerMask');
    if (drawerMask) drawerMask.addEventListener('click', () => closeRailDrawer(true));
    const drawerClose = $('#railDrawerClose');
    if (drawerClose) drawerClose.addEventListener('click', () => closeRailDrawer(true));

    const drawerList = $('#railDrawerList');
    if (drawerList) {
      drawerList.addEventListener('click', (e) => {
        const more = e.target.closest('[data-rdmore]');
        if (more) {
          const id = more.dataset.rdmore;
          const wasOn = more.classList.contains('is-on');
          closeRailMenu();
          if (wasOn) return;
          const item = document.querySelector('.rd-item[data-rd="' + id + '"]');
          if (!item) return;
          if (item.classList.contains('is-fixed')) { B().toast('中转站固定，不能改名或删除'); return; }
          commitOpenRename();
          more.classList.add('is-on');
          let menu = item.querySelector('.rd-menu');
          if (!menu) {
            menu = document.createElement('div');
            menu.className = 'rd-menu';
            menu.innerHTML =
              '<button data-rdact="edit" data-rdid="' + esc(id) + '" type="button">编辑</button>' +
              '<button data-rdact="delete" data-rdid="' + esc(id) + '" type="button">删除</button>';
            item.appendChild(menu);
          }
          menu.hidden = false;
          return;
        }
        const act = e.target.closest('[data-rdact]');
        if (act) {
          const id = act.dataset.rdid;
          closeRailMenu();
          if (act.dataset.rdact === 'edit') startRename(id);
          if (act.dataset.rdact === 'delete') deleteCategory(id);
          return;
        }
      });
      drawerList.addEventListener('blur', (e) => {
        const input = e.target.closest && e.target.closest('.rd-name');
        if (input && renaming && input === renaming.input) commitOpenRename();
      }, true);
      drawerList.addEventListener('keydown', (e) => {
        const input = e.target.closest && e.target.closest('.rd-name');
        if (!input || !renaming || input !== renaming.input) return;
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); commitOpenRename(); }
        if (e.key === 'Escape') { input.value = renaming.old; input.blur(); }
      });
      bindDrawerDrag();
    }

    /* 点抽屉以外任何位置：收起菜单并自动保存正在改的标签名 */
    document.addEventListener('pointerdown', (e) => {
      if (!W.drawerOpen) return;
      if (e.target.closest('#railDrawer')) {
        if (!e.target.closest('.rd-menu') && !e.target.closest('[data-rdmore]')) closeRailMenu();
        return;
      }
      closeRailMenu();
      commitOpenRename();
      if (!e.target.closest('#btnRailEdit')) closeRailDrawer(false);
    }, true);

    /* 卡片：点开详情；右下角编辑按钮弹出 移动 / 删除 */
    const cards = $('#workCards');
    cards.addEventListener('click', (e) => {
      const menu = e.target.closest('[data-cardmenu]');
      if (menu) {
        e.stopPropagation();
        openCardMenu(menu.dataset.cardmenu);
        return;
      }
      const card = e.target.closest('.wcard');
      if (!card) return;
      openItem(card.dataset.id);
    });

    /* 顶部：搜索（统一用首页那一个）/ 底部悬浮加号 */
    $('#btnWorkSearch').addEventListener('click', () => window.AppBridge.openSearch('home'));
    const fab = $('#btnWorkFab');
    if (fab) {
      fab.addEventListener('click', () => {
        workPane('新增', '' +
          '<button class="action-row" data-wact="add-cat" type="button">' +
            '<span class="ar-ico"><svg viewBox="0 0 24 24"><path d="M4 7.5h9M4 12h9M4 16.5h6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/><path d="M17.5 9.5v7M14 13h7" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/></svg></span>' +
            '<span><b>新增标签</b><i>在左侧导航栏加一个一级标签</i></span></button>' +
          '<button class="action-row" data-wact="add-post" type="button">' +
            '<span class="ar-ico"><svg viewBox="0 0 24 24"><rect x="4" y="4.6" width="16" height="14.8" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 9.5h8M8 13h8M8 16.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg></span>' +
            '<span><b>发布新帖</b><i>' + (W.cat === INBOX ? '先放到「中转站」，后面再移动' : '发到「' + esc(catName(W.cat)) + '」标签下') + '</i></span></button>');
      });
    }

    /* 详情页 */
    $('#wdBack').addEventListener('click', closeDetail);
    $('#wdEdit').addEventListener('click', openDetailMenu);
    $('#wdStrip').addEventListener('scroll', () => {
      const track = $('#wdStrip');
      const total = (W.viewItem && W.viewItem.images || []).length;
      if (total < 2) return;
      const idx = Math.round(track.scrollLeft / Math.max(1, track.clientWidth)) + 1;
      $('#wdBadge').textContent = Math.min(total, idx) + '/' + total;
    }, { passive: true });
    $('#wdStrip').addEventListener('click', (e) => {
      const img = e.target.closest('img');
      if (img) openLightbox(img.src);
    });
    const wdFiles = $('#wdFiles');
    if (wdFiles) {
      wdFiles.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-share]');
        if (!btn || !W.viewItem) return;
        const idx = Number(btn.dataset.share);
        const f = (W.viewItem.files || [])[idx];
        if (f) shareFile(f);
      });
    }

    /* 编辑页 */
    $('#weBack').addEventListener('click', closeEdit);
    $('#weSave').addEventListener('click', saveEdit);
    $('#weTitle').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); $('#weBody').focus(); }
    });
    $('#weStrip').addEventListener('click', (e) => {
      const del = e.target.closest('[data-imgdel]');
      if (del) {
        const idx = Number(del.dataset.imgdel);
        W.edit.images.splice(idx, 1);
        renderEditStrip();
        return;
      }
      if (e.target.closest('#btnAddImage')) $('#imageFile').click();
    });
    $('#imageFile').addEventListener('change', async (e) => {
      // 先把 FileList 复制成数组再清空 input：
      // 直接清空会让 files 变成空列表，图片就传不进去了（真机同样会踩）
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      await handleFiles(files);
    });

    /* 文件区 */
    const addFileBtn = $('#btnAddFile');
    if (addFileBtn) addFileBtn.addEventListener('click', () => $('#docFile').click());
    const docFile = $('#docFile');
    if (docFile) {
      docFile.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        await handleDocs(files);
      });
    }
    const weFiles = $('#weFiles');
    if (weFiles) {
      weFiles.addEventListener('click', (e) => {
        const del = e.target.closest('[data-filedel]');
        if (!del || !W.edit) return;
        const idx = Number(del.dataset.filedel);
        W.edit.files.splice(idx, 1);
        renderEditFiles();
        B().toast('已移除这个文件');
      });
    }

    $('#weToolbar').addEventListener('pointerdown', (e) => {
      // 避免点工具栏时输入框失焦、选区丢失
      if (e.target.closest('button')) e.preventDefault();
    });
    $('#weToolbar').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cmd]');
      if (!btn) return;
      saveSelection();
      exec(btn.dataset.cmd);
    });
    document.addEventListener('selectionchange', () => {
      if ($('#page-work-edit').hidden) return;
      const s = sel();
      if (s && s.rangeCount && !s.isCollapsed) W.selRange = s.getRangeAt(0).cloneRange();
    });

    /* 抽屉里的动作 */
    $('#paneBody').addEventListener('click', (e) => {
      const row = e.target.closest('[data-wact]');
      if (row) {
        const act = row.dataset.wact;
        if (act === 'move-cancel') { closePane(); return; }
        if (act === 'move-save') {
          const sel = $('#moveSelect');
          const target = sel ? sel.value : '';
          const id = W.cardMenuId;
          W.cardMenuId = null;
          closePane();
          if (id && target) moveItemTo(id, target);
          return;
        }
        const id = W.cardMenuId;
        if (act === 'add-cat') { closePane(); addCategory(); return; }
        if (act === 'add-post') { closePane(); openEdit(null); return; }
        if (act === 'move-post') {
          if (!id) { closePane(); return; }
          openMoveSheet(id);
          return;
        }
        if (act === 'edit-post') {
          closePane();
          const it = id ? findItem(id) : null;
          if (it) openEdit(it);
          return;
        }
        if (act === 'del-post') {
          W.cardMenuId = null;
          closePane();
          if (id) removeItem(id);
          return;
        }
        closePane();
        return;
      }
      const sizeBtn = e.target.closest('[data-setsize]');
      if (sizeBtn) {
        const px = Number(sizeBtn.dataset.setsize);
        closePane();
        restoreSelection();
        applyStyle({ fontSize: px + 'px' });
        return;
      }
      const colorBtn = e.target.closest('[data-setcolor]');
      if (colorBtn) {
        const c = colorBtn.dataset.setcolor;
        closePane();
        restoreSelection();
        if (applyStyle({ color: c })) {
          const dot = $('#tbColorDot');
          if (dot) dot.style.background = c;
        }
        return;
      }
    });

    renderRail();
  }

  function openLightbox(src) {
    $('#lightboxImg').src = src;
    $('#lightbox').hidden = false;
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('#lightbox') && !e.target.closest('#lightboxImg')) {
      $('#lightbox').hidden = true;
    }
    if (e.target.id === 'lightboxImg') $('#lightbox').hidden = true;
  });

  window.WorkCenter = WorkCenter;
})();
