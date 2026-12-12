/* ============================================================================
   智慧工作综合系统 · 手机版 2.0.0 · 工作中心
   ---------------------------------------------------------------------------
   布局参照外卖软件：左侧一级分类标签（可编辑/长按删除/拖拽排序），右侧一行一个卡片。
   卡片：固定高 132px（402 宽机型 126px），标题 / 正文（最多 3 行，超出用……）/ 左下日期。
   卡片详情：整页，返回回到上次浏览位置；图片左右滑动、点开全屏、右下角 1/4 页码；
             图片占屏幕 1/4 高，正文单独滚动（标题与图片不跟随）。
   编辑页：标题可改；图片可删可加；正文是 WPS 风格富文本（字号/粗细/下划线/颜色/列表）。
   数据：work 文档（加密后存本机），中转站固定不可删不可移。
   ========================================================================= */
(function () {
  'use strict';

  const INBOX = '__inbox__';
  const MAX_IMAGES = 9;
  const IMG_MAX_DIM = 1600;
  const IMG_QUALITY = 0.72;

  const W = {
    doc: null,
    cat: INBOX,
    editMode: false,
    armedId: null,
    viewItem: null,
    edit: null,
    scrollByCat: {},
    lastListScroll: 0,
    dirty: false,
    pressTimer: null,
    pressTarget: null,
    drag: null,
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const B = () => window.AppBridge;
  const uid = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function todayShort(ts) {
    if (!ts) return '';
    const d = new Date(String(ts).replace(' ', 'T'));
    if (isNaN(d.getTime())) return String(ts);
    const p = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const same = d.toDateString() === now.toDateString();
    if (same) return '今天 ' + p(d.getHours()) + ':' + p(d.getMinutes());
    const yest = new Date(now.getTime() - 86400000);
    if (d.toDateString() === yest.toDateString()) return '昨天';
    if (d.getFullYear() === now.getFullYear()) return p(d.getMonth() + 1) + '-' + p(d.getDate());
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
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
    W.dirty = false;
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

  /* ------------------------------------------------------------ 左侧分类栏 */
  function injectIcons() {
    return '' +
      '<svg class="rail-lock" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="5" y="10.2" width="14" height="9.6" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
      '<path d="M8.4 10.2V8.2a3.6 3.6 0 0 1 7.2 0v2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '</svg>';
  }

  function renderRail() {
    const rail = $('#workRail');
    const chips = [];
    chips.push('<button class="rail-chip is-fixed' + (W.cat === INBOX ? ' is-active' : '') +
      '" data-cat="' + INBOX + '" type="button">' + injectIcons() + '中转站</button>');
    W.doc.categories.forEach((c) => {
      chips.push('<button class="rail-chip' + (W.cat === c.id ? ' is-active' : '') +
        '" data-cat="' + esc(c.id) + '" type="button">' + esc(c.name) + '</button>');
    });
    rail.innerHTML = chips.join('');
    const railWrap = rail.parentElement;
    railWrap.classList.toggle('is-editing', W.editMode);
    const btn = $('#btnRailEdit');
    btn.textContent = W.editMode ? '完成' : '编辑';
    btn.classList.toggle('is-done', W.editMode);
  }

  /* ------------------------------------------------------------ 右侧卡片 */
  function cardHtml(item) {
    const body = plainBody(item.body);
    const imgs = (item.images || []).length;
    return '' +
      '<article class="wcard" data-id="' + esc(item.id) + '">' +
        '<h3 class="wcard-title">' + esc(item.title || '未命名') + '</h3>' +
        (body ? '<div class="wcard-body">' + esc(body) + '</div>' : '') +
        '<div class="wcard-date">' + esc(todayShort(item.updated_at)) +
          (imgs ? ' · ' + imgs + ' 张图' : '') + '</div>' +
        '<button class="wcard-del" data-del="' + esc(item.id) + '" type="button" aria-label="删除">' +
          '<svg viewBox="0 0 24 24"><path d="M5 7h14M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7M6.6 7l.8 11.2A1.8 1.8 0 0 0 9.2 20h5.6a1.8 1.8 0 0 0 1.8-1.8L17.4 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</button>' +
      '</article>';
  }

  function renderCards() {
    const list = itemsOf(W.cat);
    const wrap = $('#workCards');
    const emptyEl = $('#workEmpty');
    if (!list.length) {
      wrap.innerHTML = '';
      emptyEl.hidden = false;
      $('#workEmptyText').textContent = W.cat === INBOX
        ? '中转站是空的。删除分类后，该分类下的内容会自动移到这里'
        : '「' + catName(W.cat) + '」还没有内容，点右上角 ＋ 新增内容';
    } else {
      emptyEl.hidden = true;
      wrap.innerHTML = list.map(cardHtml).join('');
    }
    const sc = $('#workListWrap');
    const keep = W.scrollByCat[W.cat] || 0;
    sc.scrollTop = keep;
    W.lastListScroll = keep;
  }

  function render() {
    renderRail();
    renderCards();
  }

  /* ------------------------------------------------------------ 新增分类 / 内容 */
  async function addCategory() {
    const name = await B().dialog({
      title: '新增分类',
      text: '给这个分类起个名字（例如：常用技巧、电脑维护）',
      okText: '创建',
      input: { placeholder: '分类名称' },
    });
    if (!name) return;
    const cat = { id: uid(), name: String(name).slice(0, 12), created_at: B().nowText() };
    W.doc.categories.push(cat);
    W.cat = cat.id;
    await persist();
    render();
    B().toast('已新增分类「' + cat.name + '」');
  }

  async function deleteCategory(catId) {
    if (catId === INBOX) { B().toast('中转站不能删除'); return; }
    const cat = W.doc.categories.find((c) => c.id === catId);
    if (!cat) return;
    const n = W.doc.items.filter((i) => (i.catId || INBOX) === catId).length;
    const ok = await B().dialog({
      title: '删除分类「' + cat.name + '」？',
      text: n ? '该分类下的 ' + n + ' 条内容会自动移到「中转站」，不会丢。' : '这个分类下还没有内容。',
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
    B().toast(n ? '已删除，' + n + ' 条内容已进中转站' : '已删除分类');
  }

  /* ------------------------------------------------------------ 详情页 */
  function openItem(id) {
    const item = findItem(id);
    if (!item) return;
    W.viewItem = item;
    W.scrollByCat[W.cat] = $('#workListWrap').scrollTop;
    $('#wdTitle').textContent = item.title || '未命名';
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
    $('#wdBody').innerHTML = item.body || '';
    $('#wdBody').scrollTop = 0;
    $('#page-work-detail').hidden = false;
    B().bumpView('wk', item.id, item.title || '未命名');
  }

  function closeDetail() {
    $('#page-work-detail').hidden = true;
    W.viewItem = null;
    renderCards();
    const sc = $('#workListWrap');
    sc.scrollTop = W.scrollByCat[W.cat] || 0;
  }

  /* ------------------------------------------------------------ 编辑页 */
  function openEdit(item) {
    const base = item || { id: null, catId: W.cat === INBOX ? INBOX : W.cat, title: '', body: '', images: [] };
    W.edit = {
      id: base.id,
      catId: base.catId || W.cat,
      images: (base.images || []).slice(),
      created_at: base.created_at || B().nowText(),
    };
    $('#weTitle').textContent = base.title || '';
    $('#weBody').innerHTML = base.body || '';
    $('#weStrip').scrollLeft = 0;
    renderEditStrip();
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

  function closeEdit() {
    const changed = W.edit && (
      ($('#weTitle').textContent || '') !== (findItem(W.edit.id) && findItem(W.edit.id).title || '') ||
      ($('#weBody').innerHTML || '') !== (findItem(W.edit.id) && findItem(W.edit.id).body || '') ||
      (W.edit.images || []).join('|') !== (((findItem(W.edit.id) || {}).images) || []).join('|'));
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
        images: W.edit.images.slice(), created_at: ts, updated_at: ts,
      };
      W.doc.items.push(item);
    } else {
      item.title = title;
      item.body = body;
      item.images = W.edit.images.slice();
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

  /* ------------------------------------------------------------ 富文本命令 */
  function sel() { return window.getSelection(); }

  function applyStyle(props) {
    const s = sel();
    if (!s || !s.rangeCount || s.isCollapsed) {
      B().toast('先选中要设置格式的文字');
      return;
    }
    const range = s.getRangeAt(0);
    const span = document.createElement('span');
    Object.keys(props).forEach((k) => { span.style[k] = props[k]; });
    try {
      span.appendChild(range.extractContents());
      range.insertNode(span);
    } catch (e) {
      B().toast('这段选区的格式暂不支持');
      return;
    }
    s.removeAllRanges();
    const r2 = document.createRange();
    r2.selectNodeContents(span);
    s.addRange(r2);
    $('#weBody').focus();
  }

  function currentFontSize() {
    const s = sel();
    let node = s && s.anchorNode;
    if (!node) return 15;
    if (node.nodeType === 3) node = node.parentElement;
    const px = parseFloat(getComputedStyle(node).fontSize) || 15;
    return Math.round(px);
  }

  function exec(cmd) {
    const body = $('#weBody');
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
      case 'size-up': applyStyle({ fontSize: Math.min(30, currentFontSize() + 2) + 'px' }); break;
      case 'size-down': applyStyle({ fontSize: Math.max(11, currentFontSize() - 2) + 'px' }); break;
      case 'color-y': applyStyle({ backgroundColor: '#FFF0BF' }); break;
      case 'color-r': applyStyle({ color: '#F04438' }); break;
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
      if (fuzzy(item.title, q) || fuzzy(body, q) || fuzzy(cname, q)) {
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

  /* ------------------------------------------------------------ 交互绑定 */
  function longPress(node, onLong) {
    let timer = null;
    let sx = 0;
    let sy = 0;
    const clear = () => { clearTimeout(timer); timer = null; };
    node.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      sx = e.clientX; sy = e.clientY;
      clear();
      timer = setTimeout(() => { timer = null; onLong(e); }, 520);
    }, { passive: true });
    node.addEventListener('pointermove', (e) => {
      if (!timer) return;
      if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) clear();
    }, { passive: true });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) =>
      node.addEventListener(ev, clear, { passive: true }));
  }

  function armCard(id) {
    W.armedId = id;
    $$('.wcard').forEach((el) => el.classList.toggle('is-armed', el.dataset.id === id));
  }

  function disarmCards() {
    W.armedId = null;
    $$('.wcard').forEach((el) => el.classList.remove('is-armed'));
  }

  async function removeItem(id) {
    const el = document.querySelector('.wcard[data-id="' + id + '"]');
    const item = findItem(id);
    if (!item) return;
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

  /* 编辑模式下拖拽排序 */
  function bindDrag() {
    const rail = $('#workRail');
    rail.addEventListener('pointerdown', (e) => {
      if (!W.editMode) return;
      const chip = e.target.closest('.rail-chip');
      if (!chip || chip.classList.contains('is-fixed')) return;
      e.preventDefault();
      const rect = chip.getBoundingClientRect();
      const siblings = Array.from(rail.querySelectorAll('.rail-chip:not(.is-fixed)'));
      W.drag = {
        el: chip,
        startY: e.clientY,
        rect,
        siblings,
        pointerId: e.pointerId,
        origin: chip.dataset.cat,
      };
      chip.classList.add('is-dragging');
      chip.setPointerCapture && chip.setPointerCapture(e.pointerId);
    });

    rail.addEventListener('pointermove', (e) => {
      if (!W.drag) return;
      e.preventDefault();
      const dy = e.clientY - W.drag.startY;
      W.drag.el.style.transform = 'translateY(' + dy + 'px)';
      // 与兄弟节点比较，实时换位
      const chips = Array.from(rail.querySelectorAll('.rail-chip:not(.is-fixed)'));
      const dragged = W.drag.el;
      const mid = dragged.getBoundingClientRect().top + dragged.getBoundingClientRect().height / 2;
      chips.forEach((c) => {
        if (c === dragged) return;
        const r = c.getBoundingClientRect();
        const cMid = r.top + r.height / 2;
        if (mid > cMid && dragged.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) {
          rail.insertBefore(dragged, c.nextSibling);
          W.drag.startY = e.clientY - (dragged.getBoundingClientRect().top - r.top);
        } else if (mid < cMid && dragged.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_PRECEDING) {
          rail.insertBefore(dragged, c);
          W.drag.startY = e.clientY;
        }
      });
    }, { passive: false });

    const endDrag = async () => {
      if (!W.drag) return;
      const dragged = W.drag.el;
      dragged.classList.remove('is-dragging');
      dragged.style.transform = '';
      const order = Array.from(rail.querySelectorAll('.rail-chip:not(.is-fixed)'))
        .map((c) => c.dataset.cat);
      const map = new Map(W.doc.categories.map((c) => [c.id, c]));
      const next = order.map((id) => map.get(id)).filter(Boolean);
      const changed = next.some((c, i) => c.id !== W.doc.categories[i].id);
      W.drag = null;
      if (changed) {
        W.doc.categories = next;
        await persist();
        B().toast('分类顺序已更新');
      }
    };
    rail.addEventListener('pointerup', endDrag);
    rail.addEventListener('pointercancel', endDrag);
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

    search,

    openById,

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
          name: String(c.name || '分类').slice(0, 12),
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
          created_at: it.created_at || B().nowText(),
          updated_at: it.updated_at || B().nowText(),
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

    /* 首页/搜索跳转过来时用：切到工作中心并打开详情 */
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
      if (!chip || W.drag) return;
      if (W.editMode) return;                 // 编辑模式下点选不切分类
      W.scrollByCat[W.cat] = $('#workListWrap').scrollTop;
      W.cat = chip.dataset.cat;
      disarmCards();
      render();
    });

    longPress(rail, (e) => {
      const chip = e.target.closest('.rail-chip');
      if (!chip || W.editMode) return;
      if (chip.classList.contains('is-fixed')) {
        chip.classList.add('is-shaking');
        setTimeout(() => chip.classList.remove('is-shaking'), 700);
        B().toast('中转站固定，不能删除');
        return;
      }
      chip.classList.add('is-shaking');
      setTimeout(() => chip.classList.remove('is-shaking'), 700);
      if (navigator.vibrate) navigator.vibrate(18);
      deleteCategory(chip.dataset.cat);
    });

    $('#btnRailEdit').addEventListener('click', () => {
      W.editMode = !W.editMode;
      disarmCards();
      renderRail();
      B().toast(W.editMode ? '按住分类上下拖动可调整顺序' : '已保存分类顺序');
    });

    bindDrag();

    /* 卡片：点开详情；长按显示删除按钮 */
    const cards = $('#workCards');
    cards.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) {
        e.stopPropagation();
        removeItem(del.dataset.del);
        return;
      }
      const card = e.target.closest('.wcard');
      if (!card) return;
      if (card.classList.contains('is-armed')) { disarmCards(); return; }
      openItem(card.dataset.id);
    });
    longPress(cards, (e) => {
      const card = e.target.closest('.wcard');
      if (!card) return;
      if (navigator.vibrate) navigator.vibrate(18);
      armCard(card.dataset.id);
    });
    cards.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.wcard')) disarmCards();
    }, { passive: true });

    /* 顶部：搜索 / 加号 */
    $('#btnWorkSearch').addEventListener('click', () => window.AppBridge.openSearch('work'));
    $('#btnWorkAdd').addEventListener('click', () => {
      const body = $('#paneBody');
      $('#paneTitle').textContent = '添加';
      body.innerHTML = '' +
        '<button class="action-row" data-act="add-cat" type="button">' +
          '<span class="ar-ico"><svg viewBox="0 0 24 24"><path d="M4 7.5h9M4 12h9M4 16.5h6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/><path d="M17.5 9.5v7M14 13h7" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" fill="none"/></svg></span>' +
          '<span><b>新增分类</b><i>在左侧导航栏加一个一级分类</i></span></button>' +
        '<button class="action-row" data-act="add-item" type="button">' +
          '<span class="ar-ico"><svg viewBox="0 0 24 24"><rect x="4" y="4.6" width="16" height="14.8" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 9.5h8M8 13h8M8 16.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg></span>' +
          '<span><b>新增内容</b><i>加到「' + esc(catName(W.cat)) + '」分类下</i></span></button>';
      $('#sheetMask').hidden = false;
      $('#paneSheet').hidden = false;
    });

    /* 详情页 */
    $('#wdBack').addEventListener('click', closeDetail);
    $('#wdEdit').addEventListener('click', () => { if (W.viewItem) openEdit(W.viewItem); });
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
    $('#weToolbar').addEventListener('pointerdown', (e) => {
      // 避免点工具栏时输入框失焦、选区丢失
      if (e.target.closest('button')) e.preventDefault();
    });
    $('#weToolbar').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cmd]');
      if (!btn) return;
      exec(btn.dataset.cmd);
    });

    /* 从动作表里分发 */
    $('#paneBody').addEventListener('click', (e) => {
      const row = e.target.closest('[data-act]');
      if (!row) return;
      const act = row.dataset.act;
      $('#sheetMask').hidden = true;
      $('#paneSheet').hidden = true;
      if (act === 'add-cat') addCategory();
      if (act === 'add-item') openEdit(null);
    });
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
