/* 入力のカード(やること・メモ・予定・手書きのやること・設定)
   キーボードで隠れないよう、画面の上側に出す */
'use strict';
T.sheets = (function () {
  const esc = T.esc;
  let cur = null;

  function open(html, o = {}) {
    close();
    const app = document.getElementById('app');
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.dataset.act = 'sh-close';
    const el = document.createElement('div');
    el.className = 'sheet ' + (o.side || 'L');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', o.label || '入力');
    el.innerHTML = html;
    app.append(scrim, el);
    cur = { el, scrim, o };
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); act('sh-save'); }
      if (e.key === 'Escape') close();
    });
    requestAnimationFrame(() => { el.classList.add('on'); scrim.classList.add('on'); });
    return el;
  }
  function close() {
    if (!cur) return;
    const c = cur;
    cur = null;
    if (c.o.onClose) c.o.onClose();
    c.el.remove();
    c.scrim.remove();
  }
  function act(a, btn) {
    if (!cur) return;
    if (a === 'sh-close') { close(); return; }
    if (cur.o.onAct) cur.o.onAct(a, btn);
  }
  const isOpen = () => !!cur;
  const editing = ev => !!cur && cur.o.ev === ev; // この予定をカードで直しているところか

  const hd = (en, ja) => `<div class="sh-hd"><span class="mono">${en}</span><span class="jp">${ja}</span><button class="x" data-act="sh-close" aria-label="閉じる">${T.icon.close}</button></div>`;
  const chk = (a, on, label) => `<button class="chk${on ? ' on' : ''}" data-act="${a}" aria-pressed="${!!on}"><span class="box"></span><span class="jp">${label}</span></button>`;
  const done = () => { close(); T.app.render(); };

  /* ---------- やること・メモ ---------- */
  function item(o) {
    const D = T.data, ex = o.id ? D.items.find(i => i.id === o.id) : null;
    if (o.id && !ex) return;
    const st = ex
      ? { kind: ex.kind, title: ex.title, date: ex.date, important: ex.important, done: ex.done, ink: ex.ink }
      : { kind: 'task', title: '', date: o.date || null, important: false, done: false, ink: null };
    let armed = false, el;
    const html = () => hd(ex ? 'EDIT' : 'NEW', ex ? '書きかえる' : (st.kind === 'task' ? 'やることを追加' : 'メモを追加')) +
      `<div class="f"><span class="k jp">種類</span><div class="seg"><button data-act="sh-kind" data-k="task" class="${st.kind === 'task' ? 'on' : ''}"><span class="jp jpc">・ やること</span></button><button data-act="sh-kind" data-k="note" class="${st.kind === 'note' ? 'on' : ''}"${st.ink ? ' disabled' : ''}><span class="jp jpc">― メモ</span></button></div></div>` +
      (st.ink
        ? `<div class="f"><span class="k jp">手書き</span>${T.ink.svg(st.ink, 30)}</div>`
        : `<div class="f"><span class="k jp">内容</span><input type="text" name="title" value="${esc(st.title)}" placeholder="${st.kind === 'task' ? '例：図面を送る' : '例：夜は会食'}" autocomplete="off" enterkeyhint="done"></div>`) +
      `<div class="f"><span class="k jp">日付</span><input type="date" name="date" value="${st.date || ''}">${st.kind === 'task' ? chk('sh-nodate', !st.date, '日付なし') : ''}</div>` +
      (st.kind === 'task' ? `<div class="f"><span class="k jp">しるし</span>${chk('sh-imp', st.important, '! 大事')}${ex ? chk('sh-done', st.done, '× 済み') : ''}</div>` : '') +
      `<div class="sh-ft">${ex ? `<button class="btn warn" data-act="sh-del"><span class="jp jpc">${armed ? 'もう一度押すと削除' : '削除'}</span></button>` : ''}<button class="btn solid" data-act="sh-save"><span class="jp jpc">${ex ? '保存' : '追加'}</span></button></div>`;
    const sync = () => {
      const t = el.querySelector('[name=title]'), d = el.querySelector('[name=date]');
      if (t) st.title = t.value;
      if (d) st.date = d.value || null;
    };
    const redraw = () => { el.innerHTML = html(); };
    const onAct = (a, btn) => {
      sync();
      if (a === 'sh-kind') {
        st.kind = btn.dataset.k;
        if (st.kind === 'note' && !st.date) st.date = o.date || T.state.date;
        redraw();
      } else if (a === 'sh-nodate') { st.date = st.date ? null : (o.date || T.today()); redraw(); }
      else if (a === 'sh-imp') { st.important = !st.important; redraw(); }
      else if (a === 'sh-done') { st.done = !st.done; redraw(); }
      else if (a === 'sh-del') {
        if (!armed) { armed = true; redraw(); return; }
        D.items.splice(D.items.indexOf(ex), 1);
        D.saveItems();
        done();
        T.toast('削除しました');
      } else if (a === 'sh-save') {
        const title = st.title.trim();
        if (!st.ink && !title) { T.toast('内容を入れてください'); const t = el.querySelector('[name=title]'); if (t) t.focus(); return; }
        if (st.kind === 'note' && !st.date) st.date = T.today();
        const task = st.kind === 'task';
        if (ex) {
          Object.assign(ex, { kind: st.kind, title, date: st.date, important: task && st.important, done: task && st.done, doneAt: task && st.done ? (ex.done ? ex.doneAt : Date.now()) : 0 });
        } else {
          D.items.push({ id: T.uid(), kind: st.kind, title, ink: null, date: st.date, important: task && st.important, done: false, doneAt: 0, created: Date.now() });
        }
        D.saveItems();
        done();
      }
    };
    el = open(html(), { side: 'L', label: ex ? 'やることを書きかえる' : 'やることを追加', onAct });
    el.addEventListener('change', e => { if (e.target.name === 'date') { sync(); redraw(); } });
    if (!ex) { const t = el.querySelector('[name=title]'); if (t) t.focus(); }
  }

  /* ---------- 予定 ---------- */
  function event(o) {
    const D = T.data, ex = o.id ? D.findEvent(o.id) : null;
    if (o.id && !ex) return;
    const G = T.google, mine = !!ex && ex.src === 'google' && ex.can && ex.end === ex.date; // 手帳から Google に入れた予定は、手帳で直せる
    if (ex && ex.src === 'google' && !mine) { googleEvent(ex, o.side); return; }
    if (ex && ex.src === 'sample') { // サンプルは見るだけ
      const when = ex.allDay ? '終日' : `${ex.start}${ex.endTime ? ' — ' + ex.endTime : ''}`;
      open(hd('EVENT', '予定') +
        `<div class="f"><span class="k jp">予定</span><span class="jp v">${esc(ex.title)}</span></div>` +
        `<div class="f"><span class="k jp">日時</span><span class="jp v">${T.md(ex.date)}</span><span class="mono v">${when}</span></div>` +
        (ex.note ? `<div class="f"><span class="k jp">メモ</span><span class="jp v">${esc(ex.note)}</span></div>` : '') +
        `<p class="note-txt">これはサンプルの予定です。Googleカレンダーとつなぐと、実際の予定に置きかわります。</p>` +
        `<div class="sh-ft"><button class="btn" data-act="sh-close"><span class="jp jpc">閉じる</span></button></div>`, { side: o.side || 'L', label: '予定' });
      return;
    }
    const st = ex ? Object.assign({}, ex, ex.allDay ? { start: '10:00', endTime: '11:00' } : {}) : { title: '', date: o.date || T.today(), allDay: false, start: '10:00', endTime: '11:00', note: '' };
    // 登録先: Google のカレンダーか、手帳の中だけ('')。前に選んだ所を覚えておく
    const list = mine ? [] : G.targets(), send = ex && ex.send, last = D.settings.evTo;
    let to = send ? send.acct + '|' + send.cal : ex || last === '' ? '' : (list.find(t => t.to === last) || list.find(t => t.main) || list[0] || { to: '' }).to;
    if (send && !list.some(t => t.to === to)) list.unshift({ to, acct: send.acct, cal: send.cal, name: send.name, label: '前の送り先', k: ex.k });
    const fixed = mine || !!(send && send.made);
    let armed = false, busy = '', msg = '', el;
    const opt = t => `<option value="${esc(t.to)}"${t.to === to ? ' selected' : ''}>${esc(t.name)}</option>`;
    const accs = [...new Set(list.map(t => t.label))];
    const dest = () => !G.on() ? '' : `<div class="f"><span class="k jp">登録先</span>` + (fixed
      ? `<span class="jp v">${mine ? `<span class="cd">${T.views.shape(ex.k, st.allDay)}</span>` : ''}Google: ${esc(mine ? ex.calName : send.name)}</span>`
      : list.length ? `<select name="to" aria-label="登録先">${accs.length > 1 ? accs.map(l => `<optgroup label="${esc(l)}">${list.filter(t => t.label === l).map(opt).join('')}</optgroup>`).join('') : list.map(t => opt(Object.assign({}, t, { name: 'Google: ' + t.name }))).join('')}<option value=""${to ? '' : ' selected'}>手帳の中だけ</option></select>`
      : '<span class="jp v">手帳の中だけ</span>') + '</div>';
    const html = () => hd(ex ? 'EDIT' : 'NEW EVENT', ex ? '予定を書きかえる' : '予定を追加') +
      `<div class="f"><span class="k jp">予定</span><input type="text" name="title" value="${esc(st.title)}" placeholder="例：定例打合せ" autocomplete="off" enterkeyhint="done"></div>` +
      `<div class="f"><span class="k jp">日付</span><input type="date" name="date" value="${st.date}">${chk('sh-allday', st.allDay, '終日')}</div>` +
      (st.allDay ? '' : `<div class="f"><span class="k jp">時間</span><input type="time" name="start" value="${st.start}"><span class="mono dash">—</span><input type="time" name="end" value="${st.endTime === '24:00' ? '00:00' : st.endTime}"></div>`) +
      `<div class="f"><span class="k jp">メモ</span><input type="text" name="note" value="${esc(st.note)}" placeholder="例：4名・予約済み" autocomplete="off" enterkeyhint="done"></div>` +
      dest() +
      (msg ? `<p class="note-txt warn-txt">${esc(msg)}</p>`
        : send ? `<p class="note-txt${send.err ? ' warn-txt' : ''}">まだ Google に届いていません。${send.err ? esc(G.wmsgOf(send.err)) : ''}つながったら、また送ります。</p>`
        : !G.on() ? '<p class="note-txt">この予定は手帳の中だけに入ります。設定で Googleカレンダーとつなぐと、Google にも入れられます。</p>'
        : !mine && !list.length ? '<p class="note-txt">Google にも入れるには、設定の「Googleカレンダー」の案内のとおりに、中継を新しくしてください。</p>' : '') +
      `<div class="sh-ft">${ex ? `<button class="btn warn" data-act="sh-del"${busy ? ' disabled' : ''}><span class="jp jpc">${busy === 'del' ? '消しています…' : armed ? 'もう一度押すと削除' : '削除'}</span></button>` : ''}<button class="btn solid" data-act="sh-save"${busy ? ' disabled' : ''}><span class="jp jpc">${busy === 'save' ? '保存しています…' : ex ? '保存' : '追加'}</span></button></div>`;
    const sync = () => {
      const q = n => el.querySelector(`[name=${n}]`);
      st.title = q('title').value;
      st.date = q('date').value || st.date;
      st.note = q('note').value;
      if (q('start')) { st.start = q('start').value || st.start; st.endTime = q('end').value || st.endTime; if (st.endTime === '00:00') st.endTime = '24:00'; } // 夜中の0時まで
      if (q('to')) to = q('to').value;
    };
    // Google に入っている予定を直す・消す(返事を待つ)
    const change = async (v, word) => {
      busy = v ? 'save' : 'del'; msg = ''; el.innerHTML = html();
      try { await G.change(ex, v); } catch (e) {
        busy = ''; armed = false; msg = G.wmsgOf(e) + (v ? '直した内容は、まだ保存されていません。' : 'まだ消えていません。');
        if (cur && cur.el === el) el.innerHTML = html(); else T.toast(msg, 4000);
        return;
      }
      if (cur && cur.el === el) done();
      T.toast(word);
    };
    const onAct = a => {
      if (busy) return;
      sync();
      if (a === 'sh-allday') { st.allDay = !st.allDay; el.innerHTML = html(); }
      else if (a === 'sh-del') {
        if (!armed) { armed = true; el.innerHTML = html(); return; }
        if (mine) { change(null, 'Google からも削除しました'); return; }
        D.events.splice(D.events.indexOf(ex), 1);
        D.saveEvents();
        done();
        T.toast('削除しました');
      } else if (a === 'sh-save') {
        const title = st.title.trim();
        if (!title) { T.toast('予定の名前を入れてください'); el.querySelector('[name=title]').focus(); return; }
        if (!st.allDay && T.toMin(st.endTime) <= T.toMin(st.start)) st.endTime = T.fromMin(T.toMin(st.start) + 60);
        const v = { title, date: st.date, end: st.date, allDay: st.allDay, start: st.allDay ? '' : st.start, endTime: st.allDay ? '' : st.endTime, note: st.note.trim() };
        if (mine) { change(v, 'Google の予定を直しました'); return; }
        const ev = ex || { id: 'l' + T.uid(), src: 'local' }, t = list.find(q => q.to === to);
        Object.assign(ev, v);
        if (!fixed) {
          if (!to) { delete ev.send; delete ev.k; } else if (!send || send.acct + '|' + send.cal !== to) { ev.send = { acct: t.acct, cal: t.cal, name: t.name, id: G.rid() }; ev.k = t.k; }
          if (!ex && list.length) { D.settings.evTo = to; D.saveSettings(); }
        }
        if (!ex) D.events.push(ev);
        D.saveEvents();
        done();
        if (ev.send) G.flush().then(bad => T.toast(bad && ev.send ? G.wmsgOf(bad) + '手帳に残してあります。つながったら送ります' : 'Google に登録しました', bad ? 4000 : 2600));
      }
    };
    el = open(html(), { side: o.side || 'R', label: '予定を追加', onAct, ev: ex });
    if (!ex) el.querySelector('[name=title]').focus();
  }

  // Google の予定(見るだけ)。変えるときは Googleカレンダーで
  function googleEvent(e, side) {
    const D = T.parse(e.date);
    const day = s => `<span class="jp v0">${T.md(s)}</span>`;
    const when = e.allDay
      ? day(e.date) + (e.end !== e.date ? '<span class="mono dash">—</span>' + day(e.end) : '') + '<span class="mono v">終日</span>'
      : e.end !== e.date
        ? day(e.date) + `<span class="mono v">${e.start} —</span>` + day(e.end) + `<span class="mono v">${e.endTime}</span>`
        : day(e.date) + `<span class="mono v">${e.start} — ${e.endTime}</span>`;
    const row = (k, v) => `<div class="f"><span class="k jp">${k}</span>${v}</div>`;
    const url = `https://calendar.google.com/calendar/r/day/${D.getFullYear()}/${D.getMonth() + 1}/${D.getDate()}`;
    open(hd('EVENT', '予定(Google)') + '<div class="gev">' +
      row('予定', `<span class="v wr">${esc(e.title)}</span>`) +
      row('日時', when) +
      (e.where ? row('場所', `<span class="v wr">${esc(e.where)}</span>`) : '') +
      (e.note ? row('メモ', `<span class="v wr">${esc(e.note)}</span>`) : '') +
      row('カレンダー', `<span class="jp v"><span class="cd">${T.views.shape(e.k, e.allDay)}</span>${esc(e.calName)}${T.google.info().accts.length > 1 && e.acct ? `<span class="mono acl">${esc(e.acct)}</span>` : ''}</span>`) + '</div>' +
      `<p class="note-txt">Google の予定です。変えるときは Googleカレンダーで(手帳で直せるのは、手帳の「＋ 予定」で入れた予定だけです)。</p>` +
      `<div class="sh-ft"><a class="btn" href="${url}" target="_blank" rel="noopener"><span class="jp jpc">Googleカレンダーで開く ↗</span></a><button class="btn solid" data-act="sh-close"><span class="jp jpc">閉じる</span></button></div>`,
      { side: side || 'L', label: '予定(Google)' });
  }

  /* ---------- 手書きのやること ---------- */
  function inkTask() {
    T.store.temp('ink:tmp', []);
    let layer = null;
    const st = { date: null, important: false };
    const onAct = (a, btn) => {
      const di = el.querySelector('[name=date]');
      st.date = di.value || null;
      if (a === 'sh-nodate') {
        st.date = st.date ? null : T.today();
        di.value = st.date || '';
        btn.classList.toggle('on', !st.date);
      } else if (a === 'sh-imp') {
        st.important = !st.important;
        btn.classList.toggle('on', st.important);
      } else if (a === 'sh-clear') {
        T.store.temp('ink:tmp', []);
        el.querySelector('.ph').hidden = false;
        layer.draw();
      } else if (a === 'sh-save') {
        const p = T.store.peek('ink:tmp') || [];
        if (!p.length) { T.toast('四角の中に書いてから追加してください'); return; }
        T.data.items.push({ id: T.uid(), kind: 'task', title: '', ink: { p }, date: st.date, important: st.important, done: false, doneAt: 0, created: Date.now() });
        T.data.saveItems();
        done();
      }
    };
    const el = open(hd('NEW', '手書きでやることを追加') +
      `<div class="inkbox" data-ink="tmp" data-free="always" data-w0="330"><span class="ph jp">ここに書く</span></div>` +
      `<div class="f"><span class="k jp">日付</span><input type="date" name="date">${chk('sh-nodate', true, '日付なし')}</div>` +
      `<div class="f"><span class="k jp">しるし</span>${chk('sh-imp', false, '! 大事')}</div>` +
      `<div class="sh-ft"><button class="btn" data-act="sh-clear"><span class="jp jpc">書き直す</span></button><button class="btn solid" data-act="sh-save"><span class="jp jpc">追加</span></button></div>`,
      { side: 'L', label: '手書きでやることを追加', onAct, onClose: () => { if (layer) layer.destroy(); T.store.drop('ink:tmp'); } });
    el.addEventListener('change', e => {
      if (e.target.name === 'date') el.querySelector('[data-act=sh-nodate]').classList.toggle('on', !e.target.value);
    });
    layer = new T.ink.Layer(el, { pen: 'black', noErase: true, noUndo: true, temp: true, onStroke: () => { el.querySelector('.ph').hidden = true; } });
    requestAnimationFrame(() => layer.layout());
  }

  /* ---------- 設定 ---------- */
  // 設定の中の「Googleカレンダー」の段。g = { url: 書きかけの URL, msg: つなげなかった理由, busy, adding: 足す手順を出している, armed: やめるを1回押したアカウント }
  const HOW = '「デプロイ」→「デプロイを管理」→ 鉛筆 →「新バージョン」→「デプロイ」(URL はそのまま。許可の画面が出たら「許可」)';
  const CODE_URL = 'https://github.com/fbyrsqv2-a11y/techo/blob/main/google/Code.gs';
  const stamp = ms => { const d = new Date(ms); return `${T.pad(d.getMonth() + 1)}/${T.pad(d.getDate())} ${T.pad(d.getHours())}:${T.pad(d.getMinutes())}`; };
  function googleSteps(g, first) {
    return `<div class="hov"><div class="sh2 jp">ほかの手帳でつないでいるとき</div><p class="note-txt">そちらの設定で「引き継ぎをコピー」を押してから、ここを押します。「ペースト」と出たら、それも押してください。</p>` +
      `<button class="btn wide" data-act="sh-g-paste"${g.busy ? ' disabled' : ''}><span class="jp jpc">${g.busy === 'pm' ? 'つないでいます…' : '引き継ぎを貼る'}</span></button>${g.pm ? `<p class="note-txt warn-txt">${esc(g.pm)}</p>` : ''}</div>` +
      `<div class="steps"><div class="sh2 jp">${first ? 'つなぎ方' : '別のアカウントのつなぎ方'}(パソコンで10分ほど)</div><ol>` +
      `<li>パソコンのブラウザで、${first ? '' : '<b>つなぎたいアカウントに切り替えて</b>'} <b class="mono">script.google.com</b> を開き、「新しいプロジェクト」</li>` +
      `<li>中のコードを消して手帳のコードを貼り、保存<a class="lnk" href="${CODE_URL}" target="_blank" rel="noopener">コードを開く ↗</a></li>` +
      `<li>左の「サービス」の「＋」→「Google Calendar API」→「追加」(速く読めます。手帳から予定を入れるのにも要ります)</li>` +
      `<li>「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」<br>実行するユーザー「自分」、アクセスできるユーザー「全員」</li>` +
      `<li>許可の画面で「詳細」→「…に移動」→「許可」</li>` +
      `<li>出てきた「ウェブアプリ」の URL を、この iPhone に送る(メールなど)</li></ol></div>` +
      `<div class="f"><span class="k jp">URL</span><input type="url" name="gurl" value="${esc(g.url)}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></div>` +
      (g.msg ? `<p class="note-txt warn-txt">${esc(g.msg)}</p>` : '') +
      (first ? `<button class="btn wide solid" data-act="sh-g-connect"${g.busy ? ' disabled' : ''}><span class="jp jpc">${g.busy === 'msg' ? 'つないでいます…' : 'つなぐ'}</span></button>`
        : `<div class="row2"><button class="btn" data-act="sh-g-add-off"${g.busy ? ' disabled' : ''}><span class="jp jpc">やめる</span></button><button class="btn solid" data-act="sh-g-connect"${g.busy ? ' disabled' : ''}><span class="jp jpc">${g.busy === 'msg' ? 'つないでいます…' : 'つなぐ'}</span></button></div>`);
  }
  function googleHtml(g) {
    const G = T.google, i = G.info();
    const head = s => `<div class="gh"><span class="k2 jp">Googleカレンダー</span>${s}</div>`;
    if (!G.on()) {
      return `<div class="set">${head('<span class="gs jp">未接続</span>')}` +
        `<p class="note-txt">Google の予定を、手帳に印刷した文字のように表示します。手帳の「＋ 予定」で入れた予定を、Google にも登録できます。アカウントはいくつでもつなげます。</p>` +
        googleSteps(g, true) + `</div>`;
    }
    const busy = i.status === 'busy', n = i.accts.length;
    const acc = a => {
      const err = a.status === 'err';
      const cals = a.cals.map(c => {
        const why = c.slow ? (c.code === 'net' ? `通信が切れました(${c.sec}秒)` : `時間がかかりすぎて読めませんでした(${c.sec}秒)`) : c.err ? '読めませんでした' : c.holiday && !c.on ? '手帳の祝日と重なるので外しています' : '';
        return `<div class="cal"><button class="chk${c.on ? ' on' : ''}" data-act="sh-g-cal" data-acct="${esc(a.id)}" data-id="${esc(c.id)}" aria-pressed="${c.on}"><span class="box"></span><span class="jp"><span class="cd">${c.on ? T.views.shape(c.k, true) : ''}</span>${esc(c.name)}</span></button>${why ? `<span class="why jp">${why}</span>` : ''}</div>`;
      }).join('');
      const armed = g.armed === a.id;
      return `<div class="acc"><div class="ah"><span class="mono">${esc(a.label)}</span>` +
        (err ? '<span class="gs err jp">! 読み込めませんでした</span>' : '<span class="gs on jp">つながっています</span>') +
        `<button class="x2 jp${armed ? ' warn' : ''}" data-act="sh-g-off" data-acct="${esc(a.id)}">${armed ? 'もう一度押すと、やめます' : 'やめる'}</button></div>` +
        (a.ver ? `<p class="note-txt mono rly">中継 v${a.ver}${a.ver >= 3 ? (a.fast ? '・Google Calendar API あり' : '・Google Calendar API なし') : ''}${a.cals.some(c => c.w) ? '・手帳から書き込めます' : ''}</p>` : '') +
        (a.ver && a.ver < 4 ? `<p class="note-txt upd">手帳の「＋ 予定」を Google にも入れるには、中継を v4 にします。パソコンでこのアカウントの Apps Script を開き、コードを最新に貼りかえて保存 → ${a.fast ? '' : '左の「サービス」の「＋」→「Google Calendar API」→「追加」→ '}${HOW}。<a class="lnk" href="${CODE_URL}" target="_blank" rel="noopener">コードを開く ↗</a></p>`
          : a.ver >= 4 && !a.fast ? `<p class="note-txt upd">手帳から予定を入れるには、このアカウントの Apps Script で、左の「サービス」の「＋」→「Google Calendar API」→「追加」→ ${HOW}。</p>` : '') +
        (err ? `<p class="note-txt warn-txt">${esc(a.error)}${a.has ? '前に読み込んだ予定を表示しています。' : ''}</p>` : '') +
        (a.cals.some(c => c.slow) && !a.fast ? `<p class="note-txt warn-txt">時間がかかりすぎるカレンダーがあります。このアカウントの Apps Script で、コードを最新に貼りかえ、左の「サービス」の「＋」→「Google Calendar API」→「追加」→「デプロイを管理」→ 鉛筆 →「新バージョン」→「デプロイ」をすると、速く読めます(URL はそのまま)。</p>` : '') +
      (armed ? `<p class="note-txt">もう一度つなぐときは、Apps Script の画面で「reset」を実行してから、URL を貼ってください。</p>` : '') +
        cals + `</div>`;
    };
    return `<div class="set">${head(`<span class="gs on jp">${n}つのアカウント</span>`)}` +
      `<div class="gr"><p class="note-txt">最後に読み込んだ時刻 <span class="mono">${i.at ? stamp(i.at) : '—'}</span></p><button class="btn sm" data-act="sh-g-sync"${busy ? ' disabled' : ''}><span class="jp jpc">${busy ? '読み込み中…' : i.status === 'err' ? 'もう一度読み込む' : '今すぐ読み込む'}</span></button></div>` +
      (i.wait.length ? `<p class="note-txt warn-txt">まだ Google に届いていない予定が ${i.wait.length}件あります。${esc(i.wait.find(Boolean) || '')}つながったら、また送ります。</p>` : '') +
      `<p class="note-txt mkn">Google の色を、点の数と並びで表します。${T.views.shape(1, true)} 塗りは終日、${T.views.shape(1)} 線だけは時刻のある予定です。</p>` +
      (i.marks.length ? `<div class="mkl" role="img" aria-label="色と印の対応">${i.marks.map(m => `<span><i style="background:${esc(m.color)}"></i>${T.views.shape(m.k, true)}</span>`).join('')}</div>` : '') +
      i.accts.map(acc).join('') +
      (g.adding ? `<div class="acc">${googleSteps(g, false)}</div>` : `<button class="btn wide" data-act="sh-g-add"><span class="jp jpc">＋ 別のアカウントを追加</span></button>`) +
      `<div class="hov"><div class="sh2 jp">ほかの手帳へ引き継ぐ</div><p class="note-txt">ホーム画面のアイコンを足し直したときや、iPhone を替えたときに。新しい手帳のこの場所で「引き継ぎを貼る」を押すと、${n}つのアカウントがそのままつながります。</p>` +
      `<button class="btn wide" data-act="sh-g-copy"><span class="jp jpc">引き継ぎをコピー</span></button>` +
      (g.cm ? `<p class="note-txt${g.code ? ' warn-txt' : ''}">${g.cm}</p>` : '') + (g.code ? `<div class="f"><span class="k jp">引き継ぎ</span><input type="text" name="gcode" value="${esc(g.code)}" readonly></div>` : '') + `</div>` +
      `</div>`;
  }

  const BANDS = [['#4A4A4A', '灰'], ['#B23A2B', '赤'], ['#1A1A1A', '黒'], ['#2E3D5C', '紺'], ['#45604B', '緑'], ['#C49A2C', '黄'], ['#E9E4D8', '白'], ['none', 'なし']];
  // 表紙のタイトル: 入力欄・見本・場所・色・書体
  function titleHtml() {
    const look = T.app.coverLook, pick = (k, list, col) => `<div class="pick${col ? ' col' : ''}">${list.map(([v, n]) => `<button data-act="sh-clook" data-k="${k}" data-v="${v}" class="${look(k) === v ? 'on' : ''}" aria-pressed="${look(k) === v}"><span class="jp jpc">${n}</span></button>`).join('')}</div>`;
    return `<div class="f"><span class="k jp">タイトル</span><input type="text" name="ctitle" maxlength="30" value="${esc(T.app.coverTitle() || '')}" placeholder="例：2027 仕事の手帳" autocomplete="off" enterkeyhint="done"></div>` +
      `<div class="ctl"><div class="cvmini" aria-hidden="true"></div><div><p class="note-txt">場所</p>${pick('Place', [['', '上に小さく'], ['B', '真ん中'], ['C', '下に大きく']], true)}` +
      (T.app.coverImage() ? `<p class="note-txt">字の色</p><div class="bsw">${[['', '白', '#F1EFEA'], ['k', '黒', '#1B1B1B']].map(([v, n, c]) => `<button data-act="sh-clook" data-k="Ink" data-v="${v}" class="${look('Ink') === v ? 'on' : ''}" style="background:${c}" aria-label="${n}"></button>`).join('')}</div>` : '') +
      `</div></div><div class="szr"><p class="note-txt">大きさ</p><input type="range" name="csize" min="14" max="80" step="1" value="${T.app.coverSize()}" aria-label="タイトルの大きさ"><output class="mono"></output></div><p class="note-txt">書体</p>${pick('Face', T.app.coverFaces())}<p class="note-txt">空にすると、字は出ません。背表紙の字は、開いた画面だけに出ます。</p>`;
  }
  function settings() {
    const st = T.data.settings;
    let armed = false, el, pending = null;
    const g = { url: '', msg: '', pm: '', cm: '', code: '', busy: '', adding: false, armed: '' }; // busy: つないでいる所(msg = URL の欄 / pm = 引き継ぎ)
    const html = () => hd('SETTINGS', '設定') + googleHtml(g) +
      `<div class="set">${chk('sh-finger', st.fingerDraw, 'メモのページで指でも書く')}<p class="note-txt">Apple Pencil を使うときはオフがおすすめです(指はページめくりなどの操作だけになります)。</p></div>` +
      `<div class="set"><div class="k2 jp">線の先読み</div><div class="pick">${[['off', 'なし'], ['short', '短い'], ['long', '長い']].map(([v, n]) => { const on = (st.penLead || 'short') === v; return `<button data-act="sh-lead" data-v="${v}" class="${on ? 'on' : ''}" aria-pressed="${on}"><span class="jp jpc">${n}</span></button>`; }).join('')}</div><p class="note-txt">ペンの少し先まで線を伸ばして、遅れて見えるのを補います。長いほど遅れは減りますが、離したときに線の先が引っこみやすくなります。</p></div>` +
      `<div class="set">${chk('sh-cover', T.app.coverOn(), '開いたときに表紙を出す')}<p class="note-txt">表紙の画像: ${T.app.coverImage() ? '選んだ画像(見開きの裏表紙から表表紙にまたがって出ます)' : 'なし(黒い布の表紙)'}</p>` +
        `<div class="row2"><button class="btn" data-act="sh-cimg"><span class="jp jpc">画像を選ぶ</span></button>${T.app.coverImage() ? '<button class="btn" data-act="sh-cimg-off"><span class="jp jpc">画像を外す</span></button>' : ''}</div>` +
        `<input type="file" name="cimg" accept="image/*" hidden>` +
        titleHtml() +
        `<p class="note-txt">ゴムバンドの色</p><div class="bsw">${BANDS.map(([c, n]) => `<button data-act="sh-band" data-c="${c}" class="${c === 'none' ? 'no' : ''}${(T.app.bandColor() || BANDS[0][0]) === c ? ' on' : ''}"${c === 'none' ? '' : ` style="background:${c}"`} aria-label="${n}">${c === 'none' ? 'なし' : ''}</button>`).join('')}</div></div>` +
      `<div class="set"><div class="k2 jp">サンプル</div>` + (st.sample
        ? `<button class="btn wide${armed ? ' warn' : ''}" data-act="sh-sample-off"><span class="jp jpc">${armed ? 'もう一度押すと消します' : 'サンプルの予定とやることを消す'}</span></button>`
        : `<button class="btn wide" data-act="sh-sample-on"><span class="jp jpc">サンプルを表示する</span></button>`) + `</div>` +
      `<div class="set"><div class="k2 jp">バックアップ</div><p class="note-txt">手書き・やること・予定をファイルに書き出します。iPhone を替えるときや、念のための控えに。Google カレンダーのつながりは入りません(「引き継ぎをコピー」で移します)。</p>` +
        `<p class="note-txt bkl">最後に書き出した日 <span class="mono">${st.backupAt ? stamp(st.backupAt) : '—'}</span></p>` +
      (pending
        ? `<p class="note-txt warn-txt">「${esc(pending.name)}」を読み込むと、いまのデータはすべて置きかわります。</p><div class="row2"><button class="btn" data-act="sh-import-cancel"><span class="jp jpc">やめる</span></button><button class="btn warn" data-act="sh-import-go"><span class="jp jpc">置きかえて読み込む</span></button></div>`
        : `<div class="row2"><button class="btn" data-act="sh-export"><span class="jp jpc">書き出す</span></button><button class="btn" data-act="sh-import"><span class="jp jpc">読み込む</span></button></div>`) +
      `<p class="note-txt">しばらく書き出していないとき、手帳を開いたときに知らせます</p><div class="pick">${EVERY.map(([v, n]) => { const on = every() === v; return `<button data-act="sh-every" data-v="${v}" class="${on ? 'on' : ''}" aria-pressed="${on}"><span class="jp jpc">${n}</span></button>`; }).join('')}</div>` +
      `<input type="file" name="file" accept="application/json,.json" hidden></div>` +
      `<p class="ver mono">TECHO ${T.VERSION}</p>` + (T.app.fitLog().length ? `<p class="note-txt fits">画面の大きさを戻した記録<br>${T.app.fitLog().map(esc).join('<br>')}</p>` : '');
    const redraw = () => {
      const u = el.querySelector('[name=gurl]');
      if (u) g.url = u.value; // 書きかけの URL は残す
      el.innerHTML = html();
      mini();
    };
    const mini = () => T.app.miniCover(el.querySelector('.cvmini'));
    const connect = async () => {
      redraw();
      if (!g.url.trim()) { g.msg = 'URL を貼ってください。'; redraw(); return; }
      join(g.url, 'msg');
    };
    const join = async (raw, at) => { // at: うまくいかないときの言葉を出す所
      const link = T.google.linkOf(raw);
      g.busy = at; g.msg = g.pm = ''; redraw();
      try {
        const ok = await T.google.connect(raw);
        g.url = '';
        g.adding = false;
        requestAnimationFrame(() => { const l = el.querySelectorAll('.acc'); if (l.length) l[l.length - 1].scrollIntoView({ block: 'nearest' }); }); // つないだアカウントを見せる
        T.toast((link ? `${link.a.length}つのアカウントを引き継ぎました。` : 'つながりました。') + (ok ? '予定を読み込みました' : '予定はまだ読み込めていません(あとでもう一度)'), 3500);
      } catch (e) { g[at] = typeof e === 'string' ? e : 'つなげませんでした。'; }
      g.busy = '';
      if (cur && cur.el === el) redraw();
    };
    // 引き継ぎを貼る。iPhone は、読む前に「ペースト」の札を出す
    const paste = async () => {
      let s = '';
      try { s = await navigator.clipboard.readText(); } catch (e) { g.pm = '貼り付けられませんでした。下の「URL」の欄を長押しして貼り、「つなぐ」を押してください。'; redraw(); return; }
      const l = T.google.linkOf(s);
      if (!l) { g.pm = 'コピーされているのは、引き継ぎの文字ではありません。もとの手帳の設定で「引き継ぎをコピー」を押してから、もう一度押してください。'; redraw(); return; }
      const done = join(s, 'pm');
      if (l.a.length) navigator.clipboard.writeText('引き継ぎ済み').catch(() => {}); // 合言葉をコピーしたままにしない
      await done;
    };
    const copy = async () => {
      const s = T.google.handover();
      g.code = ''; g.cm = 'コピーしました。予定を読むための合言葉が入っているので、メールや LINE などには貼らないでください。';
      try { await navigator.clipboard.writeText(s); } catch (e) { g.code = s; g.cm = 'コピーできませんでした。下の文字を長押しして「すべてを選択」→「コピー」を押してください。合言葉が入っているので、メールや LINE などには貼らないでください。'; }
      redraw();
      el.querySelector('[data-act=sh-g-copy]').scrollIntoView({ block: 'nearest' });
    };
    const onAct = async (a, btn) => {
      if (a !== 'sh-g-off') g.armed = '';
      if (a === 'sh-g-connect') connect();
      else if (a === 'sh-g-paste') paste();
      else if (a === 'sh-g-copy') copy();
      else if (a === 'sh-g-sync') T.google.sync();
      else if (a === 'sh-g-add') { g.adding = true; g.msg = g.pm = ''; redraw(); const u = el.querySelector('[name=gurl]'); if (u) u.scrollIntoView({ block: 'nearest' }); }
      else if (a === 'sh-g-add-off') { g.adding = false; g.msg = g.pm = ''; g.url = ''; el.innerHTML = html(); mini(); }
      else if (a === 'sh-g-cal') {
        const ac = T.google.info().accts.find(x => x.id === btn.dataset.acct), c = ac && ac.cals.find(x => x.id === btn.dataset.id);
        if (c) T.google.setCal(ac.id, c.id, !c.on);
      } else if (a === 'sh-g-off') {
        const id = btn.dataset.acct;
        if (g.armed !== id) { g.armed = id; redraw(); return; }
        g.armed = '';
        const ac = T.google.info().accts.find(x => x.id === id);
        T.google.disconnect(id);
        T.toast((ac ? ac.label + ' と' : '') + 'つなぐのをやめました');
      } else if (a === 'sh-finger') { st.fingerDraw = !st.fingerDraw; T.data.saveSettings(); redraw(); }
      else if (a === 'sh-lead') { st.penLead = btn.dataset.v; T.data.saveSettings(); redraw(); }
      else if (a === 'sh-cover') { T.app.setCover(!T.app.coverOn()); redraw(); }
      else if (a === 'sh-cimg') el.querySelector('[name=cimg]').click();
      else if (a === 'sh-band') { const c = btn.dataset.c; T.app.setBandColor(c === BANDS[0][0] ? '' : c); redraw(); }
      else if (a === 'sh-clook') { if (btn.dataset.k === 'Place') T.app.setCoverLook('Size', ''); T.app.setCoverLook(btn.dataset.k, btn.dataset.v); redraw(); } // 場所を選ぶと、大きさもその案に戻る
      else if (a === 'sh-cimg-off') { await T.app.setCoverImage(''); redraw(); T.toast('表紙の画像を外しました'); }
      else if (a === 'sh-sample-off') {
        if (!armed) { armed = true; redraw(); return; }
        T.data.setSample(false); armed = false; redraw(); T.app.render(); T.toast('サンプルを消しました');
      } else if (a === 'sh-sample-on') { T.data.setSample(true); redraw(); T.app.render(); }
      else if (a === 'sh-export') { if (await exportBackup() && cur && cur.el === el) redraw(); }
      else if (a === 'sh-every') { st.backupEvery = +btn.dataset.v; T.data.saveSettings(); redraw(); remind(); }
      else if (a === 'sh-import') el.querySelector('[name=file]').click();
      else if (a === 'sh-import-cancel') { pending = null; redraw(); }
      else if (a === 'sh-import-go') {
        try {
          const j = JSON.parse(await pending.text());
          if (!j || j.app !== 'techo' || !j.data) throw new Error('形式がちがいます');
          if (j.data.settings && j.savedAt) j.data.settings.backupAt = Date.parse(j.savedAt); // このファイルが控え
          await T.store.restore(j.data);
          location.reload();
        } catch (e) { T.toast('読み込めませんでした: ' + e.message); pending = null; redraw(); }
      }
    };
    const typing = () => document.activeElement && ['ctitle', 'csize'].includes(document.activeElement.name); // タイトルを打つ・大きさを動かす間は描きなおさない
    const off = T.google.onChange(() => { if (cur && cur.el === el && !typing()) redraw(); }); // 読み込みの状態が変わったら描きなおす
    el = open(html(), { side: 'R', label: '設定', onAct, onClose: off });
    mini();
    el.addEventListener('input', e => { if (e.target.name === 'ctitle') T.app.setCoverTitle(e.target.value.trim()); else if (e.target.name === 'csize') T.app.setCoverLook('Size', +e.target.value); });
    el.addEventListener('pointerdown', e => { if (e.target.name === 'csize') e.target.focus(); }); // 動かしている間の印(上の typing)
    el.addEventListener('change', async e => {
      if (e.target.name === 'csize') { e.target.blur(); return; }
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (e.target.name === 'file') { pending = f; redraw(); }
      else if (e.target.name === 'cimg') {
        if (!T.pics.isImage(f)) { T.toast('画像のファイルを選んでください'); return; }
        try {
          const { url } = await T.pics.shrink(f, 2400);
          await T.app.setCoverImage(url);
          T.toast('表紙の画像にしました(次に開いたときの表紙に出ます)', 3000);
        } catch (err) { T.toast('この画像は読み込めませんでした'); }
        if (cur && cur.el === el) redraw();
      }
    });
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      if (e.target.name === 'gurl') { e.preventDefault(); connect(); } else if (e.target.name === 'ctitle') e.target.blur();
    });
  }

  /* ---------- バックアップ ---------- */
  // しばらく書き出していないとき、開いたときに下に出す。「あとで」は3日後にまた
  const DAY = 864e5, EVERY = [[14, '2週間ごと'], [30, '1か月ごと'], [0, '知らせない']];
  const every = () => { const v = T.data.settings.backupEvery; return v === undefined ? 14 : v; };
  function remind() {
    const st = T.data.settings, old = document.querySelector('.bkn'), now = Date.now(), days = Math.floor((now - (st.backupAt || st.startAt || 0)) / DAY);
    if (!every() || days < every() || now < (st.backupLater || 0)) { if (old) old.remove(); return; }
    if (old) return;
    const el = document.createElement('div');
    el.className = 'bkn';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="jp">${st.backupAt ? `最後のバックアップから ${days}日` : 'まだバックアップしていません'}</span><button class="btn solid" data-act="bkGo"><span class="jp jpc">書き出す</span></button><button class="btn" data-act="bkLater"><span class="jp jpc">あとで</span></button>`;
    document.body.append(el);
  }
  function later() { T.data.settings.backupLater = Date.now() + 3 * DAY; T.data.saveSettings(); remind(); T.toast('3日後に、また知らせます'); }
  function saved() { Object.assign(T.data.settings, { backupAt: Date.now(), backupLater: 0 }); T.data.saveSettings(); remind(); return true; }
  async function exportBackup() {
    const data = await T.store.dump();
    const name = `techo-backup-${T.today().replace(/-/g, '')}.json`;
    const file = new File([JSON.stringify({ app: 'techo', v: 1, savedAt: new Date().toISOString(), data })], name, { type: 'application/json' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return saved(); }
    } catch (e) { if (e.name === 'AbortError') return false; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    return saved();
  }

  /* ---------- メモのページを消す ---------- */
  function page(base) { // base: 年・週・日のメモ('nw:日付' など)。メモ帳は ''
    const n = T.app.pages(base), all = n.keys.map(k => [(T.store.peek('ink:' + k) || []).length, (T.store.peek('img:' + k) || []).length]), [ink, img] = all[0];
    const has = [ink ? '手書き' : '', img ? `写真 ${img}枚` : ''].filter(Boolean).join('・');
    open(hd('PAGE', 'メモのページを消す') +
      `<div class="f"><span class="k jp">ページ</span><span class="mono v">${n.at + 1} / ${n.n}</span><span class="jp v">${has || '白紙'}</span></div>` +
      `<p class="note-txt">${has ? 'このページに書いたもの・貼ったものも消えます。' : ''}後ろのページは前に詰めます。消したあと、ほかのページへ移るまでは「一つ戻る」で戻せます。</p>` +
      `<div class="sh-ft"><button class="btn" data-act="sh-close"><span class="jp jpc">やめる</span></button><button class="btn warn" data-act="sh-page"><span class="jp jpc">このページを消す</span></button></div>`,
      { side: 'R', label: 'メモのページを消す', onAct: a => { if (a === 'sh-page') { close(); T.app.dropPage(base); } } });
  }

  return { open, close, act, isOpen, editing, item, event, inkTask, settings, page, remind, later, exportBackup };
})();
