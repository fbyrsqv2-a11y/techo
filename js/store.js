/* 保存: iPhone の中(IndexedDB)。使えないときは localStorage */
'use strict';
T.store = (function () {
  let db = null;
  const mem = Object.create(null);
  const timers = Object.create(null);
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

  // 書き込みは 0.3 秒まとめてから
  function set(key, val) {
    mem[key] = val;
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
  async function dump() {
    await flushAll();
    const out = {};
    if (db) {
      const keys = await req(os('readonly').getAllKeys());
      const vals = await req(os('readonly').getAll());
      keys.forEach((k, i) => { out[k] = vals[i]; });
    } else {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(LS)) out[k.slice(LS.length)] = JSON.parse(localStorage.getItem(k));
      }
    }
    return out;
  }
  async function restore(data) {
    Object.keys(timers).forEach(k => clearTimeout(timers[k]));
    if (db) {
      await req(os('readwrite').clear());
      for (const k of Object.keys(data)) await req(os('readwrite').put(data[k], k));
    } else {
      Object.keys(localStorage).filter(k => k.startsWith(LS)).forEach(k => localStorage.removeItem(k));
      for (const k of Object.keys(data)) localStorage.setItem(LS + k, JSON.stringify(data[k]));
    }
  }

  return { init, get, peek, set, temp, drop, flushAll, dump, restore };
})();
