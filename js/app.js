/* 全体の動き: 表示・画面の切り替え・タップ・横にめくる */
'use strict';
(function () {
  const S = T.state;
  const COVER = 'techo-cover'; // 表紙を出さないときだけ 'off'(読み込みを待たずに決めたいので localStorage に置く)
  let app, vp, track, pgL, pgR, bodyL, bodyR, ttabs, tools, idx, layerL, layerR;
  let dock = null, zm = null, pinch = null, suppressUntil = 0, dockSkip = null, lastPen = -1e9, tok = 0, lastKeys = '', shownDay = '', pop = null, soon = 0;
  const touching = new Map(); // いま画面にふれている指・ペン(id → ふれた時刻)

  T.app = {
    render,
    renderSoon,
    relayout,
    suppressClick(ms = 350) { suppressUntil = performance.now() + ms; },
    penTick(first) { lastPen = performance.now(); if (first) noticePen(); },
    penActive(ms = 700) { const t = performance.now() - lastPen; return t < ms || (t < 10000 && T.ink.writing()); }, // ペンを置いたまま止めている間も
    turning: () => !!tn,
    pages, dropPage,
    fitLog: () => fitLog(),
    safeR: () => safeR(),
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
    // 表紙のタイトル。入れたことがなければ undefined(決まった字のまま)、空にしたら ''(字なし)
    coverTitle() { return T.store.peek('coverTitle'); },
    setCoverTitle(s) { T.store.set('coverTitle', s); useCoverTitle(); },
    coverLook(k) { return T.store.peek('cover' + k) || ''; }, // k: 'Ink' 画像の上の字の色('' 白・'k' 黒) / 'Place' 場所('' 上・'B' 真ん中・'C' 下) / 'Face' 書体(FACES の印) / 'Size' 大きさ(px。'' = 場所ごとの決まった大きさ)
    setCoverLook(k, v) { T.store.set('cover' + k, v || undefined); useCoverTitle(); },
    coverSize: () => T.app.coverLook('Size') || PLACE_SIZE[T.app.coverLook('Place')] || 23,
    coverFaces: () => FACES.map(f => f.slice(0, 2)),
    miniCover,
    setCover(on) { try { if (on) localStorage.removeItem(COVER); else localStorage.setItem(COVER, 'off'); } catch (e) { /* 保存できなくても動く */ } }
  };

  // 表紙: アプリを開いたときに出す。タップか、指で左へめくると開く(表表紙が背を軸にめくれる)
  let coverImg = null; // 表紙の画像 { url, im }
  let coverHtml = ['', '']; // 背と表の中身(設定の中の見本に使う)
  let coverMoves = false; // 表紙が動いている間(重い仕事を待たせる)
  let booted;
  const ready = new Promise(res => { booted = res; }); // 手帳のページが描けた
  function setupCover() {
    const cv = document.getElementById('cover');
    if (!cv) return;
    coverHtml = ['.spine', '.front .fr'].map(s => cv.querySelector(s).innerHTML.replace(/2026/g, T.today().slice(0, 4)));
    if (!T.app.coverOn()) { cv.remove(); return; }
    const y = T.today().slice(0, 4);
    cv.querySelectorAll('.cv-y, .cv-y2').forEach(e => { e.textContent = y; });
    const front = cv.querySelector('.front'), ep = cv.querySelector('.ep'), epsh = cv.querySelector('.epsh'), cvsh = cv.querySelector('.cvsh'), rest = [...cv.querySelectorAll('.back, .spine, .el, .cvdesk.lf')], er = cv.querySelector('.er'), desk = cv.querySelector('.cvdesk');
    let opened = false, dragEnd = -1e9, d = null, inside = null, dressed = false, grow = 1; // dressed: 指でめくりはじめて、もう写してある / grow: 下りるまでに広げる倍率
    const mo = motion(p => { // p: めくれた割合(0〜1 = 0〜180度)
      const u = Math.max(0, (p - 0.3) / 0.7), k = 1 + (grow - 1) * u * u * (3 - 2 * u); // 立ったあたりから、画面いっぱいまで広げる(手帳のまわりの余白の分)
      put(front, 'transform', p || film ? `scale(${k.toFixed(4)}) rotateY(${(-180 * p).toFixed(3)}deg)` : '');
      put(cvsh, 'opacity', (Math.min(1, p * 25) * Math.max(0, 1 - p * 1.25)).toFixed(3)); // 閉じている間は出さない(側面にかかる)
      put(er, 'transform', `scale(${(1 + Math.min(1, p / 0.45) * 0.13).toFixed(4)})`); // 右と下の側面(紙の束): 表紙が立つ間に、手帳へ近づくように広げて画面の外へ出す
      put(desk, 'opacity', p > 0 ? 0 : 1);
      if (!film || p > 0) cv.classList.toggle('lift', p > 0); // コマを計算している間は外さない(戻りきってから外す)
      put(epsh, 'opacity', Math.min(1, Math.max(0, 2 - 2 * p)).toFixed(3));
      const o = p > 0.88 ? Math.max(0, (0.99 - p) / 0.11).toFixed(3) : 1; // 裏のページが下りきるまえに、はみ出して見える裏表紙を消す
      rest.forEach(e => put(e, 'opacity', o));
    }, 0.0105, 0.004);
    // 表紙の裏に、めくり終わったとき下にくる画面(左のページ・つめ・手書き)を写す
    function dress() {
      if (inside) inside.remove();
      inside = null;
      grow = 1;
      if (S.mode !== 'spread' || !pgL) return;
      const f = front.getBoundingClientRect(), r = vp.getBoundingClientRect(), v = vp.cloneNode(true); // まだ動く前に測る
      grow = f.left / f.width; // 下りたとき、画面の左はしまで届く
      clean(v);
      inside = document.createElement('div');
      inside.className = app.className + ' epin';
      Object.assign(v.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      const edge = f.left + 2, copy = v.querySelectorAll('.pg');
      [pgL, pgR].forEach((pg, i) => { const b = pg.getBoundingClientRect(); if (b.width && b.left < edge) { copy[i].classList.add('stamped'); T.ink.stamp(pg, copy[i], 0, Math.min(b.width, edge - b.left)); } });
      const dk = dock.cloneNode(true), q = dock.getBoundingClientRect(); // 下の道具も左のページの側にある
      dk.removeAttribute('id');
      Object.assign(dk.style, { position: 'absolute', left: q.left + 'px', top: q.top + 'px', bottom: 'auto' });
      Object.assign(inside.style, { inset: 'auto', left: 0, top: 0, width: f.left + 'px', height: innerHeight + 'px', transformOrigin: '0 0', transform: `translateY(${f.height / 2 - (f.top + f.height / 2) / grow}px) scale(${1 / grow})` }); // 広げたときに、画面とぴったり同じ大きさ・場所(top で置くと端数が丸められてずれる)
      inside.append(v, dk);
      ep.prepend(inside);
    }
    async function open(v = 0) {
      if (opened) return;
      opened = coverMoves = true;
      cv.classList.add('open');
      await Promise.race([ready, new Promise(res => setTimeout(res, 2000))]); // ページが描けてから開く(白いページが見えないように)
      if (!dressed) dress();
      await mo.finish(S.mode === 'spread' ? 1 : Math.max(0.56, mo.p), v); // 閉じた画面では、立てた所で画面の外へ出る
      cv.classList.add('gone');
      setTimeout(() => { cv.remove(); coverMoves = false; lookAhead(); }, 220);
    }
    T.app.openCover = open;
    cv.addEventListener('click', () => { if (performance.now() - dragEnd > 350) open(); });
    cv.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    cv.addEventListener('pointerdown', e => { if (!opened && !d) d = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, p: 0, v: 0, go: false }; });
    cv.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      const dx = d.x - e.clientX, dy = e.clientY - d.y;
      if (!d.go) {
        if (!(dx > 10 && dx > Math.abs(dy) * 1.2)) return;
        d.go = coverMoves = true;
        try { cv.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
        d.r = Math.max(front.offsetWidth * 0.4, d.x - front.offsetLeft - front.parentNode.offsetLeft); // つまんだ所の、背からの長さ
        dress();
        dressed = true;
      }
      const p = Math.acos(1 - Math.max(0, Math.min(2, (dx - 10) / d.r))) / Math.PI, now = e.timeStamp; // つまんだ所が指の下にくる角度
      d.v = (p - d.p) / Math.max(1, now - d.t);
      d.p = p; d.t = now;
      mo.follow(p);
    });
    const end = async (e, cancel) => {
      if (!d || e.pointerId !== d.id) return;
      const s = d;
      d = null;
      if (!s.go) return;
      dragEnd = performance.now();
      const v = e.timeStamp - s.t > 80 ? 0 : s.v;
      if (!cancel && (s.p > 0.3 || v > 0.0012)) { open(v); return; }
      await mo.finish(0, Math.min(0, v));
      dressed = false;
      if (!d && !opened) coverMoves = false;
    };
    cv.addEventListener('pointerup', e => end(e, false));
    cv.addEventListener('pointercancel', e => end(e, true));
    // iPhone Duo を開く・閉じる直後は、resize の時点でまだ大きさが決まっていないことがある → 表紙の大きさが変わるたびに合わせ直す
    drawEdges();
    addEventListener('resize', drawEdges);
    addEventListener('resize', placeCoverImage);
    addEventListener('orientationchange', () => setTimeout(placeCoverImage, 300));
    if (window.ResizeObserver) new ResizeObserver(() => { drawEdges(); placeCoverImage(); }).observe(cv.querySelector('.front .fr'));
  }
  // 表紙の側面(裏の板・紙の束・表の板の厚み)を、角の丸みに沿って描く。大きさは css の変数から取る
  // 開くときに見える、表の板の角の側面: 丸みにそって細い板を並べる(真横を向いたとき、角がすき間にならないように)
  function drawCorners(cv, r, bd) {
    const f = cv.querySelector('.front'), W = f.offsetWidth, H = f.offsetHeight, N = 6, a = Math.PI / 2 / N, L = 2 * r * Math.sin(a / 2), R = r * Math.cos(a / 2), key = [W, H, r, bd].join();
    if (f.dataset.fc === key) return;
    f.dataset.fc = key;
    f.querySelectorAll('.fc').forEach(e => e.remove());
    for (const d of [-1, 1]) for (let i = 0; i < N; i++) { // d: -1 上の角 / 1 下の角
      const q = a * (i + 0.5), x = W - r + R * Math.cos(q), y = (d < 0 ? r : H - r) + d * R * Math.sin(q) - L / 2, e = document.createElement('i');
      e.className = 'side fc';
      e.dataset.at = `${x - W},${y}`;
      Object.assign(e.style, { left: x - bd + 'px', top: y - 1 + 'px', height: L + 2 + 'px', transform: `rotateZ(${d * q}rad) rotateY(90deg)` });
      f.appendChild(e);
    }
  }
  function drawEdges() {
    const cv = document.getElementById('cover');
    if (!cv) return;
    const W = cv.offsetWidth, H = cv.offsetHeight, st = getComputedStyle(cv), v = k => parseFloat(st.getPropertyValue(k)) || 0;
    const sp = 34 + Math.round(W - v('--t') - v('--tl')) % 2; // 背の幅。左右の表紙が半端な幅にならないように
    cv.style.setProperty('--sp', sp + 'px');
    const t = v('--t'), tl = v('--tl'), bd = v('--bs'), r = v('--r'), rl = v('--rl'), f = n => +n.toFixed(2);
    // 角の曲線(円ではなく、辺からなめらかに入る)。a → b: 角から辺にそった向き
    const K = [[1.528665, 0], [1.08849296, 0], [0.86840694, 0], [0.63149379, 0.07491139], [0.37282392, 0.16905956], [0.16905956, 0.37282392], [0.07491139, 0.63149379], [0, 0.86840694], [0, 1.08849296], [0, 1.528665]];
    const corner = (x, y, sx, sy, rx, ry, back) => { // sx, sy: 角から内側への向き。back: 縦の辺から横の辺へ
      const p = K.map(([a, b]) => `${f(x + sx * a * rx)} ${f(y + sy * b * ry)}`);
      if (back) p.reverse();
      return `${p[0]}C${p.slice(1, 4).join(' ')}C${p.slice(4, 7).join(' ')}C${p.slice(7).join(' ')}`;
    };
    // 外形から s だけ内側の形(上の辺はそろう。角の丸みはどの板・紙も同じ)
    const shape = s => {
      const l = tl ? s : 0;
      return `M${corner(l, 0, 1, 1, rl, rl, true)}L${corner(W - s, 0, -1, 1, r, r)}L${corner(W - s, H - s, -1, -1, r, r, true)}L${corner(l, H - s, 1, -1, rl, rl)}Z`;
    };
    drawCorners(cv, r, v('--bd'));
    // いちばん外は四角のまま(画面の角の外まで板の色。白い机がのぞかないように)
    const out = s => s > 0 ? shape(s) : `M0 0h${W}v${H}H0z`, hole = shape(t + 7), ring = (s, c) => `<path d="${out(s)}${hole}" fill="${c}"/>`; // 表紙の下に 7 だけもぐる
    const im = coverImg && coverBox(), edge = (s, e, id) => im // 板の側面(s〜e)。写真の表紙なら、同じ写真の続き
      ? `<clipPath id="${id}"><path clip-rule="evenodd" d="${out(s)}${e > t - 1 ? hole : shape(e)}"/></clipPath><g clip-path="url(#${id})"><use href="#cvI@"/><path d="M0 0h${W}v${H}H0z" fill="rgba(0,0,0,.24)"/></g>`
      : '';
    let h = (im ? `<defs><image id="cvI@" href="${coverImg.url}" x="${f(im.x - im.W + W)}" y="${f(im.y)}" width="${f(im.w)}" height="${f(im.h)}" preserveAspectRatio="none"/></defs>` : '') + ring(0, 'var(--side)') + ring(1, 'var(--side2)') + ring(bd, 'var(--pg1)');
    for (let s = bd + 1; s < t; s += 1.67) h += ring(s, 'var(--pg2)') + ring(s + 0.67, 'var(--pg1)');
    h += `<g class="bs">${t > bd ? [3, 2, 1].map(k => ring(t - bd - k, 'rgba(0,0,0,.2)')).join('') : ''}${ring(t - bd, 'var(--side)')}${edge(t - bd, t, 'cvA@')}</g>`;
    h += edge(0, bd, 'cvB@');
    if (tl) { // 背の下は板だけ
      const d = `M${W / 2 - sp / 2} ${H - t}h${sp}v${t}h-${sp}z`;
      h += im ? `<clipPath id="cvC@"><path d="${d}"/></clipPath><g clip-path="url(#cvC@)"><use href="#cvI@"/><path d="${d}" fill="rgba(0,0,0,.24)"/></g>` : `<path d="${d}" fill="var(--side)"/>`;
    }
    cv.querySelectorAll('.edg').forEach((e, i) => {
      const o = e.querySelector('svg');
      if (o) o.remove();
      e.insertAdjacentHTML('afterbegin', `<svg width="${W}" height="${H}" fill-rule="evenodd" aria-hidden="true">${h.replace(/(cv[ABCI])@/g, '$1' + i)}</svg>`);
    });
  }
  // 写真の置き場所(見開きの全体 + 左右と下の側面 を、すき間なくおおう)。x, y, w, h は全体の左上から
  function coverBox() {
    const cv = document.getElementById('cover'), g = s => cv.querySelector(s);
    return imageBox(g('.front .fr').offsetWidth, g('.spine').offsetWidth, parseFloat(getComputedStyle(cv).getPropertyValue('--t')) || 0, cv.offsetHeight);
  }
  function imageBox(fw, sw, t, H) {
    const W = fw * 2 + sw + t * 2, { im } = coverImg;
    const k = Math.max(W / im.naturalWidth, H / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
    return { W, H, w, h, x: (W - w) / 2, y: (H - h) / 2, t, fw, sw };
  }
  // 表紙の画像: 1枚を裏表紙・背・表表紙にまたがって出す(閉じた画面でも見開きと同じ割合で、右側が表表紙)
  function placeCoverImage() {
    const cv = document.getElementById('cover');
    if (!cv) return;
    const parts = [cv.querySelector('.back'), cv.querySelector('.spine'), cv.querySelector('.front .fr')];
    cv.classList.toggle('img', !!coverImg);
    useCoverTitle();
    drawEdges();
    const sides = [...cv.querySelectorAll('.side')];
    if (!coverImg) { parts.concat(sides).forEach(e => { e.style.backgroundImage = e.style.backgroundSize = e.style.backgroundPosition = ''; }); return; }
    const b = coverBox(), H = parts[2].offsetHeight, bd = parseFloat(getComputedStyle(cv).getPropertyValue('--bd')) || 0, right = b.t + b.fw * 2 + b.sw;
    // dark: 側面は少し暗くして、面が変わったことがわかるように
    const put1 = (e, x, y, dark) => {
      const a = dark ? 'linear-gradient(rgba(0,0,0,.24), rgba(0,0,0,.24)), ' : '', p = `${b.x - x}px ${b.y - y}px`, z = `${b.w}px ${b.h}px`;
      Object.assign(e.style, { backgroundImage: `${a}url("${coverImg.url}")`, backgroundSize: dark ? `auto, ${z}` : z, backgroundPosition: dark ? `0 0, ${p}` : p });
    };
    [b.t, b.t + b.fw, b.t + b.fw + b.sw].forEach((x, i) => put1(parts[i], x, 0));
    // 開くときの側面: 表の面の右はし・下はしの続き
    const g = c => cv.querySelector('.side.' + c), st = getComputedStyle(cv), r = parseFloat(st.getPropertyValue('--r')) || 0;
    put1(g('sr'), right, r, true);
    put1(g('sb'), right - b.fw, H, true);
    put1(g('ra'), right - r + bd, 0, true);
    put1(g('rb'), right, 0, true);
    cv.querySelectorAll('.side.fc').forEach(e => { const [x, y] = e.dataset.at.split(',').map(Number); put1(e, right + x, y, true); });
  }
  // ゴムバンドの色('' = 赤、'none' = なし)
  function useBand(c) {
    const cv = document.getElementById('cover');
    if (!cv) return;
    cv.classList.toggle('noband', c === 'none');
    cv.style.setProperty('--band', c && c !== 'none' ? c : '');
  }
  // ---- 表紙のタイトル ----
  // 書体: [保存する印, 名前, font-family, Google Fonts の名前]。選んだものだけ読み込む(タイトルの字は送らない)
  const FACES = [
    ['', '標準', ''],
    ['jost', 'モダン', "'Jost', 'Zen Kaku Gothic New'", 'Jost:wght@300;400&family=Zen+Kaku+Gothic+New:wght@300;400'],
    ['mincho', '明朝', "'Shippori Mincho'", 'Shippori+Mincho'],
    ['maru', '丸ゴ', "'Zen Maru Gothic'", 'Zen+Maru+Gothic:wght@300;400'],
    ['klee', '手書き', "'Klee One'", 'Klee+One'],
    ['code', '等幅', "'M PLUS 1 Code'", 'M+PLUS+1+Code:wght@300;400'],
    ['fude', '筆', "'Yuji Syuku'", 'Yuji+Syuku']
  ];
  const PLACE_SIZE = { '': 23, B: 28, C: 54 }; // 場所を選んだときの大きさ
  const faceCss = {}; // 書体ごとの読み込み
  let faceOn = null; // もう届いている書体
  function loadFace([k, , , g]) {
    return faceCss[k] = faceCss[k] || (g ? new Promise(res => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = `https://fonts.googleapis.com/css2?family=${g}&display=swap`;
      l.onload = res;
      l.onerror = () => { l.remove(); delete faceCss[k]; res(); }; // つながらないときは標準の書体で出し、次にまた試す
      document.head.append(l);
    }) : Promise.resolve());
  }
  let titleRun = 0;
  // 表紙(と設定の中の見本)に、タイトルを今の設定で出す
  function useCoverTitle() {
    const s = T.app.coverTitle(), look = T.app.coverLook, face = FACES.find(f => f[0] === look('Face')) || FACES[0], all = [...document.querySelectorAll('.cover')], run = ++titleRun;
    const show = () => {
      if (run !== titleRun) return;
      all.forEach(cv => { fitCoverTitle(cv); cv.classList.remove('wait'); });
      const o = document.querySelector('.szr output'), n = all.length && all[all.length - 1].querySelector('.cv-n'); // 設定に、いま出ている大きさ(入りきらないときは小さくなる)
      if (o && n) o.textContent = s && n.offsetHeight ? Math.round(parseFloat(getComputedStyle(n).fontSize)) : T.app.coverSize();
    };
    all.forEach(cv => {
      cv.classList.toggle('named', s !== undefined);
      cv.classList.toggle('wait', !!s && faceOn !== face[0]);
      cv.dataset.tp = look('Place');
      cv.style.setProperty('--tc', coverImg && look('Ink') === 'k' ? '#1B1B1B' : ''); // 黒い布の上は、いつも白
      cv.style.setProperty('--tf', face[2]);
      cv.querySelector('.sp-n').textContent = s || '';
      cv.querySelector('.cv-n').replaceChildren(...titleParts(s || ''));
    });
    if (!s || faceOn === face[0]) show();
    if (!s) return;
    const slow = setTimeout(show, 1500); // 書体が届かなくても、字は出す
    loadFace(face).then(() => Promise.all([300, 400].map(w => document.fonts.load(`${w} 20px ${face[2] || "'Barlow Condensed', 'IBM Plex Sans JP'"}`, s)))).then(() => { faceOn = face[0]; }, () => 0).then(() => { clearTimeout(slow); show(); });
  }
  // 空けた所で折る。入りきらないときは言葉の区切りで(助詞は前の言葉に付ける)
  function titleParts(s) {
    const seg = window.Intl && Intl.Segmenter && new Intl.Segmenter('ja', { granularity: 'word' }), span = () => document.createElement('span');
    return s.split(/[ \u3000]+/).filter(Boolean).flatMap(w => {
      const box = span(), p = [];
      (seg ? [...seg.segment(w)].map(x => x.segment) : [w]).forEach(x => { if (p.length && /^[ぁ-ゖー、。・!?！？)）」』】]+$/.test(x)) p[p.length - 1] += x; else p.push(x); });
      p.forEach((x, i) => { const e = span(); e.textContent = x; box.append(...(i ? [document.createElement('wbr')] : []), e); });
      return [box, ' '];
    });
  }
  // 大きさ f に合う、太さ・行の高さ・字間・背の字の大きさ(小さい字は太め・ゆったり、大きい字は細め・詰める)
  function titleType(f) {
    const mix = (a, b, x, y) => x + (y - x) * Math.min(1, Math.max(0, (f - a) / (b - a)));
    return { '--fs': f + 'px', '--fw': f < 26 ? 400 : 300, '--lh': mix(28, 54, 1.4, 1.16), '--ls': (f < 28 ? mix(23, 28, .08, .1) : mix(28, 54, .1, .01)) + 'em' };
  }
  // 長いタイトルは、3行に収まるまで小さく。背の字は、表の大きさに少しだけ合わせる
  function fitCoverTitle(cv) {
    const n = cv.querySelector('.cv-n'), wide = () => n.scrollWidth > n.clientWidth + 1;
    if (!n.offsetHeight) return;
    n.classList.remove('brk');
    const want = T.app.coverSize(), type = f => { for (const [k, v] of Object.entries(titleType(f))) n.style.setProperty(k, v); };
    let f;
    const fit = low => { for (type(f = want); f > low && (wide() || n.offsetHeight > parseFloat(getComputedStyle(n).lineHeight) * 3.2); type(f)) f--; };
    fit(14);
    if (f < 18 && f < want) { n.classList.add('brk'); fit(14); } // 切れ目のない長い単語は、小さくしすぎずに途中で折る
    const b = cv.querySelector('.sp-n'), max = b.parentNode.offsetHeight - 124; // 上下に 62px ずつ
    let k = f < 23 ? 12 - (23 - f) / 4.5 : 12 + Math.max(0, f - 28) / 13; // 14 → 10、23・28 → 12、54 → 14、80 → 16
    for (b.style.setProperty('--sf', k + 'px'); k > 8 && b.offsetHeight > max; b.style.setProperty('--sf', k + 'px')) k -= .5;
  }
  // 設定の中の見本: 背と表を、いまの画面の大きさで作って縮める
  function miniCover(el) {
    const op = S.mode === 'spread', t = 5, sw = op ? 34 : 14, W = app.offsetWidth, H = app.offsetHeight, fw = op ? (W - t * 2 - sw) / 2 : W - t - sw, k = 200 / (H - t);
    el.className = 'cvmini cover' + (coverImg ? ' img' : '') + (T.app.bandColor() === 'none' ? ' noband' : '');
    const c = T.app.bandColor();
    el.style.cssText = `width:${(sw + fw) * k}px;height:200px;${c && c !== 'none' ? `--band:${c};` : ''}`;
    el.innerHTML = `<div class="cvm" style="width:${sw + fw}px;height:${H - t}px;transform:scale(${k})"><div class="cvp spine">${coverHtml[0]}</div><div class="cvp front"><div class="face fr">${coverHtml[1]}</div></div></div>`;
    if (coverImg) {
      const b = imageBox(fw, sw, t, H);
      [['.spine', t + fw], ['.fr', t + fw + sw]].forEach(([s, x]) => Object.assign(el.querySelector(s).style, { backgroundImage: `url("${coverImg.url}")`, backgroundSize: `${b.w}px ${b.h}px`, backgroundPosition: `${b.x - x}px ${b.y}px` }));
    }
    useCoverTitle();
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
    if (tn && !tn.landing) { tn.again = true; return; } // めくっている間は待って、終わってから描く
    if (moving) { fillAgain = true; return; } // 画面の高さを戻している途中(せまい幅で描かない)。終わってから描く
    const my = ++tok;
    const V = T.views[S.view];
    if (V.full) S.side = 'L';
    S.memo = Math.max(0, Math.min(S.memo, T.data.memos.length - 1));
    const keys = V.keys();
    await Promise.all(keys.map(k => T.store.get('ink:' + k, [])).concat(T.pics.preload(T.ink.forPics(keys))));
    if (my !== tok) return;
    const sig = S.view + '|' + keys.join(',');
    if (sig !== lastKeys) { if (!keepUndo) { T.ink.clearUndo(); purgePages(); T.pics.purge(); } lastKeys = sig; setZoom(1, 0, 0); } // ほかのページへ行ったら拡大を戻す
    keepUndo = false;
    const c = { single: S.mode === 'single', today: T.today() };
    shownDay = c.today;
    if (S.view === 'month' || S.view === 'week' || S.view === 'day') S.cal = S.view;
    closePop();
    if (T.lasso) T.lasso.clear();
    app.className = `${S.mode} side-${S.side} v-${S.view}${V.full ? ' full' : ''}`;
    dock.innerHTML = T.views.dock();
    bodyL.innerHTML = V.left(c) + T.views.foot(c, 'L');
    bodyR.innerHTML = V.right(c) + T.views.foot(c, 'R');
    drawnW = app.offsetWidth;
    snapDots(pgL, pgR);
    T.ink.fit(pgL, pgR); // これまでの手書きが、紙や行からはみ出さないように
    T.pics.render(bodyL);
    T.pics.render(bodyR);
    ttabs.innerHTML = T.views.topTabs(S.view); // 開いた画面も閉じた画面も、上のつめ
    tools.innerHTML = T.views.tools(c);
    const sx = idx.scrollLeft;
    idx.innerHTML = T.views.index(c);
    idx.scrollLeft = sx;
    showMonth();
    relayout();
    const r = shownRange();
    if (r) T.google.ensure(r[0], r[1]);
    lookAhead();
  }

  /* ---------- メモのページ(年・週・日のメモ、メモ帳) ---------- */
  // base: 'nw:日付' など。メモ帳は ''。keys: いま見ているページと、その後ろのページの保存先
  function pages(base) {
    if (!base) return { n: T.data.memos.length, at: S.memo, keys: ['memo:' + T.data.memos[S.memo]] };
    const n = T.data.npages[base] || 1, at = Math.min((S.npi || {})[base] || 0, n - 1), keys = [];
    for (let j = at; j < n; j++) keys.push(j ? `${base}~${j + 1}` : base);
    return { n, at, keys };
  }
  const pageAt = (base, i) => (base ? { npi: Object.assign({}, S.npi, { [base]: i }), side: 'R' } : { memo: i, side: 'R' });
  // ‹ › と「＋ ページ」: 指でめくるときと同じ動きで、となりのページへ。続けて押したら、前の動きをすぐ終わらせて次へ
  let pageQ = Promise.resolve();
  function pageTurn(base, dir, last) {
    if (tn && tn.ending) { tn.fast = true; tn.mo.jump(); }
    pageQ = pageQ.then(async () => {
      const p = pages(base), i = last ? p.n - 1 : p.at + dir;
      if (i < 0 || i >= p.n || i === p.at) return;
      const to = pageAt(base, i);
      if (!(await T.app.turn(dir, to))) go(to); // 拡大しているときなどは、めくらずに
    }).catch(() => {});
    return pageQ;
  }
  // いま見ているページを消す。後ろのページは前に詰める。「一つ戻る」で戻せる(ほかのページへ移るまで)
  let keepUndo = false, gone = []; // gone: 消したメモ帳のページ(戻せなくなったら、中身を消す)
  async function dropPage(base) {
    const D = T.data, p = pages(base), i = p.at, n = p.n;
    if (n < 2) return;
    await Promise.all(p.keys.flatMap(k => [T.store.get('ink:' + k, []), T.store.get('img:' + k, [])]));
    const get = k => T.store.peek(k) || [], ids = D.memos.slice(), v = p.keys.map(k => [get('ink:' + k), get('img:' + k)]), at = Math.min(i, n - 2);
    const put = was => { // was: 消す前の形に戻す
      if (base) {
        const list = was ? v : v.slice(1).concat([[[], []]]);
        p.keys.forEach((k, j) => { T.store.set('ink:' + k, list[j][0]); T.store.set('img:' + k, list[j][1]); });
        T.ink.refit(p.keys);
        D.npages[base] = was ? n : n - 1;
        D.savePages();
      } else { D.memos = was ? ids.slice() : ids.filter((q, j) => j !== i); D.saveMemos(); }
      keepUndo = true;
      Object.assign(S, pageAt(base, was ? i : at));
      render();
    };
    if (base) T.pics.toss(p.keys[0], v[0][1].map(q => q.id)); else gone.push(ids[i]);
    let was = false;
    put(false);
    T.ink.pushUndo({ t: 'fn', fn() { was = !was; put(was); } });
    T.toast('ページを消しました(「一つ戻る」で戻せます)');
  }
  function purgePages() {
    for (const id of gone.splice(0)) {
      if (T.data.memos.includes(id)) continue;
      (T.store.peek('img:memo:' + id) || []).forEach(q => T.store.set('pic:' + q.id, undefined));
      T.store.set('ink:memo:' + id, undefined);
      T.store.set('img:memo:' + id, undefined);
    }
  }

  // 閉じた画面: 月の数字は横に送る。いまの月(TODO・MEMO)が見えていなければ、見える所まで送る
  function showMonth() {
    const on = idx.querySelector('.on') || idx.querySelector('.today'), w = idx.clientWidth;
    if (!on || idx.scrollWidth <= w || (lostWidth() && fills < 4)) return; // 画面が一時せまいだけのときは送らない(広がったあとも、送ったままになる)
    const l = on.offsetLeft, r = l + on.offsetWidth, a = idx.scrollLeft;
    if (l < a + 12 || r > a + w - 12) idx.scrollLeft = l - (w - on.offsetWidth) / 2;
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
      if (busy()) { soon = setTimeout(tick, 600); return; }
      render();
    }, 60);
  }
  // 書いている・さわっている・めくっている・表紙が動いている
  function busy() {
    const now = performance.now();
    for (const [id, t] of touching) if (now - t > 10000) touching.delete(id); // 離した知らせが来なかった分
    return !!(touching.size || T.app.penActive() || tn || coverMoves);
  }

  function relayout() {
    if (moving) return;
    snapDots(pgL, pgR); // 行の高さが決まってから、入りきる数を数える
    fit(bodyL);
    layerL.layout();
    layerR.layout();
  }

  // 点の方眼と罫線をそろえる。左右のページは同じ間隔(--g)・同じ高さ。罫線は方眼の目に乗るように、行の高さを目の数で決める(CSS が --g を使う)
  function snapDots(pgL, pgR) {
    for (const e of [pgL, pgR]) for (const v of ['--g', '--gx']) e.style.removeProperty(v);
    for (const pg of [pgL, pgR]) for (const e of pg.querySelectorAll('.pb [data-gh]')) { e.style.height = ''; e.removeAttribute('data-gh'); }
    const r = pgL.getBoundingClientRect();
    if (!r.height) return;
    const k = pgL.offsetHeight / r.height, pbL = pgL.querySelector('.pb'), q = s => pbL.querySelector(s);
    const top = (e, pg = pgL) => (e.getBoundingClientRect().top - pg.getBoundingClientRect().top) * k;
    const bot = (e, pg = pgL) => (e.getBoundingClientRect().bottom - pg.getBoundingClientRect().top) * k;
    /* どのページも同じ間隔(2026-12-27)。縦: 見出しの線(A)から中身の下までを 35 目。週 7日×5 / 日 2+1+24+1+2+やること5 / ToDo 1行2目 / 月 5目下げて 30目(5週×6・6週×5) / 年 4段×8 + 段の間 3
       横: 月の1日の列が、きりのよい目の数になる間隔。開いた画面は折り目から数え、折り目と中身のすき間が1目 */
    const cs = getComputedStyle(pbL), hd = q('.hd'), px = v => parseFloat(v) || 0, spread = S.mode === 'spread', all = !!q('.mg');
    const A = px(cs.paddingTop) + (hd ? hd.offsetHeight : 0), g = (pgL.offsetHeight - (spread ? px(cs.paddingBottom) : 24) - A) / 35;
    const fold = spread && !all ? (pgR.getBoundingClientRect().left - r.right) * k : 0, wide = r.width * k + fold / 2, day = (spread ? wide / (all ? 2 : 1) - px(cs.paddingLeft) : wide - px(cs.paddingLeft) - px(cs.paddingRight)) / (spread ? 4 : 7), gx = day / Math.max(1, Math.round(day / g + 0.1));
    for (const pg of [pgL, pgR]) { pg.style.setProperty('--g', g.toFixed(3) + 'px'); pg.style.setProperty('--gx', gx.toFixed(4) + 'px'); }
    app.style.setProperty('--in', spread ? (gx - fold / 2).toFixed(4) + 'px' : '');
    if (q('.wk')) q('.wk').style.setProperty('--n', 5);
    // 週の見出しの小さい字の頭を、数字のすぐ右のドットの列に
    const ym = q('.sub.wym');
    if (ym) {
      ym.style.marginLeft = '';
      const x = e => (e.getBoundingClientRect().left - r.left) * k, L = x(q('.wk')), b = q('.wkh .big').getBoundingClientRect();
      ym.style.marginLeft = (L + Math.ceil(((b.right - r.left) * k + 8 - L) / gx) * gx - x(ym)).toFixed(2) + 'px';
    }
    // 右のページ(メモ)の見出しの線も目の上に
    const nh = pgR.offsetHeight && pgR.querySelector('.pb > .nh');
    if (nh) {
      const y = bot(nh, pgR) - px(getComputedStyle(nh).borderBottomWidth), d = A + Math.round((y - A) / g) * g - y;
      if (Math.abs(d) > 0.05) { nh.style.height = (nh.offsetHeight + d).toFixed(2) + 'px'; nh.setAttribute('data-gh', ''); }
    }
    // やることの行は2目。字が2行になった行は4目に
    for (const ti of pgL.querySelectorAll('.pb .ti')) {
      const h = ti.offsetHeight, n = Math.max(2, Math.ceil(h / g - 0.05));
      if (Math.abs(n * g - h) > 0.2) { ti.style.height = (n * g).toFixed(2) + 'px'; ti.setAttribute('data-gh', ''); }
    }
    const both = S.mode === 'spread' && [pgL, pgR]; // 開いた画面では、左右のドットを同じ高さに
    drawDots(pgL, g, A, both || [pgL]);
    drawDots(pgR, g, A, both || [pgR]);
  }

  /* 点の方眼を描く。前は小さな絵を並べていたが、Safari が1目の間隔を画面の画素に丸めるので、右と下へ行くほど線からずれた(2026-12-27 実機の写真で確認)。
     点の行は、線の実際の位置に乗せる。線と線の間は等分。横の線の場所: [要素, 上の線なら 0・下の線なら 1] */
  const LINES = [['.wk > .row', 0], ['.wk', 1], ['.mg > .mr', 0], ['.mg', 1], ['.ad', 0], ['.ad', 1], ['.tg > .hr', 0], ['.tdh', 1], ['.sh', 1], ['.ti', 1], ['.yg', 0], ['.yg', 1], ['.ymh', 1], ['.nh', 1]];
  function drawDots(pg, g, A, from) {
    const r = pg.getBoundingClientRect(), W = pg.offsetWidth, H = pg.offsetHeight;
    if (!r.width || !r.height) return;
    const k = H / r.height, px = window.devicePixelRatio || 1, snap = v => Math.round(v * px) / px; // 線は画面の画素に合わせて描かれる
    const pb = pg.querySelector('.pb'), gx = parseFloat(pg.style.getPropertyValue('--gx')), mr = pb.querySelector('.mg > .mr'), one = pb.querySelector('.row, .mr, .ad, .sh, .yg, .nh'), c1 = one && getComputedStyle(one), lw = c1 ? parseFloat(c1.borderTopWidth) || parseFloat(c1.borderBottomWidth) || 0 : 0;
    const x0 = mr ? snap((mr.getBoundingClientRect().left - r.left) * k) + lw / 2 : parseFloat(getComputedStyle(pb).paddingLeft) || 0;
    const at = new Map(), A0 = A + lw / 2;
    for (const p of from) for (const [q, low] of LINES) for (const e of p.querySelectorAll('.pb ' + q)) {
      const b = e.getBoundingClientRect(), box = e.closest('.tdl');
      if (!b.width) continue;
      const y = snap(((low ? b.bottom : b.top) - r.top) * k + (box ? box.scrollTop : 0)) + (low ? -lw : lw) / 2, n = Math.round((y - A0) / g);
      if (!at.has(n) && Math.abs(y - A0 - n * g) < g * 0.1) at.set(n, y);
    }
    const ks = [...at.keys()].sort((a, b) => a - b), Y = n => {
      if (at.has(n)) return at.get(n);
      const a = ks.filter(i => i < n).pop(), b = ks.find(i => i > n);
      if (a === undefined || b === undefined) { const i = a === undefined ? b : a; return i === undefined ? A0 + n * g : at.get(i) + (n - i) * g; }
      return at.get(a) + (at.get(b) - at.get(a)) * (n - a) / (b - a);
    };
    // 列は、線の左のはしから右のはしまで(画面の左右両端と、折り目の上には置かない)
    const cp = getComputedStyle(pb), xa = x0 - Math.floor((x0 - parseFloat(cp.paddingLeft) + 1) / gx) * gx, xb = xa + Math.floor((W - parseFloat(cp.paddingRight) - xa + 1) / gx) * gx, xm = S.mode === 'spread' && mr ? xa + Math.round((W / 2 - xa) / gx) * gx : 0;
    const seg = (a, b, y) => `M${a.toFixed(3)} ${y.toFixed(3)}H${(b + 0.5).toFixed(3)}`;
    const rows = [];
    for (let n = Math.ceil(-A0 / g) - 1; ; n++) {
      const y = snap(Y(n) - lw / 2) + lw / 2;
      if (y > H) break;
      if (y >= 0) rows.push(xm ? seg(xa, xm - gx, y) + seg(xm + gx, xb, y) : seg(xa, xb, y));
    }
    let s = pg.querySelector(':scope > .dg');
    if (!s) {
      s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      s.setAttribute('class', 'dg');
      s.setAttribute('aria-hidden', 'true');
      pg.prepend(s);
    }
    // 1行を1つの図形にする。Safari は、図形を囲む四角が少しでもかかると、その図形の点を全部描きなおす。ページで1つの図形だと、ペンが動くたびに1300〜1500 点を毎回描くことになる(2026-12-28)
    while (s.childNodes.length > rows.length) s.lastChild.remove();
    while (s.childNodes.length < rows.length) s.append(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
    rows.forEach((d, i) => { const p = s.childNodes[i]; if (p.getAttribute('d') !== d) p.setAttribute('d', d); });
    s.setAttribute('stroke-dasharray', `0.01 ${(gx - 0.01).toFixed(4)}`);
  }

  // 行やマスに入りきらない分は隠して「+n」を出す
  function fit(bodyL) {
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

  // 閉じた画面の ●○ を押したとき: 指でめくるのと同じように、となりのページへ
  function flip() {
    if (S.mode !== 'single' || full()) return;
    if (Z.k > 1) { setZoom(1, 0, 0); relayout(); }
    T.app.turn(S.side === 'L' ? 1 : -1);
  }

  function go(o) { calm(() => { Object.assign(S, o); render(); }); }
  const calm = f => { if (!tn) f(); else if (tn.ending) { tn.mo.jump(); tn.done.then(f); } }; // めくりの終わりぎわに押されたら、めくり終えてから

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
  const DOT = { pen: [2, 3, 5, 9], fountain: [2.5, 4, 6, 10], brush: [4, 6.5, 10, 16], dash: [2, 3, 5, 9], reed: [3, 5, 7, 12], crayon: [4, 6, 9, 14], water: [5, 8, 12, 18], marker: [5, 8, 13, 19], pencil: [2.5, 4, 6, 10], eraser: [8, 16, 28] };
  const NAMES = { pen: ['極細', '細', '中', '太'], eraser: ['小', '中', '大'] };
  const STEPS = { pen: ['xs', 's', 'm', 'l'], eraser: ['s', 'm', 'l'] };
  function closePop() {
    if (!pop) return;
    pop.el.remove();
    pop.btn.setAttribute('aria-expanded', 'false');
    pop = null;
  }
  function sizesHtml(kind, cur, color) {
    const w = kind === 'eraser' ? 'eraser' : 'pen', nm = NAMES[w];
    return `<div class="row">${STEPS[w].map((k, i) => `<button class="sz${k === cur ? ' on' : ''}" data-act="size" data-s="${k}" aria-pressed="${k === cur}" aria-label="${nm[i]}"><b><i style="width:${DOT[kind][i]}px;height:${DOT[kind][i]}px${color ? ';background:' + color : ''}"></i></b><span class="jp jpc">${nm[i]}</span></button>`).join('')}</div>`;
  }
  const trackBg = c => `linear-gradient(to right, transparent, ${c}), repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0/8px 8px`;
  function penHtml() {
    const c = T.ink.conf(), t = c.type, TY = T.ink.TYPES;
    const ty = k => `<button class="ty${k === t ? ' on' : ''}" data-act="ptype" data-v="${k}" aria-pressed="${k === t}"><img src="${T.ink.sample(k, c.color, 52, 22)}" width="52" height="22" alt=""><span class="jp jpc">${TY[k]}</span></button>`;
    const custom = !T.ink.PALETTE.includes(c.color);
    const sw = T.ink.PALETTE.map(x => `<button class="sw${x === c.color ? ' on' : ''}" data-act="pcolor" data-c="${x}" style="background:${x}" aria-label="色 ${x}" aria-pressed="${x === c.color}"></button>`).join('') +
      `<button class="sw add${custom ? ' on' : ''}" data-act="pcustom" aria-label="自分の色を作る"${custom ? ` style="background:${c.color}"` : ''}><span>+</span></button>`;
    const op = !T.ink.OPACITY[t] ? '' : `<h4><span>不透明度</span><span class="mono opv">${c.op[t]}%</span></h4><input class="op" type="range" min="10" max="100" step="5" value="${c.op[t]}" aria-label="不透明度" style="--tr:${trackBg(c.color)}">`;
    const wt = c.wet || 'full', wet = t !== 'water' ? '' : `<h4><span>にじみ</span></h4><div class="seg">${[['off', 'なし'], ['some', '少し'], ['full', 'たっぷり']].map(([k, l]) => `<button class="${wt === k ? 'on' : ''}" data-act="pwet" data-v="${k}" aria-pressed="${wt === k}"><span class="jp jpc">${l}</span></button>`).join('')}</div>`;
    return `<h4><span>種類</span></h4><div class="tys">${Object.keys(TY).map(ty).join('')}</div>` +
      `<h4><span>太さ</span></h4>${sizesHtml(t, c.size[t] || 'm', c.color)}${op}${wet}` +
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
  // 窓は道具箱の上に、左はしをそろえて出す。矢印は押したボタンの真上
  function place() {
    const { el, btn } = pop;
    el.style.maxWidth = vp.getBoundingClientRect().right - safeR() - dock.getBoundingClientRect().left - 12 + 'px'; // 閉じた画面でも右がはみ出さない
    el.style.setProperty('--ax', btn.offsetLeft + btn.offsetWidth / 2 - 6 + 'px');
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
  let noPinch = () => {}, noSwipe = () => {}, layT = 0;
  function layLater() { clearTimeout(layT); layT = setTimeout(function f() { if (busy()) layT = setTimeout(f, 300); else relayout(); }, 300); } // 拡大した細かさで描きなおすのは、書き終わってから
  /* ペンの書きはじめ
     ・手のひらで始まっていた動き(拡大中の送り・2本指の拡大・めくり・写真をつかむ)を止める
     ・めくり終わる前は、画面の中身がまだ前のページ。すぐに終わらせて、その間のペンの動きをためておき、新しいページに書く */
  function bindPen() {
    let w = null;
    const own = e => { const c = e.getCoalescedEvents ? e.getCoalescedEvents() : [], q = {}; for (const k of ['type', 'pointerId', 'pointerType', 'button', 'clientX', 'clientY', 'timeStamp', 'pressure', 'altitudeAngle', 'azimuthAngle']) q[k] = e[k]; return Object.assign(q, { target: e.target, preventDefault() {}, stopPropagation() {}, getCoalescedEvents: () => c }); };
    const send = e => { const k = e.type.slice(7); w.l[k](e); if (k === 'up' || k === 'cancel') { w = null; setTimeout(() => vp.querySelectorAll('.turnhold').forEach(h => h.remove()), 400); } };
    document.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'pen') return;
      noSwipe(); noPinch(); T.pics.letGo();
      w = null;
      const t = tn;
      if (!t || e.button > 0 || !e.target.closest('.pg')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (S.tool === 'lasso') return; // なげなわは、めくり終わってから
      const me = w = { id: e.pointerId, list: [own(e)], l: null };
      t.tg = e.target; t.fast = true;
      if (!t.ending) turnEnd(t.mo.p > 0.5);
      const hurry = () => { if (tn === t) { t.mo.jump(); setTimeout(hurry, 8); } };
      hurry();
      t.done.then(() => {
        if (w !== me) return;
        const d = me.list[0], el = document.elementFromPoint(d.clientX, d.clientY), pg = el && el.closest('.pg');
        me.l = pg && [layerL, layerR].find(l => l.page === pg);
        if (!me.l) { w = null; return; }
        d.target = el;
        for (const q of me.list) if (w === me) send(q);
      });
    }, true);
    for (const k of ['pointermove', 'pointerup', 'pointercancel']) document.addEventListener(k, e => {
      if (!w || e.pointerId !== w.id) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (w.l) send(e); else w.list.push(own(e));
    }, true);
  }
  function bindPinch() {
    // 手のひら: ペンで書いているとき(とその直後 0.3秒)に触れたもの・触れていたもの。離すまで指とみなさない(書いている途中に紙が動くと、線が大きくずれる)
    const palms = new Set();
    let down = [];
    const fingers = e => [...(e.touches || [])].filter(t => t.touchType !== 'stylus' && !palms.has(t.identifier));
    for (const k of ['touchstart', 'touchend', 'touchcancel']) vp.addEventListener(k, e => {
      down = [...(e.touches || [])].filter(t => t.touchType !== 'stylus').map(t => t.identifier);
      for (const i of [...palms]) if (!down.includes(i)) palms.delete(i);
      if (k === 'touchstart' && T.app.penActive(300)) for (const t of e.changedTouches || []) if (t.touchType !== 'stylus') palms.add(t.identifier);
    }, { passive: true });
    noPinch = () => { down.forEach(i => palms.add(i)); if (pinch) { pinch = null; setZoom(Z.k, Z.x, Z.y); layLater(); } };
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
  function step(dir) { calm(() => { S.date = stepped(dir); render(); }); }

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
    if (moving) return; // 3 の途中。終わったらもう一度来る
    if (!edgeProbe) {
      edgeProbe = document.createElement('div');
      edgeProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
      document.body.appendChild(edgeProbe);
    }
    const cs = getComputedStyle(edgeProbe), top = parseFloat(cs.paddingTop) || 0;
    const side = Math.max(parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0);
    if (top > 0 && side >= 20) document.documentElement.style.setProperty('--sat', '0px');
    else document.documentElement.style.removeProperty('--sat');
    if (!isTyping() && (window.scrollX || window.scrollY || (window.visualViewport && visualViewport.offsetTop > 0 && visualViewport.scale <= 1.01))) window.scrollTo(0, 0);
    fillHeight();
  }

  // 3. 開いたままホームから戻ると、画面が 82px 縮んで上に帯が出る(iPhone の不具合。時計は横にあるのに、上にも時計の分を空ける)。
  //    viewport の「端まで使う」をいったん外して付け直すと元に戻る(2026-12-28 に実機で確かめた。間は 350ms)
  //    付け直したあと、右の時計の分(84px)せまいまま止まることがある(同じ日の写真)。中身の大きさを変えると、iPhone が見える幅を測りなおす
  let drawnW = 0; // 最後に描いたときの幅。今とちがえば、せまい間に描いたものが残っている
  let fullProbe = null, filling = false, moving = false, fillAgain = false, fills = 0, fillTimer = 0, fullW = 0, typedAt = -1e9, resized = () => {};
  const nap = ms => new Promise(r => setTimeout(r, ms)), isTyping = () => { const e = document.activeElement; return !!e && /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName); };
  const gap = n => (n >= 40 && n <= 130 ? n : 0);
  function probeFull() {
    if (!fullProbe) {
      fullProbe = document.createElement('div');
      fullProbe.id = 'fullh';
      fullProbe.style.cssText = 'position:fixed;left:0;top:0;width:100lvw;height:100lvh;visibility:hidden;pointer-events:none';
      document.body.appendChild(fullProbe);
    }
    return fullProbe;
  }
  // 画面いっぱいの高さ(100lvh)より、どれだけ低いか。時計が上にある向きでは低いのが正しいので、横にあるときだけ
  function lostHeight() {
    const cs = getComputedStyle(edgeProbe);
    return Math.max(parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0) >= 20 ? gap(probeFull().offsetHeight - innerHeight) : 0;
  }
  // 画面いっぱいの幅より、どれだけせまいか
  const wholeW = () => Math.max(document.documentElement.clientWidth, probeFull().offsetWidth, gap(fullW - innerWidth) ? fullW : 0);
  const lostWidth = () => gap(wholeW() - innerWidth);
  // 中身の大きさを一瞬だけ変えて、見える幅を測りなおさせる
  function nudge() {
    const e = document.createElement('i');
    e.className = 'nudge';
    e.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:calc(100lvh + 2px);visibility:hidden;pointer-events:none';
    document.documentElement.appendChild(e);
    setTimeout(() => e.remove(), 100);
  }
  function fillHeight() {
    clearTimeout(fillTimer);
    // Safari のタブではしない(道具の帯の分、低いのが正しい)。戻らないときは4回でやめる(次に手帳へ戻ったら、また試す)
    if (filling || fills >= 4 || document.hidden || navigator.standalone === false || !(lostHeight() || lostWidth())) return;
    // 書いている・めくっている・入力しているあいだは待つ
    if (isTyping() || performance.now() - typedAt < 1000 || (window.visualViewport && visualViewport.scale > 1.01) || busy()) { fillTimer = setTimeout(fillHeight, 400); return; }
    refit();
  }
  async function refit() {
    const vp = document.querySelector('meta[name=viewport]'), was = vp.content, w = wholeW(), h0 = innerHeight, w0 = innerWidth, sl = idx.scrollLeft; // 下の月の目盛りは、幅が変わると横の位置がずれる
    let pushed = 0;
    const redo = lostHeight() > 0;
    filling = true; fills++; fullW = w;
    // 幅が戻って 200ms 落ち着くまで、長くて 0.7秒見る。知らせ(resize)は来ないことがある
    const settle = async () => {
      for (let i = 0, same = 0; i < 14 && same < 4; i++) {
        if (i % 5 === 0 && !same && (moving || !busy())) { nudge(); pushed++; }
        await nap(50);
        same = innerWidth >= w - 1 ? same + 1 : 0;
      }
    };
    if (!redo) await settle(); // 幅だけのときは、まず測りなおさせる
    if (redo || (lostWidth() && !busy())) {
      moving = true; fillAgain = false;
      vp.content = was.replace(/,\s*viewport-fit=cover/, '');
      await nap(redo ? 350 : 700);
      for (let i = 0; i < 12 && innerWidth > w - 40; i++) await nap(50); // 外したのが効いて、せまくなったのを見てから付け直す
      vp.content = was;
      await nap(50);
      await settle();
      moving = false;
      idx.scrollLeft = sl;
    }
    filling = false;
    note(`${h0}→${innerHeight} ${w0}→${innerWidth} (${redo ? '高' : '幅'}${pushed})`);
    if (fillAgain || drawnW !== app.offsetWidth) { fillAgain = false; render(); } else { relayout(); showMonth(); }
    resized();
    [300, 800, 1600, 3000, 5000].forEach(ms => setTimeout(() => { fixEdges(); resized(); }, ms)); // 遅れてせまくなることがある
  }
  // 直した記録(設定のいちばん下に出す。この端末の中だけ)
  const FITS = 'techo-fits';
  const fitLog = () => { try { return JSON.parse(localStorage.getItem(FITS)) || []; } catch (e) { return []; } };
  function note(s) {
    const d = new Date(), z = x => String(x).padStart(2, '0');
    try { localStorage.setItem(FITS, JSON.stringify([...fitLog(), `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())} ${s}`].slice(-6))); } catch (e) { /* 残らなくてもよい */ }
  }

  // 時計の列(右)の幅。上のほうに時計と電波の印が出るので、ボタンは置かない(書く場所と日付は、印の下まで使う)
  const safeR = () => (edgeProbe && parseFloat(getComputedStyle(edgeProbe).paddingRight)) || 0;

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
      if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && (!idx.contains(b) || x >= idx.getBoundingClientRect().left)) return b; // 横に送って隠れた月の数字は除く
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
      case 'pwet': penSet(c => { c.wet = el.dataset.v; }); break;
      case 'pcolor': case 'prec': useColor(el.dataset.c); if (a === 'prec') { pop.kind = 'pen'; fillPop(); } break;
      case 'pcustom': pop.kind = 'color'; fillPop(); break;
      case 'pcback': pop.kind = 'pen'; fillPop(); break;
      case 'pcok': { const hex = pop.hex; pop.kind = 'pen'; useColor(hex); break; }
      case 'emode': T.data.settings.eraseMode = el.dataset.v; T.data.saveSettings(); fillPop(); break;
      case 'undo': T.ink.undo(); break;
      case 'redo': T.ink.redo(); break;
      case 'photo': T.pics.pick(el); break;
      case 'picDel': T.pics.del(); break;
      case 'settings': T.sheets.settings(); break;
      case 'flip': flip(); break;
      case 'memoAdd':
        T.data.memos.push(T.uid());
        T.data.saveMemos();
        pageTurn('', 1, true);
        T.toast(`メモ帳のページを足しました(${T.data.memos.length}ページ)`);
        break;
      case 'npAdd': { // 年・週・日のメモ欄にページを足して、そのページへ
        const b = el.dataset.b, n = (T.data.npages[b] || 1) + 1;
        T.data.npages[b] = n;
        T.data.savePages();
        pageTurn(b, 1, true);
        T.toast(`メモのページを足しました(${n}ページ)`);
        break;
      }
      case 'npPrev': case 'memoPrev': pageTurn(el.dataset.b || '', -1); break;
      case 'npNext': case 'memoNext': pageTurn(el.dataset.b || '', 1); break;
      case 'pageDel': T.sheets.page(el.dataset.b); break;
      case 'bkGo': T.sheets.exportBackup(); break;
      case 'bkLater': T.sheets.later(); break;
    }
  }

  /* ---------- めくる動き(ページ・表紙で共通) ----------
     follow: 指の位置へなめらかに追いつく / finish: 離したときの勢いのまま、ばねのように止まる(行きすぎない) / jump: すぐ終わらせる
     iPhone の requestAnimationFrame は 60 回/秒まで。finish は全部のコマを先に計算してブラウザの描く側に渡すので、120Hz の画面では 120 回/秒で動ける */
  let film = null; // コマを先に計算している間の書きとめ先(要素 → { transform: [], opacity: [] })
  function put(el, k, v) { // 位置・濃さを変える。計算中は、画面を変えずに書きとめる
    if (!film) { el.style[k] = v; return; }
    if (!film.has(el)) film.set(el, {});
    const o = film.get(el);
    (o[k] = o[k] || []).push(v);
  }
  function play(show, list, ms, live) { // list: [[p, y], …] を ms ごとのコマにして流す。live: 指で動かしていた続き
    const m = film = new Map();
    try { list.forEach(a => show(a[0], a[1])); } finally { film = null; }
    const out = [];
    m.forEach((o, el) => {
      const ks = Object.keys(o).filter(k => o[k].some(v => v !== o[k][0])); // 変わらないものは動かさない
      if (ks.length) out.push(el.animate(list.map((_, i) => Object.fromEntries(ks.map(k => [k, o[k][i]]))), { duration: (list.length - 1) * ms, fill: 'both' }));
    });
    // 続きのときは、最後に描いたコマの時刻から始める(まかせると、始める準備の1コマだけ紙が止まって見える)
    const t0 = document.timeline.currentTime;
    if (live && t0 !== null && Math.abs(performance.now() - t0) < 60) out.forEach(a => { a.startTime = t0; });
    return out;
  }
  function motion(show, stiff = 0.0145, near = 0.0015) { // near: ここまで近づいたら終わり
    let p = 0, y = 0, wp = 0, wy = 0, v = 0, to = null, done = null, last = 0, on = false, run = true, anims = [];
    const tick = now => {
      if (!on) return;
      const dt = Math.max(1, Math.min(34, now - last));
      last = now;
      const k = 1 - Math.exp(-dt / 26);
      p += (wp - p) * k;
      y += (wy - y) * k;
      if (Math.abs(wp - p) < 0.0004 && Math.abs(wy - y) < 0.2) { p = wp; y = wy; on = false; }
      show(p, y);
      if (on) requestAnimationFrame(tick);
    };
    const kick = () => { if (!on && run) { on = true; last = performance.now() - 8; requestAnimationFrame(tick); } };
    function spring() { // 離してから止まるまでのコマ
      const list = [[p, y]], dt = 1000 / 120, e = Math.exp(-stiff * dt);
      let a = p, b = y;
      while (list.length < 180) {
        const x = a - to, c = v + stiff * x;
        a = to + (x + c * dt) * e;
        v = (v - stiff * c * dt) * e;
        b *= e;
        if (Math.abs(a - to) < near || (a - to) * x < 0) break;
        list.push([a, b]);
      }
      list.push([to, 0]);
      return list;
    }
    function stop() { // 終わりの形にして、待っている所へ知らせる
      on = false;
      if (!done) return;
      const f = done;
      done = null;
      p = wp = to; y = wy = v = 0;
      show(p, 0);
      anims.forEach(a => a.cancel());
      anims = [];
      f();
    }
    return {
      get p() { return wp; },
      follow(a, b = 0) { wp = a; wy = b; if (!done) kick(); },
      hold(b) { run = !b; if (run) kick(); }, // 用意ができるまで動かさない
      finish(t, v0 = 0) {
        return new Promise(res => {
          to = t; done = res; v = Math.max(-0.006, Math.min(0.006, v0)); run = true;
          const live = on;
          on = false;
          if (matchMedia('(prefers-reduced-motion: reduce)').matches) { stop(); return; }
          const list = spring(), end = () => { if (done === res) stop(); };
          anims = play(show, list, 1000 / 120, live);
          if (!anims.length) { stop(); return; }
          anims[0].onfinish = end;
          setTimeout(end, list.length * 1000 / 120 + 500); // 画面が隠れて動きが止まっても終わらせる
        });
      },
      jump: stop
    };
  }

  /* ---------- 指でめくる ----------
     見開き: 左へ = 次(週・月・日・年、ToDo はメモ帳の次のページ)。右のページが背を軸にめくれて、裏に次の左ページが見える
     閉じた画面: 左のページ → 右のページ → 次の左のページ … と続けてめくる
     次と前のページは、手が空いたときに裏で組んで写しておく(手書きも)。めくる間は写しだけを動かし、
     画面のページは、めくり終わった写しの下で入れかえる。手を離したとき 3 割より手前なら戻す */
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
  // 画面の状態を一時だけ変えて f を呼ぶ
  function as(to, f) {
    const was = { date: S.date, side: S.side, memo: S.memo, npi: S.npi };
    Object.assign(S, to);
    try { return f(); } finally { Object.assign(S, was); }
  }
  function clean(c) { // 写しから、手書きのキャンバス・id・選んでいる写真の印を外す
    c.querySelectorAll('canvas, .erc, .pic-x, .pic-h').forEach(e => e.remove());
    c.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
    c.querySelectorAll('.pic.sel').forEach(e => e.classList.remove('sel'));
    c.querySelectorAll('.pic img').forEach(e => { e.decoding = 'sync'; });
  }
  const halfOf = w => Math.ceil(w / 2); // 月の見開きを割る位置(端数があると、下りたときに絵がわずかにずれる)
  // ページの写し。half: 月の見開きの左半分・右半分
  function copyOf(pg, half) {
    const c = pg.cloneNode(true), W = pg.getBoundingClientRect().width, mid = halfOf(W);
    clean(c);
    c.classList.add('snap', 'stamped');
    c.removeAttribute('aria-label');
    if (half) { c.style.setProperty('width', W + 'px', 'important'); c.style.left = (half === 'R' ? -mid : 0) + 'px'; }
    T.ink.stamp(pg, c, half === 'R' ? mid : 0, half === 'L' ? mid : W);
    const from = pg.querySelectorAll('.tdl, .tl'), into = c.querySelectorAll('.tdl, .tl');
    from.forEach((e, i) => { if (e.scrollTop) into[i].dataset.top = e.scrollTop; });
    return c;
  }
  // めくった先のページを、画面に出さずに組んで写す
  function build(dir, to) {
    const tr = document.createElement('div');
    tr.className = 'track stage';
    tr.innerHTML = '<section class="pg L"><div class="pb"></div></section><div class="fold"></div><section class="pg R"><div class="pb"></div></section>';
    const L = tr.children[0], R = tr.children[2], bL = L.firstChild, bR = R.firstChild;
    return as(to, () => {
      const V = T.views[S.view], c = { single: S.mode === 'single', today: T.today() };
      bL.innerHTML = V.left(c) + T.views.foot(c, 'L');
      bR.innerHTML = V.right(c) + T.views.foot(c, 'R');
      zm.append(tr);
      try {
        snapDots(L, R);
        fit(bL);
        T.ink.fit(L, R);
        T.pics.render(bL);
        T.pics.render(bR);
        if (c.single) { const pg = copyOf(S.side === 'R' && !V.full ? R : L); return dir > 0 ? { under: pg } : { front: pg }; }
        const l = V.full ? copyOf(L, 'L') : copyOf(L), r = V.full ? copyOf(L, 'R') : copyOf(R);
        return dir > 0 ? { under: r, back: l } : { under: l, back: r };
      } finally { tr.remove(); }
    });
  }
  const ahead = {}; // 裏で用意したページ { 1: 次, -1: 前 }
  const toss = o => { if (o) for (const k of ['front', 'back', 'under']) if (o[k]) o[k].querySelectorAll('canvas').forEach(c => { c.width = c.height = 0; }); }; // キャンバスのメモリをすぐ返す
  async function prepare(dir, own) { // own: 行き先を決めてめくるとき(メモのページ)
    const to = own || target(dir);
    if (!to) return null;
    const keys = as(to, () => T.views[S.view].keys());
    const ks = T.ink.forPics(keys), loaded = keys.every(k => T.store.peek('ink:' + k) !== undefined) && ks.every(k => T.store.peek('img:' + k) !== undefined);
    if (!loaded) await Promise.all(keys.map(k => T.store.get('ink:' + k, [])).concat(T.pics.preload(ks)));
    await T.pics.warm(ks);
    if (own) return Object.assign(build(dir, to), { to });
    if (JSON.stringify(to) !== JSON.stringify(target(dir))) return null; // 待つ間に画面が変わった
    const st = as(to, () => [S.mode, S.view, S.date, S.side, S.memo]);
    const sig = JSON.stringify([st, devicePixelRatio, pgL.offsetWidth, pgL.offsetHeight, T.today(), T.google.label().txt, keys, ['items', 'events', 'memos', 'npages', 'gcal'].concat(...keys.map(k => ['ink:' + k, 'img:' + k])).map(T.store.ver)]);
    if (!ahead[dir] || ahead[dir].sig !== sig) { toss(ahead[dir]); ahead[dir] = Object.assign(build(dir, to), { sig, to }); }
    return ahead[dir];
  }
  let aheadT = 0;
  function lookAhead() { // 画面を描いたあと、手が空いたら次と前のページを用意する
    clearTimeout(aheadT);
    const todo = [1, -1];
    aheadT = setTimeout(async function tick() {
      if (document.hidden || Z.k > 1 || T.sheets.isOpen()) return; // そのときは、めくりはじめに用意する
      if (busy()) { aheadT = setTimeout(tick, 400); return; }
      await prepare(todo.shift());
      if (todo.length) aheadT = setTimeout(tick, 60);
    }, 180);
  }

  let tn = null; // めくっているページ
  async function turnBegin(dir, y0, own) {
    if (tn && tn.ending) { tn.fast = true; tn.mo.jump(); await tn.done; } // 前のめくりの終わりぎわ: すぐ終わらせて続ける
    if (tn || Z.k > 1 || !(own || target(dir))) return null;
    const single = S.mode === 'single', wide = full(); // wide = 見開きで1枚(月): 真ん中の折り目を軸にめくる
    closePop();
    if (T.lasso) T.lasso.clear();
    const t = tn = { dir };
    t.done = new Promise(res => { t.over = res; });
    t.mo = motion((p, dy) => turnShow(t, p, dy));
    t.mo.hold(true);
    t.ready = (async () => {
      const o = await prepare(dir, own);
      if (tn !== t) return false;
      if (!o) { turnDrop(); return false; }
      if (!own) ahead[dir] = null;
      t.o = o;
      t.to = o.to;
      const pg = single ? T.app.page() : dir > 0 && !wide ? pgR : pgL, r = pg.getBoundingClientRect(), vr = vp.getBoundingClientRect();
      const W = t.W = wide && !single ? halfOf(r.width) : r.width, H = t.H = r.height, x = r.left - vr.left + (wide && !single && dir > 0 ? W : 0), y = r.top - vr.top;
      t.live = o.front ? null : copyOf(pg, wide && !single ? (dir > 0 ? 'R' : 'L') : ''); // いま見えているページ(めくれて裏返る紙の表)
      // 動かないほうのページ(見開きのとなり・閉じた画面で前へめくるときの今のページ)も写しにして、めくる間は本物の手書きを隠す
      const other = single ? (dir < 0 ? pg : null) : wide ? pgL : dir > 0 ? pgL : pgR, or = other && other.getBoundingClientRect();
      t.stat = other && copyOf(other, wide && !single ? (dir > 0 ? 'L' : 'R') : '');
      t.flip = !single && dir < 0; // 左のページは背が右
      t.rev = single && dir < 0;   // 閉じた画面で前へ: 前のページが左から戻ってくる
      t.D = single || wide ? 0 : (dir > 0 ? pgL : pgR).getBoundingClientRect().left - r.left + dir * W; // 真ん中の折り目の幅: 裏のページが、となりのページの真上に下りるように寄せる
      t.cy = y0 !== undefined && (y0 - vr.top - y) / H < 0.35 ? 0 : H; // つまむ角: ページの上の方をさわったら上の角、それ以外は下の角
      const el = (cls, w, h, ...kids) => { const e = document.createElement('div'); e.className = cls; if (w) e.style.width = w + 'px'; if (h) e.style.height = h + 'px'; e.append(...kids.filter(Boolean)); return e; };
      const band = cls => t[cls] = el('tbd ' + cls, 0, 2 * (W + H)); // 折り目に沿った影・光
      const A = t.A = Math.ceil(1.6 * Math.hypot(W, H));
      const half = face => { const inv = el('inv', W, H, face), h = el('half', A, 2 * A, inv); h.inv = inv; return h; };
      t.f = half(el('face fr', W, H, o.front || t.live, band('fs')));
      t.b = half(el('face bk' + (o.back ? '' : ' blank'), W, H, o.back, band('bs')));
      t.b.inv.prepend(t.rim = el('rim', W, H));
      const under = el('tunder', W, H, o.under, band('us')), sheet = el('tsheet', W, H, t.f, t.b);
      for (const e of [under, sheet]) { e.style.left = x + 'px'; e.style.top = y + 'px'; }
      const still = other && el('tunder tstat', W, H, t.stat);
      if (still) { still.style.left = or.left - vr.left + (wide && !single && dir < 0 ? W : 0) + 'px'; still.style.top = y + 'px'; }
      t.lay = el('turnl', 0, 0, still, under, sheet);
      turnShow(t, 0, 0);
      vp.append(t.lay);
      vp.classList.add('turning');
      t.lay.querySelectorAll('[data-top]').forEach(e => { e.scrollTop = +e.dataset.top; });
      t.mo.hold(false);
      return true;
    })();
    return await t.ready ? t : null;
  }
  /* 紙のめくり: つまんだ角 C が指について F まで動く。C と F の真ん中 M を通る線で紙が折れ返る
     ・折れ線より角の側は表から消え、裏(めくった先のページ)が折れ線で裏返って重なる
     ・角は少し持ち上がって(斜めに折れて)から、最後は平らに下りる。背の側は折らない */
  const mat = m => `matrix(${m.map(v => v.toFixed(5)).join(', ')})`;
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  function along(el, M, u, w, L) { // 折れ線から u の向きに幅 w の帯。1.5px 手前から始める(ぴったりだと、折れ線に細い白い線が見える)
    const e = 1.5, k = (Math.max(0, w) + e) / 100;
    put(el, 'transform', mat([u[0] * k, u[1] * k, -u[1], u[0], M[0] - e * u[0] + L / 2 * u[1], M[1] - e * u[1] - L / 2 * u[0]]));
  }
  function turnShow(t, p, dy) {
    if (!t.lay && !t.f) return;
    const { W, H, cy, A } = t, q = Math.max(0, Math.min(1, t.rev ? 1 - p : p)), s = Math.sin(Math.PI * q);
    const X = u => t.flip ? W - u : u; // 背が左にある向きで考えて、左のページは左右を入れかえる
    const up = cy > 0 ? -1 : 1; // 下の角は上へ、上の角は下へ持ち上がる
    let off = Math.max(-0.3 * H, Math.min(0.3 * H, dy * 0.5)) * Math.min(1, 2 * s) + up * 0.15 * Math.min(W, H) * s;
    let Fu;
    for (let i = 0; i <= 12; i++) {
      if (i === 12) off = 0;
      Fu = [W - 2 * W * q, cy + off];
      const nu = [W - Fu[0], cy - Fu[1]], Mu = [(W + Fu[0]) / 2, (cy + Fu[1]) / 2];
      if ([0, H].every(v => -Mu[0] * nu[0] + (v - Mu[1]) * nu[1] <= 1e-6)) break; // 背(左の辺)が折れ線より手前にある
      off /= 2;
    }
    const C = [X(W), cy], F = [X(Fu[0]), Fu[1]], d = Math.hypot(C[0] - F[0], C[1] - F[1]) / 2, flat = d < 0.5; // flat: まだ折れていない
    // まだ折れていないときの折れ線: めくり始めと同じ傾きで、角のすぐ外に置く(傾きが急に変わると、コマの間で紙が欠ける)
    const n0 = [2 * W * (t.flip ? -1 : 1), -up * 0.15 * Math.PI * Math.min(W, H)], h0 = Math.hypot(...n0);
    const n = flat ? n0.map(v => v / h0) : [(C[0] - F[0]) / (2 * d), (C[1] - F[1]) / (2 * d)], M = flat ? [C[0] + n[0], C[1] + n[1]] : [(C[0] + F[0]) / 2, (C[1] + F[1]) / 2];
    // 折れ線を右の辺にした四角と、その中で向きを戻す行列
    const tx = M[0] - A * n[0] + A * n[1], ty = M[1] - A * n[1] - A * n[0];
    const box = mat([n[0], n[1], -n[1], n[0], tx, ty]), inv = [n[0], -n[1], n[1], n[0], -(n[0] * tx + n[1] * ty), n[1] * tx - n[0] * ty];
    put(t.f, 'transform', box); put(t.b, 'transform', box);
    put(t.f.inv, 'transform', mat(inv));
    put(t.b, 'opacity', flat ? 0 : 1);
    // 裏: 左右が逆の裏のページを、折れ線で折り返した所に置く
    const m2 = 2 * (M[0] * n[0] + M[1] * n[1]), nn = 2 * n[0] * n[1];
    put(t.b.inv, 'transform', mat(mul(inv, [2 * n[0] * n[0] - 1, nn, -nn, 1 - 2 * n[1] * n[1], (1 - 2 * n[0] * n[0]) * W + m2 * n[0] + t.D * q, -nn * W + m2 * n[1]])));
    // 影
    const L = 2 * (W + H), k = flat ? 0 : Math.min(1, s * 1.6).toFixed(3);
    const far = Math.max(...[[0, 0], [W, 0], [W, H], [0, H]].map(v => (v[0] - M[0]) * n[0] + (v[1] - M[1]) * n[1]));
    along(t.fs, M, [-n[0], -n[1]], Math.min(d * 0.7, W * 0.3), L); put(t.fs, 'opacity', k); // 折れ際の表は反って暗い
    along(t.us, M, n, Math.min(d * 0.9, W * 0.35), L); put(t.us, 'opacity', k); // 下のページに落ちる影
    along(t.bs, [W - M[0], M[1]], [-n[0], n[1]], far, L); for (const e of [t.bs, t.rim]) put(e, 'opacity', Math.min(1, s * 4).toFixed(3)); // 裏の丸み(折れ際は暗く、少し先が明るい)と、ふちの影。下りきったら消える
  }
  // 手を離したあと: めくりきる(commit)か、戻す。v: 離したときの速さ
  async function turnEnd(commit, v = 0) {
    const t = tn;
    if (!t || t.ending) return;
    t.ending = true;
    if (!(await t.ready) || tn !== t) return;
    await t.mo.finish(commit ? 1 : 0, commit ? Math.max(0, v) : Math.min(0, v));
    if (tn !== t) return;
    if (commit) {
      const box = t.tg && [bodyL, bodyR, idx, ttabs, tools].find(e => e.contains(t.tg));
      if (box) { const h = document.createElement('div'); h.className = 'turnhold'; h.append(...box.childNodes); vp.append(h); } // 次の指が触れている部分は、消すと指の続きが届かなくなる
      Object.assign(S, t.to);
      t.landing = true;
      await render();
    }
    vp.classList.remove('turning');
    if (!t.fast) await painted(); // 下のページの手書き・写真が出てから、写しを外す
    if (commit) toss(t.o); else if (!ahead[t.dir]) ahead[t.dir] = t.o; // 戻したときは、また使える
    if (tn === t) turnDrop();
  }
  const wait = ms => new Promise(res => setTimeout(res, ms));
  const painted = () => Promise.race([
    Promise.all([...zm.querySelectorAll('.pic img')].map(e => e.decode().catch(() => {}))).then(() => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)))),
    wait(300)
  ]);
  function turnDrop() { // めくりの写しを片づける
    const t = tn;
    if (!t) return;
    tn = null;
    if (t.lay) t.lay.remove();
    vp.classList.remove('turning');
    toss({ front: t.live, back: t.stat });
    t.mo.jump();
    t.over();
    if (t.again) render();
  }
  T.app.turn = async (dir, own) => { if (!(await turnBegin(dir, undefined, own))) return false; await turnEnd(true); return true; }; // ボタンなどから(テストでも使う)。own: 行き先

  function bindSwipe() {
    let sw = null;
    noSwipe = () => { const s = sw; sw = null; if (!s || !s.go) return; if (s.pan) layLater(); else turnEnd(false); };
    vp.addEventListener('pointerdown', e => {
      if (tn && !tn.ending && (!sw || sw.id !== e.pointerId)) { sw = null; turnEnd(tn.mo.p > 0.5); return; } // 離した知らせが届かなかっためくりを片づける
      const pic = e.target.closest('.pic'); // 拡大中は、選んでいない写真の上からでもページを動かせる
      if (e.pointerType === 'pen' || T.app.penActive() || e.button > 0 || e.target.closest('[data-nodraw]') || (S.mode === 'single' && idx.contains(e.target)) || (pic && !(Z.k > 1 && !pic.classList.contains('sel'))) || pinch || (tn && !tn.ending)) return;
      if (Z.k > 1) { sw = { pan: true, id: e.pointerId, x: e.clientX, y: e.clientY, zx: Z.x, zy: Z.y, go: false }; return; } // 拡大中は動かす
      if (tn) tn.tg = e.target; // 前のめくりの終わりぎわ
      sw = { id: e.pointerId, x: e.clientX, y: e.clientY, lp: 0, lt: e.timeStamp, v: 0, go: false };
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
          sw.w = (S.mode === 'single' ? pgL.offsetWidth - safeR() : pgL.offsetWidth * (full() ? 0.5 : 1)) * 1.25; // 閉じた画面は、時計の列を除いた幅で決める(指を動かす長さが前と同じ)。 // 角が指より少し先を行く(指がページ幅の 4 割弱でめくれる)
          sw.turn = turnBegin(sw.dir, sw.y);
        } else if (Math.abs(dy) > 14) { sw = null; return; } else return;
      }
      const p = Math.max(0, Math.min(1, (-dx * sw.dir - 10) / sw.w)), now = e.timeStamp; // 出来事の時刻で速さを測る(処理が遅れても狂わない)
      sw.v = 0.6 * (p - sw.lp) / Math.max(1, now - sw.lt) + 0.4 * sw.v;
      sw.lp = p; sw.lt = now; sw.dy = dy;
      if (tn && !tn.ending) tn.mo.follow(p, dy);
    });
    const end = async (e, cancel) => {
      const held = vp.querySelectorAll('.turnhold');
      if (held.length) setTimeout(() => held.forEach(h => h.remove()), 400); // 押した知らせが届いてから
      if (!sw || e.pointerId !== sw.id) return;
      const s = sw;
      sw = null;
      if (!s.go) return;
      T.app.suppressClick();
      if (s.pan) { relayout(); return; }
      const v = e.timeStamp - s.lt > 80 ? 0 : s.v; // 止めてから離したら、勢いはなし
      const t = await s.turn;
      if (!t || t !== tn) return; // めくれない(メモ帳の最初・最後のページなど)
      t.mo.follow(s.lp, s.dy);
      turnEnd(!cancel && (s.lp > 0.3 || v > 0.0015), v);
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
    ttabs = app.querySelector('.ttabs');
    tools = app.querySelector('.vp > .tb');
    idx = app.querySelector('.idx');
    dock = document.getElementById('dock');
    zm = app.querySelector('.zm');
    document.addEventListener('gesturestart', e => e.preventDefault()); // iPhone の拡大を止める(手帳の中で拡大する)
    S.date = T.today();
    await T.store.init();
    await T.data.load();
    await T.google.load();
    await Promise.all(['Title', 'Ink', 'Place', 'Face', 'Size'].map(k => T.store.get('cover' + k)));
    useCoverTitle();
    useCoverImage(await T.store.get('coverImg', ''));
    useBand(await T.store.get('bandColor', ''));
    await T.ink.markOld();
    S.mode = detectMode();
    layerL = new T.ink.Layer(pgL);
    layerR = new T.ink.Layer(pgR);
    for (const k of ['pointerdown', 'click']) document.addEventListener(k, e => { if (moving) { e.stopImmediatePropagation(); if (k === 'click') e.preventDefault(); } }, true); // 画面の高さを戻している一瞬は、書きはじめない・押さない(場所がずれる)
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
    bindPen();
    fixEdges();
    addEventListener('resize', fixEdges);
    addEventListener('orientationchange', () => setTimeout(fixEdges, 300));
    addEventListener('focusout', () => { typedAt = performance.now(); setTimeout(fixEdges, 300); }); // キーボードが閉じたあと
    const later = () => { fills = 0; fixEdges(); [250, 800, 2000].forEach(ms => setTimeout(fixEdges, ms)); };
    addEventListener('pageshow', later); // ホームから戻ったとき
    document.addEventListener('visibilitychange', () => { if (!document.hidden) later(); });
    if (window.visualViewport) { visualViewport.addEventListener('resize', fixEdges); visualViewport.addEventListener('scroll', fixEdges); }
    // 画面の大きさと、紙の入る枠の大きさ(iPhone では、画面の大きさが同じまま枠だけせまくなることがある)
    const sizeNow = () => [...screenSize(), app.offsetWidth, app.offsetHeight];
    let rt, zt, size = sizeNow();
    resized = () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (moving) return; // 画面の高さを戻している途中。終わったらもう一度来る
        if (T.app.penActive(300)) { resized(); return; } // 書いている間は待つ(拡大が戻って、紙が動く)
        const now = sizeNow(), same = n => now.slice(0, n).join() === size.slice(0, n).join();
        if (drawnW === app.offsetWidth && (same(4) || (same(2) && isTyping()))) return; // 指で拡大しただけ・キーボードが出ただけ
        size = now;
        turnDrop();
        setZoom(1, 0, 0);
        const m = detectMode();
        if (m !== S.mode) { S.mode = m; S.side = 'L'; T.sheets.close(); fills = 0; fullW = 0; }
        render();
      }, 120);
    };
    addEventListener('resize', resized);
    // 指で拡大・縮小したら、手書きをその細かさで描きなおす
    if (window.visualViewport) visualViewport.addEventListener('resize', () => { clearTimeout(zt); zt = setTimeout(T.ink.relayoutAll, 150); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      T.google.wake();
      T.sheets.remind();
      if (T.today() !== shownDay) render();
    });
    addEventListener('online', () => { T.google.flush(); if (T.google.info().status === 'err') T.google.wake(true); });
    if (document.fonts) {
      document.fonts.ready.then(relayout);
      document.fonts.addEventListener('loadingdone', () => relayout());
    }
    T.google.wake(); // つないでいれば、10分以上たっていたら読みなおす(終わったら描きなおす)
    await render();
    booted();
    T.sheets.remind();
    later(); // 起動の途中で縮んでいたとき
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
      if (document.hidden || down > 0 || tn || coverMoves || T.sheets.isOpen()) { timer = setTimeout(tryReload, 1500); return; }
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
