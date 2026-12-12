/* ============================================================================
   智慧工作综合系统 · 手机版 2.0.0 · 本地存储层
   ---------------------------------------------------------------------------
   2.0.0 起支持多份文档，各存各的，互不影响：
     meta   —— 主密码盐 + 校验串
     vault  —— 密码中心（1.0.x 的老数据就在这份里，格式未变 → 升级不丢数据）
     work   —— 工作中心（分类 + 卡片 + 图片）
     stats  —— 浏览次数（首页"经常浏览"用）
     bio    —— Face ID 解锁用的本地凭据（不用时可随时删除）
   每份文档整体加密（AES-256-GCM）后落盘，并各自滚动保留 6 份快照。
   数据存在浏览器 IndexedDB，和网页文件完全分离 → 更新应用不影响数据。
   ========================================================================= */
(function () {
  'use strict';

  const DB_NAME = 'zhihuigongzuo_vault';
  const DB_VERSION = 1;
  const STORE = 'docs';
  const BACKUP_KEEP = 6;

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

  const LocalStore = {
    name: '本机存储',
    BACKUP_KEEP,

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

    async hasVault() {
      const meta = await LocalStore.get('meta');
      return !!(meta && meta.salt);
    },

    /** 写入并保留该文档的滚动快照（bak:<文档>:<时间>） */
    async putWithBackup(key, value) {
      await LocalStore.put(key, value);
      if (key === 'meta' || key === 'bio' || key === 'stats') return true;
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await LocalStore.put('bak:' + key + ':' + stamp, value);
        const all = (await LocalStore.keys())
          .filter((k) => String(k).startsWith('bak:' + key + ':'))
          .sort();
        const extra = all.length - BACKUP_KEEP;
        for (let i = 0; i < extra; i++) await LocalStore.del(all[i]);
      } catch (e) { /* 快照失败不影响主流程 */ }
      return true;
    },

    async listBackups(docKey) {
      const prefix = 'bak:' + (docKey || 'vault') + ':';
      const all = (await LocalStore.keys())
        .filter((k) => String(k).startsWith(prefix)).sort().reverse();
      const out = [];
      for (const k of all) {
        const v = await LocalStore.get(k);
        out.push({
          key: k,
          at: String(k).slice(prefix.length),
          entries: (v && v.entries ? v.entries.length : 0),
        });
      }
      return out;
    },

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
