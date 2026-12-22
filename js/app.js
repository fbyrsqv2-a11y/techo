/* 全体の動き: 表示・画面の切り替え・タップ・横にめくる */
'use strict';
(function () {
  const S = T.state;
  const COVER = 'techo-cover'; // 表紙を出さないときだけ 'off'(読み込みを待たずに決めたいので localStorage に置く)
  let app, vp, track, pgL, pgR, bodyL, bodyR, below, ttabs, idx, layerL, layerR;
  let dock = null, zm = null, pinch = null, suppressUntil = 0, dockSkip = null, lastPen = -1e9, tok = 0, lastKeys = '', shownDay = '', pop = null, soon = 0;
  const touching = new Map(); // いま画面にふれている指・ペン(id → ふれた時刻)

  T.app = {
    render,
    renderSoon,
    relayout,
    suppressClick(ms = 350) { suppressUntil = performance.now() + ms; },
    penTick(first) { lastPen = performance.now(); if (first) noticePen(); },
    penActive() { return performance.now() - lastPen < 700; },
    page() { return full() || (S.mode === 'single' && S.side === 'L') ? pgL : pgR; },
    zoom() { return Z.k; },
    zoomAt() { return { ...Z }; },
    fingerDraws() { return !!T.data.settings.fingerDraw; },
    inEdge(x) {
      if (S.mode !== 'single') return false;
      const r = T.app.page().getBoundingClientRect(); // ページの左右の端(指で書く設定でも、ここからはめくれる)
      return x - r.left < 24 || r.right - x < 24;
    },
    coverOn() { try { return localStorage.getItem(COVER) !== 'off'; } catch (e) { return true; } },
    coverImage() { return T.store.peek('coverImg') || ''; },
    async setCoverImage(url) { T.store.set('coverImg', url || undefined); await useCoverImage(url); },
    bandColor() { return T.store.peek('bandColor') || ''; },
    setBandColor(c) { T.store.set('bandColor', c || undefined); useBand(c); },
    setCover(on) { try { if (on) localStorage.removeItem(COVER); else localStorage.setItem(COVER, 'off'); } catch (e) { /* 保存できなくても動く */ } }
  };

  // 表紙: アプリを開いたときに出す。タップか、指で左へめくると開く(表表紙が背を軸にめくれる)
  let coverImg = null; // 表紙の画像 { url, im }
  function setupCover() {
    const cv = document.getElementById('cover');
    if (!cv) return;
    if (!T.app.coverOn()) { cv.remove(); return; }
    const y = T.today().slice(0, 4);
    cv.querySelectorAll('.cv-y, .cv-y2').forEach(e => { e.textContent = y; });
    const front = cv.querySelector('.front'), rest = [...cv.querySelectorAll('.back, .spine')];
    let opened = false, dragEnd = -1e9, d = null;
    const show = p => { // p: めくれた割合(0〜1)
      front.style.transform = p ? `rotateY(${-180 * p}deg)` : '';
      rest.forEach(e => { e.style.opacity = p ? String(1 - p) : ''; });
    };
    const open = () => {
      if (opened) return;
      opened = true;
      cv.classList.remove('drag');
      show(0);
      cv.classList.add('open');
      setTimeout(() => { cv.classList.add('gone'); setTimeout(() => cv.remove(), 280); }, 600);
    };
    T.app.openCover = open;
    cv.addEventListener('click', () => { if (performance.now() - dragEnd > 350) open(); });
    cv.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    cv.addEventListener('pointerdown', e => { if (!opened && !d) d = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), p: 0, go: false }; });
    cv.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.go) {
        if (dx < -10 && -dx > Math.abs(dy) * 1.2) {
          d.go = true;
          cv.classList.add('drag');
          try { cv.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
        } else return;
      }
      d.p = Math.max(0, Math.min(1, -dx / Math.max(1, front.offsetWidth)));
      d.v = dx / Math.max(1, performance.now() - d.t);
      show(d.p);
    });
    const end = (e, cancel) => {
      if (!d || e.pointerId !== d.id) return;
      const s = d;
      d = null;
      if (!s.go) return;
      dragEnd = performance.now();
      if (!cancel && (s.p > 0.3 || s.v < -0.4)) { open(); return; }
      cv.classList.remove('drag');
      show(0);
    };
    cv.addEventListener('pointerup', e => end(e, false));
    cv.addEventListener('pointercancel', e => end(e, true));
    // iPhone Duo を開く・閉じる直後は、resize の時点でまだ大きさが決まっていないことがある → 表紙の大きさが変わるたびに合わせ直す
    addEventListener('resize', placeCoverImage);
    addEventListener('orientationchange', () => setTimeout(placeCoverImage, 300));
    if (window.ResizeObserver) new ResizeObserver(() => placeCoverImage()).observe(cv.querySelector('.front .fr'));
  }
  // 表紙の画像: 1枚を裏表紙・背・表表紙にまたがって出す(閉じた画面でも見開きと同じ割合で、右側が表表紙)
  function placeCoverImage() {
    const cv = document.getElementById('cover');
    if (!cv) return;
    const parts = [cv.querySelector('.back'), cv.querySelector('.spine'), cv.querySelector('.front .fr')];
    cv.classList.toggle('img', !!coverImg);
    if (!coverImg) { parts.forEach(e => { e.style.backgroundImage = e.style.backgroundSize = e.style.backgroundPosition = ''; }); return; }
    const fw = parts[2].offsetWidth, sw = parts[1].offsetWidth, H = parts[2].offsetHeight, VW = fw * 2 + sw;
    const { im, url } = coverImg, k = Math.max(VW / im.naturalWidth, H / im.naturalHeight);
    const w = im.naturalWidth * k, h = im.naturalHeight * k, ox = (VW - w) / 2, oy = (H - h) / 2;
    [0, fw, fw + sw].forEach((off, i) => {
      const e = parts[i].style;
      e.backgroundImage = `url("${url}")`;
      e.backgroundSize = `${w}px ${h}px`;
      e.backgroundPosition = `${ox - off}px ${oy}px`;
    });
  }
  // ゴムバンドの色('' = 赤、'none' = なし)
  function useBand(c) {
    const cv = document.getElementById('cover');
    if (!cv) return;
    cv.classList.toggle('noband', c === 'none');
    cv.style.setProperty('--band', c && c !== 'none' ? c : '');
  }
  function useCoverImage(url) {
    if (!url) { coverImg = null; placeCoverImage(); return Promise.resolve(); }
    return new Promise(res => {
      const im = new Image();
      im.onload = () => { coverImg = { url, im }; placeCoverImage(); res(); };
      im.onerror = () => { coverImg = null; placeCoverImage(); res(); };
      im.src = url;
    });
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

  const full = () => !!T.views[S.view].full; // 見開き全体で1ページ(月)
  async function render() {
    const my = ++tok;
    const V = T.views[S.view];
    if (V.full) S.side = 'L';
    S.memo = Math.max(0, Math.min(S.memo, T.data.memos.length - 1));
    const keys = V.keys();
    await Promise.all(keys.map(k => T.store.get('ink:' + k, [])).concat(T.pics.preload(keys)));
    if (my !== tok) return;
    const sig = S.view + '|' + keys.join(',');
    if (sig !== lastKeys) { T.ink.clearUndo(); T.pics.purge(); lastKeys = sig; setZoom(1, 0, 0); } // ほかのページへ行ったら拡大を戻す
    const c = { single: S.mode === 'single', today: T.today() };
    shownDay = c.today;
    if (S.view === 'month' || S.view === 'week' || S.view === 'day') S.cal = S.view;
    closePop();
    if (T.lasso) T.lasso.clear();
    app.className = `${S.mode} side-${S.side} v-${S.view}${V.full ? ' full' : ''}`;
    dock.innerHTML = T.views.dock();
    bodyL.innerHTML = V.left(c);
    bodyR.innerHTML = V.right(c);
    T.pics.render(bodyL);
    T.pics.render(bodyR);
    below.innerHTML = c.single && !V.full ? belowHtml() : '';
    ttabs.innerHTML = T.views.topTabs(S.view); // 開いた画面も閉じた画面も、上のつめ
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
    snapDots();
    layerL.layout();
    layerR.layout();
  }

  // 点の方眼と罫線をそろえる。左右のページは同じ間隔(--g)・同じ高さ。罫線は方眼の目に乗るように、行の高さを目の数で決める(CSS が --g を使う)
  function snapDots() {
    for (const e of [pgL, pgR, below]) if (e) for (const v of ['--g', '--gx', '--dx', '--dy', '--dp']) e.style.removeProperty(v);
    for (const e of app.querySelectorAll('.pb [data-gh]')) { e.style.height = ''; e.removeAttribute('data-gh'); }
    const r = pgL.getBoundingClientRect();
    if (!r.height) return;
    const k = pgL.offsetHeight / r.height, pbL = pgL.querySelector('.pb'), q = s => pbL.querySelector(s);
    const top = (e, pg = pgL) => (e.getBoundingClientRect().top - pg.getBoundingClientRect().top) * k;
    const bot = (e, pg = pgL) => (e.getBoundingClientRect().bottom - pg.getBoundingClientRect().top) * k;
    const B = pgL.offsetHeight - (parseFloat(getComputedStyle(pbL).paddingBottom) || 0);
    const near = h => h / Math.max(1, Math.round(h / 16)), mod = (a, b) => ((a % b) + b) % b;
    let A = parseFloat(getComputedStyle(pbL).paddingTop) || 0, g = 16, gx = 0, xo = 0;
    if (q('.mg > .mr')) { // 月: 横の線は行、縦の線は列。点の縦横の間隔がなるべく同じになる目の数を選ぶ
      const mg = q('.mg'), mr = q('.mg > .mr'), n = mg.querySelectorAll(':scope > .mr').length;
      A = top(mr);
      const rowH = (bot(mg) - A) / n, colW = mr.getBoundingClientRect().width * k / 7;
      let best = 1e9;
      for (let a = 3; a <= 10; a++) for (let b = 3; b <= 10; b++) {
        const py = rowH / a, px = colW / b;
        if (py < 11 || py > 20 || px < 11 || px > 20) continue;
        const cost = Math.abs(px / py - 1) + Math.abs(Math.sqrt(px * py) - 16) / 64;
        if (cost < best) { best = cost; g = py; gx = px; }
      }
      xo = 0.5;
    } else if (q('.wk')) { A = top(q('.wk')); g = near((bot(q('.wk')) - A) / 7); } // 週: 7行
    else if (q('.tg')) { A = top(q('.ad')); g = (B - A - 46) / 30; } // 日: 終日 2目 + 1目 + 0〜24時 24目 + 1目 + TODAY 2目 + やること
    else if (q('.tdl')) { A = top(q('.tdl')); g = near(B - A); } // ToDo: 見出しと1行が2目
    else if (q('.yg')) { A = top(q('.yg')); g = (bot(q('.yg')) - A) / 32; } // 年: 4段 × 8目
    gx = gx || g;
    for (const pg of [pgL, pgR]) {
      const padL = parseFloat(getComputedStyle(pg.querySelector('.pb')).paddingLeft) || 0;
      pg.style.setProperty('--g', g.toFixed(3) + 'px');
      pg.style.setProperty('--gx', gx.toFixed(3) + 'px');
      pg.style.setProperty('--dx', mod(padL + xo - gx / 2, gx).toFixed(3) + 'px');
      pg.style.setProperty('--dy', mod(A + 0.5 - g / 2, g).toFixed(3) + 'px');
    }
    // 右のページ(メモ)の見出しの線も目の上に
    const nh = pgR.offsetHeight && pgR.querySelector('.pb > .nh');
    if (nh) {
      const y = bot(nh, pgR) - 0.5, d = A + Math.round((y - A) / g) * g - y;
      if (Math.abs(d) > 0.2) { nh.style.height = (nh.offsetHeight + d).toFixed(2) + 'px'; nh.setAttribute('data-gh', ''); }
    }
    // やることの行は2目。字が2行になった行は4目に
    for (const ti of app.querySelectorAll('.pb .ti')) {
      const h = ti.offsetHeight, n = Math.max(2, Math.ceil(h / g - 0.05));
      if (Math.abs(n * g - h) > 0.2) { ti.style.height = (n * g).toFixed(2) + 'px'; ti.setAttribute('data-gh', ''); }
    }
    if (below) { // 閉じた画面の下の帯も、ページの点の続きに
      const b = below.getBoundingClientRect(), padL = parseFloat(getComputedStyle(pbL).paddingLeft) || 0;
      below.style.setProperty('--g', g.toFixed(3) + 'px');
      below.style.setProperty('--gx', gx.toFixed(3) + 'px');
      below.style.setProperty('--dx', mod(padL + xo - gx / 2 + (r.left - b.left) * k, gx).toFixed(3) + 'px');
      below.style.setProperty('--dy', mod(A + 0.5 - g / 2 + (r.top - b.top) * k, g).toFixed(3) + 'px');
    }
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
    // 「+n」が最後の行の字に重なるなら、その行も隠す(字が「+n」の下で切れて見えないように)
    while (n && kids.length && overlaps(kids[kids.length - 1], more)) { kids.pop().hidden = true; n++; more.textContent = '+' + n; }
  }
  function overlaps(kid, more) {
    const m = more.getBoundingClientRect(), r = document.createRange();
    r.selectNodeContents(kid);
    const b = r.getBoundingClientRect();
    return b.width > 0 && b.bottom > m.top + 1 && b.top < m.bottom - 1 && b.right > m.left - 2;
  }

  function belowHtml() {
    const L = { month: 'この月のメモ', week: 'この週のメモ', day: 'この日のメモ', todo: 'メモ帳', year: 'この年のメモ' }[S.view];
    const R = { month: 'カレンダー', week: '1週間', day: '時間割', todo: 'ToDo', year: '1年' }[S.view];
    const dots = S.side === 'L'
      ? `<i class="on"></i><i></i><span class="jp hint">左へめくると ${L}</span>`
      : `<span class="jp jpr hint">右へめくると ${R}</span><i></i><i class="on"></i>`;
    return `<button class="dots" data-act="flip" aria-label="${S.side === 'L' ? L : R}へめくる">${dots}</button>`;
  }

  function flip(side) {
    if (S.mode !== 'single' || side === S.side || full()) return;
    S.side = side;
    closePop();
    if (Z.k > 1) { setZoom(1, 0, 0); relayout(); }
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

  // ペン・消しゴムの窓(選んでいる道具をもう一度押すと出る)。ペンは種類・太さ・不透明度・色、消しゴムは大きさ・消し方
  const TYPE_SAMPLE = {
    pen: c => `<path d="M4 14c6-8 10 6 16-2s10 6 16-2" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round"/>`,
    marker: c => `<path d="M4 10h32" stroke="${c}" stroke-width="10" opacity=".45"/>`,
    pencil: c => `<path d="M4 14c6-8 10 6 16-2s10 6 16-2" stroke="${c}" stroke-width="4" fill="none" stroke-dasharray="1 1.6" opacity=".75"/><path d="M4 12c6-8 10 6 16-2s10 6 16-2" stroke="${c}" stroke-width="2" fill="none" stroke-dasharray=".6 2.2" opacity=".5"/>`
  };
  const DOT = { pen: [3, 5, 9], marker: [8, 13, 19], pencil: [4, 6, 10], eraser: [8, 16, 28] };
  const NAMES = { pen: ['細', '中', '太'], eraser: ['小', '中', '大'] };
  function closePop() {
    if (!pop) return;
    pop.el.remove();
    pop.btn.setAttribute('aria-expanded', 'false');
    pop = null;
  }
  function sizesHtml(kind, cur, color) {
    const nm = NAMES[kind === 'eraser' ? 'eraser' : 'pen'];
    return `<div class="row">${['s', 'm', 'l'].map((k, i) => `<button class="sz${k === cur ? ' on' : ''}" data-act="size" data-s="${k}" aria-pressed="${k === cur}" aria-label="${nm[i]}"><b><i style="width:${DOT[kind][i]}px;height:${DOT[kind][i]}px${color ? ';background:' + color : ''}"></i></b><span class="jp jpc">${nm[i]}</span></button>`).join('')}</div>`;
  }
  const trackBg = c => `linear-gradient(to right, transparent, ${c}), repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0/8px 8px`;
  function penHtml() {
    const c = T.ink.conf(), t = c.type, TY = T.ink.TYPES;
    const ty = k => `<button class="ty${k === t ? ' on' : ''}" data-act="ptype" data-v="${k}" aria-pressed="${k === t}"><svg width="44" height="22" viewBox="0 0 40 20" aria-hidden="true">${TYPE_SAMPLE[k](c.color)}</svg><span class="jp jpc">${TY[k]}</span></button>`;
    const custom = !T.ink.PALETTE.includes(c.color);
    const sw = T.ink.PALETTE.map(x => `<button class="sw${x === c.color ? ' on' : ''}" data-act="pcolor" data-c="${x}" style="background:${x}" aria-label="色 ${x}" aria-pressed="${x === c.color}"></button>`).join('') +
      `<button class="sw add${custom ? ' on' : ''}" data-act="pcustom" aria-label="自分の色を作る"${custom ? ` style="background:${c.color}"` : ''}><span>+</span></button>`;
    const op = t === 'pen' ? '' : `<h4><span>不透明度</span><span class="mono opv">${c.op[t]}%</span></h4><input class="op" type="range" min="10" max="100" step="5" value="${c.op[t]}" aria-label="不透明度" style="--tr:${trackBg(c.color)}">`;
    return `<h4><span>種類</span></h4><div class="row">${ty('pen')}${ty('marker')}${ty('pencil')}</div>` +
      `<h4><span>太さ</span></h4>${sizesHtml(t, c.size[t], c.color)}${op}` +
      `<h4><span>色</span><span>右下の + で自分の色</span></h4><div class="sws">${sw}</div>`;
  }
  function eraserHtml() {
    const st = T.data.settings, m = st.eraseMode || 'part';
    const b = (k, l) => `<button class="${m === k ? 'on' : ''}" data-act="emode" data-v="${k}" aria-pressed="${m === k}"><span class="jp jpc">${l}</span></button>`;
    return `<h4><span>大きさ</span></h4>${sizesHtml('eraser', st.eraserSize || 'm')}` +
      `<h4><span>消し方</span></h4><div class="seg">${b('part', '触れた所だけ')}${b('line', '線ごと')}</div>` +
      `<p class="note jp">消している間は、消える範囲を丸で出します。</p>`;
  }
  // 自分の色を作る(色あい・あざやかさ・明るさ)
  const hsv2hex = (h, s, v) => {
    const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  function hex2hsv(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
  }
  function colorHtml() {
    const c = T.ink.conf();
    const rec = c.recent.map(x => `<button class="sw sm" data-act="prec" data-c="${x}" style="background:${x}" aria-label="色 ${x}"></button>`).join('');
    return `<h4><span>自分の色を作る</span></h4><div class="sv"><span class="ring"></span></div><div class="hue"><span class="ring"></span></div>` +
      (rec ? `<h4><span>最近使った色</span></h4><div class="row">${rec}</div>` : '') +
      `<div class="ft"><span class="pv"></span><button class="btn" data-act="pcback"><span class="jp jpc">やめる</span></button><button class="btn solid" data-act="pcok"><span class="jp jpc">この色を使う</span></button></div>`;
  }
  function paintColor() {
    const el = pop.el, [h, s, v] = pop.hsv, hex = hsv2hex(h, s, v);
    el.querySelector('.sv').style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h}, 100%, 50%))`;
    Object.assign(el.querySelector('.sv .ring').style, { left: s * 100 + '%', top: (1 - v) * 100 + '%' });
    el.querySelector('.hue .ring').style.left = h / 360 * 100 + '%';
    el.querySelector('.pv').style.background = hex;
    pop.hex = hex;
  }
  function bindColor() {
    const drag = (sel, fn) => {
      const el = pop.el.querySelector(sel);
      const at = e => { const b = el.getBoundingClientRect(); fn(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), Math.max(0, Math.min(1, (e.clientY - b.top) / b.height))); paintColor(); };
      el.addEventListener('pointerdown', e => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ } at(e); el.onpointermove = ev => at(ev); });
      el.addEventListener('pointerup', () => { el.onpointermove = null; });
      el.addEventListener('pointercancel', () => { el.onpointermove = null; });
    };
    drag('.sv', (x, y) => { pop.hsv[1] = x; pop.hsv[2] = 1 - y; });
    drag('.hue', x => { pop.hsv[0] = Math.min(359.9, x * 360); });
  }
  // 窓の中身を作りなおす(種類・色を変えたとき)
  function fillPop() {
    const el = pop.el, k = pop.kind;
    el.className = 'pp' + (k === 'eraser' ? ' er' : '');
    el.setAttribute('aria-label', k === 'eraser' ? '消しゴムの大きさと消し方' : k === 'color' ? '自分の色を作る' : 'ペンの種類・太さ・色');
    el.innerHTML = k === 'eraser' ? eraserHtml() : k === 'color' ? colorHtml() : penHtml();
    if (k === 'color') { pop.hsv = hex2hsv(T.ink.conf().color); paintColor(); bindColor(); }
    const op = el.querySelector('.op');
    if (op) op.addEventListener('input', () => {
      const c = T.ink.conf();
      c.op[c.type] = +op.value;
      el.querySelector('.opv').textContent = op.value + '%';
      T.data.saveSettings();
    });
    place();
  }
  // 窓は道具箱の左に、押したボタンの高さで出す(画面からはみ出さない)。位置は道具箱の中の長さで決める
  // 窓は道具箱(上の横並び)のボタンの下、道具箱の右端にそろえる
  function place() {
    const { el, btn } = pop;
    el.style.setProperty('--ax', (btn.offsetLeft + btn.offsetWidth / 2 - (dock.offsetWidth - el.offsetWidth) - 6) + 'px');
    el.style.setProperty('--ay', (btn.offsetTop + btn.offsetHeight / 2 - 6) + 'px'); // 道具が縦に並ぶとき: 窓の矢印をボタンの高さに
  }
  function openPop(btn, kind) {
    closePop();
    const el = document.createElement('div');
    el.setAttribute('role', 'group');
    el.dataset.nodraw = '';
    dock.appendChild(el);
    btn.setAttribute('aria-expanded', 'true');
    pop = { el, btn, kind };
    fillPop();
  }
  // 道具の並びの、ペンの絵と色の丸を今の設定にそろえる
  function paintTools() {
    const c = T.ink.conf();
    dock.querySelectorAll('.tool[data-t=pen]').forEach(b => { b.innerHTML = T.icon[c.type === 'pen' ? 'tpen' : c.type]; b.setAttribute('aria-label', T.ink.TYPES[c.type]); });
    dock.querySelectorAll('.tool.cl .swc').forEach(s => { s.style.background = c.color; });
  }
  function penSet(fn) {
    fn(T.ink.conf());
    T.data.saveSettings();
    paintTools();
    if (pop) fillPop();
  }
  function setSize(s) {
    if (S.tool === 'eraser') T.data.settings.eraserSize = s;
    else { const c = T.ink.conf(); c.size[c.type] = s; }
    T.data.saveSettings();
    if (pop) fillPop();
  }
  function useColor(hex) {
    penSet(c => {
      c.color = hex;
      if (!T.ink.PALETTE.includes(hex)) c.recent = [hex, ...c.recent.filter(x => x !== hex)].slice(0, 6);
    });
  }

  // 手帳の中の拡大(2本指で広げる・1本指で動かす)。ページだけを拡大し、見出し・月のつめ・道具箱はそのまま
  // (iPhone の拡大は、画面の上と右の帯にページが出ないので使わない)
  const Z = { k: 1, x: 0, y: 0 };
  function setZoom(k, x, y) {
    const W = zm.offsetWidth, H = zm.offsetHeight;
    Z.k = Math.max(1, Math.min(5, k));
    if (Z.k < 1.02) { Z.k = 1; x = 0; y = 0; }
    Z.x = Math.min(0, Math.max(W - W * Z.k, x));
    Z.y = Math.min(0, Math.max(H - H * Z.k, y));
    zm.style.transform = Z.k === 1 ? '' : `translate(${Z.x}px, ${Z.y}px) scale(${Z.k})`;
    app.classList.toggle('zoomed', Z.k > 1);
    if (T.lasso) T.lasso.refresh(); // 選んだ四角もいっしょに動かす
  }
  function bindPinch() {
    const fingers = e => [...(e.touches || [])].filter(t => t.touchType !== 'stylus');
    const geo = f => {
      const v = vp.getBoundingClientRect();
      return { mx: (f[0].clientX + f[1].clientX) / 2 - v.left, my: (f[0].clientY + f[1].clientY) / 2 - v.top, d: Math.max(1, Math.hypot(f[0].clientX - f[1].clientX, f[0].clientY - f[1].clientY)) };
    };
    vp.addEventListener('touchstart', e => {
      const f = fingers(e);
      if (f.length < 2) return;
      e.preventDefault();
      if (pinch) return;
      const g = geo(f);
      pinch = { k: Z.k, d: g.d, px: (g.mx - Z.x) / Z.k, py: (g.my - Z.y) / Z.k }; // 指の真ん中の下にあるページの点
      T.ink.dropFinger();
      closePop();
    }, { passive: false });
    vp.addEventListener('touchmove', e => {
      if (!pinch) return;
      e.preventDefault();
      const f = fingers(e);
      if (f.length < 2) return;
      const g = geo(f), k = Math.max(1, Math.min(5, pinch.k * g.d / pinch.d));
      setZoom(k, g.mx - pinch.px * k, g.my - pinch.py * k);
    }, { passive: false });
    const end = e => {
      if (!pinch || fingers(e).length >= 2) return;
      pinch = null;
      T.app.suppressClick();
      setZoom(Z.k, Z.x, Z.y);
      relayout(); // 拡大した細かさで描きなおす
    };
    vp.addEventListener('touchend', end);
    vp.addEventListener('touchcancel', end);
  }

  // 前・次の日付(月・週・日・年)
  function stepped(dir) {
    if (S.view === 'month') {
      const d = T.addMonths(S.date, dir);
      return d.slice(0, 7) === T.today().slice(0, 7) ? T.today() : d;
    }
    if (S.view === 'week') return T.addDays(S.date, 7 * dir);
    if (S.view === 'day') return T.addDays(S.date, dir);
    if (S.view === 'year') { // 今年なら今日、ほかの年は1月1日
      const y = String(+S.date.slice(0, 4) + dir);
      return y === T.today().slice(0, 4) ? T.today() : y + '-01-01';
    }
    return S.date;
  }
  function step(dir) {
    S.date = stepped(dir);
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

  // iPhone の画面のずれを直す
  // 1. 時計の帯が横にあるのに上の余白も返ってくることがある(画面が下にずれる)。上と横に同時に余白はできないので、そのときは上を 0 に
  // 2. キーボードを閉じたあと等で画面が少しスクロールしたままになると、見た目と押せる位置がずれる。入力中でなければ元に戻す
  let edgeProbe = null;
  function fixEdges() {
    if (!edgeProbe) {
      edgeProbe = document.createElement('div');
      edgeProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
      document.body.appendChild(edgeProbe);
    }
    const cs = getComputedStyle(edgeProbe), top = parseFloat(cs.paddingTop) || 0;
    const side = Math.max(parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0);
    if (top > 0 && side >= 20) document.documentElement.style.setProperty('--sat', '0px');
    else document.documentElement.style.removeProperty('--sat');
    const ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
    if (!typing && (window.scrollX || window.scrollY || (window.visualViewport && visualViewport.offsetTop > 0 && visualViewport.scale <= 1.01))) window.scrollTo(0, 0);
  }

  function setTool(t) {
    closePop();
    S.tool = t === 'eraser' || t === 'lasso' ? t : 'pen';
    if (T.lasso) T.lasso.clear();
    dock.querySelectorAll('.tool[data-t]').forEach(b => {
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
    const ds = dockSkip;
    dockSkip = null;
    if (ds && performance.now() - ds.t < 700 && Math.hypot(e.clientX - ds.x, e.clientY - ds.y) < 20) { e.preventDefault(); e.stopPropagation(); return; } // 離したときに動かした分
    if (performance.now() < suppressUntil) { e.preventDefault(); e.stopPropagation(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    act(el);
  }
  // ペン・消しゴム・色のボタンと、その窓の中: 離したときにすぐ動かす(iPhone で拡大・書いた後に click が届かないことがある)
  function bindDock() {
    let dk = null;
    dock.addEventListener('pointerdown', e => {
      const b = e.target.closest('[data-act]');
      dk = b && !b.disabled && b.dataset.act !== 'photo' ? { b, id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    });
    dock.addEventListener('pointerup', e => {
      const d = dk;
      dk = null;
      if (!d || d.id !== e.pointerId || !d.b.isConnected || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 14) return;
      dockSkip = { t: performance.now(), x: e.clientX, y: e.clientY }; // このあと同じ所に来る click は捨てる
      suppressUntil = 0;
      act(d.b);
    });
    dock.addEventListener('pointercancel', () => { dk = null; });
  }
  // 拡大中: ページが道具箱・つめ・インデックスの下まで広がり、iPhone ではタッチがページに取られることがある。
  // ふれた所がそのボタンの上なら、ページではなくボタンを押したことにする
  const OVER = '.dock [data-act], .ttabs [data-act], .idx [data-act]';
  function overBtn(x, y) {
    if (Z.k <= 1) return null;
    for (const b of document.querySelectorAll(OVER)) {
      if (b.disabled || b.dataset.act === 'photo') continue;
      const r = b.getBoundingClientRect();
      if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return b;
    }
    return null;
  }
  function bindOver() {
    let ov = null;
    document.addEventListener('pointerdown', e => {
      const b = overBtn(e.clientX, e.clientY);
      if (!b || b.contains(e.target)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      ov = { b, id: e.pointerId, x: e.clientX, y: e.clientY };
    }, true);
    const done = (e, up) => {
      if (!ov || e.pointerId !== ov.id) return;
      const o = ov;
      ov = null;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!up || !o.b.isConnected || Math.hypot(e.clientX - o.x, e.clientY - o.y) > 14) return;
      dockSkip = { t: performance.now(), x: e.clientX, y: e.clientY };
      suppressUntil = 0;
      act(o.b);
    };
    document.addEventListener('pointermove', e => { if (ov && e.pointerId === ov.id) e.stopImmediatePropagation(); }, true);
    document.addEventListener('pointerup', e => done(e, true), true);
    document.addEventListener('pointercancel', e => done(e, false), true);
  }
  function act(el) {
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
        else if (S.tool === 'lasso') break; // なげなわには窓がない
        else if (pop && pop.btn === el) closePop();
        else openPop(el, S.tool === 'eraser' ? 'eraser' : 'pen');
        break;
      case 'pcolorOpen': // 色の丸: ペンにして、ペンの窓を出す
        if (pop && pop.btn === el) { closePop(); break; }
        if (S.tool !== 'pen') setTool('pen');
        openPop(el, 'pen');
        break;
      case 'size': setSize(el.dataset.s); break;
      case 'ptype': penSet(c => { c.type = el.dataset.v; }); break;
      case 'pcolor': case 'prec': useColor(el.dataset.c); if (a === 'prec') { pop.kind = 'pen'; fillPop(); } break;
      case 'pcustom': pop.kind = 'color'; fillPop(); break;
      case 'pcback': pop.kind = 'pen'; fillPop(); break;
      case 'pcok': { const hex = pop.hex; pop.kind = 'pen'; useColor(hex); break; }
      case 'emode': T.data.settings.eraseMode = el.dataset.v; T.data.saveSettings(); fillPop(); break;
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
      case 'npAdd': { // 年・週・日のメモ欄にページを足して、そのページへ
        const b = el.dataset.b, n = (T.data.npages[b] || 1) + 1;
        T.data.npages[b] = n;
        T.data.savePages();
        S.npi = Object.assign({}, S.npi, { [b]: n - 1 });
        go({ side: 'R' });
        T.toast(`メモのページを足しました(${n}ページ)`);
        break;
      }
      case 'npPrev': case 'npNext': {
        const b = el.dataset.b;
        S.npi = Object.assign({}, S.npi, { [b]: Math.max(0, ((S.npi || {})[b] || 0) + (el.dataset.act === 'npNext' ? 1 : -1)) });
        go({});
        break;
      }
      case 'memoPrev': go({ memo: S.memo - 1 }); break;
      case 'memoNext': go({ memo: S.memo + 1 }); break;
    }
  }

  /* ---------- 指でめくる ----------
     見開き: 左へ = 次(週・月・日・年、ToDo はメモ帳の次のページ)。右のページが背を軸にめくれて、裏に次の左ページが見える
     閉じた画面: 左のページ → 右のページ → 次の左のページ … と続けてめくる
     めくる前と後のページを写しとって(手書きのキャンバスも)、その写しを動かす。手を離したとき 3 割より手前なら戻す */
  function target(dir) {
    if (full()) return { date: stepped(dir), side: 'L' };
    const single = S.mode === 'single';
    if (single && dir > 0 && S.side === 'L') return { side: 'R' };
    if (single && dir < 0 && S.side === 'R') return { side: 'L' };
    if (S.view === 'todo') {
      const m = S.memo + dir;
      return single && dir < 0 ? null : (m < 0 || m >= T.data.memos.length ? null : { memo: m });
    }
    return single ? { date: stepped(dir), side: dir > 0 ? 'L' : 'R' } : { date: stepped(dir) };
  }
  function snap(pg) {
    const c = pg.cloneNode(true), src = pg.querySelectorAll('canvas'), dst = c.querySelectorAll('canvas');
    src.forEach((cv, i) => { try { if (cv.width && cv.height) dst[i].getContext('2d').drawImage(cv, 0, 0); } catch (e) { /* 写せなくても動く */ } });
    c.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
    c.classList.add('snap');
    return c;
  }
  let tn = null;
  async function turnBegin(dir, tg, y0) {
    if (tn || Z.k > 1) return null;
    const to = target(dir);
    if (!to) return null;
    const single = S.mode === 'single', wide = full(), from = { view: S.view, date: S.date, side: S.side, memo: S.memo }; // wide = 見開きで1枚(月): 真ん中の折り目を軸にめくる
    closePop();
    const vr = vp.getBoundingClientRect();
    const box = el => { const r = el.getBoundingClientRect(); return [r.left - vr.left, r.top - vr.top, r.width, r.height]; };
    const lay = document.createElement('div');
    lay.className = 'turnl';
    const put = (cls, b, kids = []) => {
      const e = document.createElement('div');
      e.className = cls;
      Object.assign(e.style, { left: b[0] + 'px', top: b[1] + 'px', width: b[2] + 'px', height: b[3] + 'px' });
      e.append(...kids);
      lay.append(e);
      return e;
    };
    const face = (cls, kid) => {
      const f = document.createElement('div');
      f.className = 'face ' + cls;
      if (kid) f.append(kid);
      return f;
    };
    const bd = cls => { const e = document.createElement('i'); e.className = 'tbd ' + cls; return e; }; // 折り目に沿った影・光
    // 月の見開き: 1枚のページの左半分・右半分を、それぞれ見開きの片ページとして写す
    const half = side => { const c = snap(pgL), w = pgL.offsetWidth; c.style.setProperty('width', w + 'px', 'important'); c.style.left = (side === 'R' ? -w / 2 : 0) + 'px'; return c; };
    const sL = () => wide ? half('L') : snap(pgL), sR = () => wide ? half('R') : snap(pgR);
    let b, front, back, flip = false, rev = false;
    if (!single) {
      let bL = box(pgL), bR = box(pgR);
      if (wide) { const w = bL[2] / 2; bR = [bL[0] + w, bL[1], w, bL[3]]; bL = [bL[0], bL[1], w, bL[3]]; }
      if (dir > 0) { put('tstat', bL, [sL()]); b = bR; front = face('fr', sR()); back = face('bk'); }
      else { put('tstat', bR, [sR()]); b = bL; front = face('fr', sL()); back = face('bk'); flip = true; } // 左のページは背が右
    } else {
      const P = T.app.page();
      b = box(P);
      if (dir > 0) { front = face('fr', snap(P)); back = face('bk blank'); }
      else { put('tstat', b, [snap(P)]); front = face('fr'); back = face('bk blank'); rev = true; } // 前のページが左から戻ってくる
    }
    const shade = put('tshade', b, [bd('us')]);
    front.append(bd('fs'));
    back.append(bd('bs'));
    const flap = document.createElement('div');
    flap.className = 'flap';
    flap.append(back);
    put('tsheet', b, [front, flap]);
    vp.append(lay);
    vp.classList.add('turning');
    // 指の下の部分(行・つめ)は描きなおすと消えて、指の続きが届かなくなる → めくり終わるまで見えない所に残す
    const hold = document.createElement('div');
    hold.className = 'turnhold';
    const box0 = tg && [bodyL, bodyR, idx, ttabs].find(x => x.contains(tg));
    if (box0) { hold.append(...box0.childNodes); vp.append(hold); }
    // つまむ角: ページの上の方をさわったら上の角、それ以外は下の角
    const cy = y0 !== undefined && (y0 - vr.top - b[1]) / b[3] < 0.35 ? 0 : b[3];
    const t = tn = { dir, from, lay, hold, shade, front, back, W: b[2], H: b[3], flip, rev, cy, dy: 0, p: 0, ready: false };
    turnShow(t, 0);
    Object.assign(S, to);
    await render();
    if (!single) back.prepend(dir > 0 ? sL() : sR()); // 裏 = めくった先のページ
    else if (dir < 0) front.prepend(snap(T.app.page()));
    t.ready = true;
    return t;
  }
  /* 紙のめくり: つまんだ角 C が指について F まで動く。C と F の真ん中を通る線で紙が折れ返る
     ・折れ線より角の側は表から消え、裏(めくった先のページ)が折れ線で裏返って重なる
     ・角は少し持ち上がって(斜めに折れて)から、最後は平らに下りる。背の側は折らない */
  const RECT = (W, H) => [[0, 0], [W, 0], [W, H], [0, H]];
  function cut(poly, M, n, sg) { // 折れ線のどちらか側だけを残す
    const out = [], f = q => sg * ((q[0] - M[0]) * n[0] + (q[1] - M[1]) * n[1]);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length], fa = f(a), fc = f(c);
      if (fa >= 0) out.push(a);
      if ((fa >= 0) !== (fc >= 0)) { const k = fa / (fa - fc); out.push([a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k]); }
    }
    return out;
  }
  const poly = pts => pts.length < 3 ? 'polygon(0 0, 0 0, 0 0)' : `polygon(${pts.map(q => `${q[0].toFixed(1)}px ${q[1].toFixed(1)}px`).join(', ')})`;
  const clip = (el, pts) => { const v = poly(pts); el.style.clipPath = v; el.style.webkitClipPath = v; };
  function along(el, M, u, w, L) { // 折れ線から u の向きに幅 w の帯
    el.style.width = Math.max(0, w).toFixed(1) + 'px';
    el.style.height = L + 'px';
    el.style.transform = `matrix(${u[0]}, ${u[1]}, ${-u[1]}, ${u[0]}, ${M[0] + L / 2 * u[1]}, ${M[1] - L / 2 * u[0]})`;
  }
  function turnShow(t, p) {
    t.p = p;
    const { W, H, cy } = t, q = Math.max(0, Math.min(1, t.rev ? 1 - p : p)), s = Math.sin(Math.PI * q);
    const X = u => t.flip ? W - u : u; // 背が左にある向きで考えて、左のページは左右を入れかえる
    const up = cy > 0 ? -1 : 1; // 下の角は上へ、上の角は下へ持ち上がる
    let off = Math.max(-0.3 * H, Math.min(0.3 * H, t.dy * 0.5)) * Math.min(1, 2 * s) + up * 0.15 * Math.min(W, H) * s;
    let Cu, Fu;
    for (let i = 0; i <= 12; i++) {
      if (i === 12) off = 0;
      Cu = [W, cy]; Fu = [W - 2 * W * q, cy + off];
      const nu = [Cu[0] - Fu[0], Cu[1] - Fu[1]], Mu = [(Cu[0] + Fu[0]) / 2, (Cu[1] + Fu[1]) / 2];
      if ([0, H].every(v => -Mu[0] * nu[0] + (v - Mu[1]) * nu[1] <= 1e-6)) break; // 背(左の辺)が折れ線より手前にある
      off /= 2;
    }
    const C = [X(Cu[0]), Cu[1]], F = [X(Fu[0]), Fu[1]], d = Math.hypot(C[0] - F[0], C[1] - F[1]) / 2;
    const rect = RECT(W, H), L = 2 * (W + H);
    if (d < 0.5) { // まだ折れていない
      clip(t.front, rect); clip(t.shade, []); clip(t.back, []);
      return;
    }
    const n = [(C[0] - F[0]) / (2 * d), (C[1] - F[1]) / (2 * d)], M = [(C[0] + F[0]) / 2, (C[1] + F[1]) / 2];
    const keep = cut(rect, M, n, -1), fold = cut(rect, M, n, 1);
    clip(t.front, keep);
    clip(t.shade, fold);
    // 裏: 左右が逆の裏のページを、折れ線で折り返した所に置く
    const a = 2 * n[0] * n[0] - 1, b = 2 * n[0] * n[1], c = -b, dd = 1 - 2 * n[1] * n[1], m2 = 2 * (M[0] * n[0] + M[1] * n[1]);
    const e = (1 - 2 * n[0] * n[0]) * W + m2 * n[0], f = -2 * n[0] * n[1] * W + m2 * n[1];
    t.back.style.transform = `matrix(${a}, ${b}, ${c}, ${dd}, ${e}, ${f})`;
    clip(t.back, fold.map(v => [W - v[0], v[1]]));
    const far = Math.max(...fold.map(v => (v[0] - M[0]) * n[0] + (v[1] - M[1]) * n[1]));
    const k = Math.min(1, s * 1.6);
    const fs = t.front.lastChild, us = t.shade.firstChild, bs = t.back.lastChild;
    along(fs, M, [-n[0], -n[1]], Math.min(d * 0.7, W * 0.3), L); fs.style.opacity = k.toFixed(3); // 折れ際の表は反って暗い
    along(us, M, n, Math.min(d * 0.9, W * 0.35), L); us.style.opacity = k.toFixed(3); // 下のページに落ちる影
    along(bs, [W - M[0], M[1]], [-n[0], n[1]], far, L); // 裏の丸み(折れ際は暗く、少し先が明るい)
  }
  async function turnEnd(commit) {
    const t = tn;
    if (!t || t.ending) return;
    t.ending = true;
    while (!t.ready) await new Promise(r => setTimeout(r, 16));
    const to = commit ? 1 : 0, p0 = t.p, dy0 = t.dy;
    const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.round(180 + 380 * Math.abs(to - p0));
    await new Promise(res => {
      const t0 = performance.now();
      let done = false;
      const fin = () => { if (done) return; done = true; t.dy = 0; turnShow(t, to); res(); };
      const step = now => {
        if (done) return;
        const k = ms ? Math.min(1, (now - t0) / ms) : 1, ease = 1 - Math.pow(1 - k, 3);
        t.dy = dy0 * (1 - ease);
        turnShow(t, p0 + (to - p0) * ease);
        if (k < 1) requestAnimationFrame(step); else fin();
      };
      requestAnimationFrame(step);
      setTimeout(fin, ms + 400); // 画面が隠れて動きが止まっても終わらせる
    });
    if (!commit) { Object.assign(S, t.from); await render(); }
    t.lay.remove();
    t.hold.remove();
    vp.classList.remove('turning');
    tn = null;
  }
  T.app.turn = async dir => { if (await turnBegin(dir)) await turnEnd(true); }; // ボタンなどから(テストでも使う)

  function bindSwipe() {
    let sw = null;
    vp.addEventListener('pointerdown', e => {
      if (tn && !tn.ending && (!sw || sw.id !== e.pointerId)) { sw = null; turnEnd(tn.p > 0.5); return; } // 離した知らせが届かなかっためくりを片づける
      const pic = e.target.closest('.pic'); // 拡大中は、選んでいない写真の上からでもページを動かせる
      if (e.pointerType === 'pen' || T.app.penActive() || e.button > 0 || e.target.closest('[data-nodraw]') || (pic && !(Z.k > 1 && !pic.classList.contains('sel'))) || pinch || tn) return;
      if (Z.k > 1) { sw = { pan: true, id: e.pointerId, x: e.clientX, y: e.clientY, zx: Z.x, zy: Z.y, go: false }; return; } // 拡大中は動かす
      sw = { id: e.pointerId, tg: e.target, x: e.clientX, y: e.clientY, t: performance.now(), go: false };
    });
    vp.addEventListener('pointermove', e => {
      if (!sw || e.pointerId !== sw.id) return;
      if (pinch) { if (sw.go && !sw.pan) turnEnd(false); sw = null; return; }
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (sw.pan) {
        if (!sw.go) {
          if (Math.hypot(dx, dy) < 6) return;
          sw.go = true;
          try { vp.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
        }
        setZoom(Z.k, sw.zx + dx, sw.zy + dy);
        return;
      }
      if (!sw.go) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          sw.go = true;
          sw.dir = dx < 0 ? 1 : -1;
          try { vp.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
          sw.turn = turnBegin(sw.dir, sw.tg, sw.y);
          sw.w = tn ? tn.W * 1.25 : vp.clientWidth; // 角が指より少し先を行く(指がページ幅の 4 割弱でめくれる)
        } else if (Math.abs(dy) > 14) { sw = null; return; } else return;
      }
      const p = Math.max(0, Math.min(1, -dx * sw.dir / sw.w));
      const now = performance.now();
      sw.v = (p - (sw.lp || 0)) / Math.max(1, now - (sw.lt || sw.t));
      sw.lp = p; sw.lt = now;
      if (tn && !tn.ending) { tn.dy = dy; turnShow(tn, p); }
    });
    const end = async (e, cancel) => {
      if (!sw || e.pointerId !== sw.id) return;
      const s = sw;
      sw = null;
      if (!s.go) return;
      T.app.suppressClick();
      if (s.pan) { relayout(); return; }
      if (!(await s.turn)) return; // めくれない(メモ帳の最初・最後のページなど)
      turnEnd(!cancel && (s.lp > 0.3 || s.v > 0.0015));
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
    dock = document.getElementById('dock');
    zm = app.querySelector('.zm');
    document.addEventListener('gesturestart', e => e.preventDefault()); // iPhone の拡大を止める(手帳の中で拡大する)
    S.date = T.today();
    await T.store.init();
    await T.data.load();
    await T.google.load();
    useCoverImage(await T.store.get('coverImg', ''));
    useBand(await T.store.get('bandColor', ''));
    S.mode = detectMode();
    layerL = new T.ink.Layer(pgL);
    layerR = new T.ink.Layer(pgR);
    bindOver(); // ほかの pointerdown より先に見る
    // 書いた・めくった操作から出るタップだけを捨てる(次に触れたら元に戻す)
    document.addEventListener('pointerdown', e => {
      touching.set(e.pointerId, performance.now());
      suppressUntil = 0;
      if (pop && !pop.el.contains(e.target) && !pop.btn.contains(e.target)) closePop(); // ペン・消しゴムの窓の外にさわったら閉じる
    }, true);
    ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, e => touching.delete(e.pointerId), true));
    document.addEventListener('click', onClick, true);
    bindDock();
    bindSwipe();
    bindPinch();
    fixEdges();
    addEventListener('resize', fixEdges);
    addEventListener('orientationchange', () => setTimeout(fixEdges, 300));
    addEventListener('focusout', () => setTimeout(fixEdges, 300)); // キーボードが閉じたあと
    const later = () => { fixEdges(); [250, 800, 2000].forEach(ms => setTimeout(fixEdges, ms)); };
    addEventListener('pageshow', later); // ホームから戻ったとき
    document.addEventListener('visibilitychange', () => { if (!document.hidden) later(); });
    if (window.visualViewport) { visualViewport.addEventListener('resize', fixEdges); visualViewport.addEventListener('scroll', fixEdges); }
    let rt, zt, size = screenSize().join('x');
    addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const now = screenSize().join('x');
        if (now === size) return; // 指で拡大しただけ(画面の大きさは同じ)
        size = now;
        setZoom(1, 0, 0);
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
