/* ============================================================================
   智慧工作综合系统 · 云端版 · 加密层
   ---------------------------------------------------------------------------
   零知识设计：主密码和明文密码永远不出这台设备。
   · 主密码 --PBKDF2-SHA256(310000 次, 随机盐)--> 256 位密钥（WebCrypto，不可导出）
   · 每条数据 --AES-256-GCM--> 密文（自带完整性校验，被篡改会解密失败）
   · 云端只存密文：网盘/数据库方即使看到全部数据也解不开
   存储格式： "v1:" + base64( iv(12 字节) || 密文 )
   ========================================================================= */
(function () {
  'use strict';

  const ITERATIONS = 310000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function toB64(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  function fromB64(text) {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function randomB64(n) {
    const buf = new Uint8Array(n);
    crypto.getRandomValues(buf);
    return toB64(buf);
  }

  async function deriveKey(password, saltB64) {
    const base = await crypto.subtle.importKey(
      'raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: fromB64(saltB64), iterations: ITERATIONS, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function encryptText(key, plain) {
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain || ''));
    const out = new Uint8Array(iv.length + ct.byteLength);
    out.set(iv, 0);
    out.set(new Uint8Array(ct), iv.length);
    return 'v1:' + toB64(out);
  }

  async function decryptText(key, blob) {
    if (!blob) return '';
    if (!blob.startsWith('v1:')) return blob;   // 兼容明文（导入的历史数据）
    const raw = fromB64(blob.slice(3));
    if (raw.length < 13) throw new Error('密文长度异常');
    const iv = raw.slice(0, 12);
    const ct = raw.slice(12);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return dec.decode(plain);
  }

  /* 主密码校验串：能解开它 = 主密码正确 */
  const VERIFY_TEXT = 'zhihuigongzuo-vault-v1';

  window.VaultCrypto = {
    ITERATIONS, VERIFY_TEXT,
    b64: toB64, unb64: fromB64, randomB64,
    deriveKey, encryptText, decryptText,
    /* 2.0.0：把一段随机字节变成可直接用的 AES 密钥（Face ID 便捷解锁用） */
    importRawKey: (b64) => crypto.subtle.importKey(
      'raw', fromB64(b64), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    randomKeyB64: () => randomB64(32),
    randomPassword(length, opts) {
      const o = opts || {};
      const pools = [];
      if (o.lower !== false) pools.push('abcdefghijkmnopqrstuvwxyz');
      if (o.upper !== false) pools.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
      if (o.digits !== false) pools.push('23456789');
      if (o.symbols !== false) pools.push('!@#$%^&*-_=+?');
      const all = pools.join('');
      const n = Math.max(6, Math.min(64, length || 16));
      const out = [];
      pools.forEach((p) => out.push(p[crypto.getRandomValues(new Uint32Array(1))[0] % p.length]));
      while (out.length < n) {
        out.push(all[crypto.getRandomValues(new Uint32Array(1))[0] % all.length]);
      }
      for (let i = out.length - 1; i > 0; i--) {
        const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
        const t = out[i]; out[i] = out[j]; out[j] = t;
      }
      return out.slice(0, n).join('');
    },
  };
})();
