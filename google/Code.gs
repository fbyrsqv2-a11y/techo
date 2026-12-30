/**
 * 手帳(techo)と Google カレンダーをつなぐ中継  v4
 *
 * 使い方
 *   1. script.google.com の新しいプロジェクトに、このコードをすべて貼って保存する
 *   2. 左の「サービス」の「＋」→「Google Calendar API」→「追加」(速く読めます。手帳から予定を入れるのにも要ります)
 *   3. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *      実行するユーザー「自分」、アクセスできるユーザー「全員」→「デプロイ」
 *   4. 許可の画面で「詳細」→「…に移動」→「許可」
 *   5. 出てきた「ウェブアプリ」の URL(…/exec で終わる)を、手帳の設定に貼って「つなぐ」
 *
 * 守り方
 *   - 最初に手帳で「つなぐ」を押した端末にだけ、合言葉を渡します
 *     そのあとは、合言葉がないと何も返しません(URL を知られても予定は読めません)
 *   - つなぎ直すとき(iPhone を替えたときなど)は、上の関数の選択で「reset」を選んで「実行」
 *   - 止めたいときは「デプロイを管理」でこのデプロイを削除(アーカイブ)
 *
 * 新しいコードにするとき(URL と合言葉はそのまま)
 *   コードをすべて貼りかえて保存 →(まだなら)「サービス」に「Google Calendar API」を追加 →「デプロイ」→「デプロイを管理」→ 鉛筆 → バージョン「新バージョン」→「デプロイ」
 *   許可の画面が出たら「許可」
 *
 * 読み込みが遅いとき
 *   上の関数の選択で「diag」を選んで「実行」→ 下の「実行ログ」に、カレンダーごとの予定の数と、読むのにかかった時間が出ます
 *
 * 書き込むのは、手帳の「＋ 予定」で入れた予定だけです
 *   - 手帳で入れた予定には、手帳だけの番号(techo…)が付きます。直す・消すができるのは、その番号の予定だけです
 *   - ほかの予定(Google で入れたもの・招待されたもの)は、読むだけで、変えることも消すこともありません
 */
var VERSION = 4;
var MAX_DAYS = 500; // 1回に読む日数の上限

function doGet(e) {
  return reply_(function () { return handle_((e && e.parameter) || {}); });
}
// 書き込み。予定の名前などが URL に残らないよう、本文(JSON)で受け取る
function doPost(e) {
  return reply_(function () { return write_(JSON.parse(e.postData.contents)); });
}
function reply_(f) {
  var out;
  ROLES = null;
  try {
    out = f();
  } catch (err) {
    out = { ok: false, err: 'error', msg: String((err && err.message) || err).slice(0, 200) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// つなぎ直すときに実行する(合言葉を消す)
function reset() {
  PropertiesService.getScriptProperties().deleteProperty('KEY');
  Logger.log('合言葉を消しました。手帳の設定で、もう一度 URL を貼って「つなぐ」を押してください。');
}

function handle_(q) {
  var props = PropertiesService.getScriptProperties();
  if (q.a === 'pair') {
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      if (props.getProperty('KEY')) return { ok: false, err: 'paired' };
      var key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      props.setProperty('KEY', key);
      return { ok: true, v: VERSION, key: key };
    } finally {
      lock.releaseLock();
    }
  }
  if (!known_(q)) return { ok: false, err: 'key' };
  if (q.a === 'ping') return { ok: true, v: VERSION };
  if (q.a === 'cals') return cals_();
  if (q.a === 'events') return q.c ? one_(String(q.c), Number(q.from), Number(q.to)) : events_(Number(q.from), Number(q.to));
  return { ok: false, err: 'unknown' };
}

function known_(q) {
  var saved = PropertiesService.getScriptProperties().getProperty('KEY');
  return !!saved && q.k === saved;
}

// カレンダーの一覧だけ(予定は読まない)
function cals_() {
  return { ok: true, v: VERSION, fast: hasApi_(), cals: CalendarApp.getAllCalendars().map(calInfo_) };
}

// h: カレンダーの短い番号(書き込むときの宛先。ID を付けた通信は、中継に届く前に断られることがあるので使わない) / w: 書き込める
function calInfo_(c) {
  var o = { id: c.getId(), name: c.getName(), color: c.getColor(), hidden: c.isHidden(), selected: c.isSelected(), primary: c.isMyPrimaryCalendar() };
  o.h = hash_(o.id);
  if (/^(owner|writer)/.test(roles_()[o.id] || '')) o.w = 1;
  return o;
}
function hash_(id) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, id, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').slice(0, 12);
}
// カレンダーごとの権限(owner・writer なら書き込める)
var ROLES = null;
function roles_() {
  if (ROLES) return ROLES;
  ROLES = {};
  if (!hasApi_()) return ROLES;
  try {
    var token = null;
    do {
      var r = Calendar.CalendarList.list({ maxResults: 250, showHidden: true, pageToken: token || undefined });
      (r.items || []).forEach(function (x) { ROLES[x.id] = x.accessRole; });
      token = r.nextPageToken;
    } while (token);
  } catch (err) { ROLES = {}; } // 分からなければ、読むだけ
  return ROLES;
}

function okRange_(from, to) { return from > 0 && to > from && to - from <= MAX_DAYS * 864e5; }

// 1つのカレンダーの予定を読む(v2: 手帳は、表示するカレンダーだけを1つずつ読む)
function one_(id, from, to) {
  if (!okRange_(from, to)) return { ok: false, err: 'range' };
  var c = CalendarApp.getCalendarById(id);
  if (!c) return { ok: false, err: 'cal' };
  var tz = Session.getScriptTimeZone(), out = [];
  var info = calInfo_(c);
  var f = false;
  try { f = readAny_(c, 0, new Date(from), new Date(to), tz, out); } catch (err) { return { ok: false, err: 'cal' }; }
  return { ok: true, v: VERSION, fast: f, tz: tz, cals: [info], events: out };
}

// from〜to(ミリ秒。to は含まない)にかかる予定を、すべてのカレンダーから読む(v1 の読み方)
function events_(from, to) {
  if (!okRange_(from, to)) return { ok: false, err: 'range' };
  var a = new Date(from), b = new Date(to), tz = Session.getScriptTimeZone();
  var cals = [], out = [];
  CalendarApp.getAllCalendars().forEach(function (c, i) {
    var info = calInfo_(c);
    cals.push(info);
    try { readAny_(c, i, a, b, tz, out); } catch (err) { info.err = 1; }
  });
  return { ok: true, v: VERSION, fast: hasApi_(), tz: tz, cals: cals, events: out };
}

// 「Google Calendar API」のサービスを追加してあれば、それで読む(予定1件ずつ問い合わせないので速い)。なければ CalendarApp で
function hasApi_() { return typeof Calendar !== 'undefined' && !!Calendar.Events; }
function readAny_(c, i, a, b, tz, out) {
  if (hasApi_()) {
    var n = out.length;
    try { api_(c.getId(), i, a, b, out); return true; } catch (err) { out.length = n; /* 使えなければ CalendarApp で */ }
  }
  read_(c, i, a, b, tz, out);
  return false;
}

function api_(id, i, a, b, out) {
  var token = null;
  do {
    var r = Calendar.Events.list(id, { timeMin: a.toISOString(), timeMax: b.toISOString(), singleEvents: true, showDeleted: false, maxResults: 2500, pageToken: token || undefined });
    (r.items || []).forEach(function (ev) {
      var o = pack_(ev, i);
      if (o) out.push(o);
    });
    token = r.nextPageToken;
  } while (token);
}
// 予定1件を、手帳に返す形にする
function pack_(ev, i) {
  if (ev.status === 'cancelled' || ev.eventType === 'workingLocation') return null;
  var me = (ev.attendees || []).filter(function (x) { return x.self; })[0];
  if (me && me.responseStatus === 'declined') return null;
  var o = { c: i, id: ev.iCalUID || ev.id, t: ev.summary || '' };
  if (ev.start && ev.start.date) {
    o.d = ev.start.date;
    o.e = prevDay_(ev.end && ev.end.date ? ev.end.date : ev.start.date);
    if (o.e < o.d) o.e = o.d;
  } else if (ev.start && ev.start.dateTime) {
    o.s = new Date(ev.start.dateTime).getTime();
    o.f = new Date(ev.end && ev.end.dateTime ? ev.end.dateTime : ev.start.dateTime).getTime();
  } else return null;
  if (ev.location) o.w = String(ev.location).slice(0, 300);
  var n = text_(ev.description);
  if (n) o.n = n.slice(0, 1000);
  if (ev.colorId) o.k = String(ev.colorId);
  if (MINE.test(ev.id || '')) o.m = ev.id; // 手帳で入れた予定(手帳から直せる・消せる)
  return o;
}

/* ---------- 書き込み(v4) ----------
   a: add 足す / set 直す / del 消す。c: カレンダーの短い番号、id: 手帳が付けた番号
   t: 名前、n: メモ(省くと今のまま)、終日 = d(と e: 最後の日)、時刻あり = s〜f(ミリ秒) */
var MINE = /^techo[0-9a-v]{20,40}$/;
function write_(q) {
  if (!q || !known_(q)) return { ok: false, err: 'key' };
  if (q.a !== 'add' && q.a !== 'set' && q.a !== 'del') return { ok: false, err: 'unknown' };
  if (!hasApi_()) return { ok: false, err: 'noapi' };
  var id = String(q.id || '');
  if (!MINE.test(id)) return { ok: false, err: 'other' }; // 手帳で入れた予定のほかは、さわらない
  var c = CalendarApp.getAllCalendars().filter(function (x) { return hash_(x.getId()) === q.c; })[0];
  if (!c || !calInfo_(c).w) return { ok: false, err: 'cal' };
  var cal = c.getId(), lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var raw = get_(cal, id), old = raw && raw.status !== 'cancelled' ? raw : null;
    if (q.a === 'del') {
      if (old) Calendar.Events.remove(cal, id);
      return { ok: true, v: VERSION };
    }
    var w = when_(q, c.getTimeZone());
    if (!w || !String(q.t || '').trim()) return { ok: false, err: 'bad' };
    if (q.a === 'add') {
      // 前に送った分が届いていたら、もう1つは作らない(返事だけ届かなかったとき)。Google で消されていたら、作りなおさない
      if (raw && !old) return { ok: true, v: VERSION, gone: 1 };
      if (!old) {
        old = Calendar.Events.insert({ id: id, summary: String(q.t).slice(0, 300), description: String(q.n || '').slice(0, 2000), start: w[0], end: w[1], reminders: { useDefault: true } }, cal);
        return { ok: true, v: VERSION, e: pack_(old, 0) };
      }
    }
    if (!old) return { ok: false, err: 'none' };
    old.summary = String(q.t).slice(0, 300);
    old.start = w[0];
    old.end = w[1];
    if ('n' in q) old.description = String(q.n || '').slice(0, 2000);
    return { ok: true, v: VERSION, e: pack_(Calendar.Events.update(old, cal, id), 0) };
  } finally {
    lock.releaseLock();
  }
}
// 予定を1件読む。なければ null(消されたものは status が cancelled)
function get_(cal, id) {
  try { return Calendar.Events.get(cal, id); } catch (err) {
    if (/not found|deleted|404|410/i.test(String((err && err.message) || err))) return null;
    throw err;
  }
}
// 日時 → [始まり, 終わり]。おかしければ null
function when_(q, tz) {
  var D = /^\d{4}-\d\d-\d\d$/;
  if (q.d) {
    var e = q.e || q.d;
    return D.test(q.d) && D.test(e) && e >= q.d ? [{ date: q.d }, { date: nextDay_(e) }] : null; // 終日の終わりは「最後の日の次の日」
  }
  var s = Number(q.s), f = Number(q.f);
  if (!(s > 0) || !(f >= s) || f - s > 31 * 864e5) return null;
  return [s, f].map(function (x) { return { dateTime: new Date(x).toISOString(), timeZone: tz }; });
}

function read_(c, i, a, b, tz, out) {
  c.getEvents(a, b).forEach(function (ev) {
    try { if (ev.getMyStatus() === CalendarApp.GuestStatus.NO) return; } catch (err) { /* 招待でない予定 */ }
    var o = { c: i, id: ev.getId(), t: ev.getTitle() };
    if (ev.isAllDayEvent()) {
      // 終日の予定の終わりは「最後の日の次の日」で返るので、1日もどす
      o.d = ymd_(ev.getAllDayStartDate(), tz);
      o.e = prevDay_(ymd_(ev.getAllDayEndDate(), tz));
      if (o.e < o.d) o.e = o.d;
    } else {
      o.s = ev.getStartTime().getTime();
      o.f = ev.getEndTime().getTime();
    }
    var w = ev.getLocation();
    if (w) o.w = String(w).slice(0, 300);
    var n = text_(ev.getDescription());
    if (n) o.n = n.slice(0, 1000);
    var k = ev.getColor();
    if (k) o.k = String(k);
    out.push(o);
  });
}

// 読み込みが遅いときに実行する: カレンダーごとに、これから3か月の予定の数と、読むのにかかった時間を出す
function diag() {
  var t0 = Date.now();
  var list = CalendarApp.getAllCalendars();
  Logger.log('カレンダー ' + list.length + ' 個(一覧に ' + (Date.now() - t0) + ' ミリ秒)。Google Calendar API のサービス: ' + (hasApi_() ? 'あり' : 'なし(左の「サービス」の「＋」から追加すると速くなります)'));
  var a = new Date(), b = new Date(a.getTime() + 92 * 864e5), tz = Session.getScriptTimeZone();
  list.forEach(function (c) {
    var t = Date.now(), out = [], why = '';
    try { readAny_(c, 0, a, b, tz, out); } catch (err) { why = ' 読めない: ' + err; }
    Logger.log((c.isSelected() && !c.isHidden() ? '[表示] ' : '[非表示] ') + c.getName() + ': 予定 ' + out.length + ' 件、' + (Date.now() - t) + ' ミリ秒' + why);
  });
  Logger.log('合計 ' + (Date.now() - t0) + ' ミリ秒');
}

function ymd_(d, tz) { return Utilities.formatDate(d, tz, 'yyyy-MM-dd'); }

function prevDay_(s) { return moveDay_(s, -1); }
function nextDay_(s) { return moveDay_(s, 1); }
function moveDay_(s, n) {
  var p = s.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)).toISOString().slice(0, 10);
}

// 予定のメモ(説明)は HTML のことがあるので、ふつうの文字にする
function text_(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}
