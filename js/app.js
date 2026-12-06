/* 全体の動き: 表示・画面の切り替え・タップ・横にめくる */
'use strict';
(function () {
  const S = T.state;
  let app, vp, track, pgL, pgR, bodyL, bodyR, below, layerL, layerR;
  let suppressUntil = 0, lastPen = -1e9, tok = 0, lastKeys = '', shownDay = '';

  T.app = {
    render,
    relayout,
    suppressClick(ms = 350) { suppressUntil = performance.now() + ms; },
    penTick(first) { lastPen = performance.now(); if (first) noticePen(); },
    penActive() { return performance.now() - lastPen < 700; },
    fingerDraws() { return !!T.data.settings.fingerDraw; },
    inEdge(x) {
      if (S.mode !== 'single') return false;
      const r = vp.getBoundingClientRect();
      return x - r.left < 24 || r.right - x < 24;
    }
  };

  // はじめて Apple Pencil を使ったら、指は操作だけにする
  function noticePen() {
    const st = T.data.settings;
    if (st.penSeen) return;
    st.penSeen = true;
    if (st.fingerDraw) {
      st.fingerDraw = false;
      T.toast('Apple Pencil を見つけました。指はページめくりなどの操作だけにします(設定で変えられます)', 4500);
    }
    T.data.saveSettings();
  }

  // 横幅 760 以上の横長 = 開いた画面(見開き)、それ以外 = 閉じた画面(1ページ)
  // 指で拡大しても変わらない画面の大きさで決める(iPhone の Safari の innerWidth は拡大すると小さくなる)
  const screenSize = () => [document.documentElement.clientWidth, document.documentElement.clientHeight];
  const detectMode = () => {
    const [w, h] = screenSize();
    return ((w >= 760 && w > h) || w >= 1000) ? 'spread' : 'single';
  };

  async function render() {
    const my = ++tok;
    const V = T.views[S.view];
    S.memo = Math.max(0, Math.min(S.memo, T.data.memos.length - 1));
    const keys = V.keys();
    await Promise.all(keys.map(k => T.store.get('ink:' + k, [])));
    if (my !== tok) return;
    const sig = S.view + '|' + keys.join(',');
    if (sig !== lastKeys) { T.ink.clearUndo(); lastKeys = sig; }
    const c = { single: S.mode === 'single', today: T.today() };
    shownDay = c.today;
    app.className = `${S.mode} side-${S.side} v-${S.view}`;
    bodyL.innerHTML = V.left(c);
    bodyR.innerHTML = V.right(c);
    below.innerHTML = c.single ? belowHtml() : '';
    relayout();
  }

  function relayout() {
    fit();
    layerL.layout();
    layerR.layout();
  }

  // 行やマスに入りきらない分は隠して「+n」を出す
  function fit() {
    for (const row of bodyL.querySelectorAll('.row')) fitBox(row.querySelector('.items'), [...row.querySelectorAll('.items > .it')], row.querySelector('.more'));
    for (const mc of bodyL.querySelectorAll('.mc')) fitBox(mc, [...mc.querySelectorAll('.ce, .ca, .ch')], mc.querySelector('.cm'));
  }
  function fitBox(box, kids, more) {
    kids.forEach(k => { k.hidden = false; });
    more.hidden = true;
    let n = 0;
    while (kids.length && box.scrollHeight > box.clientHeight + 1) { kids.pop().hidden = true; n++; }
    if (n) { more.hidden = false; more.textContent = '+' + n; }
  }

  function belowHtml() {
    const L = { month: 'この月のメモ', week: 'この週のメモ', day: 'この日のメモ', todo: 'メモ帳' }[S.view];
    const R = { month: 'カレンダー', week: '1週間', day: '時間割', todo: 'ToDo' }[S.view];
    const dots = S.side === 'L'
      ? `<i class="on"></i><i></i><span class="jp hint">左へめくると ${L}</span>`
      : `<span class="jp jpr hint">右へめくると ${R}</span><i></i><i class="on"></i>`;
    return `<button class="dots" data-act="flip" aria-label="${S.side === 'L' ? L : R}へめくる">${dots}</button>` + T.views.tabs(S.view, 'tabbar');
  }

  function flip(side) {
    if (S.mode !== 'single' || side === S.side) return;
    S.side = side;
    app.classList.toggle('side-L', side === 'L');
    app.classList.toggle('side-R', side === 'R');
    below.innerHTML = belowHtml();
  }

  function go(o) { Object.assign(S, o); render(); }

  function step(dir) {
    if (S.view === 'month') {
      let d = T.addMonths(S.date, dir);
      if (d.slice(0, 7) === T.today().slice(0, 7)) d = T.today();
      S.date = d;
    } else if (S.view === 'week') S.date = T.addDays(S.date, 7 * dir);
    else if (S.view === 'day') S.date = T.addDays(S.date, dir);
    render();
  }

  // 「＋ 予定」で最初に入る日付
  function eventDate() {
    const t = T.today();
    if (S.view === 'day') return S.date;
    if (S.view === 'week') { const sw = T.weekStart(S.date); return t >= sw && t <= T.addDays(sw, 6) ? t : sw; }
    if (S.view === 'month') return S.date.slice(0, 7) === t.slice(0, 7) ? t : T.monthStart(S.date);
    return t;
  }

  function setTool(t) {
    S.tool = t;
    app.querySelectorAll('.tool[data-t]').forEach(b => {
      b.classList.toggle('on', b.dataset.t === t);
      b.setAttribute('aria-pressed', b.dataset.t === t);
    });
  }

  function toggle(id) {
    const it = T.data.items.find(i => i.id === id);
    if (!it) return;
    it.done = !it.done;
    it.doneAt = it.done ? Date.now() : 0;
    T.data.saveItems();
    render();
  }

  function onClick(e) {
    if (performance.now() < suppressUntil) { e.preventDefault(); e.stopPropagation(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const a = el.dataset.act, d = el.dataset.d, id = el.dataset.id;
    if (a.startsWith('sh-')) { T.sheets.act(a, el); return; }
    switch (a) {
      case 'tab': go({ view: el.dataset.v, side: 'L' }); break;
      case 'prev': step(-1); break;
      case 'next': step(1); break;
      case 'today': go({ date: T.today() }); break;
      case 'day': go({ view: 'day', date: d, side: 'L' }); break;
      case 'add': T.sheets.item({ date: d }); break;
      case 'addTask': T.sheets.item({ date: null }); break;
      case 'addInk': T.sheets.inkTask(); break;
      case 'toggle': toggle(id); break;
      case 'edit': T.sheets.item({ id }); break;
      case 'ev': T.sheets.event({ id, side: el.closest('.R') ? 'R' : 'L' }); break;
      case 'addEvent': T.sheets.event({ date: eventDate(), side: 'R' }); break;
      case 'tool': setTool(el.dataset.t); break;
      case 'undo': T.ink.undo(); break;
      case 'settings': T.sheets.settings(); break;
      case 'flip': flip(S.side === 'L' ? 'R' : 'L'); break;
      case 'memoAdd':
        T.data.memos.push(T.uid());
        T.data.saveMemos();
        go({ memo: T.data.memos.length - 1, side: 'R' });
        T.toast(`メモ帳のページを足しました(${T.data.memos.length}ページ)`);
        break;
      case 'memoPrev': go({ memo: S.memo - 1 }); break;
      case 'memoNext': go({ memo: S.memo + 1 }); break;
    }
  }

  // 閉じた画面: 指で横にめくる
  function bindSwipe() {
    let sw = null;
    vp.addEventListener('pointerdown', e => {
      if (S.mode !== 'single' || e.pointerType === 'pen' || T.app.penActive() || e.button > 0) return;
      sw = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), go: false };
    });
    vp.addEventListener('pointermove', e => {
      if (!sw || e.pointerId !== sw.id) return;
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (!sw.go) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          sw.go = true;
          try { vp.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
          track.style.transition = 'none';
        } else if (Math.abs(dy) > 14) { sw = null; return; } else return;
      }
      const W = vp.clientWidth, base = S.side === 'L' ? 0 : -W;
      track.style.transform = `translateX(${Math.max(-W - 30, Math.min(30, base + dx))}px)`;
    });
    const end = (e, cancel) => {
      if (!sw || e.pointerId !== sw.id) return;
      const s = sw;
      sw = null;
      if (!s.go) return;
      T.app.suppressClick();
      track.style.transition = '';
      track.style.transform = '';
      if (cancel) return;
      const dx = e.clientX - s.x, W = vp.clientWidth, v = dx / Math.max(1, performance.now() - s.t);
      if (S.side === 'L' && (dx < -W * 0.2 || v < -0.5)) flip('R');
      else if (S.side === 'R' && (dx > W * 0.2 || v > 0.5)) flip('L');
    };
    vp.addEventListener('pointerup', e => end(e, false));
    vp.addEventListener('pointercancel', e => end(e, true));
  }

  async function boot() {
    app = document.getElementById('app');
    vp = app.querySelector('.vp');
    track = app.querySelector('.track');
    pgL = app.querySelector('.pg.L');
    pgR = app.querySelector('.pg.R');
    bodyL = pgL.querySelector('.pb');
    bodyR = pgR.querySelector('.pb');
    below = app.querySelector('.below');
    S.date = T.today();
    await T.store.init();
    await T.data.load();
    S.mode = detectMode();
    layerL = new T.ink.Layer(pgL);
    layerR = new T.ink.Layer(pgR);
    // 書いた・めくった操作から出るタップだけを捨てる(次に触れたら元に戻す)
    document.addEventListener('pointerdown', () => { suppressUntil = 0; }, true);
    document.addEventListener('click', onClick, true);
    bindSwipe();
    let rt, zt, size = screenSize().join('x');
    addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const now = screenSize().join('x');
        if (now === size) return; // 指で拡大しただけ(画面の大きさは同じ)
        size = now;
        const m = detectMode();
        if (m !== S.mode) { S.mode = m; S.side = 'L'; T.sheets.close(); }
        render();
      }, 120);
    });
    // 指で拡大・縮小したら、手書きをその細かさで描きなおす
    if (window.visualViewport) visualViewport.addEventListener('resize', () => { clearTimeout(zt); zt = setTimeout(T.ink.relayoutAll, 150); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && T.today() !== shownDay) render(); });
    if (document.fonts) {
      document.fonts.ready.then(relayout);
      document.fonts.addEventListener('loadingdone', () => relayout());
    }
    await render();
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
    window.__techoReady = true;
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
