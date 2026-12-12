/* ============================================================================
   智慧工作综合系统 · 本地存储后端（手机版默认）
   ---------------------------------------------------------------------------
   为什么要有这一层：
     网页文件（index.html / js / css）是可以随时被"更新"替换的；
     数据绝对不能放在网页里。这里把数据存在浏览器 IndexedDB（独立于应用文件），
     所以更新页面 → 数据丝毫无损。

   加密：主密码 -> PBKDF2 -> AES-256-GCM，落盘前加密；本地也看不到明文。
   与云端后端接口一致：readDoc(key) / writeDoc(key, obj) / removeDoc(key)
   ========================================================================= */
(function () {
  'use strict';

  const DB_NAME = 'zhihuigongzuo_vault';
  const DB_VERSION = 1;
  const STORE = 'docs';
  const BACKUP_KEEP = 6;          // 自动保留最近 6 份文档快照

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(new Error('浏览器不允许本地存储（无痕模式？）'));
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new Error('打开本地数据库失败：' + (req.error && req.error.message)));
      req.onblocked = () => reject(new Error('本地数据库被另一个页面占用，请关闭其它标签页'));
    });
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      try {
        result = fn(store);
      } catch (e) {
        reject(e);
        return;
      }
      t.oncomplete = () => resolve(result && result.__value !== undefined ? result.__value : result);
      t.onerror = () => reject(new Error('本地存储读写失败：' + (t.error && t.error.message)));
      t.onabort = () => reject(new Error('本地存储事务被中断'));
    });
  }

  const LocalStore = {
    name: '本机存储',

    async get(key) {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readonly');
        const req = t.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result ? req.result.value : null);
        req.onerror = () => reject(new Error('读取本地数据失败'));
      });
    },

    async put(key, value) {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        t.objectStore(STORE).put({ key, value, at: Date.now() });
        t.oncomplete = () => resolve(true);
        t.onerror = () => reject(new Error('写入本地数据失败（空间可能已满）'));
      });
    },

    async del(key) {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        t.objectStore(STORE).delete(key);
        t.oncomplete = () => resolve(true);
        t.onerror = () => reject(new Error('删除本地数据失败'));
      });
    },

    async keys() {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readonly');
        const req = t.objectStore(STORE).getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(new Error('读取本地索引失败'));
      });
    },

    /** 查询本机是否已经有密码库（决定显示"新建"还是"解锁"） */
    async hasVault() {
      const meta = await LocalStore.get('meta');
      return !!(meta && meta.salt);
    },

    /** 写入并保留滚动快照，防手滑/防浏览器异常 */
    async putWithBackup(key, value) {
      await LocalStore.put(key, value);
      if (key !== 'vault') return true;
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await LocalStore.put('bak:' + stamp, value);
        const all = (await LocalStore.keys()).filter((k) => String(k).startsWith('bak:')).sort();
        const extra = all.length - BACKUP_KEEP;
        for (let i = 0; i < extra; i++) await LocalStore.del(all[i]);
      } catch (e) { /* 快照失败不影响主流程 */ }
      return true;
    },

    async listBackups() {
      const all = (await LocalStore.keys()).filter((k) => String(k).startsWith('bak:')).sort().reverse();
      const out = [];
      for (const k of all) {
        const v = await LocalStore.get(k);
        out.push({ key: k, at: k.slice(4), entries: (v && v.entries ? v.entries.length : 0) });
      }
      return out;
    },

    /** 估算占用（MB），设置里显示 */
    async usage() {
      try {
        const est = await navigator.storage.estimate();
        return {
          used: Math.round((est.usage || 0) / 1024),
          quota: Math.round((est.quota || 0) / 1024 / 1024),
          persisted: navigator.storage.persisted ? await navigator.storage.persisted() : false,
        };
      } catch (e) {
        return { used: 0, quota: 0, persisted: false };
      }
    },

    /** 申请"持久存储"：手机系统就不会在空间紧张时清掉我们的数据 */
    async requestPersist() {
      try {
        if (navigator.storage && navigator.storage.persist) {
          return await navigator.storage.persist();
        }
      } catch (e) { /* 忽略 */ }
      return false;
    },

    async wipe() {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        t.objectStore(STORE).clear();
        t.oncomplete = () => resolve(true);
        t.onerror = () => reject(new Error('清空本地数据失败'));
      });
    },
  };

  window.LocalStore = LocalStore;
})();
