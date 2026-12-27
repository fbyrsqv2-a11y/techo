/* 保存: iPhone の中(IndexedDB)。使えないときは localStorage */
'use strict';
T.store = (function () {
  let db = null;
  const mem = Object.create(null);
  const timers = Object.create(null);
  const vers = Object.create(null); // 中身を変えた回数(写しが古くなったかを見る)
  const LS = 'techo:';
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const os = mode => db.transaction('kv', mode).objectStore('kv');

  async function init() {
    try {
      if (window.indexedDB) {
        const r = indexedDB.open('techo', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        db = await req(r);
      }
    } catch (e) { db = null; }
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* なくてもよい */ }
  }

  async function load(key) {
    if (db) return req(os('readonly').get(key));
    const s = localStorage.getItem(LS + key);
    return s == null ? undefined : JSON.parse(s);
  }

  // 読み込み(2回目からはメモリから)
  async function get(key, def) {
    if (key in mem) return mem[key];
    let v;
    try { v = await load(key); } catch (e) { v = undefined; }
    if (!(key in mem)) mem[key] = v === undefined ? def : v;
    return mem[key];
  }
  const peek = key => mem[key];
  // prefix で始まるものを全部 [[key, 値]...](メモリには残さない)
  async function scan(prefix) {
    if (db) { const r = IDBKeyRange.bound(prefix, prefix + '\uffff'), o = os('readonly'), [k, v] = await Promise.all([req(o.getAllKeys(r)), req(o.getAll(r))]); return k.map((x, i) => [x, v[i]]); }
    return Object.keys(localStorage).filter(k => k.startsWith(LS + prefix)).map(k => [k.slice(LS.length), JSON.parse(localStorage.getItem(k))]);
  }
  const ver = key => vers[key] || 0;

  // 書き込みは 0.3 秒まとめてから
  function set(key, val) {
    mem[key] = val;
    vers[key] = ver(key) + 1;
    clearTimeout(timers[key]);
    timers[key] = setTimeout(() => write(key), 300);
  }
  const temp = (key, val) => { mem[key] = val; };    // 保存しない一時データ
  const drop = key => { delete mem[key]; };

  async function write(key) {
    clearTimeout(timers[key]);
    delete timers[key];
    const v = mem[key];
    try {
      if (db) await req(v === undefined ? os('readwrite').delete(key) : os('readwrite').put(v, key));
      else if (v === undefined) localStorage.removeItem(LS + key);
      else localStorage.setItem(LS + key, JSON.stringify(v));
    } catch (e) {
      console.error(e);
      T.toast('保存できませんでした。空き容量を確かめてください');
    }
  }
  const flushAll = () => Promise.all(Object.keys(timers).map(write));
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });

  // バックアップ用: 全部を取り出す / 全部を置きかえる
  // Google の中継の URL・合言葉と読んだ予定は、この端末だけのもの。書き出さない・読み込みで消さない・ファイルから入れない
  const PRIVATE = ['gconf', 'gcal'];
  const mine = k => !PRIVATE.includes(k);
  async function dump() {
    await flushAll();
    const out = {};
    if (db) {
      const keys = await req(os('readonly').getAllKeys());
      const vals = await req(os('readonly').getAll());
      keys.forEach((k, i) => { if (mine(k)) out[k] = vals[i]; });
    } else {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(LS) && mine(k.slice(LS.length))) out[k.slice(LS.length)] = JSON.parse(localStorage.getItem(k));
      }
    }
    return out;
  }
  async function restore(data) {
    Object.keys(timers).forEach(k => clearTimeout(timers[k]));
    const keys = Object.keys(data).filter(mine);
    if (db) {
      for (const k of (await req(os('readonly').getAllKeys())).filter(mine)) await req(os('readwrite').delete(k));
      for (const k of keys) await req(os('readwrite').put(data[k], k));
    } else {
      Object.keys(localStorage).filter(k => k.startsWith(LS) && mine(k.slice(LS.length))).forEach(k => localStorage.removeItem(k));
      for (const k of keys) localStorage.setItem(LS + k, JSON.stringify(data[k]));
    }
  }

  return { init, get, peek, scan, ver, set, temp, drop, flushAll, dump, restore };
})();
