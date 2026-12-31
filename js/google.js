/* Googleカレンダー連携(複数のアカウント)
   アカウントごとに、その Google アカウントに置いた Apps Script(app/google/Code.gs)を中継にして、予定を読む。
   - つなぐ: 中継の URL に a=pair を送ると、最初の1台にだけ合言葉(key)が返る
   - 読む: a=events に合言葉と範囲(ミリ秒)を付けて送る
   - 書く: 手帳の「＋ 予定」で入れた予定だけ。足す・直す・消すを POST で送る(中継 v4)。届くまでは手帳の中に持ち、つながったら送る
   - 中継の URL と合言葉(gconf)・読んだ予定(gcal)は、この端末の中だけ。バックアップには入れない
   - ほかの手帳(足し直したアイコン・替えた iPhone)へは、「引き継ぎ」の文字をコピーして貼る */
'use strict';
T.google = (function () {
  const CONF = 'gconf', CACHE = 'gcal';
  const PAST = 2, AHEAD = 12;          // ふだん読む範囲: 2か月前〜12か月先
  const STALE = 10 * 60 * 1000;        // 手帳に戻ったとき、10分たっていたら読みなおす
  const opt = { timeout: 50000 };     // 1回の返事を待つ長さ。iPhone の Safari は60秒で通信を切るので、その前に(テストで短くする)
  const PIECE = 3;                     // 1回に読む月数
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

  // conf  = { accts: [{ id, url, key, label: メールアドレス, sel: { カレンダーID: true/false } }] }
  // cache = { accts: { id: { cals, events } }, spans: [[from, to]](全部のアカウントで読んだ範囲), at, full }
  let conf = null, cache = null;
  let busy = null, ver = 0, memo = null, failAt = 0;
  const st = {}; // アカウントごとの状態 { status: ok | err, errCode, error }
  const listeners = [];
  const accts = () => (conf ? conf.accts : []);

  async function load() {
    conf = (await T.store.get(CONF, null)) || null;
    cache = (await T.store.get(CACHE, null)) || null;
    // v0.5 の形(アカウント1つ)から移す
    if (conf && !conf.accts) {
      const id = 'a' + T.uid();
      conf = { accts: [{ id, url: conf.url, key: conf.key, label: '', sel: conf.sel || {} }] };
      if (cache && !cache.accts) cache = { accts: { [id]: { cals: cache.cals || [], events: cache.events || [] } }, spans: cache.spans || [], at: cache.at || 0, full: cache.full || 0 };
      saveConf();
      if (cache) saveCache();
    }
    if (conf && !conf.accts.length) conf = null;
  }
  const on = () => !!conf && conf.accts.length > 0;
  const saveConf = () => T.store.set(CONF, conf);
  const saveCache = () => T.store.set(CACHE, cache);

  // 全体の状態: off | busy | err(どれかのアカウントが読めない)| ok
  function status() {
    if (!on()) return 'off';
    if (busy) return 'busy';
    return accts().some(a => st[a.id] && st[a.id].status === 'err') ? 'err' : 'ok';
  }

  /* ---------- 通信 ---------- */
  async function call(url, params, body) { // body: 書き込みのとき(名前などが URL に残らないように、本文で送る)
    const u = params ? url + '?' + new URLSearchParams(params).toString() : url;
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), opt.timeout);
    let res;
    try { res = await fetch(u, Object.assign({ cache: 'no-store', credentials: 'omit', signal: ac.signal }, body ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) } : {})); }
    catch (e) { throw ac.signal.aborted ? 'timeout' : 'net'; }
    finally { clearTimeout(tm); }
    if (!res.ok) throw 'http';
    const text = await res.text();
    try { return JSON.parse(text); } catch (e) { throw 'html'; }
  }
  const MSG = {
    url: 'URL の形がちがいます。「https://script.google.com/macros/s/…/exec」をそのまま貼ってください。',
    dev: '「…/dev」で終わる URL ではなく、「ウェブアプリ」の「…/exec」で終わる URL を貼ってください。',
    paired: 'この中継は、もうほかの手帳とつながっています。そちらの設定で「引き継ぎをコピー」を押し、ここで「引き継ぎを貼る」を押してください。そちらがもうないときは、Apps Script の画面で「reset」を実行してから、もう一度つないでください。',
    cut: '引き継ぎの文字が途中で切れています。もう一度「引き継ぎをコピー」からやり直してください。',
    linked: 'この引き継ぎのアカウントは、もうつながっています。',
    net: '中継に届きませんでした。圏外でないか、公開の設定(アクセスできるユーザー「全員」)を確かめてください。',
    timeout: 'Google の返事が来ませんでした(予定やカレンダーが多いと時間がかかります)。少しおいて「もう一度読み込む」を押してください。',
    http: '中継が見つかりませんでした。URL と、デプロイが残っているかを確かめてください。',
    html: '中継の返事が読めませんでした。公開の設定(実行するユーザー「自分」、アクセスできるユーザー「全員」)を確かめてください。',
    key: '中継とのつながりが切れました(reset した、または中継を作り直した)。このアカウントの「やめる」を押してから、もう一度つないでください。',
    same: 'この中継(アカウント)は、もうつながっています。',
    bad: '中継から思わない返事が来ました。中継のコードが最新か確かめてください。'
  };
  const msgOf = e => MSG[e] || MSG.bad;
  const WMSG = { // 書き込めなかったとき
    net: 'Google に届きませんでした(圏外など)。',
    timeout: 'Google の返事が来ませんでした。',
    cal: 'このカレンダーには書き込めません。',
    noapi: '中継に「Google Calendar API」のサービスがありません。Apps Script の左の「サービス」から追加してください。',
    unknown: '中継のコードが前の版です。最新に貼りかえてください。',
    none: 'この予定は、Google のほうで消されています。',
    error: 'Google が受け付けませんでした。'
  };
  const wmsgOf = e => WMSG[e] || msgOf(e);


  /* ---------- 引き継ぎ ----------
     中身は、中継の URL・合言葉・カレンダーの選び方・色と印の対応。合言葉と同じ扱いなので、控えのファイルには入れない。
     id も同じにする(送り待ちの予定と、前に選んだ登録先が、id でアカウントを覚えているため) */
  const sum = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h.toString(36); };
  function handover() {
    if (!on()) return '';
    const s = JSON.stringify({ a: accts().map(a => [a.id, a.url, a.key, a.label, a.sel || {}]), mc: conf.mc || {} });
    const b = btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'techo-link-1.' + b + '.' + sum(b);
  }
  // 貼った文字を読む。引き継ぎの文字でなければ null。途中で切れていたら、アカウントは0
  function linkOf(raw) {
    const s = String(raw || '').replace(/\s+/g, '');
    if (!s.includes('techo-link-')) return null;
    const m = s.match(/techo-link-1\.([\w-]+)\.([0-9a-z]+)/), pick = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(f));
    if (!m || sum(m[1]) !== m[2]) return { a: [], mc: {} };
    try {
      const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
      return {
        a: j.a.filter(([id, url, key]) => /^a\w+$/.test(id) && RE.test(url) && /^\w{32,}$/.test(key)).map(([id, url, key, label, sel]) => ({ id, url, key, label: String(label || ''), sel: pick(sel, ([, v]) => typeof v === 'boolean') })),
        mc: pick(j.mc, ([k, v]) => hex(k) && Number.isInteger(v) && v >= 0 && v < T.views.SHAPES)
      };
    } catch (e) { return { a: [], mc: {} }; }
  }
  async function takeover(raw) {
    const l = linkOf(raw);
    if (!l.a.length) throw msgOf('cut');
    const add = l.a.filter(a => !accts().some(x => x.url === a.url && x.key === a.key));
    if (!add.length) throw msgOf('linked');
    if (!conf) conf = { accts: [] };
    for (const a of add) {
      const old = conf.accts.find(x => x.url === a.url);
      if (old) { old.key = a.key; delete st[old.id]; } // 同じ中継の、新しい合言葉
      else conf.accts.push(Object.assign(a, conf.accts.some(x => x.id === a.id) ? { id: 'a' + T.uid() } : {}));
    }
    conf.mc = Object.assign({}, l.mc, conf.mc);
    saveConf();
    if (cache) cache.full = 0;
    await sync();
    changed(true);
    flush(); // 控えから読み込んだ、送り待ちの予定
    return status() !== 'err';
  }

  // アカウントを足す(1つめも同じ)。引き継ぎの文字も受け取る
  async function connect(raw) {
    if (linkOf(raw)) return takeover(raw);
    const url = String(raw || '').trim().replace(/[?#].*$/, '');
    if (/\/dev$/.test(url)) throw msgOf('dev');
    if (!RE.test(url)) throw msgOf('url');
    const same = accts().find(a => a.url === url);
    if (same) throw same.label ? `この URL は、もうつながっている「${same.label}」の中継です。2つめのアカウントの URL は、そのアカウントの Apps Script の「デプロイを管理」で確かめてください。` : msgOf('same');
    let r;
    try { r = await call(url, { a: 'pair' }); } catch (e) { throw msgOf(e); }
    if (!r || !r.ok) throw msgOf(r && r.err === 'paired' ? 'paired' : 'bad');
    if (typeof r.key !== 'string' || r.key.length < 32) throw msgOf('bad');
    const id = 'a' + T.uid();
    if (!conf) conf = { accts: [] };
    conf.accts.push({ id, url, key: r.key, label: '', sel: {} });
    saveConf();
    if (cache) cache.full = 0; // 足したアカウントの分も、ふだんの範囲を読みなおす
    await sync();
    changed(true); // 読めなくても、サンプルの予定は外す
    return !st[id] || st[id].status === 'ok';
  }

  // アカウントをやめる(id がなければ全部)
  function disconnect(id) {
    const keep = id ? accts().filter(a => a.id !== id) : [];
    if (cache && cache.accts) delete cache.accts[id];
    delete st[id];
    if (!keep.length) {
      conf = null;
      cache = null;
      Object.keys(st).forEach(k => delete st[k]);
      T.store.set(CONF, undefined);
      T.store.set(CACHE, undefined);
    } else {
      conf.accts = keep;
      saveConf();
      if (cache) saveCache();
    }
    changed(true);
  }

  /* ---------- 読む ---------- */
  const ms = d => T.parse(d).getTime();
  function defaultRange() {
    const t = T.today();
    return [T.addMonths(t, -PAST), T.addDays(T.addMonths(t, AHEAD + 1), -1)];
  }

  // 読む範囲を3か月ずつに分ける(予定やカレンダーが多いアカウントでも、1回の返事が待ちきれる長さに)。今日に近いものから読む
  function pieces(from, to) {
    const out = [];
    for (let a = from; a <= to; a = T.addMonths(a, PIECE)) out.push([a, T.addDays(T.addMonths(a, PIECE), -1) < to ? T.addDays(T.addMonths(a, PIECE), -1) : to]);
    const t = T.today(), dist = p => (t < p[0] ? T.parse(p[0]) - T.parse(t) : t > p[1] ? T.parse(t) - T.parse(p[1]) : 0);
    return out.sort((x, y) => dist(x) - dist(y));
  }

  // 全部のアカウントを同時に読む(アカウントの中では、分けた範囲を順に)。読めた分だけ入れかえ、そのつど画面に出す
  function sync(range) {
    if (!on()) return Promise.resolve();
    if (busy) return busy;
    const full = !range, [from, to] = range || defaultRange();
    const ps = pieces(from, to);
    busy = (async () => {
      const list = accts().slice();
      const got = new Map(ps.map(p => [p, new Set()])); // 範囲ごとに、読めた(または合言葉が合わない)アカウント
      await Promise.all(list.map(async a => {
        try {
          await readAcct(a, ps, p => got.get(p).add(a.id));
          st[a.id] = { status: 'ok', errCode: '', error: '' };
        } catch (e) {
          const code = typeof e === 'string' ? e : 'bad';
          st[a.id] = { status: 'err', errCode: code, error: msgOf(code) };
          failAt = Date.now();
          if (code === 'key') ps.forEach(q => got.get(q).add(a.id)); // つなぎ直すまで待たない
        }
      }));
      // 読めた範囲を覚える
      const done = ps.filter(p => list.every(a => got.get(p).has(a.id)));
      if (cache && done.length) {
        if (full && done.length === ps.length) { cache.spans = [[from, to]]; cache.full = Date.now(); }
        else done.forEach(p => { cache.spans = addSpan(cache.spans, p); });
        saveCache();
      }
      busy = null;
      changed(false);
    })();
    changed(false);
    return busy;
  }

  // 読めたら入れて、画面に出す。t0: 頼んだ時刻(そのあとに手帳から書いた分は、古い返事で戻さない)
  function put(a, cals, evs, from, to, only, t0) {
    const before = sig();
    store(a, cals, evs, from, to, only);
    edits.forEach(x => { if (x.acct === a.id && x.at >= t0) apply(x); });
    cache.at = Date.now();
    saveCache();
    changed(sig() !== before);
  }

  // 1つのアカウントを読む。中継が v2 なら、表示するカレンダーだけを1つずつ(重いカレンダーがあっても、ほかは出す)
  async function readAcct(a, ps, gotPiece) {
    const r0 = await call(a.url, { a: 'cals', k: a.key });
    if (r0 && r0.ok === false && r0.err === 'unknown') return readAll(a, ps, gotPiece, false, 1, false); // v1 の中継
    if (!r0 || !r0.ok) throw r0 && r0.err === 'key' ? 'key' : 'bad';
    // 「Google Calendar API」のサービスがある中継は、全部のカレンダーをまとめて読んでも速い。
    // (カレンダーの ID を付けた通信は、仕事の Google アカウントで、中継に届く前に断られることがあった)
    if (r0.fast) return readAll(a, ps, gotPiece, false, Number(r0.v) || 3, true);
    const cals = parseCals(a, r0.cals);
    const want = cals.filter(c => isOn(a, c));
    if (!cache) cache = { accts: {}, spans: [], at: 0, full: 0 };
    const prev = cache.accts[a.id];
    // fast: 中継に「Google Calendar API」のサービスがある(v3)。ないときは1か月ずつ読む
    cache.accts[a.id] = { cals, events: prev ? prev.events : [], read: want.map(c => c.id), got: !!(prev && prev.got), fast: !!r0.fast, ver: Number(r0.v) || 2 };
    changed(false);
    let fail = '', first = true;
    for (const p of ps) {
      const sub = r0.fast ? [p] : months(p);
      for (const q of sub) {
        for (const c of want) {
          if (c.err) continue; // 読めなかった・時間がかかりすぎたカレンダーは、次に読むときに
          let r;
          const t0 = Date.now();
          try {
            r = await call(a.url, { a: 'events', k: a.key, c: c.id, from: ms(q[0]), to: ms(T.addDays(q[1], 1)) });
            if (!r || !r.ok) throw r && r.err === 'key' ? 'key' : 'cal';
          } catch (e) {
            if (e === 'key') throw e;
            // 最初の1回がすぐ断られた = ID を付けた通信が中継に届かない。まとめて(1か月ずつ)読む
            if (first && e === 'net' && Date.now() - t0 < 3000) return readAll(a, ps, gotPiece, true, Number(r0.v) || 2, false);
            // 一覧は読めたのに通信が切れた = 返事が遅すぎて Safari が切った。そのカレンダーだけ飛ばす
            c.err = true;
            c.slow = e === 'timeout' || e === 'net';
            c.code = typeof e === 'string' ? e : 'bad'; // 手がかり: どう失敗したか・何秒で
            c.sec = Math.round((Date.now() - t0) / 1000);
            fail = c.slow ? 'timeout' : 'bad';
            changed(false);
            continue;
          }
          first = false;
          put(a, cals, parseEvents([c], r.events), q[0], q[1], new Set([c.id]), t0);
        }
      }
      gotPiece(p);
    }
    if (want.length && want.every(c => c.err)) throw fail || 'bad'; // 1つも読めなかった
  }
  // 全部のカレンダーをまとめて読む(monthly: 1か月ずつ)
  async function readAll(a, ps, gotPiece, monthly, ver, fast) {
    for (const p of ps) {
      for (const q of monthly ? months(p) : [p]) {
        const t0 = Date.now(), r = await call(a.url, { a: 'events', k: a.key, from: ms(q[0]), to: ms(T.addDays(q[1], 1)) });
        if (!r || !r.ok) throw r && r.err === 'key' ? 'key' : 'bad';
        const cals = parseCals(a, r.cals);
        put(a, cals, parseEvents(cals, r.events), q[0], q[1], null, t0);
        Object.assign(cache.accts[a.id], { read: null, ver, fast }); // 全部読んだ
      }
      gotPiece(p);
    }
  }
  // 範囲を1か月ずつに分ける
  function months(p) {
    const out = [];
    for (let a = p[0]; a <= p[1]; a = T.addMonths(a, 1)) { const b = T.addDays(T.addMonths(a, 1), -1); out.push([a, b < p[1] ? b : p[1]]); }
    return out;
  }

  const hm = d => `${T.pad(d.getHours())}:${T.pad(d.getMinutes())}`;
  function parseCals(a, list) {
    const cals = (list || []).map(c => ({
      id: String(c.id), name: c.primary ? 'メインのカレンダー' : String(c.name || ''), color: calColor(c.color),
      def: c.selected !== false && !c.hidden && !HOLIDAY.test(c.id), holiday: HOLIDAY.test(c.id), err: !!c.err, main: !!c.primary,
      h: String(c.h || ''), w: !!(c.w && c.h) // 書き込むときの宛先・書き込めるか(中継 v4)
    }));
    // アカウントの名前は、メインのカレンダーの ID(= メールアドレス)
    const pri = (list || []).find(c => c.primary);
    if (pri && /@/.test(pri.id) && a.label !== String(pri.id)) { a.label = String(pri.id); saveConf(); }
    return cals;
  }
  function parseEvents(cals, list) {
    const evs = [];
    for (const e of list || []) {
      const cal = cals[e.c];
      if (!cal) continue;
      const o = { src: 'google', cal: cal.id, title: String(e.t || '').trim() || '(タイトルなし)', where: String(e.w || ''), note: String(e.n || ''), color: EV_COLOR[e.k] || '' };
      if (e.d) {
        Object.assign(o, { allDay: true, date: e.d, end: e.e && e.e >= e.d ? e.e : e.d, start: '', endTime: '' });
      } else if (e.s && e.f >= e.s) {
        const s0 = new Date(e.s), f0 = new Date(e.f), last = new Date(Math.max(e.s, e.f - 1));
        const endTime = T.ymd(f0) !== T.ymd(s0) && f0.getHours() === 0 && f0.getMinutes() === 0 ? '24:00' : hm(f0);
        Object.assign(o, { allDay: false, date: T.ymd(s0), end: T.ymd(last), start: hm(s0), endTime });
      } else continue;
      o.id = 'g:' + e.id + '@' + (e.s || e.d);
      if (e.m) o.mid = String(e.m); // 手帳で入れた予定(手帳から直せる・消せる)
      evs.push(o);
    }
    return evs;
  }
  // from〜to の予定を入れかえる(only: このカレンダーの分だけ)
  function store(a, cals, evs, from, to, only) {
    if (!cache) cache = { accts: {}, spans: [], at: 0, full: 0 };
    const prev = cache.accts[a.id];
    const drop = e => e.date <= to && e.end >= from && (!only || only.has(e.cal));
    const old = prev ? prev.events.filter(e => !drop(e)) : [];
    const ids = new Set(evs.map(e => e.id));
    cache.accts[a.id] = { cals, events: old.filter(e => !ids.has(e.id)).concat(evs), read: prev ? prev.read : null, got: true, fast: prev ? prev.fast : false, ver: prev ? prev.ver : 1 };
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
    if (!on() || busy || covered(a, b)) return;
    if (Date.now() - failAt < 60000) return; // 読めなかった直後は続けて試さない
    if (accts().every(x => st[x.id] && st[x.id].errCode === 'key')) return; // 合言葉が合わないあいだは読みに行かない
    sync([T.addMonths(a, -1), T.addDays(T.addMonths(b, 2), -1)]);
  }
  // 手帳を開いたとき・戻ったとき
  function wake(force) {
    if (!on()) return;
    flush();
    if (force || !cache || Date.now() - (cache.full || 0) > STALE) sync();
  }

  /* ---------- 書く ----------
     手帳の「＋ 予定」で入れた予定だけを、足す・直す・消す。
     足すとき: まず手帳の中(T.data.events)に入れて画面に出し、送り先を send に持たせる。Google に届いたら手帳の中の分を外し、Google の予定として出す。
     届かなければ手帳の中に残り、次に開いたとき・つながったときにまた送る(番号が同じなので、2つにはならない) */
  const rid = () => 'techo' + Array.from(crypto.getRandomValues(new Uint8Array(26)), n => (n % 32).toString(32)).join('');
  const calOf = (acct, cal) => { const c = cache && cache.accts && cache.accts[acct]; return (c && c.cals.find(k => k.id === cal)) || null; };
  // 送り先にできるカレンダー(表示していて、書き込めるもの)
  function targets() {
    const out = [];
    accts().forEach((a, i) => { const c = cache && cache.accts && cache.accts[a.id]; if (c) c.cals.forEach(k => { if (k.w && isOn(a, k)) out.push({ to: a.id + '|' + k.id, acct: a.id, cal: k.id, name: k.name, main: k.main, label: labelOf(a, i), k: num(k.color) }); }); });
    return out;
  }
  const at = (d, hm) => { const D = T.parse(d); D.setMinutes(T.toMin(hm)); return D.getTime(); };
  const bodyOf = v => Object.assign({ t: v.title }, v.allDay ? { d: v.date } : { s: at(v.date, v.start), f: at(v.date, v.endTime) });
  async function write(acct, a, cal, id, body) {
    const x = accts().find(q => q.id === acct), c = calOf(acct, cal);
    if (!x || !c || !c.w) throw 'cal';
    const r = await call(x.url, null, Object.assign({ a, k: x.key, c: c.h, id }, body));
    if (!r || !r.ok) throw (r && r.err) || 'bad';
    return { c, e: r.e ? parseEvents([c], [Object.assign(r.e, { c: 0 })])[0] : null };
  }
  const edits = []; // 手帳から書いた分 { acct, mid, o(なければ消した), at }
  function apply(x) { const c = cache.accts[x.acct]; if (c) c.events = c.events.filter(e => e.mid !== x.mid).concat(x.o || []); }
  function wrote(acct, mid, o) {
    const x = { acct, mid, o, at: Date.now() };
    edits.push(x);
    if (edits.length > 50) edits.shift();
    apply(x);
    saveCache();
    changed(true);
  }
  const waiting = () => T.data.events.filter(e => e.send);
  let sending = null;
  // 送り待ちの予定を送る。返事: 送れなかった理由(全部送れたら '')
  function flush() {
    if (sending) return sending;
    if (!on() || !waiting().length) return Promise.resolve('');
    sending = (async () => {
      const tried = new Set();
      let bad = '';
      for (let ev; (ev = waiting().find(e => !tried.has(e.send)));) {
        const s = ev.send;
        tried.add(s);
        try { await sendOne(ev, s); } catch (e) { bad = s.err = typeof e === 'string' ? e : 'bad'; T.data.saveEvents(); }
      }
      sending = null;
      changed(false);
      return bad;
    })();
    changed(false);
    return sending;
  }
  async function sendOne(ev, s) {
    const body = () => Object.assign(bodyOf(ev), { n: ev.note || '' }), still = () => T.data.events.includes(ev) && ev.send === s;
    for (;;) {
      const b = body();
      let r = null;
      try { r = await write(s.acct, s.made ? 'set' : 'add', s.cal, s.id, b); } catch (e) { if (!(s.made && e === 'none')) throw e; } // 届いたあとに、Google のほうで消された
      s.made = true;
      while (T.sheets.editing(ev)) await new Promise(res => setTimeout(res, 300)); // カードで直している間は待つ
      if (!still()) { await write(s.acct, 'del', s.cal, s.id); return; } // 送っている間に、手帳で消した・送り先を変えた
      if (r && JSON.stringify(body()) !== JSON.stringify(b)) continue; // 送っている間に直した
      T.data.events.splice(T.data.events.indexOf(ev), 1);
      T.data.saveEvents();
      wrote(s.acct, s.id, r && r.e);
      return;
    }
  }
  // Google に入っている、手帳で入れた予定を直す(v がなければ消す)。だめなら理由を投げる
  async function change(e, v) {
    const r = await write(e.aid, v ? 'set' : 'del', e.cal, e.mid, v && Object.assign(bodyOf(v), v.note !== e.note ? { n: v.note } : {})); // メモは、変えたときだけ送る(Google で書いた改行などをくずさない)
    wrote(e.aid, e.mid, r.e);
  }

  /* ---------- 画面へ ---------- */
  const isOn = (a, cal) => (a.sel && cal.id in a.sel ? !!a.sel[cal.id] : cal.def);
  function setCal(acctId, calId, v) {
    const a = accts().find(x => x.id === acctId);
    if (!a) return;
    a.sel = Object.assign({}, a.sel, { [calId]: !!v });
    saveConf();
    changed(true);
    // まだ読んでいないカレンダーを表示にしたら、読みなおす(v2 の中継は、表示するカレンダーだけを読むため)
    const c = cache && cache.accts && cache.accts[acctId];
    if (v && c && c.read && !c.read.includes(calId)) { cache.spans = []; cache.full = 0; sync(); }
  }
  // Google の色 → 印の形(番号)。色は、予定に付けた色か、カレンダーの色。一度決めたらこの端末に覚えておき、予定やカレンダーが増えても減っても変えない
  // 決める順: メインのカレンダー、ほかのカレンダー、予定に付けた色(多い順)
  const num = c => (conf && conf.mc && conf.mc[c]) || 0;
  function colors() { // いま表示している予定の色
    const cals = [], cnt = {};
    accts().forEach(a => {
      const c = cache && cache.accts && cache.accts[a.id];
      if (!c) return;
      const vis = c.cals.filter(k => isOn(a, k)), ids = new Set(vis.map(k => k.id));
      const main = k => k.name === 'メインのカレンダー';
      vis.sort((x, y) => main(y) - main(x)).forEach(k => cals.push(k.color));
      c.events.forEach(e => { if (e.color && ids.has(e.cal)) cnt[e.color] = (cnt[e.color] || 0) + 1; });
    });
    return [...new Set(cals.concat(Object.keys(cnt).sort((x, y) => cnt[y] - cnt[x])))];
  }
  function marks() {
    const now = colors(), mc = Object.assign({}, conf && conf.mc), N = T.views.SHAPES, add = now.filter(c => !(c in mc));
    if (!add.length) return now;
    add.forEach((c, i) => {
      const all = new Set(Object.values(mc)), use = new Set(now.filter(x => x in mc).map(x => mc[x])), free = s => { for (let n = 0; n < N; n++) if (!s.has(n)) return n; return -1; };
      let n = free(all);
      if (n < 0) n = free(use);
      mc[c] = n < 0 ? i % N : n; // 形が足りなくなったら、今は使っていない形 → それもなければ、くり返す
    });
    conf.mc = mc;
    saveConf();
    return now;
  }
  const labelOf = (a, i) => a.label || 'アカウント' + (i + 1);
  // 表示するカレンダーの予定(色付き)。同じ予定が2つのアカウントにあるとき(共有・招待)は1つだけ出す
  function events() {
    if (!on() || !cache || !cache.accts) return [];
    if (memo && memo.v === ver) return memo.list;
    marks();
    const list = [], seen = new Set();
    accts().forEach((a, i) => {
      const c = cache.accts[a.id];
      if (!c) return;
      const cal = Object.fromEntries(c.cals.map(x => [x.id, x]));
      for (const e of c.events) {
        const k = cal[e.cal];
        if (!k || !isOn(a, k) || seen.has(e.id)) continue;
        seen.add(e.id);
        list.push(Object.assign({}, e, { k: num(e.color || k.color), color: e.color || k.color, calColor: k.color, calName: k.name, acct: labelOf(a, i), aid: a.id, can: !!(e.mid && k.w) }));
      }
    });
    memo = { v: ver, list };
    return list;
  }
  function sig() {
    if (!cache || !cache.accts) return '';
    return JSON.stringify(Object.values(cache.accts).map(c => [c.cals, c.events.map(e => e.id + e.title + e.date + e.end + e.start + e.endTime + e.color + e.where + e.note)]));
  }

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
    const s = status();
    if (s === 'off') return { txt: '未接続', cls: '', aria: '設定(Googleカレンダー: 未接続)' };
    if (s === 'busy') return { txt: '読込中', cls: 'busy', aria: '設定(Googleカレンダー: 読み込み中)' };
    const n = waiting().length;
    if (s !== 'err' && n) return { txt: '↑' + n, cls: 'busy', aria: `設定(Googleカレンダー: 送り待ちの予定 ${n}件)` };
    if (s === 'err') return { txt: '!', cls: 'err', aria: '設定(Googleカレンダー: 読み込めないアカウントがあります)' };
    return { txt: '✓', cls: 'ok', aria: '設定(Googleカレンダー: つながっています)' };
  }
  const info = () => {
    const now = cache && cache.accts && on() ? marks() : [];
    const bad = accts().map(a => st[a.id]).find(s => s && s.status === 'err'); // 全体の理由 = 読めない最初のアカウントの理由
    return {
    marks: now.map(c => ({ color: c, k: num(c) })).sort((x, y) => x.k - y.k),
    wait: waiting().map(e => (e.send.err ? wmsgOf(e.send.err) : '')),
    status: status(), at: cache ? cache.at : 0, errCode: bad ? bad.errCode : '', error: bad ? bad.error : '',
    accts: accts().map((a, i) => {
      const s = st[a.id] || { status: 'ok', errCode: '', error: '' }, c = cache && cache.accts && cache.accts[a.id];
      return { id: a.id, url: a.url, label: labelOf(a, i), has: !!(c && c.got), fast: !!(c && c.fast), ver: c ? c.ver || 1 : 0, status: s.status, errCode: s.errCode, error: s.error, cals: c ? c.cals.map(k => Object.assign({ on: isOn(a, k), k: num(k.color) }, k)) : [] };
    })
    };
  };

  return { targets, rid, flush, change, wmsgOf, load, on, connect, handover, linkOf, disconnect, sync, ensure, wake, setCal, events, label, info, onChange, calColor, EV_COLOR, PRIVATE: [CONF, CACHE], _opt: opt };
})();
