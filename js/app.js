/* 全体の動き: 表示・画面の切り替え・タップ・横にめくる */
'use strict';
(function () {
  const S = T.state;
  const COVER = 'techo-cover'; // 表紙を出さないときだけ 'off'(読み込みを待たずに決めたいので localStorage に置く)
  let app, vp, track, pgL, pgR, bodyL, bodyR, below, ttabs, idx, layerL, layerR;
  let suppressUntil = 0, lastPen = -1e9, tok = 0, lastKeys = '', shownDay = '', pop = null, soon = 0;
  const touching = new Map(); // いま画面にふれている指・ペン(id → ふれた時刻)

  T.app = {
    render,
    renderSoon,
    relayout,
    suppressClick(ms = 350) { suppressUntil = performance.now() + ms; },
    penTick(first) { lastPen = performance.now(); if (first) noticePen(); },
    penActive() { return performance.now() - lastPen < 700; },
    fingerDraws() { return !!T.data.settings.fingerDraw; },
    inEdge(x) {
      if (S.mode !== 'single') return false;
      const r = vp.getBoundingClientRect();
      return x - r.left < 24 || r.right - x < 24;
    },
    coverOn() { try { return localStorage.getItem(COVER) !== 'off'; } catch (e) { return true; } },
    setCover(on) { try { if (on) localStorage.removeItem(COVER); else localStorage.setItem(COVER, 'off'); } catch (e) { /* 保存できなくても動く */ } }
  };

  // 表紙: アプリを開いたときに出して、タップで開く
  function setupCover() {
    const cv = document.getElementById('cover');
    if (!cv) return;
    if (!T.app.coverOn()) { cv.remove(); return; }
    cv.querySelector('.cv-y').textContent = T.today().slice(0, 4);
    const open = () => {
      if (cv.classList.contains('open')) return;
      cv.classList.add('open');
      setTimeout(() => cv.remove(), 650);
    };
    cv.addEventListener('click', open);
    cv.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  }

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
    await Promise.all(keys.map(k => T.store.get('ink:' + k, [])).concat(T.pics.preload(keys)));
    if (my !== tok) return;
    const sig = S.view + '|' + keys.join(',');
    if (sig !== lastKeys) { T.ink.clearUndo(); T.pics.purge(); lastKeys = sig; }
    const c = { single: S.mode === 'single', today: T.today() };
    shownDay = c.today;
    if (S.view === 'month' || S.view === 'week' || S.view === 'day') S.cal = S.view;
    closePop();
    app.className = `${S.mode} side-${S.side} v-${S.view}`;
    bodyL.innerHTML = V.left(c);
    bodyR.innerHTML = V.right(c);
    T.pics.render(bodyL);
    T.pics.render(bodyR);
    below.innerHTML = c.single ? belowHtml() : '';
    ttabs.innerHTML = c.single ? '' : T.views.topTabs(S.view);
    idx.innerHTML = T.views.index(c);
    relayout();
    const r = shownRange();
    if (r) T.google.ensure(r[0], r[1]);
  }

  // 予定を出している日付の範囲(Google からまだ読んでいなければ読む)
  function shownRange() {
    if (S.view === 'week') { const sw = T.weekStart(S.date); return [sw, T.addDays(sw, 6)]; }
    if (S.view === 'day') return [S.date, S.date];
    if (S.view === 'month') { const ms = T.monthStart(S.date); return [T.weekStart(ms), T.addDays(T.weekStart(T.addDays(T.addMonths(ms, 1), -1)), 6)]; }
    return null;
  }

  // Google の予定が変わったときに描きなおす。書いている・さわっている間は待つ
  function renderSoon() {
    clearTimeout(soon);
    soon = setTimeout(function tick() {
      const now = performance.now();
      for (const [id, t] of touching) if (now - t > 10000) touching.delete(id); // 離した知らせが来なかった分
      if (touching.size || T.app.penActive()) { soon = setTimeout(tick, 600); return; }
      render();
    }, 60);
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
    const L = { month: 'この月のメモ', week: 'この週のメモ', day: 'この日のメモ', todo: 'メモ帳', year: 'この年のメモ' }[S.view];
    const R = { month: 'カレンダー', week: '1週間', day: '時間割', todo: 'ToDo', year: '1年' }[S.view];
    const dots = S.side === 'L'
      ? `<i class="on"></i><i></i><span class="jp hint">左へめくると ${L}</span>`
      : `<span class="jp jpr hint">右へめくると ${R}</span><i></i><i class="on"></i>`;
    return `<button class="dots" data-act="flip" aria-label="${S.side === 'L' ? L : R}へめくる">${dots}</button>` + T.views.tabs(S.view, 'tabbar');
  }

  function flip(side) {
    if (S.mode !== 'single' || side === S.side) return;
    S.side = side;
    closePop();
    app.classList.toggle('side-L', side === 'L');
    app.classList.toggle('side-R', side === 'R');
    below.innerHTML = belowHtml();
    idx.innerHTML = T.views.index({ single: true, today: T.today() }); // MEMO のつめを付けかえる
  }

  function go(o) { Object.assign(S, o); render(); }

  // 月のつめ: いまの画面(週・日・月)のまま、その月へ。ToDo・年からは最後に見た暦の画面へ(to で画面を決めることもできる)
  function jumpMonth(y, m, to) {
    const view = to || (S.view === 'todo' || S.view === 'year' ? S.cal : S.view);
    const first = `${y}-${T.pad(m + 1)}-01`, t = T.today();
    let d = t.slice(0, 7) === first.slice(0, 7) ? t : first;
    // 週は「その月の中で始まる最初の週」へ(1日が日曜でないと、1日を含む週は前の月の週になるため)
    if (view === 'week' && d === first && T.weekStart(d) < first) d = T.addDays(T.weekStart(d), 7);
    go({ view, date: d, side: 'L' });
  }

  // ペン・消しゴムの太さの窓(選んでいる道具をもう一度押すと出る)
  function closePop() {
    if (!pop) return;
    pop.el.remove();
    pop.btn.setAttribute('aria-expanded', 'false');
    pop = null;
  }
  function openPop(btn) {
    closePop();
    const er = S.tool === 'eraser', st = T.data.settings, cur = (er ? st.eraserSize : st.penSize) || 'm';
    const list = er ? [['s', '小', 8], ['m', '中', 16], ['l', '大', 28]] : [['s', '細', 3], ['m', '中', 5], ['l', '太', 9]];
    const page = btn.closest('.pg'), b = btn.getBoundingClientRect(), r = page.getBoundingClientRect();
    const left = Math.max(4, b.left - r.left - 10);
    const el = document.createElement('div');
    el.className = 'szp' + (er ? ' er' : S.tool === 'red' ? ' r' : '');
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', er ? '消しゴムの大きさ' : 'ペンの太さ');
    el.style.left = left + 'px';
    el.style.top = (b.bottom - r.top + 8) + 'px';
    el.style.setProperty('--ax', (b.left - r.left + b.width / 2 - left - 5) + 'px');
    el.innerHTML = list.map(([k, l, d]) => `<button class="sz${k === cur ? ' on' : ''}" data-act="size" data-s="${k}" aria-pressed="${k === cur}" aria-label="${l}"><b><i style="width:${d}px;height:${d}px"></i></b><span class="jp jpc">${l}</span></button>`).join('');
    page.appendChild(el);
    btn.setAttribute('aria-expanded', 'true');
    pop = { el, btn };
  }
  function setSize(s) {
    T.data.settings[S.tool === 'eraser' ? 'eraserSize' : 'penSize'] = s;
    T.data.saveSettings();
    closePop();
  }

  function step(dir) {
    if (S.view === 'month') {
      let d = T.addMonths(S.date, dir);
      if (d.slice(0, 7) === T.today().slice(0, 7)) d = T.today();
      S.date = d;
    } else if (S.view === 'week') S.date = T.addDays(S.date, 7 * dir);
    else if (S.view === 'day') S.date = T.addDays(S.date, dir);
    else if (S.view === 'year') { // 今年なら今日、ほかの年は1月1日
      const y = String(+S.date.slice(0, 4) + dir);
      S.date = y === T.today().slice(0, 4) ? T.today() : y + '-01-01';
    }
    render();
  }

  // 「＋ 予定」で最初に入る日付
  function eventDate() {
    const t = T.today();
    if (S.view === 'day') return S.date;
    if (S.view === 'week') { const sw = T.weekStart(S.date); return t >= sw && t <= T.addDays(sw, 6) ? t : sw; }
    if (S.view === 'month') return S.date.slice(0, 7) === t.slice(0, 7) ? t : T.monthStart(S.date);
    if (S.view === 'year') return S.date.slice(0, 4) === t.slice(0, 4) ? t : S.date.slice(0, 4) + '-01-01';
    return t;
  }

  function setTool(t) {
    closePop();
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
      case 'tab': go({ view: el.dataset.v, side: el.dataset.side || 'L' }); break;
      case 'month': jumpMonth(+el.dataset.y, +el.dataset.m); break;
      case 'ymonth': jumpMonth(+el.dataset.y, +el.dataset.m, 'month'); break;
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
      case 'tool':
        if (el.dataset.t !== S.tool) setTool(el.dataset.t);
        else if (pop) closePop();
        else openPop(el);
        break;
      case 'size': setSize(el.dataset.s); break;
      case 'undo': T.ink.undo(); break;
      case 'photo': T.pics.pick(el); break;
      case 'picDel': T.pics.del(); break;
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
    setupCover();
    app = document.getElementById('app');
    vp = app.querySelector('.vp');
    track = app.querySelector('.track');
    pgL = app.querySelector('.pg.L');
    pgR = app.querySelector('.pg.R');
    bodyL = pgL.querySelector('.pb');
    bodyR = pgR.querySelector('.pb');
    below = app.querySelector('.below');
    ttabs = app.querySelector('.ttabs');
    idx = app.querySelector('.idx');
    S.date = T.today();
    await T.store.init();
    await T.data.load();
    await T.google.load();
    S.mode = detectMode();
    layerL = new T.ink.Layer(pgL);
    layerR = new T.ink.Layer(pgR);
    // 書いた・めくった操作から出るタップだけを捨てる(次に触れたら元に戻す)
    document.addEventListener('pointerdown', e => {
      touching.set(e.pointerId, performance.now());
      suppressUntil = 0;
      if (pop && !pop.el.contains(e.target) && !pop.btn.contains(e.target)) closePop(); // 太さの窓の外にさわったら閉じる
    }, true);
    ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, e => touching.delete(e.pointerId), true));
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
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      T.google.wake();
      if (T.today() !== shownDay) render();
    });
    addEventListener('online', () => { if (T.google.info().status === 'err') T.google.wake(true); });
    if (document.fonts) {
      document.fonts.ready.then(relayout);
      document.fonts.addEventListener('loadingdone', () => relayout());
    }
    T.google.wake(); // つないでいれば、10分以上たっていたら読みなおす(終わったら描きなおす)
    await render();
    keepFresh();
    window.__techoReady = true;
  }

  /* ---------- 新しい版に切りかえる ----------
     ホーム画面のアプリは閉じても裏で待っているだけのことが多く、そのあいだは新しい版を確かめない。
     → 開いたとき・手帳に戻ったときに確かめ、新しい版が届いたら、書いていない・入力していないときに読み込みなおす */
  function keepFresh() {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
    const sw = navigator.serviceWorker;
    const had = !!sw.controller; // はじめて入れたときは読み込みなおさない
    let reg = null, checked = 0, want = false, down = 0, timer = 0;
    sw.register('sw.js').then(r => { reg = r; checked = Date.now(); }).catch(() => {});
    const check = () => { if (reg && Date.now() - checked > 10000) { checked = Date.now(); reg.update().catch(() => {}); } };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { check(); tryReload(); } });
    addEventListener('pointerdown', () => { down++; }, true);
    addEventListener('pointerup', () => { down = Math.max(0, down - 1); }, true);
    addEventListener('pointercancel', () => { down = Math.max(0, down - 1); }, true);
    function tryReload() {
      if (!want) return;
      clearTimeout(timer);
      // 書いている・入力しているあいだは待つ
      if (document.hidden || down > 0 || T.sheets.isOpen()) { timer = setTimeout(tryReload, 1500); return; }
      want = false;
      sessionStorage.setItem('techo-updated', T.VERSION);
      T.store.flushAll().then(() => location.reload(), () => location.reload());
    }
    sw.addEventListener('controllerchange', () => { if (had) { want = true; tryReload(); } });
    // 読み込みなおしたあと: 新しい版になったことを知らせる
    const old = sessionStorage.getItem('techo-updated');
    if (old) {
      sessionStorage.removeItem('techo-updated');
      if (old !== T.VERSION) T.toast(`新しい版(${T.VERSION})にしました`, 3000);
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
