/* ==== 待办事项（todo.js）====
   ---------------------------------------------------------------------------
   数据：todo 文档（加密后存本机），结构 { v: 1, items: [...] }，格式一次冻结。
   两种事项类型：
     · 传达（chuanda）：受理进度只有「待传达 / 已传达」
     · 自办（ziban）  ：受理进度有「待办理 / 已办结 / 已转办」
   顶部分类口径：受理中 = pending；已办结 = sent / done；已转办 = moved；全部 = 全部。
   三个动作：传达（仅传达类且待受理）、办结（仅自办类且待受理）、转办（待受理时可用），
             点击可用按钮一律先弹二次确认，确认后才写入并记 done_at = 当前时间。
   本文件只负责 #page-todo 一个页面：
     · 所有点击统一走自定义属性 data-td（绝不使用 app.js 的 data-act）
     · 抽屉复用 #sheetMask / #paneSheet / #paneTitle / #paneBody
     · 卡片左滑由本文件用 pointer 事件自己实现（横向位移明显大于纵向才拦截）
   ========================================================================== */
(function () {
  'use strict';

  const DOC = 'todo';
  const SCOPES = ['active', 'done', 'moved', 'all'];
  const TYPE_TEXT = { chuanda: '传达', ziban: '自办' };
  const TYPE_CLASS = { chuanda: 'is-chuanda', ziban: 'is-ziban' };
  const ACT_TEXT = { send: '传达', finish: '办结', move: '转办' };
  const SWIPE_TH = 60;        // 左滑超过这么多像素就算展开
  const SWIPE_FALLBACK = 128; // 量不到 .tswipe-actions 宽度时的兜底值

  const W = {
    doc: null,
    scope: 'active',
    editId: '',                 // 正在编辑的事项 id；空串 = 新增
    formType: 'chuanda',        // 表单里当前选中的事项类型
    pane: { kind: '', id: '' }, // 抽屉当前内容：detail / pending / form
    openSwipe: null,            // 当前展开的 .tswipe 节点
    swipe: null,                // 正在进行的滑动手势
    swipeBlock: 0,              // 刚滑完，忽略紧随其后的那一次 click
  };

  const B = () => window.AppBridge;
  const $ = (s) => document.querySelector(s);

  /* AppBridge.esc 转义（万一 AppBridge 还没就绪，用同规则兜底） */
  const esc = (s) => {
    const b = B();
    if (b && typeof b.esc === 'function') return b.esc(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  const toast = (msg) => {
    const b = B();
    if (b && typeof b.toast === 'function') b.toast(msg);
  };

  const uid = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const pad2 = (n) => (n < 10 ? '0' : '') + n;

  function nowText() {
    const b = B();
    if (b && typeof b.nowText === 'function') return b.nowText();
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  /* ------------------------------------------------------------ 时间处理 */
  /* iOS Safari 不认 'YYYY-MM-DD HH:MM:SS'，必须换成 'T' 分隔 */
  function parseTs(s) {
    const t = String(s == null ? '' : s).trim();
    if (!t) return null;
    const d = new Date(t.indexOf('T') >= 0 ? t : t.replace(' ', 'T'));
    if (isNaN(d.getTime())) return null;
    return d;
  }

  /* 统一显示成 'YYYY-MM-DD HH:MM'（不显示秒） */
  function shortTs(s) {
    const d = parseTs(s);
    if (!d) return String(s == null ? '' : s);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function datePart(s) {
    const m = /(\d{4}-\d{2}-\d{2})/.exec(String(s == null ? '' : s));
    return m ? m[1] : '';
  }

  function timePart(s) {
    const m = /(\d{2}:\d{2})/.exec(String(s == null ? '' : s));
    return m ? m[1] : '';
  }

  /* 期限文案：实时按当前时间算 —— 无限期 / 已超时 / 剩 N 时 / 剩 N 天 */
  function dueInfo(dueAt) {
    const d = parseTs(dueAt);
    if (!d) return { text: '无限期', urgent: false };
    const diff = d.getTime() - Date.now();
    if (diff <= 0) return { text: '已超时', urgent: true };
    if (diff < 86400000) {
      const h = Math.max(1, Math.ceil(diff / 3600000));
      return { text: '剩 ' + h + ' 时', urgent: true };
    }
    const day = Math.max(1, Math.ceil(diff / 86400000));
    return { text: '剩 ' + day + ' 天', urgent: true };
  }

  /* ------------------------------------------------------------ 类型 / 进度 */
  const normType = (t) => (t === 'ziban' ? 'ziban' : 'chuanda');

  function normStatus(s, type) {
    const st = String(s == null ? '' : s);
    if (type === 'ziban') {
      if (st === 'done' || st === 'moved') return st;
      if (st === 'sent') return 'done';
      return 'pending';
    }
    if (st === 'sent' || st === 'moved') return st;
    if (st === 'done') return 'sent';
    return 'pending';
  }

  /* 受理进度文案：待传达 / 已传达 / 待办理 / 已办结 / 已转办 */
  function stateText(it) {
    const type = normType(it && it.type);
    const s = normStatus(it && it.status, type);
    if (s === 'moved') return '已转办';
    if (type === 'ziban') return s === 'done' ? '已办结' : '待办理';
    return s === 'sent' ? '已传达' : '待传达';
  }

  /* 动作不可用的原因；空串 = 可用 */
  function blockReason(it, act) {
    const type = normType(it.type);
    const s = normStatus(it.status, type);
    const st = stateText(it);
    if (act === 'send') {
      if (type !== 'chuanda') return '自办事项不用传达，请点「办结」或「转办」';
      if (s !== 'pending') return '该事项' + st + '，不能再传达';
      return '';
    }
    if (act === 'finish') {
      if (type !== 'ziban') return '传达类事项请点「传达」';
      if (s !== 'pending') return '该事项' + st + '，不能再办结';
      return '';
    }
    if (act === 'move') {
      if (s !== 'pending') return '该事项' + st + '，不能再转办';
      return '';
    }
    return '';
  }

  function nextStatus(act) {
    if (act === 'send') return 'sent';
    if (act === 'finish') return 'done';
    return 'moved';
  }

  /* 办结时间只在 已传达 / 已办结 / 已转办 时才有意义 */
  function doneAtText(it) {
    const type = normType(it.type);
    const s = normStatus(it.status, type);
    if (s === 'pending') return '';
    return it.done_at ? shortTs(it.done_at) : '';
  }

  /* ------------------------------------------------------------ 文档读写 */
  function normItem(raw) {
    const it = raw || {};
    const type = normType(it.type);
    const ts = nowText();
    return {
      id: String(it.id),
      title: String(it.title == null ? '' : it.title).slice(0, 30),
      detail: String(it.detail == null ? '' : it.detail),
      type: type,
      status: normStatus(it.status, type),
      created_at: it.created_at ? String(it.created_at) : ts,
      due_at: it.due_at ? String(it.due_at) : '',
      done_at: it.done_at ? String(it.done_at) : '',
      updated_at: it.updated_at ? String(it.updated_at) : ts,
    };
  }

  async function loadDoc() {
    const b = B();
    let raw = null;
    if (b && typeof b.loadDoc === 'function') {
      try { raw = await b.loadDoc(DOC); } catch (e) { raw = null; }
    }
    if (!raw || !Array.isArray(raw.items)) {
      W.doc = { v: 1, items: [] };
    } else {
      W.doc = { v: 1, items: raw.items.filter((i) => i && i.id).map(normItem) };
    }
    return W.doc;
  }

  function notifyChanged() {
    const b = B();
    if (b && typeof b.onDataChanged === 'function') {
      try { b.onDataChanged(); } catch (e) { /* 首页刷新失败不影响待办页 */ }
    }
  }

  async function persist() {
    const b = B();
    if (!b || typeof b.saveDoc !== 'function') return;
    await b.saveDoc(DOC, W.doc);
    notifyChanged();
  }

  /* ------------------------------------------------------------ 数据查询 */
  const items = () => (W.doc && Array.isArray(W.doc.items) ? W.doc.items : []);

  function findItem(id) {
    const list = items();
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  /* created_at 从新到旧（字符串格式固定，直接比字符串就行） */
  function byCreatedDesc(a, b) {
    const c = String(b.created_at || '').localeCompare(String(a.created_at || ''));
    if (c !== 0) return c;
    return String(b.id || '').localeCompare(String(a.id || ''));
  }

  function inScope(it, scope) {
    const s = normStatus(it.status, normType(it.type));
    if (scope === 'active') return s === 'pending';
    if (scope === 'done') return s === 'sent' || s === 'done';
    if (scope === 'moved') return s === 'moved';
    return true;
  }

  const scopeItems = (scope) => items().filter((it) => inScope(it, scope)).sort(byCreatedDesc);
  const pendingSorted = () => scopeItems('active');

  /* ------------------------------------------------------------ 文本工具 */
  /* 卡片里的登记事项只显示一行：换行换空格，多余空白压掉 */
  function oneLine(s) {
    return String(s == null ? '' : s)
      .replace(/\r\n/g, ' ')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 详情里可多行：转义之后把换行换成 <br> */
  function multiLine(s) {
    return esc(String(s == null ? '' : s)).replace(/\r\n|\r|\n/g, '<br>');
  }

  const ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M6 9.6l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* ------------------------------------------------------------ 卡片渲染 */
  function actBtnHtml(it, act, inDetail) {
    const blocked = blockReason(it, act);
    const cls = inDetail ? 'btn btn--ghost' : 'tact-btn';
    const dis = blocked ? ' is-disabled' : '';
    const idAttr = inDetail ? ' data-id="' + esc(it.id) + '"' : '';
    return '<button class="' + cls + dis + '" data-td="act" data-do="' + act + '"' +
      idAttr + ' type="button">' + ACT_TEXT[act] + '</button>';
  }

  function cardHtml(it) {
    const type = normType(it.type);
    const title = String(it.title || '未命名');
    const detail = oneLine(it.detail);
    const doneAt = doneAtText(it);
    return '' +
      '<div class="tswipe" data-id="' + esc(it.id) + '" style="touch-action:pan-y">' +
        '<div class="tswipe-actions">' +
          '<button class="tswipe-btn is-edit" data-td="edit" type="button">编辑</button>' +
          '<button class="tswipe-btn is-del" data-td="del" type="button">删除</button>' +
        '</div>' +
        '<article class="tcard" data-id="' + esc(it.id) + '">' +
          '<div class="tcard-head">' +
            '<h3 class="tcard-title">' + esc(title) + '</h3>' +
            '<span class="tcard-type ' + TYPE_CLASS[type] + '">' + TYPE_TEXT[type] + '</span>' +
          '</div>' +
          '<div class="tcard-rows">' +
            '<div class="trow"><span class="trow-k">登记时间</span>' +
              '<span class="trow-v">' + esc(shortTs(it.created_at)) + '</span></div>' +
            '<div class="trow"><span class="trow-k">登记事项</span>' +
              '<span class="trow-v tcard-body">' + esc(detail) + '</span></div>' +
            '<div class="trow"><span class="trow-k">受理进度</span>' +
              '<span class="trow-v is-state">' + esc(stateText(it)) + '</span></div>' +
            (doneAt
              ? '<div class="trow"><span class="trow-k">办结时间</span>' +
                '<span class="trow-v">' + esc(doneAt) + '</span></div>'
              : '') +
          '</div>' +
          '<button class="tcard-arrow" data-td="detail" type="button" aria-label="展开详情">' +
            ARROW_SVG +
          '</button>' +
          '<div class="tcard-actions">' +
            actBtnHtml(it, 'send', false) +
            actBtnHtml(it, 'finish', false) +
            actBtnHtml(it, 'move', false) +
          '</div>' +
        '</article>' +
      '</div>';
  }

  /* ------------------------------------------------------------ 列表渲染 */
  function emptyText(scope) {
    if (scope === 'done') return '还没有已办结的事项';
    if (scope === 'moved') return '还没有转办的事项';
    return '还没有待办事项，点右上角 ＋ 登记';
  }

  function updateSeg() {
    const seg = $('#todoSeg');
    if (!seg) return;
    const btns = Array.from(seg.querySelectorAll('[data-scope]'));
    btns.forEach((b) => {
      const on = b.dataset.scope === W.scope;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function render() {
    updateSeg();
    const listEl = $('#todoList');
    if (!listEl) return;
    // 重新渲染后旧的滑动状态全部作废
    W.openSwipe = null;
    W.swipe = null;

    const list = scopeItems(W.scope);
    const emptyEl = $('#todoEmpty');
    const emptyTextEl = $('#todoEmptyText');
    if (!list.length) {
      listEl.innerHTML = '';
      if (emptyTextEl) emptyTextEl.textContent = emptyText(W.scope);
      if (emptyEl) emptyEl.hidden = false;
    } else {
      if (emptyEl) emptyEl.hidden = true;
      listEl.innerHTML = list.map(cardHtml).join('');
    }
  }

  /* ------------------------------------------------------------ 抽屉 */
  function openSheet(title, html, kind, id) {
    W.openSwipe = null;
    W.swipe = null;
    W.pane = { kind: kind || '', id: id || '' };
    const t = $('#paneTitle');
    const b = $('#paneBody');
    const mask = $('#sheetMask');
    const sheet = $('#paneSheet');
    if (t) t.textContent = title || '';
    if (b) b.innerHTML = html || '';
    if (mask) mask.hidden = false;
    if (sheet) sheet.hidden = false;
  }

  function closeSheet() {
    const mask = $('#sheetMask');
    const sheet = $('#paneSheet');
    if (mask) mask.hidden = true;
    if (sheet) sheet.hidden = true;
    W.editId = '';
    W.pane = { kind: '', id: '' };
  }

  /* ------------------------------------------------------------ 详情抽屉 */
  function detailHtml(it) {
    const type = normType(it.type);
    const title = String(it.title || '未命名');
    const doneAt = doneAtText(it);
    const dueAt = String(it.due_at || '');
    let rows = '';
    rows += '<div class="trow"><span class="trow-k">登记时间</span>' +
      '<span class="trow-v">' + esc(shortTs(it.created_at)) + '</span></div>';
    rows += '<div class="trow"><span class="trow-k">登记事项</span>' +
      '<span class="trow-v">' + multiLine(it.detail) + '</span></div>';
    rows += '<div class="trow"><span class="trow-k">受理进度</span>' +
      '<span class="trow-v is-state">' + esc(stateText(it)) + '</span></div>';
    if (doneAt) {
      rows += '<div class="trow"><span class="trow-k">办结时间</span>' +
        '<span class="trow-v">' + esc(doneAt) + '</span></div>';
    }
    if (dueAt) {
      const info = dueInfo(dueAt);
      rows += '<div class="trow"><span class="trow-k">期限</span>' +
        '<span class="trow-v is-due">' + esc(shortTs(dueAt)) +
        '（' + esc(info.text) + '）</span></div>';
    }
    return '' +
      '<div class="tdetail-head">' +
        '<h3 class="tdetail-title">' + esc(title) + '</h3>' +
        '<span class="tcard-type ' + TYPE_CLASS[type] + '">' + TYPE_TEXT[type] + '</span>' +
      '</div>' +
      '<div class="tdetail-rows">' + rows + '</div>' +
      '<div class="tdetail-actions">' +
        actBtnHtml(it, 'send', true) +
        actBtnHtml(it, 'finish', true) +
        actBtnHtml(it, 'move', true) +
      '</div>';
  }

  function openDetail(id) {
    const it = findItem(id);
    if (!it) { toast('该事项已不存在'); return; }
    closeOpenSwipe();
    openSheet('待办事项详情', detailHtml(it), 'detail', it.id);
  }

  /* ------------------------------------------------------------ 受理中列表（抽屉里） */
  function renderPendingPane() {
    const list = pendingSorted();
    const inner = list.length
      ? list.map(cardHtml).join('')
      : '<div class="empty"><p>当前没有受理中的事项</p></div>';
    openSheet('受理中的待办事项', '<div class="todo-list">' + inner + '</div>', 'pending', '');
  }

  function openPendingAll() {
    closeOpenSwipe();
    renderPendingPane();
  }

  /* ------------------------------------------------------------ 新增 / 编辑表单 */
  function dueHintText(dateStr, timeStr) {
    if (!dateStr) return '不选就是「无限期」';
    const t = timeStr || '23:59';
    const info = dueInfo(dateStr + ' ' + t + ':00');
    return '期限：' + dateStr + ' ' + t + '（' + info.text + '）';
  }

  function formHtml(it) {
    const editing = !!it;
    const title = it ? String(it.title || '') : '';
    const detail = it ? String(it.detail || '') : '';
    const type = it ? normType(it.type) : 'chuanda';
    W.formType = type;
    const dueAt = it ? String(it.due_at || '') : '';
    const dPart = datePart(dueAt);
    const tPart = timePart(dueAt);
    const hint = dPart ? dueHintText(dPart, tPart) : '不选就是「无限期」';
    return '' +
      '<label class="field"><span class="field-label">标题 <em>*</em></span>' +
        '<input id="tdTitle" type="text" maxlength="30" value="' + esc(title) +
        '" placeholder="例如：上门服务"></label>' +
      '<label class="field"><span class="field-label">登记事项</span>' +
        '<textarea id="tdDetail" rows="3" placeholder="写清楚要办的事，可多行">' +
        esc(detail) + '</textarea></label>' +
      '<div class="field"><span class="field-label">事项类型</span>' +
        '<div class="seg seg--sm" id="tdTypeSeg">' +
          '<button type="button" data-type="chuanda"' +
            (type === 'chuanda' ? ' class="is-active"' : '') + '>传达</button>' +
          '<button type="button" data-type="ziban"' +
            (type === 'ziban' ? ' class="is-active"' : '') + '>自办</button>' +
        '</div>' +
      '</div>' +
      '<div class="field"><span class="field-label">期限</span>' +
        '<div class="field-row">' +
          '<input id="tdDueDate" type="date" value="' + esc(dPart) + '">' +
          '<input id="tdDueTime" type="time" value="' + esc(tPart) + '">' +
        '</div>' +
        '<p class="field-hint" id="tdDueHint">' + esc(hint) + '</p>' +
      '</div>' +
      '<div class="sheet-actions">' +
        '<button class="btn btn--ghost" data-td="cancel" type="button">取消</button>' +
        '<button class="btn btn--primary" data-td="save" type="button">' +
          (editing ? '保存' : '登记') + '</button>' +
      '</div>';
  }

  function openAddForm() {
    W.editId = '';
    closeOpenSwipe();
    openSheet('登记待办事项', formHtml(null), 'form', '');
  }

  function openEdit(id) {
    const it = findItem(id);
    if (!it) { toast('该事项已不存在'); return; }
    W.editId = it.id;
    closeOpenSwipe();
    openSheet('编辑待办事项', formHtml(it), 'form', it.id);
  }

  function setFormType(type) {
    W.formType = normType(type);
    const seg = $('#tdTypeSeg');
    if (!seg) return;
    Array.from(seg.querySelectorAll('[data-type]')).forEach((b) => {
      b.classList.toggle('is-active', b.dataset.type === W.formType);
    });
  }

  function updateDueHint() {
    const hint = $('#tdDueHint');
    if (!hint) return;
    const dEl = $('#tdDueDate');
    const tEl = $('#tdDueTime');
    hint.textContent = dueHintText(dEl ? String(dEl.value || '') : '', tEl ? String(tEl.value || '') : '');
  }

  /* 日期 + 时间 → 'YYYY-MM-DD HH:MM:SS'；没选日期就是无限期 */
  function composeDue() {
    const dEl = $('#tdDueDate');
    const tEl = $('#tdDueTime');
    const d = dEl ? String(dEl.value || '').trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
    let t = tEl ? String(tEl.value || '').trim() : '';
    if (!/^\d{2}:\d{2}/.test(t)) t = '23:59';
    return d + ' ' + t.slice(0, 5) + ':00';
  }

  async function saveForm() {
    if (!W.doc) await loadDoc();
    const titleEl = $('#tdTitle');
    const title = titleEl ? String(titleEl.value || '').trim().slice(0, 30) : '';
    if (!title) { toast('请填写标题'); return; }

    const detailEl = $('#tdDetail');
    const detail = detailEl ? String(detailEl.value || '').replace(/\r\n/g, '\n').trim() : '';
    const type = normType(W.formType);
    const dueAt = composeDue();
    const ts = nowText();
    const editingId = W.editId;

    if (editingId) {
      const it = findItem(editingId);
      if (!it) { toast('该事项已不存在'); closeSheet(); return; }
      if (normType(it.type) !== type) {
        // 换了事项类型，原来的受理进度不再适用，回到「待受理」
        it.status = 'pending';
        it.done_at = '';
      }
      it.title = title;
      it.detail = detail;
      it.type = type;
      it.due_at = dueAt;
      it.updated_at = ts;
      // created_at 首次登记时写入，编辑一律不动
      await persist();
      closeSheet();
      render();
      toast('已保存修改');
      return;
    }

    W.doc.items.push({
      id: uid(),
      title: title,
      detail: detail,
      type: type,
      status: 'pending',
      created_at: ts,
      due_at: dueAt,
      done_at: '',
      updated_at: ts,
    });
    W.scope = 'active';   // 新建的事项一律归入「受理中」
    await persist();
    closeSheet();
    render();
    toast('已登记');
  }

  /* ------------------------------------------------------------ 三个动作 */
  function ask(opt) {
    const b = B();
    if (b && typeof b.dialog === 'function') return b.dialog(opt);
    return Promise.resolve(false);
  }

  async function doAction(id, act) {
    const it = findItem(id);
    if (!it) { toast('该事项已不存在'); return; }
    const why = blockReason(it, act);
    if (why) { toast(why); return; }

    const label = ACT_TEXT[act] || '操作';
    const name = String(it.title || '未命名');
    const next = nextStatus(act);
    const nextText = stateText({ type: normType(it.type), status: next });
    const ok = await ask({
      title: '确认' + label + '？',
      text: '「' + name + '」将标记为「' + nextText + '」，受理进度会跟着变。',
      okText: label,
      cancelText: '取消',
    });
    if (!ok) return;

    const ts = nowText();
    it.status = next;
    it.done_at = ts;
    it.updated_at = ts;
    await persist();
    render();
    refreshPane();
    toast('已' + label + '「' + name + '」');
  }

  /* 抽屉开着的时候，动作/删除之后把抽屉内容也刷新一下 */
  function refreshPane() {
    const kind = W.pane && W.pane.kind;
    if (!kind) return;
    if (kind === 'form') return;
    const sheet = $('#paneSheet');
    if (!sheet || sheet.hidden) return;
    if (kind === 'detail') {
      const it = findItem(W.pane.id);
      if (!it) { closeSheet(); return; }
      const body = $('#paneBody');
      if (body) body.innerHTML = detailHtml(it);
      return;
    }
    if (kind === 'pending') renderPendingPane();
  }

  /* ------------------------------------------------------------ 删除 */
  async function removeItem(id) {
    const it = findItem(id);
    if (!it) { toast('该事项已不存在'); return; }
    const name = String(it.title || '未命名');
    const ok = await ask({
      title: '删除「' + name + '」？',
      text: '删除后不能撤销（备份快照里还能找回）。',
      okText: '删除',
      cancelText: '取消',
      danger: true,
    });
    if (!ok) return;

    W.doc.items = items().filter((i) => i.id !== id);
    W.openSwipe = null;
    await persist();
    render();
    if (W.pane.kind === 'detail' && W.pane.id === id) closeSheet();
    else if (W.pane.kind === 'form' && W.editId === id) closeSheet();
    else refreshPane();
    toast('已删除「' + name + '」');
  }

  /* ------------------------------------------------------------ 左滑交互 */
  function swipeWidth(wrap) {
    const acts = wrap.querySelector('.tswipe-actions');
    const w = acts ? acts.offsetWidth : 0;
    return w > 0 ? w : SWIPE_FALLBACK;
  }

  /* 拖动时关掉过渡（跟手），松手/展开收起时交回给 CSS 里 .tcard 的 transition */
  function applyOffset(wrap, v, animate) {
    const card = wrap.querySelector('.tcard');
    if (!card) return;
    const w = swipeWidth(wrap);
    const val = Math.max(0, Math.min(w, v));
    card.style.transition = animate ? '' : 'none';
    card.style.transform = val > 0 ? 'translateX(-' + val + 'px)' : '';
  }

  function openSwipe(wrap) {
    if (!wrap) return;
    if (W.openSwipe && W.openSwipe !== wrap) closeSwipe(W.openSwipe);
    wrap.classList.add('is-open');
    applyOffset(wrap, swipeWidth(wrap), true);
    W.openSwipe = wrap;
  }

  function closeSwipe(wrap) {
    if (!wrap) return;
    wrap.classList.remove('is-open');
    applyOffset(wrap, 0, true);
    if (W.openSwipe === wrap) W.openSwipe = null;
  }

  function closeOpenSwipe() {
    const open = W.openSwipe;
    W.openSwipe = null;
    if (open) closeSwipe(open);
  }

  function onPointerDown(e) {
    if (e.button && e.button !== 0) return;
    const wrap = e.target && e.target.closest ? e.target.closest('.tswipe') : null;
    if (!wrap) { W.swipe = null; return; }
    if (W.openSwipe && W.openSwipe !== wrap) closeSwipe(W.openSwipe);
    W.swipe = {
      wrap: wrap,
      pid: e.pointerId == null ? 0 : e.pointerId,
      x: e.clientX,
      y: e.clientY,
      axis: '',
      base: wrap.classList.contains('is-open') ? swipeWidth(wrap) : 0,
      v: wrap.classList.contains('is-open') ? swipeWidth(wrap) : 0,
      moved: false,
    };
  }

  function onPointerMove(e) {
    const s = W.swipe;
    if (!s || !s.wrap) return;
    if (e.pointerId != null && s.pid !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';   // 纵向为主就交还给页面滚动
      if (s.axis === 'x' && s.wrap.setPointerCapture) {
        try { s.wrap.setPointerCapture(s.pid); } catch (err) { /* 个别浏览器不支持 */ }
      }
    }
    if (s.axis !== 'x') return;
    e.preventDefault();     // 已经判定是横向滑动，不让页面跟着动
    s.moved = true;
    s.v = Math.max(0, Math.min(swipeWidth(s.wrap), s.base - dx));
    applyOffset(s.wrap, s.v, false);
  }

  function onPointerUp(e) {
    const s = W.swipe;
    if (!s || !s.wrap) { W.swipe = null; return; }
    W.swipe = null;
    if (s.wrap.releasePointerCapture) {
      try { s.wrap.releasePointerCapture(s.pid); } catch (err) { /* 忽略 */ }
    }
    if (s.axis !== 'x') return;
    if (s.moved) W.swipeBlock = Date.now();   // 滑完那一下的 click 不处理
    const w = swipeWidth(s.wrap);
    const th = Math.min(SWIPE_TH, Math.round(w / 2));
    const v = s.v == null ? s.base : s.v;
    if (v >= th) openSwipe(s.wrap);
    else closeSwipe(s.wrap);
  }

  function bindSwipe(box) {
    if (!box) return;
    box.addEventListener('pointerdown', onPointerDown, { passive: true });
    box.addEventListener('pointermove', onPointerMove, { passive: false });
    box.addEventListener('pointerup', onPointerUp, { passive: true });
    box.addEventListener('pointercancel', onPointerUp, { passive: true });
  }

  /* ------------------------------------------------------------ 事件处理 */
  function clickBlocked() {
    if (W.swipeBlock && (Date.now() - W.swipeBlock) < 320) {
      W.swipeBlock = 0;
      return true;
    }
    W.swipeBlock = 0;
    return false;
  }

  function onSegClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-scope]') : null;
    if (!btn) return;
    const sc = btn.dataset.scope;
    if (SCOPES.indexOf(sc) < 0) return;
    W.scope = sc;
    closeOpenSwipe();
    render();
  }

  /* 列表、抽屉里卡片上的 data-td 统一分发 */
  function cardAction(handle, id, doWhat) {
    if (handle === 'edit') { closeOpenSwipe(); openEdit(id); return; }
    if (handle === 'del') { closeOpenSwipe(); removeItem(id); return; }
    if (handle === 'detail') { closeOpenSwipe(); openDetail(id); return; }
    if (handle === 'act') { doAction(id, doWhat); return; }
  }

  function onListClick(e) {
    if (clickBlocked()) return;
    const wrap = e.target && e.target.closest ? e.target.closest('.tswipe') : null;
    const td = e.target && e.target.closest ? e.target.closest('[data-td]') : null;
    if (td && wrap) {
      cardAction(td.dataset.td, wrap.dataset.id || '', td.dataset.do || '');
      return;
    }
    if (wrap) {
      // 点卡片本身：展开着就收起，没展开就什么都不做（详情靠箭头）
      if (wrap.classList.contains('is-open')) closeSwipe(wrap);
      else closeOpenSwipe();
      return;
    }
    closeOpenSwipe();
  }

  function onPaneClick(e) {
    if (clickBlocked()) return;

    const tbtn = e.target && e.target.closest ? e.target.closest('#tdTypeSeg [data-type]') : null;
    if (tbtn) { setFormType(tbtn.dataset.type); return; }

    const td = e.target && e.target.closest ? e.target.closest('[data-td]') : null;
    if (td) {
      const handle = td.dataset.td;
      if (handle === 'save') { saveForm(); return; }
      if (handle === 'cancel') { closeOpenSwipe(); closeSheet(); return; }
      const wrap = e.target.closest('.tswipe');
      let id = td.dataset.id || (wrap ? wrap.dataset.id : '') || '';
      if (!id && W.pane && W.pane.id) id = W.pane.id;
      cardAction(handle, id, td.dataset.do || '');
      return;
    }

    const w2 = e.target && e.target.closest ? e.target.closest('.tswipe') : null;
    if (w2) {
      if (w2.classList.contains('is-open')) closeSwipe(w2);
      else closeOpenSwipe();
      return;
    }
    closeOpenSwipe();
  }

  /* 期限两个输入框改动时，实时更新提示文案 */
  function onPaneEdit(e) {
    const t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'tdDueDate' || t.id === 'tdDueTime') updateDueHint();
  }

  /* app.js 也在 #sheetMask 上监听（负责关抽屉），这里只清理自己的编辑态 */
  function onMaskClick() {
    W.editId = '';
    W.pane = { kind: '', id: '' };
    closeOpenSwipe();
  }

  function onAddClick() {
    openAddForm();
  }

  let bound = false;

  function bind() {
    if (bound) return;
    const list = $('#todoList');
    const seg = $('#todoSeg');
    const addBtn = $('#btnTodoAdd');
    const pane = $('#paneBody');
    if (!list || !seg || !addBtn || !pane) return;   // 页面还没插进来，下次 init 再绑

    bound = true;
    seg.addEventListener('click', onSegClick);
    addBtn.addEventListener('click', onAddClick);
    list.addEventListener('click', onListClick);
    bindSwipe(list);
    pane.addEventListener('click', onPaneClick);
    pane.addEventListener('input', onPaneEdit, { passive: true });
    pane.addEventListener('change', onPaneEdit, { passive: true });
    bindSwipe(pane);

    const mask = $('#sheetMask');
    if (mask) mask.addEventListener('click', onMaskClick, { passive: true });
  }

  /* ------------------------------------------------------------ 对外接口 */
  async function init() {
    await loadDoc();
    bind();
    render();
  }

  async function reload() {
    await loadDoc();
    bind();
    render();
  }

  function pendingCount() {
    return pendingSorted().length;
  }

  function total() {
    return items().length;
  }

  /* 首页 / 概览用：前 n 条受理中的事项 */
  function pendingTop(n) {
    const list = pendingSorted();
    let lim = 5;
    if (n != null) {
      const v = Math.floor(Number(n));
      lim = isNaN(v) ? 0 : Math.max(0, v);
    }
    const out = [];
    for (let i = 0; i < list.length && out.length < lim; i++) {
      const it = list[i];
      const type = normType(it.type);
      const info = dueInfo(it.due_at);
      out.push({
        id: it.id,
        title: String(it.title || '未命名'),
        typeText: TYPE_TEXT[type],
        typeClass: TYPE_CLASS[type],
        dueText: info.text,
        dueUrgent: info.urgent,
        scopeText: stateText(it),
      });
    }
    return out;
  }

  function exportDoc() {
    return JSON.parse(JSON.stringify({ items: items() }));
  }

  /* 合并导入：按 id 去重，不覆盖已有的事项 */
  async function importInto(obj) {
    if (!obj || !Array.isArray(obj.items)) return 0;
    if (!W.doc) await loadDoc();
    const have = {};
    items().forEach((i) => { have[i.id] = true; });
    let added = 0;
    obj.items.forEach((raw) => {
      if (!raw || !raw.id) return;
      const id = String(raw.id);
      if (have[id]) return;
      const it = normItem(raw);
      it.id = id;
      W.doc.items.push(it);
      have[id] = true;
      added++;
    });
    if (added) {
      await persist();
      render();
    }
    return added;
  }

  const TodoCenter = {
    get scope() { return W.scope; },
    set scope(v) {
      if (SCOPES.indexOf(v) < 0) return;
      W.scope = v;
      render();
    },

    init: init,
    render: render,
    reload: reload,
    openAdd: openAddForm,
    openEdit: openEdit,
    openDetail: openDetail,
    openPendingAll: openPendingAll,
    pendingTop: pendingTop,
    pendingCount: pendingCount,
    total: total,
    exportDoc: exportDoc,
    importInto: importInto,
  };

  window.TodoCenter = TodoCenter;
})();
