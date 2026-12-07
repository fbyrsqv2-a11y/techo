/* Googleカレンダー連携(読むだけ)
   自分の Google アカウントに置いた Apps Script(app/google/Code.gs)を中継にして、予定を読む。
   - つなぐ: 中継の URL に a=pair を送ると、最初の1台にだけ合言葉(key)が返る
   - 読む: a=events に合言葉と範囲(ミリ秒)を付けて送る
   - 中継の URL と合言葉(gconf)・読んだ予定(gcal)は、この端末の中だけ。バックアップには入れない */
'use strict';
T.google = (function () {
  const CONF = 'gconf', CACHE = 'gcal';
  const PAST = 2, AHEAD = 12;          // ふだん読む範囲: 2か月前〜12か月先
  const STALE = 10 * 60 * 1000;        // 手帳に戻ったとき、10分たっていたら読みなおす
  const TIMEOUT = 45000;
  const RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/;
  const HOLIDAY = /#holiday@group\.v\.calendar\.google\.com$/;

  // API の色は「クラシック」。いまの Google カレンダーの画面の色(モダン)に置きかえる
  const CAL_COLOR = {
    '#ac725e': '#795548', '#d06b64': '#e67c73', '#f83a22': '#d50000', '#fa573c': '#f4511e', '#ff7537': '#ef6c00', '#ffad46': '#f09300',
    '#42d692': '#009688', '#16a765': '#0b8043', '#7bd148': '#7cb342', '#b3dc6c': '#c0ca33', '#fbe983': '#e4c441', '#fad165': '#f6bf26',
    '#92e1c0': '#33b679', '#9fe1e7': '#039be5', '#9fc6e7': '#4285f4', '#4986e7': '#3f51b5', '#9a9cff': '#7986cb', '#b99aff': '#b39ddb',
    '#c2c2c2': '#616161', '#cabdbf': '#a79b8e', '#cca6ac': '#ad1457', '#f691b2': '#d81b60', '#cd74e6': '#8e24aa', '#a47ae2': '#9e69af'
  };
  const EV_COLOR = { 1: '#7986cb', 2: '#33b679', 3: '#8e24aa', 4: '#e67c73', 5: '#f6bf26', 6: '#f4511e', 7: '#039be5', 8: '#616161', 9: '#3f51b5', 10: '#0b8043', 11: '#d50000' };
  const hex = c => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : '');
  const calColor = c => { const h = hex(c); return CAL_COLOR[h] || h || '#616161'; };

  let conf = null;    // { url, key, sel: { カレンダーID: true/false } }
  let cache = null;   // { cals, events, spans: [[from, to]], at }
  let status = 'off'; // off | ok | busy | err
  let error = '', errCode = '';
  let busy = null, ver = 0, memo = null, failAt = 0;
  const listeners = [];

  async function load() {
    conf = (await T.store.get(CONF, null)) || null;
    cache = (await T.store.get(CACHE, null)) || null;
    status = conf ? 'ok' : 'off';
  }
  const on = () => !!conf;
  const saveConf = () => T.store.set(CONF, conf);
  const saveCache = () => T.store.set(CACHE, cache);

  /* ---------- 通信 ---------- */
  async function call(url, params) {
    const u = url + '?' + new URLSearchParams(params).toString();
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), TIMEOUT);
    let res;
    try { res = await fetch(u, { cache: 'no-store', credentials: 'omit', signal: ac.signal }); }
    catch (e) { throw ac.signal.aborted ? 'timeout' : 'net'; }
    finally { clearTimeout(tm); }
    if (!res.ok) throw 'http';
    const text = await res.text();
    try { return JSON.parse(text); } catch (e) { throw 'html'; }
  }
  const MSG = {
    url: 'URL の形がちがいます。「https://script.google.com/macros/s/…/exec」をそのまま貼ってください。',
    dev: '「…/dev」で終わる URL ではなく、「ウェブアプリ」の「…/exec」で終わる URL を貼ってください。',
    paired: 'この中継は、もうほかの端末とつながっています。Apps Script の画面で「reset」を実行してから、もう一度つないでください。',
    net: '中継に届きませんでした。圏外でないか、公開の設定(アクセスできるユーザー「全員」)を確かめてください。',
    timeout: 'Google の返事が来ませんでした。しばらくしてから、もう一度試してください。',
    http: '中継が見つかりませんでした。URL と、デプロイが残っているかを確かめてください。',
    html: '中継の返事が読めませんでした。公開の設定(実行するユーザー「自分」、アクセスできるユーザー「全員」)を確かめてください。',
    key: '中継とのつながりが切れました(reset した、または中継を作り直した)。「つなぐのをやめる」を押してから、もう一度つないでください。',
    bad: '中継から思わない返事が来ました。中継のコードが最新か確かめてください。'
  };
  const msgOf = e => MSG[e] || MSG.bad;

  async function connect(raw) {
    const url = String(raw || '').trim().replace(/[?#].*$/, '');
    if (/\/dev$/.test(url)) throw msgOf('dev');
    if (!RE.test(url)) throw msgOf('url');
    let r;
    try { r = await call(url, { a: 'pair' }); } catch (e) { throw msgOf(e); }
    if (!r || !r.ok) throw msgOf(r && r.err === 'paired' ? 'paired' : 'bad');
    if (typeof r.key !== 'string' || r.key.length < 32) throw msgOf('bad');
    conf = { url, key: r.key, sel: {} };
    cache = null;
    saveConf();
    status = 'ok';
    await sync();
    changed(true); // 読めなくても、サンプルの予定は外す
    return status === 'ok';
  }

  function disconnect() {
    conf = null;
    cache = null;
    status = 'off';
    error = errCode = '';
    T.store.set(CONF, undefined);
    T.store.set(CACHE, undefined);
    changed(true);
  }

  /* ---------- 読む ---------- */
  const ms = d => T.parse(d).getTime();
  function defaultRange() {
    const t = T.today();
    return [T.addMonths(t, -PAST), T.addDays(T.addMonths(t, AHEAD + 1), -1)];
  }

  function sync(range) {
    if (!conf) return Promise.resolve();
    if (busy) return busy;
    const full = !range, [from, to] = range || defaultRange();
    status = 'busy';
    changed(false);
    busy = (async () => {
      const before = sig();
      try {
        const r = await call(conf.url, { a: 'events', k: conf.key, from: ms(from), to: ms(T.addDays(to, 1)) });
        if (!r || !r.ok) throw r && r.err === 'key' ? 'key' : 'bad';
        merge(r, from, to, full);
        status = 'ok';
        error = errCode = '';
      } catch (e) {
        status = 'err';
        failAt = Date.now();
        errCode = typeof e === 'string' ? e : 'bad';
        error = msgOf(errCode);
      } finally {
        busy = null;
      }
      changed(sig() !== before);
    })();
    return busy;
  }

  const hm = d => `${T.pad(d.getHours())}:${T.pad(d.getMinutes())}`;
  function merge(r, from, to, full) {
    const cals = (r.cals || []).map(c => ({
      id: String(c.id), name: c.primary ? 'メインのカレンダー' : String(c.name || ''), color: calColor(c.color),
      def: c.selected !== false && !c.hidden && !HOLIDAY.test(c.id), holiday: HOLIDAY.test(c.id), err: !!c.err
    }));
    const evs = [];
    for (const e of r.events || []) {
      const cal = cals[e.c];
      if (!cal) continue;
      const o = { src: 'google', cal: cal.id, title: String(e.t || '').trim() || '(タイトルなし)', where: String(e.w || ''), note: String(e.n || ''), color: EV_COLOR[e.k] || '' };
      if (e.d) {
        Object.assign(o, { allDay: true, date: e.d, end: e.e && e.e >= e.d ? e.e : e.d, start: '', endTime: '' });
      } else if (e.s && e.f >= e.s) {
        const a = new Date(e.s), b = new Date(e.f), last = new Date(Math.max(e.s, e.f - 1));
        const endTime = T.ymd(b) !== T.ymd(a) && b.getHours() === 0 && b.getMinutes() === 0 ? '24:00' : hm(b);
        Object.assign(o, { allDay: false, date: T.ymd(a), end: T.ymd(last), start: hm(a), endTime });
      } else continue;
      o.id = 'g:' + e.id + '@' + (e.s || e.d);
      evs.push(o);
    }
    const old = cache && cache.events ? cache.events.filter(e => e.end < from || e.date > to) : [];
    const ids = new Set(evs.map(e => e.id));
    // ふだんの範囲を読みなおしたら、ほかの範囲は「古い」ことにする(見に行ったときに読みなおす。予定は圏外用に残す)
    const now = Date.now();
    cache = { cals, events: old.filter(e => !ids.has(e.id)).concat(evs), spans: full ? [[from, to]] : addSpan(cache ? cache.spans : [], [from, to]), at: now, full: full ? now : (cache && cache.full) || 0 };
    saveCache();
  }
  // 読んだ範囲を覚える(重なる・となり合う範囲はまとめる)
  function addSpan(spans, s) {
    const all = (spans || []).concat([s]).sort((a, b) => a[0].localeCompare(b[0]));
    const out = [];
    for (const x of all) {
      const l = out[out.length - 1];
      if (l && x[0] <= T.addDays(l[1], 1)) { if (x[1] > l[1]) l[1] = x[1]; } else out.push([x[0], x[1]]);
    }
    return out;
  }
  const covered = (a, b) => !!cache && (cache.spans || []).some(s => s[0] <= a && b <= s[1]);

  // 画面に出す日付がまだ読んでいない範囲なら、その前後を読む
  function ensure(a, b) {
    if (!conf || busy || covered(a, b)) return;
    if (status === 'err' && (errCode === 'key' || Date.now() - failAt < 60000)) return; // 読めなかった直後は続けて試さない
    sync([T.addMonths(a, -1), T.addDays(T.addMonths(b, 2), -1)]);
  }
  // 手帳を開いたとき・戻ったとき
  function wake(force) {
    if (!conf) return;
    if (force || !cache || Date.now() - (cache.full || 0) > STALE) sync();
  }

  /* ---------- 画面へ ---------- */
  const isOn = cal => (conf && conf.sel && cal.id in conf.sel ? !!conf.sel[cal.id] : cal.def);
  function setCal(id, v) {
    if (!conf) return;
    conf.sel = Object.assign({}, conf.sel, { [id]: !!v });
    saveConf();
    changed(true);
  }
  // 表示するカレンダーの予定(色付き)
  function events() {
    if (!conf || !cache) return [];
    if (memo && memo.v === ver) return memo.list;
    const cal = Object.fromEntries(cache.cals.map(c => [c.id, c]));
    const list = cache.events.filter(e => cal[e.cal] && isOn(cal[e.cal])).map(e => Object.assign({}, e, { color: e.color || cal[e.cal].color, calColor: cal[e.cal].color, calName: cal[e.cal].name }));
    memo = { v: ver, list };
    return list;
  }
  function sig() { return cache ? cache.events.length + '|' + JSON.stringify(cache.events.map(e => e.id + e.title + e.date + e.end + e.start + e.endTime + e.color + e.where + e.note)) + JSON.stringify(cache.cals) : ''; }

  // 状態が変わったら、道具の「GOOGLE」と設定を描きなおす。予定が変わったときだけ画面も描きなおす
  function changed(redraw) {
    ver++;
    memo = null;
    document.querySelectorAll('.gl').forEach(b => { const l = label(); b.querySelector('.jp').textContent = l.txt; b.querySelector('.jp').className = 'jp ' + l.cls; b.setAttribute('aria-label', l.aria); });
    listeners.forEach(f => f());
    if (redraw && T.app) T.app.renderSoon();
  }
  const onChange = f => { listeners.push(f); return () => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); }; };

  function label() {
    if (status === 'off') return { txt: '未接続', cls: '', aria: '設定(Googleカレンダー: 未接続)' };
    if (status === 'busy') return { txt: '読込中', cls: 'busy', aria: '設定(Googleカレンダー: 読み込み中)' };
    if (status === 'err') return { txt: '!', cls: 'err', aria: '設定(Googleカレンダー: 読み込めませんでした)' };
    return { txt: '✓', cls: 'ok', aria: '設定(Googleカレンダー: つながっています)' };
  }
  const info = () => ({ status, error, errCode, at: cache ? cache.at : 0, cals: cache ? cache.cals.map(c => Object.assign({ on: isOn(c) }, c)) : [], url: conf ? conf.url : '' });

  return { load, on, connect, disconnect, sync, ensure, wake, setCal, events, label, info, onChange, calColor, EV_COLOR, PRIVATE: [CONF, CACHE] };
})();
