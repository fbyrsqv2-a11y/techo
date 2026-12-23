/* 手書き
   ・ページの中の data-ink="キー" の部分(週の1日の行・月の1週・日の時間割・メモ欄)が書く場所
   ・線はその場所の左上からの座標で、幅 408(data-w0 で変更可)を基準にした大きさで保存する。
     開いた画面と閉じた画面でページの幅が変わっても、同じ場所に同じ形で出る
   ・Apple Pencil はどこでも書ける(ボタンの上を除く)。指は data-free の場所(メモ欄)だけ書ける */
'use strict';
T.ink = (function () {
  const COLORS = { black: '#1E1E1E', red: '#C23B26' };
  // 色の見本(13色)。最後の明るい黄はマーカー向け
  const PALETTE = ['#1E1E1E', '#8A857B', '#C23B26', '#E8743B', '#F2C14E', '#8DB33A', '#2E8B57', '#3A9AD9', '#2F5DA8', '#7B5EA7', '#E07A9B', '#8B5A3C', '#F7E463'];
  // ペンの種類: pen ペン / marker マーカー(色塗り・線引き。字の下に入る) / pencil 色鉛筆(ざらっとした線)
  const TYPES = { pen: 'ペン', marker: 'マーカー', pencil: '色鉛筆' };
  const TAG = { marker: 'm', pencil: 'c' }; // 線に残す印(ペンは印なし = 前の版と同じ形)
  // 太さ: ペンの種類ごとの線の太さ(基準幅 408 のとき)、消しゴムは当たりの半径(画面の長さ)。s 細・小 / m 中 / l 太・大
  const SIZES = { pen: { s: 1, m: 1.7, l: 3.2 }, marker: { s: 6, m: 10, l: 16 }, pencil: { s: 1.6, m: 2.8, l: 5 }, eraser: { s: 5, m: 9, l: 16 } };
  const OPACITY = { marker: 40, pencil: 70 }; // はじめの不透明度(%)
  // いまのペンの設定(なければ、はじめの値を入れる)
  function conf() {
    const st = T.data.settings || {};
    if (!st.pen) st.pen = { type: 'pen', color: '#1E1E1E', size: { pen: st.penSize || 'm', marker: 'l', pencil: 'm' }, op: Object.assign({}, OPACITY), recent: [] };
    if (!st.eraseMode) st.eraseMode = 'part';
    return st.pen;
  }
  const size = kind => {
    const st = T.data.settings || {};
    if (kind === 'eraser') return SIZES.eraser[st.eraserSize] || SIZES.eraser.m;
    const c = conf(), k = kind === 'pen' ? c.type : kind;
    return SIZES[k][c.size[k]] || SIZES[k].m;
  };
  const W0 = 408;
  const MAX_PX = 8e6; // キャンバス1枚の画素数の上限(iPhone のメモリ対策)
  const CONTROLS = 'button, input, select, textarea, a, label, .foot'; // .foot: 閉じた画面のページの下の帯(ここから下は開いた画面にないので、書きはじめない)
  const layers = new Set();
  let undoList = [];

  // 画面の細かさ × 指で拡大した倍率。拡大しても線がぼやけないように描く
  // z: 手帳の中の拡大の倍率
  function pixelRatio(W, H, z = 1) {
    const zoom = ((window.visualViewport && visualViewport.scale) || 1) * z;
    const want = (window.devicePixelRatio || 1) * Math.max(1, zoom);
    return Math.max(1, Math.min(want, Math.sqrt(MAX_PX / Math.max(1, W * H)), 8));
  }
  const stylus = e => [...e.changedTouches].some(t => t.touchType === 'stylus');

  // 線の通り道(点の真ん中を通る2次曲線でなめらかに)
  function path(c, p) {
    const n = p.length;
    c.beginPath();
    c.moveTo(p[0], p[1]);
    c.lineTo((p[0] + p[2]) / 2, (p[1] + p[3]) / 2);
    for (let i = 2; i < n - 2; i += 2) c.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
    c.lineTo(p[n - 2], p[n - 1]);
  }
  // 色鉛筆の紙のざらつき(色ごとに作って使いまわす)。点の集まりの模様で線を塗る
  const grains = new WeakMap();
  function grain(c, color) {
    let m = grains.get(c);
    if (!m) { m = new Map(); grains.set(c, m); }
    let pat = m.get(color);
    if (!pat) {
      const g = document.createElement('canvas'), N = 64;
      g.width = g.height = N;
      const x = g.getContext('2d'), img = x.createImageData(N, N);
      const r = parseInt(color.slice(1, 3), 16), gg = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
      let seed = 12345;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < N * N; i++) {
        const v = rnd();
        img.data[i * 4] = r; img.data[i * 4 + 1] = gg; img.data[i * 4 + 2] = b;
        img.data[i * 4 + 3] = v < 0.32 ? 0 : Math.round(90 + rnd() * 165);
      }
      x.putImageData(img, 0, 0);
      pat = c.createPattern(g, 'repeat');
      m.set(color, pat);
    }
    return pat;
  }
  // 1本の線を描く。s: いまの拡大率(色鉛筆のざらつきを、画面の上で同じ細かさにする)
  function strokeOn(c, st, s = 1) {
    const p = st.p, n = p.length, t = st.t;
    c.save();
    if (t) c.globalAlpha = st.o === undefined ? 1 : st.o;
    if (t === 'c') {
      const pat = grain(c, st.c);
      if (pat.setTransform) pat.setTransform(new DOMMatrix().scale(1 / s));
      c.strokeStyle = c.fillStyle = pat;
      c.imageSmoothingEnabled = false; // 端数の拡大率でも模様をぼかさない(ざらつきのすき間を残す)
    } else c.strokeStyle = c.fillStyle = st.c;
    c.lineWidth = st.w;
    c.lineCap = t === 'm' ? 'butt' : 'round';
    c.lineJoin = 'round';
    if (n <= 2) {
      c.beginPath();
      if (t === 'm') c.rect(p[0] - st.w / 4, p[1] - st.w / 2, st.w / 2, st.w); else c.arc(p[0], p[1], st.w * 0.6, 0, Math.PI * 2);
      c.fill();
    } else { path(c, p); c.stroke(); }
    c.restore();
  }
  // 1つの場所の線を描く。マーカーは字や線の下に入れる(先に描く)
  function drawAll(c, arr, s) {
    for (const st of arr) if (st.t === 'm') strokeOn(c, st, s);
    for (const st of arr) if (st.t !== 'm') strokeOn(c, st, s);
  }

  const bbCache = new WeakMap();
  function bbox(st) {
    let b = bbCache.get(st);
    if (!b) {
      b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < st.p.length; i += 2) {
        b[0] = Math.min(b[0], st.p[i]); b[1] = Math.min(b[1], st.p[i + 1]);
        b[2] = Math.max(b[2], st.p[i]); b[3] = Math.max(b[3], st.p[i + 1]);
      }
      bbCache.set(st, b);
    }
    return b;
  }
  function near(st, x, y, r) {
    r += (st.w || 0) / 2; // 線の太さの分も当たる
    const b = bbox(st), p = st.p;
    if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) return false;
    if (p.length <= 2) return Math.hypot(p[0] - x, p[1] - y) <= r;
    for (let i = 0; i < p.length - 2; i += 2) {
      const ax = p[i], ay = p[i + 1], dx = p[i + 2] - ax, dy = p[i + 3] - ay;
      const L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
      if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= r) return true;
    }
    return false;
  }

  // 部分消し: 丸(x, y, 半径 r)に触れた所だけ線から取りのぞき、残りを別々の線にする。触れていなければ null
  function cut(st, x, y, r) {
    if (!near(st, x, y, r)) return null;
    const R = r + (st.w || 0) / 2, p = st.p, step = Math.max(0.5, Math.min(2, R / 3));
    // 点の間を細かく埋める(丸が点と点の間を通っても切れるように)
    const q = [p[0], p[1]];
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1], L = Math.hypot(bx - ax, by - ay), m = Math.ceil(L / step);
      for (let j = 1; j <= m; j++) q.push(Math.round((ax + (bx - ax) * j / m) * 10) / 10, Math.round((ay + (by - ay) * j / m) * 10) / 10);
    }
    const out = [];
    let run = [];
    const flush = () => { if (run.length >= 4) out.push(Object.assign({}, st, { p: run })); run = []; }; // 点1つだけの切れはしは残さない
    for (let i = 0; i < q.length; i += 2) {
      if (Math.hypot(q[i] - x, q[i + 1] - y) <= R) flush(); else run.push(q[i], q[i + 1]);
    }
    flush();
    return out;
  }

  class Layer {
    constructor(page, opt = {}) {
      this.page = page;
      this.opt = opt;
      this.cv = document.createElement('canvas');
      this.cv.className = 'ink';
      this.cv.setAttribute('aria-hidden', 'true');
      page.appendChild(this.cv);
      this.ctx = this.cv.getContext('2d');
      // 書いている途中のマーカー・色鉛筆を描く(線全体を描きなおすので、重なりが濃くならない)
      this.lv = document.createElement('canvas');
      this.lv.className = 'ink live';
      this.lv.setAttribute('aria-hidden', 'true');
      page.appendChild(this.lv);
      this.lctx = this.lv.getContext('2d');
      // 消している間の、消える範囲の丸
      this.ec = document.createElement('div');
      this.ec.className = 'erc';
      this.ec.hidden = true;
      page.appendChild(this.ec);
      this.regions = [];
      this.a = null;
      this.h = {
        down: e => this.down(e), move: e => this.move(e), up: e => this.up(e), cancel: e => this.cancel(e),
        // Apple Pencil の入力を iPhone(スクリブルなど)に先に取られないようにする。書く場所の上だけ
        ts: e => { if (stylus(e) && e.target.closest('[data-ink]') && !e.target.closest(CONTROLS)) e.preventDefault(); },
        tm: e => { if (this.a && stylus(e)) e.preventDefault(); }
      };
      page.addEventListener('pointerdown', this.h.down);
      page.addEventListener('pointermove', this.h.move);
      page.addEventListener('pointerup', this.h.up);
      page.addEventListener('pointercancel', this.h.cancel);
      page.addEventListener('touchstart', this.h.ts, { passive: false });
      page.addEventListener('touchmove', this.h.tm, { passive: false });
      this.ro = new ResizeObserver(() => this.layout());
      this.ro.observe(page);
      layers.add(this);
    }
    destroy() {
      this.page.removeEventListener('pointerdown', this.h.down);
      this.page.removeEventListener('pointermove', this.h.move);
      this.page.removeEventListener('pointerup', this.h.up);
      this.page.removeEventListener('pointercancel', this.h.cancel);
      this.page.removeEventListener('touchstart', this.h.ts);
      this.page.removeEventListener('touchmove', this.h.tm);
      this.ro.disconnect();
      this.cv.remove();
      this.lv.remove();
      this.ec.remove();
      layers.delete(this);
    }

    // 書く場所の位置を測りなおして、全部描きなおす
    layout() {
      if (this.a) { this.stale = true; return; } // 書いている途中は動かさない(書き終わってから)
      this.stale = false;
      // 長さはページの中の長さ(拡大する前)で持つ。z = 画面の上での倍率(手帳の中で拡大しているとき 1 より大きい)
      const r = this.page.getBoundingClientRect();
      this.r = r;
      const W = Math.max(1, Math.ceil(this.page.offsetWidth)), H = Math.max(1, Math.ceil(this.page.offsetHeight));
      const z = this.z = r.width / this.page.offsetWidth || 1;
      const k = pixelRatio(W, H, z), cw = Math.round(W * k), ch = Math.round(H * k);
      if (this.cv.width !== cw || this.cv.height !== ch) {
        for (const v of [this.cv, this.lv]) { v.width = cw; v.height = ch; v.style.width = W + 'px'; v.style.height = H + 'px'; }
      }
      this.dpr = cw / W;
      this.regions = [...this.page.querySelectorAll('[data-ink]')].map(el => {
        const b = el.getBoundingClientRect();
        const w0 = +el.dataset.w0 || W0;
        return { key: el.dataset.ink, x: (b.left - r.left) / z, y: (b.top - r.top) / z, w: b.width / z, h: b.height / z, s: b.width / z / w0, free: el.dataset.free, wide: el.classList.contains('pgink') };
      });
      this.xregions = this.cross();
      this.draw();
      if (T.lasso) T.lasso.refresh();
    }
    // 見開き: となりのページの書く場所(このページから見た位置)。ページをまたいだ線を、こちらにも描く
    isPage() { return !this.opt.pen && !this.opt.temp && this.page.classList.contains('pg'); }
    partners() {
      const app = document.getElementById('app');
      if (!this.isPage() || !app || !app.classList.contains('spread')) return [];
      return [...layers].filter(l => l !== this && l.isPage() && l.page.getBoundingClientRect().width > 0);
    }
    cross() {
      const out = [], r = this.r, z = this.z;
      for (const l of this.partners()) {
        for (const el of l.page.querySelectorAll('[data-ink]')) {
          const b = el.getBoundingClientRect(), w0 = +el.dataset.w0 || W0;
          out.push({ key: el.dataset.ink, x: (b.left - r.left) / z, y: (b.top - r.top) / z, w: b.width / z, h: b.height / z, s: b.width / z / w0 });
        }
      }
      return out;
    }
    // 書いている線が、となりのページのどの位置にあたるか
    mirrors(key) {
      const out = [];
      for (const l of this.partners()) for (const g of (l.xregions || [])) if (g.key === key) out.push([l, g]);
      return out;
    }
    draw() {
      const c = this.ctx;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, this.cv.width, this.cv.height);
      c.lineCap = 'round'; c.lineJoin = 'round';
      for (const g of this.regions.concat(this.xregions || [])) {
        const arr = T.store.peek('ink:' + g.key);
        if (!arr || !arr.length || !g.s) continue;
        c.setTransform(this.dpr * g.s, 0, 0, this.dpr * g.s, this.dpr * g.x, this.dpr * g.y);
        drawAll(c, arr, g.s);
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    near(x, y) {
      let best = null, bd = Infinity;
      for (const g of this.regions) {
        const dx = Math.max(g.x - x, 0, x - g.x - g.w), dy = Math.max(g.y - y, 0, y - g.y - g.h), d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = g; }
      }
      return best;
    }
    hit(x, y) {
      for (const g of this.regions) if (x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h) return g;
      return null;
    }
    loc(x, y, g) { return [Math.round((x - g.x) / g.s * 10) / 10, Math.round((y - g.y) / g.s * 10) / 10]; }

    down(e) {
      if (e.button > 0) return;
      // なげなわ: 指でもペンでも囲む(ボタン・道具の窓の上は除く)
      if (T.state.tool === 'lasso' && this.isPage() && T.lasso && !this.a) {
        if (e.target.closest(CONTROLS) || e.target.closest('[data-nodraw]')) return;
        T.lasso.down(e);
        return;
      }
      const pen = e.pointerType === 'pen';
      if (this.a) {
        // 前のペンの「書き終わり」が届かなかったときは、そこで書き終えて次の線を始める(手のひら・2本目の指は無視)
        if (!pen || !this.a.pen || e.pointerId === this.a.id) return;
        this.finish();
      }
      if (pen) T.app.penTick(true);
      else if (e.pointerType === 'touch' && T.app.penActive()) { e.preventDefault(); return; } // ペンで書いている間の手のひらは無視
      this.r = this.page.getBoundingClientRect();
      this.z = this.r.width / this.page.offsetWidth || 1;
      const x = (e.clientX - this.r.left) / this.z, y = (e.clientY - this.r.top) / this.z;
      let g = this.hit(x, y), wide = g && g.wide;
      if (!g && pen) { g = this.near(x, y); wide = true; } // 枠の外: ペンなら一番近い枠に書く(ページのどこからでも書ける)
      if (!g || e.target.closest(CONTROLS) || e.target.closest('[data-nodraw]')) return; // ボタン・ペンの窓の上では書かない
      if (wide && e.target.closest('[data-act]')) return; // 枠の外では、押せる字(日付・やること)はそのまま押せる
      let draw = false;
      if (pen) draw = true;
      else if (g.free === 'always') draw = true;
      else if (g.free !== undefined) draw = e.pointerType === 'mouse' || (T.app.fingerDraws() && !T.app.inEdge(e.clientX));
      if (!draw) return;
      e.preventDefault();
      e.stopPropagation();
      try { this.page.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
      const tool = this.opt.pen ? 'pen' : T.state.tool;
      if (tool === 'eraser' && !this.opt.noErase) {
        this.a = { erase: true, id: e.pointerId, pen, removed: [], lx: x, ly: y, line: (T.data.settings || {}).eraseMode === 'line' };
        this.circle(x, y);
        this.eraseAt(x, y);
      } else if (this.opt.pen) { // やることの手書き: いつも黒のペン
        this.a = { id: e.pointerId, pen, g, st: { c: COLORS.black, w: SIZES.pen.m, p: this.loc(x, y, g) } };
        this.piece();
      } else {
        const c = conf(), type = c.type, st = { c: c.color, w: size('pen'), p: this.loc(x, y, g) };
        if (TAG[type]) { st.t = TAG[type]; st.o = (c.op[type] || OPACITY[type]) / 100; }
        this.a = { id: e.pointerId, pen, g, st, type, base: { w: st.w, o: st.o }, tilt: [], prs: [] };
        this.feel(e);
        if (st.t) this.live(); else this.piece();
      }
    }
    move(e) {
      const a = this.a;
      if (!a || e.pointerId !== a.id) return;
      e.preventDefault();
      if (e.pointerType === 'pen') T.app.penTick();
      const list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      for (const ev of (list && list.length ? list : [e])) {
        const x = (ev.clientX - this.r.left) / this.z, y = (ev.clientY - this.r.top) / this.z;
        if (a.erase) { // 前の位置から今の位置まで、4px ごとに消す(速く動かしても取りこぼさない)
          const n = Math.max(1, Math.ceil(Math.hypot(x - a.lx, y - a.ly) / 4));
          for (let i = 1; i <= n; i++) this.eraseAt(a.lx + (x - a.lx) * i / n, a.ly + (y - a.ly) * i / n);
          a.lx = x; a.ly = y;
          this.circle(x, y);
          continue;
        }
        const p = this.loc(x, y, a.g), q = a.st.p, n = q.length;
        if (Math.abs(p[0] - q[n - 2]) + Math.abs(p[1] - q[n - 1]) < 0.8) continue;
        q.push(p[0], p[1]);
        this.feel(ev);
        if (a.st.t) this.live(); else this.piece();
      }
    }
    // 書いている線の、いちばん新しい部分だけを描く
    piece() {
      this.pieceOn(this.ctx, this.dpr, this.a.g);
      for (const [l, g] of this.mirrors(this.a.g.key)) this.pieceOn(l.ctx, l.dpr, g);
    }
    pieceOn(c, dpr, g) {
      const a = this.a, q = a.st.p, n = q.length / 2;
      c.setTransform(dpr * g.s, 0, 0, dpr * g.s, dpr * g.x, dpr * g.y);
      c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = c.fillStyle = a.st.c;
      c.lineWidth = a.st.w;
      c.beginPath();
      if (n === 1) { c.arc(q[0], q[1], a.st.w * 0.6, 0, Math.PI * 2); c.fill(); }
      else if (n === 2) { c.moveTo(q[0], q[1]); c.lineTo((q[0] + q[2]) / 2, (q[1] + q[3]) / 2); c.stroke(); }
      else {
        const i = (n - 2) * 2;
        c.moveTo((q[i - 2] + q[i]) / 2, (q[i - 1] + q[i + 1]) / 2);
        c.quadraticCurveTo(q[i], q[i + 1], (q[i] + q[i + 2]) / 2, (q[i + 1] + q[i + 3]) / 2);
        c.stroke();
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // 色鉛筆: ペンを寝かせると太く薄く。筆圧のわかるペンなら、強く押すと濃く(線1本ごとの平均)
    feel(e) {
      const a = this.a;
      if (a.type !== 'pencil' || e.pointerType !== 'pen') return;
      if (typeof e.altitudeAngle === 'number') a.tilt.push(1 - Math.max(0, Math.min(1, e.altitudeAngle / (Math.PI / 2))));
      if (e.pressure > 0 && e.pressure < 1 && e.pressure !== 0.5) a.prs.push(e.pressure);
      const avg = l => l.reduce((x, y) => x + y, 0) / l.length;
      const tl = a.tilt.length ? avg(a.tilt) : 0, pr = a.prs.length ? avg(a.prs) : 0.5;
      a.st.w = Math.round(a.base.w * (1 + 1.6 * tl) * 100) / 100;
      a.st.o = Math.round(Math.max(0.1, Math.min(1, a.base.o * (1 - 0.4 * tl) * (0.6 + 0.8 * pr))) * 100) / 100;
    }
    // 書いている途中のマーカー・色鉛筆を、線全体で描きなおす
    live() {
      const a = this.a;
      for (const [l, g] of [[this, a.g], ...this.mirrors(a.g.key)]) {
        const c = l.lctx;
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, l.lv.width, l.lv.height);
        c.setTransform(l.dpr * g.s, 0, 0, l.dpr * g.s, l.dpr * g.x, l.dpr * g.y);
        strokeOn(c, a.st, g.s);
        c.setTransform(1, 0, 0, 1, 0, 0);
      }
    }
    clearLive() {
      for (const l of [this, ...this.partners()]) {
        if (l !== this && l.a) continue;
        l.lctx.setTransform(1, 0, 0, 1, 0, 0); l.lctx.clearRect(0, 0, l.lv.width, l.lv.height);
      }
    }
    redraw() { // このページと、見開きのとなりのページ
      if (this.stale) this.layout(); else this.draw();
      for (const l of this.partners()) if (!l.a) l.draw();
    }
    // 消える範囲の丸を出す(x, y はページの中の位置)
    circle(x, y) {
      const d = size('eraser') * 2 / this.z; // 画面の上で同じ大きさ
      Object.assign(this.ec.style, { width: d + 'px', height: d + 'px', left: (x - d / 2) + 'px', top: (y - d / 2) + 'px' });
      this.ec.hidden = false;
    }
    up(e) {
      const a = this.a;
      if (!a || e.pointerId !== a.id) return;
      if (e.pointerType === 'pen') T.app.penTick();
      this.finish();
    }
    // 2本指の拡大が始まった: 指で書きかけた線は捨てる
    dropFinger() {
      const a = this.a;
      if (!a || a.pen || a.erase) return;
      this.a = null;
      this.clearLive();
      this.redraw();
    }
    // 途中で取り消された: 指の線は捨てる(2本指で拡大しはじめたときなど)。ペンと消しゴムはそこまでを残す
    cancel(e) {
      const a = this.a;
      if (!a || e.pointerId !== a.id) return;
      if (a.pen || a.erase) { this.finish(); return; }
      this.a = null;
      this.clearLive();
      this.redraw();
    }
    finish() {
      const a = this.a;
      this.a = null;
      this.ec.hidden = true;
      this.clearLive();
      T.app.suppressClick();
      if (a.erase) {
        if (a.removed.length && !this.opt.noUndo) pushUndo({ t: 'erase', list: a.removed });
      } else {
        const k = 'ink:' + a.g.key;
        const arr = T.store.peek(k) || [];
        arr.push(a.st);
        if (this.opt.temp) T.store.temp(k, arr); else T.store.set(k, arr);
        if (!this.opt.noUndo) pushUndo({ t: 'add', k, st: a.st });
        if (this.opt.onStroke) this.opt.onStroke();
      }
      this.redraw();
    }
    // 消しゴム: 触れた所だけ消す(線は切れて残る)。「線ごと」のときは、さわった線を1本まるごと消す
    eraseAt(x, y) {
      let any = false;
      const R = size('eraser') / this.z, line = this.a.line;
      for (const g of this.regions.concat(this.xregions || [])) {
        const k = 'ink:' + g.key, arr = T.store.peek(k);
        if (!arr || !arr.length) continue;
        const lx = (x - g.x) / g.s, ly = (y - g.y) / g.s, r = R / g.s;
        let hit = false;
        for (let i = arr.length - 1; i >= 0; i--) {
          const old = arr[i];
          if (old.lk) continue; // ロックした線は消さない
          const news = line ? (near(old, lx, ly, r) ? [] : null) : cut(old, lx, ly, r);
          if (!news) continue;
          arr.splice(i, 1, ...news);
          this.a.removed.push({ k, old, i, news });
          hit = true;
        }
        if (hit) { T.store.set(k, arr); any = true; }
      }
      if (any) { this.draw(); for (const l of this.partners()) if (!l.a) l.draw(); }
    }
  }

  // めくる写しに手書きを描く。src: 場所を測るページ(画面に組んであるもの)、dst: 写し、x0〜x1: 写す範囲(ページの左から)
  // 画面のキャンバスは紙に掛け合わせる重ね方(multiply)で、動かすと重い。写しでは、紙の色を先に掛けた色で描き、
  // マーカーは字の下・ほかの線は字の上のキャンバスに分ける(見え方は同じ)
  function stamp(src, dst, x0 = 0, x1 = src.offsetWidth) {
    const r = src.getBoundingClientRect(), z = r.width / src.offsetWidth || 1, W = src.offsetWidth, H = src.offsetHeight;
    if (!r.width) return;
    const spread = T.state.mode === 'spread';
    const pages = spread ? [...src.parentNode.children].filter(e => e.classList.contains('pg') && e.offsetWidth) : [src]; // 見開き: となりからまたいできた線も
    const paper = (getComputedStyle(src).backgroundColor.match(/[\d.]+/g) || [255, 255, 255]).slice(0, 3).map(Number);
    const hex2 = v => Math.round(v).toString(16).padStart(2, '0');
    const tint = c => '#' + [1, 3, 5].map((i, j) => hex2(parseInt(c.slice(i, i + 2), 16) * paper[j] / 255)).join('');
    const under = [], over = [], box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const pg of pages) for (const el of pg.querySelectorAll('[data-ink]')) {
      const arr = T.store.peek('ink:' + el.dataset.ink);
      if (!arr || !arr.length) continue;
      const b = el.getBoundingClientRect(), s = b.width / z / (+el.dataset.w0 || W0), x = (b.left - r.left) / z, y = (b.top - r.top) / z;
      if (!s) continue;
      for (const st of arr) {
        const q = bbox(st), m = (st.w || 1) * s + 2;
        const bx = [x + q[0] * s - m, y + q[1] * s - m, x + q[2] * s + m, y + q[3] * s + m];
        if (bx[2] < x0 || bx[0] > x1 || bx[3] < 0 || bx[1] > H) continue;
        for (const i of [0, 1]) { box[i] = Math.min(box[i], bx[i]); box[i + 2] = Math.max(box[i + 2], bx[i + 2]); }
        (st.t === 'm' ? under : over).push({ x, y, s, c0: st.c, st: Object.assign({}, st, { c: tint(st.c) }) });
      }
    }
    if (!under.length && !over.length) return;
    const X = Math.max(Math.floor(x0), Math.floor(box[0]), 0), Y = Math.max(0, Math.floor(box[1]));
    const w = Math.min(Math.ceil(x1), Math.ceil(box[2]), Math.ceil(W)) - X, h = Math.min(H, Math.ceil(box[3])) - Y;
    if (w <= 0 || h <= 0) return;
    const k = pixelRatio(W, H);
    const sheet = (cls, f) => {
      const cv = document.createElement('canvas');
      cv.className = 'sk ' + cls;
      cv.width = Math.round(w * k); cv.height = Math.round(h * k);
      cv.style.cssText = `left:${X}px;top:${Y}px;width:${w}px;height:${h}px`;
      const c = cv.getContext('2d');
      f(c, list => { for (const g of list) { c.setTransform(k * g.s, 0, 0, k * g.s, k * (g.x - X), k * (g.y - Y)); strokeOn(c, g.st, g.s); } });
      dst.appendChild(cv);
    };
    if (under.length) sheet('un', (c, draw) => draw(under));
    // 写真の上に書いた線は、写真に掛け合わせて描く(写真ごとキャンバスに写す)
    const pics = [...src.querySelectorAll('.pic')].map(e => {
      const b = e.getBoundingClientRect(), g = e.parentNode.getBoundingClientRect(), q = v => (v - r.left) / z, p = v => (v - r.top) / z;
      return { im: T.pics.image(e), at: [q(b.left), p(b.top), b.width / z, b.height / z], cut: [q(Math.max(b.left, g.left)), p(Math.max(b.top, g.top)), (Math.min(b.right, g.right) - Math.max(b.left, g.left)) / z, (Math.min(b.bottom, g.bottom) - Math.max(b.top, g.top)) / z] };
    }).filter(p => p.im && p.cut[2] > 0 && p.cut[3] > 0 && p.cut[0] < X + w && p.cut[0] + p.cut[2] > X && p.cut[1] < Y + h && p.cut[1] + p.cut[3] > Y);
    if (over.length || pics.length) sheet('ov', (c, draw) => {
      draw(over);
      for (const p of pics) {
        c.save();
        c.setTransform(k, 0, 0, k, -k * X, -k * Y);
        c.beginPath();
        c.rect(...p.cut);
        c.clip();
        c.drawImage(p.im, ...p.at);
        c.globalCompositeOperation = 'multiply';
        const raw = l => l.map(g => Object.assign({}, g, { st: Object.assign({}, g.st, { c: g.c0 }) }));
        draw(raw(under));
        draw(raw(over));
        c.restore();
      }
    });
  }

  function pushUndo(op) { undoList.push(op); if (undoList.length > 300) undoList.shift(); }
  function undo() {
    const op = undoList.pop();
    if (!op) { T.toast('元に戻せる操作はありません'); return; }
    if (op.t === 'fn') { op.fn(); return; } // 写真を貼る・動かす・外すなど(戻し方を自分で持つ操作)
    if (op.t === 'add') {
      const arr = T.store.peek(op.k) || [];
      const i = arr.lastIndexOf(op.st);
      if (i >= 0) { arr.splice(i, 1); T.store.set(op.k, arr); }
    } else { // 消したのを戻す: 切れた線を外して、元の線をもとの場所へ(あとに消した順に戻す)
      for (let j = op.list.length - 1; j >= 0; j--) {
        const r = op.list[j], arr = T.store.peek(r.k) || [];
        let at = -1;
        for (const n of r.news) { const i = arr.indexOf(n); if (i >= 0) { arr.splice(i, 1); if (at < 0 || i < at) at = i; } }
        arr.splice(at >= 0 ? at : Math.min(r.i, arr.length), 0, r.old);
        T.store.set(r.k, arr);
      }
    }
    layers.forEach(l => l.draw());
  }
  const clearUndo = () => { undoList = []; };
  const relayoutAll = () => layers.forEach(l => l.layout());
  const redrawAll = () => layers.forEach(l => { if (!l.a) l.draw(); });
  // 見えているページ(閉じた画面で画面の外にある隣のページは除く)
  const pageLayers = () => [...layers].filter(l => { if (!l.isPage()) return false; const r = l.page.getBoundingClientRect(); return r.width > 0 && r.right > 1 && r.left < innerWidth - 1; });
  const dropFinger = () => layers.forEach(l => l.dropFinger());

  // 手書きのやること(線の集まり)を、一覧に入る小さな絵(SVG)にする
  function svg(ink, h) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const st of ink.p) { const b = bbox(st); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
    if (!isFinite(x0)) return '';
    const pad = 3, minH = 26;
    let vh = y1 - y0 + pad * 2;
    if (vh < minH) { y0 -= (minH - vh) / 2; vh = minH; }
    const vx = x0 - pad, vy = y0 - pad, vw = x1 - x0 + pad * 2;
    const f = v => Math.round(v * 10) / 10;
    const d = p => {
      if (p.length <= 2) return `M${f(p[0])} ${f(p[1])}h0.1`;
      let s = `M${f(p[0])} ${f(p[1])}L${f((p[0] + p[2]) / 2)} ${f((p[1] + p[3]) / 2)}`;
      for (let i = 2; i < p.length - 2; i += 2) s += `Q${f(p[i])} ${f(p[i + 1])} ${f((p[i] + p[i + 2]) / 2)} ${f((p[i + 1] + p[i + 3]) / 2)}`;
      return s + `L${f(p[p.length - 2])} ${f(p[p.length - 1])}`;
    };
    const w = Math.round(h * vw / vh);
    return `<svg class="inkt" viewBox="${f(vx)} ${f(vy)} ${f(vw)} ${f(vh)}" width="${w}" height="${h}" role="img" aria-label="手書き">${ink.p.map(st => `<path d="${d(st.p)}" stroke="${st.c}"${st.o !== undefined ? ` stroke-opacity="${st.o}"` : ''}/>`).join('')}</svg>`;
  }

  return { Layer, undo, pushUndo, clearUndo, relayoutAll, redrawAll, pageLayers, dropFinger, stamp, svg, conf, COLORS, SIZES, PALETTE, TYPES, OPACITY, _cut: cut };
})();
