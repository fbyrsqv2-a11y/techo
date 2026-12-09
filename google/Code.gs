/**
 * 手帳(techo)と Google カレンダーをつなぐ中継  v3
 *
 * 使い方
 *   1. script.google.com の新しいプロジェクトに、このコードをすべて貼って保存する
 *   2. 左の「サービス」の「＋」→「Google Calendar API」→「追加」(予定の多いカレンダーも速く読めます)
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
 *
 * 読み込みが遅いとき
 *   上の関数の選択で「diag」を選んで「実行」→ 下の「実行ログ」に、カレンダーごとの予定の数と、読むのにかかった時間が出ます
 *
 * いまは予定を読むだけです。Google カレンダーには何も書き込みません。
 */
var VERSION = 3;
var MAX_DAYS = 500; // 1回に読む日数の上限

function doGet(e) {
  var out;
  try {
    out = handle_((e && e.parameter) || {});
  } catch (err) {
    out = { ok: false, err: 'error', msg: String((err && err.message) || err) };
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
  var saved = props.getProperty('KEY');
  if (!saved || q.k !== saved) return { ok: false, err: 'key' };
  if (q.a === 'ping') return { ok: true, v: VERSION };
  if (q.a === 'cals') return cals_();
  if (q.a === 'events') return q.c ? one_(String(q.c), Number(q.from), Number(q.to)) : events_(Number(q.from), Number(q.to));
  return { ok: false, err: 'unknown' };
}

// カレンダーの一覧だけ(予定は読まない)
function cals_() {
  return { ok: true, v: VERSION, fast: hasApi_(), cals: CalendarApp.getAllCalendars().map(calInfo_) };
}

function calInfo_(c) {
  return { id: c.getId(), name: c.getName(), color: c.getColor(), hidden: c.isHidden(), selected: c.isSelected(), primary: c.isMyPrimaryCalendar() };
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
      if (ev.status === 'cancelled' || ev.eventType === 'workingLocation') return;
      var me = (ev.attendees || []).filter(function (x) { return x.self; })[0];
      if (me && me.responseStatus === 'declined') return;
      var o = { c: i, id: ev.iCalUID || ev.id, t: ev.summary || '' };
      if (ev.start && ev.start.date) {
        o.d = ev.start.date;
        o.e = prevDay_(ev.end && ev.end.date ? ev.end.date : ev.start.date);
        if (o.e < o.d) o.e = o.d;
      } else if (ev.start && ev.start.dateTime) {
        o.s = new Date(ev.start.dateTime).getTime();
        o.f = new Date(ev.end && ev.end.dateTime ? ev.end.dateTime : ev.start.dateTime).getTime();
      } else return;
      if (ev.location) o.w = String(ev.location).slice(0, 300);
      var n = text_(ev.description);
      if (n) o.n = n.slice(0, 1000);
      if (ev.colorId) o.k = String(ev.colorId);
      out.push(o);
    });
    token = r.nextPageToken;
  } while (token);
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

function prevDay_(s) {
  var p = s.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] - 1)).toISOString().slice(0, 10);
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
