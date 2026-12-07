/**
 * 手帳(techo)と Google カレンダーをつなぐ中継  v1
 *
 * 使い方
 *   1. script.google.com の新しいプロジェクトに、このコードをすべて貼って保存する
 *   2. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *      実行するユーザー「自分」、アクセスできるユーザー「全員」→「デプロイ」
 *   3. 許可の画面で「詳細」→「…に移動」→「許可」
 *   4. 出てきた「ウェブアプリ」の URL(…/exec で終わる)を、手帳の設定に貼って「つなぐ」
 *
 * 守り方
 *   - 最初に手帳で「つなぐ」を押した端末にだけ、合言葉を渡します
 *     そのあとは、合言葉がないと何も返しません(URL を知られても予定は読めません)
 *   - つなぎ直すとき(iPhone を替えたときなど)は、上の関数の選択で「reset」を選んで「実行」
 *   - 止めたいときは「デプロイを管理」でこのデプロイを削除(アーカイブ)
 *
 * いまは予定を読むだけです。Google カレンダーには何も書き込みません。
 */
var VERSION = 1;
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
  if (q.a === 'events') return events_(Number(q.from), Number(q.to));
  return { ok: false, err: 'unknown' };
}

// from〜to(ミリ秒。to は含まない)にかかる予定を、すべてのカレンダーから読む
function events_(from, to) {
  if (!(from > 0) || !(to > from) || to - from > MAX_DAYS * 864e5) return { ok: false, err: 'range' };
  var a = new Date(from), b = new Date(to), tz = Session.getScriptTimeZone();
  var cals = [], out = [];
  CalendarApp.getAllCalendars().forEach(function (c, i) {
    var info = { id: c.getId(), name: c.getName(), color: c.getColor(), hidden: c.isHidden(), selected: c.isSelected(), primary: c.isMyPrimaryCalendar() };
    cals.push(info);
    var list;
    try { list = c.getEvents(a, b); } catch (err) { info.err = 1; return; }
    list.forEach(function (ev) {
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
  });
  return { ok: true, v: VERSION, tz: tz, cals: cals, events: out };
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
