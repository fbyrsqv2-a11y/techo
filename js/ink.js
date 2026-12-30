/* 手書き
   ・ページの中の data-ink="キー" の部分(週の1日の行・月の1週・日の時間割・メモ欄)が書く場所
   ・線はその場所の左上からの座標で、幅 408(data-w0 で変更可。data-dy は縦のずらし)を基準にした大きさで保存する。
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
  // 太さ: ペンの種類ごとの線の太さ(基準幅 408 のとき)、消しゴムは当たりの半径(画面の長さ)。xs 極細(ペンだけ) / s 細・小 / m 中 / l 太・大
  const SIZES = { pen: { xs: 0.6, s: 1, m: 1.7, l: 3.2 }, marker: { xs: 3.5, s: 6, m: 10, l: 16 }, pencil: { xs: 0.9, s: 1.6, m: 2.8, l: 5 }, eraser: { s: 5, m: 9, l: 16 } };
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
  let undoList = [], redoList = [];

  // 画面の細かさ × 指で拡大した倍率。拡大しても線がぼやけないように描く
  // z: 手帳の中の拡大の倍率
  function pixelRatio(W, H, z = 1) {
    const zoom = ((window.visualViewport && visualViewport.scale) || 1) * z;
    const want = (window.devicePixelRatio || 1) * Math.max(1, zoom);
    return Math.max(1, Math.min(want, Math.sqrt(MAX_PX / Math.max(1, W * H)), 8));
  }
  const stylus = e => [...e.changedTouches].some(t => t.touchType === 'stylus');

  // 曲線の引っぱる点。点そのものを使うと曲がる所で線が内側へ削れ、ペンの通った所から離れる(点がまばらだと 1px 以上)。外へ少しずらすと、線がほぼ点の上を通る
  function pull(p, i) {
    if (i < 2 || i > p.length - 4) return [p[i], p[i + 1]];
    const ax = p[i] - p[i - 2], ay = p[i + 1] - p[i - 1], bx = p[i + 2] - p[i], by = p[i + 3] - p[i + 1], dx = (ax - bx) / 8, dy = (ay - by) / 8;
    const d = Math.hypot(dx, dy), m = Math.min(Math.hypot(ax, ay), Math.hypot(bx, by)) / 2, f = d > m ? m / d : 1;
    return [p[i] + dx * f, p[i + 1] + dy * f];
  }
  // 線の通り道(点と点の真ん中あたりをつなぐ2次曲線でなめらかに)。from: 何番目の点から(その手前の真ん中から始める)。open: 最後の2点までは引かず、その手前の真ん中で止める
  function path(c, p, from = 0, open = false) {
    const n = p.length, k = from * 2, s = Math.max(2, k);
    let a = pull(p, s - 2), b = pull(p, s);
    c.beginPath();
    if (k) c.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    else { c.moveTo(p[0], p[1]); c.lineTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
    for (let i = s; i < n - (open ? 4 : 2); i += 2) { a = b; b = pull(p, i + 2); c.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
    if (!open) c.lineTo(p[n - 2], p[n - 1]);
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
    const ink = () => {
      if (n <= 2) {
        c.beginPath();
        if (t === 'm') c.rect(p[0] - st.w / 4, p[1] - st.w / 2, st.w / 2, st.w); else c.arc(p[0], p[1], st.w * 0.6, 0, Math.PI * 2);
        c.fill();
      } else { path(c, p); c.stroke(); }
    };
    // 極細の色鉛筆: ざらつきのすき間で線がとぎれるので、うすい芯を下に引く(細 = 1.6 から上は芯なし)
    const core = t === 'c' ? Math.min(0.5, Math.max(0, (1.6 - st.w) / 1.4)) : 0;
    if (core) {
      const al = c.globalAlpha, pat = c.strokeStyle;
      c.globalAlpha = al * core; c.strokeStyle = c.fillStyle = st.c;
      ink();
      c.globalAlpha = al; c.strokeStyle = c.fillStyle = pat;
    }
    ink();
    c.restore();
  }
  // 1つの場所の線を描く。マーカーは字や線の下に入れる(先に描く)
  function drawAll(c, arr, s) {
    for (const st of arr) if (st.t === 'm') strokeOn(c, st, s);
    for (const st of arr) if (st.t !== 'm') strokeOn(c, st, s);
  }

  // 線を囲む四角 [左, 上, 右, 下]。覚えておいて使いまわす。なげなわは線の座標をその場で書きかえるので、
  // 点の数と両端が覚えたときと同じかを確かめる(古い四角のままだと、消しゴムが当たらず、めくる写しにも出ない)
  const bbCache = new WeakMap();
  function bbox(st) {
    const p = st.p, n = p.length;
    let b = bbCache.get(st);
    if (!b || b[4] !== n || b[5] !== p[0] || b[6] !== p[1] || b[7] !== p[n - 2] || b[8] !== p[n - 1]) {
      b = [Infinity, Infinity, -Infinity, -Infinity, n, p[0], p[1], p[n - 2], p[n - 1]];
      for (let i = 0; i < n; i += 2) {
        b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]);
        b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]);
      }
      bbCache.set(st, b);
    }
    return b;
  }
  // 描いた線が届く四角。曲線は点の少し外へふくらむので(pull)、点を囲む四角より大きい。描きなおす・切り抜く範囲にはこちらを使う
  const rcCache = new WeakMap();
  function reach(st) {
    const b = bbox(st), p = st.p, was = rcCache.get(st);
    if (was && was.b === b) return was.r;
    const r = b.slice(0, 4);
    for (let i = 2; i < p.length - 2; i += 2) { const q = pull(p, i); r[0] = Math.min(r[0], q[0]); r[1] = Math.min(r[1], q[1]); r[2] = Math.max(r[2], q[0]); r[3] = Math.max(r[3], q[1]); }
    rcCache.set(st, { b, r });
    return r;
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
  // 切り口は点と点の間でも計算で出すので、消える長さが丸とぴったり合う。残った所の点は元のまま(形が変わらない)
  function cut(st, x, y, r) {
    if (!near(st, x, y, r)) return null;
    const hw = (st.w || 0) / 2, R = r + hw, p = st.p, out = [], r2 = v => Math.round(v * 100) / 100;
    let run = [], hit = false, seg = false;
    const flush = () => {
      let len = 0;
      for (let i = 2; i < run.length; i += 2) len += Math.hypot(run[i] - run[i - 2], run[i + 1] - run[i - 1]);
      if (len >= 1) out.push(Object.assign({}, st, { p: run })); // 点のような切れはしは残さない
      run = [];
    };
    for (let i = 0; i < p.length - 2; i += 2) {
      const ax = p[i], ay = p[i + 1], bx = p[i + 2], by = p[i + 3], L = Math.hypot(bx - ax, by - ay);
      if (!L) continue;
      seg = true;
      const ux = (bx - ax) / L, uy = (by - ay) / L, s = (x - ax) * ux + (y - ay) * uy, h = Math.abs((x - ax) * uy - (y - ay) * ux);
      // 丸に触れている長さの半分。端が丸い線は、残った端の丸みが丸の外に収まるまで。マーカーは端が平らなので、帯が丸に触れている所まで
      const e = Math.max(0, h - hw), half = st.t === 'm' ? Math.sqrt(Math.max(0, r * r - e * e)) : Math.sqrt(Math.max(0, R * R - h * h));
      const lo = Math.max(0, s - half), hi = Math.min(L, s + half);
      if (hi - lo < 0.02) { if (!run.length) run.push(ax, ay); run.push(bx, by); continue; }
      hit = true;
      if (lo > 0) { if (!run.length) run.push(ax, ay); run.push(r2(ax + ux * lo), r2(ay + uy * lo)); }
      flush();
      if (hi < L) run.push(r2(ax + ux * hi), r2(ay + uy * hi), bx, by);
    }
    if (!seg) return Math.hypot(p[0] - x, p[1] - y) <= R ? [] : null; // 点
    if (!hit) return null;
    flush();
    return out;
  }

  /* 少し先の位置の見込み(画面に出るまでの遅れを補う)。tr: 最近の点 [[時刻, x, y]...]。返すのは [[x, y]...]
     最近 SPAN ms の点に2次の曲線をあてはめて、いまの速さ・向き・曲がり方・加速を出し、そのまま続ける。
     長さは、少し前の点から同じやり方で「いま」を当ててみて、当たっている所まで伸ばす(まっすぐ・なめらかな所は長く、折れる所は短く)。
     どこまで伸ばすかは設定の「線の先読み」(penLead)。長いほど遅れは縮むが、離したときに引っこむ・横にぶれるのが目立つ。短い(はじめの値)は、字を書くくらいの動きでは 4px まで、長い線では伸ばす(v0.9.29)
     前は 12ms で決め打ち。ブラウザの見込み(getPredictedEvents)は長さが選べず、手元で良し悪しを確かめられないので使わない */
  const SPAN = 22, LEAST = 10, LOOK = [14, 18, 22, 25, 28], FAR = { off: 0, short: 4, long: 60 };
  function motion(tr, end) {
    const z = tr[end];
    let n = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, x0 = 0, x1 = 0, x2 = 0, y0 = 0, y1 = 0, y2 = 0;
    for (let i = end; i >= 0 && z[0] - tr[i][0] <= SPAN; i--) {
      const t = tr[i][0] - z[0], x = tr[i][1] - z[1], y = tr[i][2] - z[2], u = t * t;
      n++; s1 += t; s2 += u; s3 += u * t; s4 += u * u; x0 += x; x1 += x * t; x2 += x * u; y0 += y; y1 += y * t; y2 += y * u;
    }
    const still = (vx, vy) => ({ vx, vy, ax: 0, ay: 0 });
    if (n < 3) { // 点が少ない(書きはじめ・まばらな知らせ)
      const q = tr[end - 1], t = q ? z[0] - q[0] : 0;
      return t > 2 && t < 40 ? still((z[1] - q[1]) / t, (z[2] - q[2]) / t) : null;
    }
    const D = n * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s2 * s3) + s2 * (s1 * s3 - s2 * s2);
    if (n < 4 || Math.abs(D) < 1e-6) { const d = n * s2 - s1 * s1; return d < 1e-6 ? null : still((n * x1 - s1 * x0) / d, (n * y1 - s1 * y0) / d); }
    const fit = (a, b, c) => [(n * (b * s4 - s3 * c) - a * (s1 * s4 - s2 * s3) + s2 * (s1 * c - s2 * b)) / D, 2 * (n * (s2 * c - s3 * b) - s1 * (s1 * c - s2 * b) + a * (s1 * s3 - s2 * s2)) / D];
    const [vx, ax] = fit(x0, x1, x2), [vy, ay] = fit(y0, y1, y2);
    return { vx, vy, ax, ay };
  }
  // end 番目の点から h ms 先までの道すじ
  function onward(tr, end, h) {
    const m = motion(tr, end);
    if (!m) return [];
    let k = end, v = Math.hypot(m.vx, m.vy);
    while (k > 0 && tr[end][0] - tr[k][0] < 8) k--;
    const top = 1.1 * Math.hypot(tr[end][1] - tr[k][1], tr[end][2] - tr[k][2]) / Math.max(1, tr[end][0] - tr[k][0]); // 折れた直後に、実際より速く見積もらない
    if (v > top) { m.vx *= top / v; m.vy *= top / v; v = top; }
    if (v < 0.05) return []; // ほとんど止まっている
    const turn = Math.max(-0.09, Math.min(0.09, (m.vx * m.ay - m.vy * m.ax) / (v * v))), push = Math.max(-v / 14, Math.min(v / 40, (m.vx * m.ax + m.vy * m.ay) / v));
    const n = Math.max(1, Math.round(h / 4)), d = h / n, out = [];
    let x = tr[end][1], y = tr[end][2], an = Math.atan2(m.vy, m.vx), sp = v;
    for (let i = 0; i < n; i++) {
      const f = Math.exp(-(i + 0.5) * d / 14); // 曲がり方と加速は、先へ行くほど弱める
      an += turn * d * f; sp = Math.max(0, sp + push * d * f);
      x += Math.cos(an) * sp * d; y += Math.sin(an) * sp * d;
      out.push([x, y]);
    }
    return out;
  }
  const lead = () => { const v = (T.data.settings || {}).penLead; return v in FAR ? v : 'short'; };
  function ahead(tr, how = lead()) {
    const e = tr.length - 1, z = tr[e];
    if (e < 1 || !FAR[how]) return [];
    let h = LEAST;
    for (const want of LOOK) {
      let i = e;
      while (i > 0 && z[0] - tr[i][0] < want) i--;
      const gap = z[0] - tr[i][0];
      if (gap < want - 3 || gap > want + 20 || i < 2) break;
      const q = onward(tr, i, gap).pop();
      if (!q || Math.hypot(q[0] - z[1], q[1] - z[2]) > 0.7 + 0.06 * Math.hypot(z[1] - tr[i][1], z[2] - tr[i][2])) break;
      h = want;
    }
    let s = e, len = 0;
    while (s > 0 && z[0] - tr[s - 1][0] <= 160) s--;
    const far = FAR[how] + Math.max(0, Math.min(40, (Math.hypot(z[1] - tr[s][1], z[2] - tr[s][2]) - 40) * 0.8)) * (how === 'short'), out = []; // 最近 160ms に進んだ長さで、長い線かどうかを見る(長い のときは、前の版と同じ 60px まで)
    let x = z[1], y = z[2];
    for (const q of onward(tr, e, h)) {
      const d = Math.hypot(q[0] - x, q[1] - y);
      if (len + d > far) { const f = (far - len) / d; out.push([x + (q[0] - x) * f, y + (q[1] - y) * f]); break; }
      len += d; [x, y] = q; out.push(q);
    }
    return out;
  }

  const PANE = [300, 220]; // 書いている線を入れる窓の大きさ(画面の px)
  /* ---------- 書く場所 ----------
     どちらの画面でも、手書きは同じ行・同じドットに出す(v0.9.24)
     ・週・日・ToDo・年・メモ: 倍率をドットの縦の間隔(--g)から決める。前は枠の幅から決めていたので、幅の違う分だけ下へ行くほどずれた(最大 30px)
     ・ToDo・年のページ全体の枠: 見出しの線と中身の左はしを基準にする(data-dx・data-dy)
     ・月は1日のマスの縦横の比が両方の画面で違うので、マスの左上を基準にする
         mc:<日> 開いた画面で書いたもの。閉じた画面では、マスに入るだけ縮める(縮めるのは横の比まで。長く続けて書いた字や日をまたぐ線は、列に合わせた幅になる)
         mk:<日> 閉じた画面で書いたものと、日付を囲む印。どちらの画面でも同じ大きさ
         mz:<週> 閉じた画面で日をまたいで引いた線。列に合わせて幅が変わる
         mr:<週> 1週目の上(見出しのまわり)に書いたものと、写真
     ・年は月のマスごと(yc:<年-月>)。マスの外は yl:<年> */
  const UNIT = 0.9004, GO = 13.543, GC = 13.429, OROW = 790.1, CROW = 425, PGS = 1.0368; // 開いた画面の倍率とドットの間隔・閉じた画面の間隔・月の行の幅・ページ全体の枠の倍率(開いた画面で、これまでの字の見え方が変わらない値)
  const single = () => T.state.mode === 'single';
  const unitOf = page => UNIT * (parseFloat(page.style.getPropertyValue('--g')) || GO) / GO;
  const forPics = keys => keys.filter(k => !/^(mc|mk|mz|yc):/.test(k));
  function places(page, r, z) {
    const out = [], rows = new Map(), here = single() ? 'mk' : 'mc';
    for (const el of page.querySelectorAll('[data-ink]')) {
      const b = el.getBoundingClientRect(), g = { key: el.dataset.ink, x: (b.left - r.left) / z + (+el.dataset.dx || 0), y: (b.top - r.top) / z + (+el.dataset.dy || 0), w: b.width / z, h: b.height / z, s: b.width / z / (+el.dataset.w0 || W0), free: el.dataset.free, wide: el.classList.contains('pgink') };
      out.push(g);
      if (el.classList.contains('mr')) rows.set(el, { x: g.x, y: (b.top - r.top) / z, w: g.w / 7, h: g.h, row: g.key });
    }
    const cells = page.querySelectorAll('[data-cell]'), u = cells.length ? unitOf(page) : 1;
    for (const [el, q] of rows) out.push({ key: 'mz:' + q.row.slice(3), x: q.x, y: q.y + (+el.dataset.dz || 0), w: q.w * 7, h: q.h, s: q.w * 7 / W0, cell: 'mz', row: q.row });
    for (const el of cells) {
      const id = el.dataset.cell, q = rows.get(el.parentNode);
      if (q) {
        const o = Object.assign({}, q, { x: q.x + q.w * [...el.parentNode.querySelectorAll(':scope > [data-cell]')].indexOf(el) });
        for (const k of ['mc', 'mk']) out.push(Object.assign({}, o, { key: k + ':' + id, y: o.y + (k === 'mc' ? +el.dataset.dy || 0 : 0), s: u * (k === 'mc' ? +el.dataset.q || 1 : 1), cell: k, at: k === here }));
      } else {
        const b = el.getBoundingClientRect();
        out.push({ key: 'yc:' + id, x: (b.left - r.left) / z, y: (b.top - r.top) / z, w: b.width / z, h: b.height / z, s: u, cell: 'yc', at: true, wide: true });
      }
    }
    return out;
  }
  // 日付の数字を囲む印か(b: マスの左上からの px)
  const ring = b => b[0] < 9 && b[2] > 13 && b[1] < 12 && b[3] > 18 && b[2] - b[0] <= 44 && b[3] - b[1] <= 40;
  // 近くにあるものどうしをまとめる(字の線がばらばらのマスに分かれないように)。番号の組を返す
  function bunch(bs, gap) {
    const left = new Set(bs.keys()), out = [];
    while (left.size) {
      const g = [left.values().next().value];
      left.delete(g[0]);
      for (let i = 0; i < g.length; i++) for (const j of [...left]) { const a = bs[g[i]], b = bs[j]; if (a[0] - gap < b[2] && a[2] + gap > b[0] && a[1] - gap < b[3] && a[3] + gap > b[1]) { left.delete(j); g.push(j); } }
      out.push(g);
    }
    return out;
  }
  const union = bs => bs.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  // 動かした・貼りつけた線の置き場所。bs: 線の四角、cells: 書けるマス { key, row, x0, y0, x1, y1 }(同じ座標)、z: 画面の倍率。マスでないものは null
  function homes(bs, cells, z) {
    const out = bs.map(() => null);
    if (!cells.length) return out;
    const top = Math.min(...cells.map(c => c.y0)), far = (c, x, y) => Math.hypot(Math.max(c.x0 - x, 0, x - c.x1), Math.max(c.y0 - y, 0, y - c.y1));
    for (const g of bunch(bs, 10 * z)) {
      const b = union(g.map(i => bs[i])), w = cells[0].x1 - cells[0].x0, x = b[2] - b[0] <= w * 1.1 ? (b[0] + b[2]) / 2 : b[0] + w * 0.15, y = (b[1] + b[3]) / 2;
      let c = null, d = (cells[0].row ? 26 : 14) * z;
      if (y >= top - (cells[0].row ? 0 : 14 * z)) for (const q of cells) { const e = far(q, x, y); if (e < d) { d = e; c = q; } }
      if (c) for (const i of g) {
        const a = bs[i], on = c.row && cells.find(q => ring([(a[0] - q.x0) / z, (a[1] - q.y0) / z, (a[2] - q.x0) / z, (a[3] - q.y0) / z]));
        out[i] = on ? 'mk:' + on.key.slice(3) : c.key.startsWith('mk:') && a[2] - a[0] > w * 1.25 ? 'mz:' + c.row.slice(3) : c.key;
      }
    }
    return out;
  }
  // 書く場所の枠(幅 w・高さ h)より右や下へ出た線・写真に、どちらの画面で書いたかの印を付ける(e: 1 開いた画面・2 閉じた画面)。
  // fit は、紙から出た字があると場所ごと縮める(前の版の大きい紙に書いた字を見せるため)。いま書いた字でそれをすると、次に描きなおしたときに全部の字が動く
  function rim(q, w, h, key) {
    const b = q.p ? bbox(q) : [q.x, q.y, q.x + q.w, q.y + q.h];
    if (!/^(wr|mr|dg):/.test(key) && (b[2] > w || b[3] > h)) q.e = single() ? 2 : 1; else delete q.e;
  }
  // 線を、場所 g から場所 h へ付けかえる(見える位置と太さは同じ)
  function carry(st, g, h) {
    const f = g.s / h.s, r2 = v => Math.round(v * 100) / 100;
    st.p = st.p.map((v, i) => r2((v * g.s + (i % 2 ? g.y - h.y : g.x - h.x)) / h.s));
    st.w = r2((st.w || 1) * f);
    return st;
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
      // 書いている途中の線は、ペンのまわりだけの小さなキャンバス(窓)に描く(2026-12-28)。ページと同じ大きさのキャンバスを1枚減らせる(拡大中は 1枚 32MB)。
      // 画面に出すたびにキャンバス全体を写すブラウザ(Chrome)では、その写しも小さくなる。Safari は変わった四角だけを塗りなおすので、変える四角も小さくしておく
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
        ts: e => { if (stylus(e) && ((e.target.closest('[data-ink]') && !e.target.closest(CONTROLS)) || (this.a && this.a.erase && !this.a.pend))) e.preventDefault(); },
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
        this.cv.width = cw; this.cv.height = ch; this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
      }
      this.dpr = cw / W;
      this.size = [W, H];
      this.pane(0, 0);
      this.regions = places(this.page, r, z);
      this.xregions = this.cross();
      this.draw();
      if (T.lasso) T.lasso.refresh();
    }
    // 窓を (x, y) に置く。大きさを省くと、いつもの大きさ。画面の画素にぴったり合わせる(線がにじまないように)
    pane(x, y, w = 0, h = 0) {
      const k = this.dpr, v = this.lv, pw = Math.ceil(Math.max(w, Math.min(this.size[0], PANE[0] / this.z)) * k), ph = Math.ceil(Math.max(h, Math.min(this.size[1], PANE[1] / this.z)) * k);
      if (v.width !== pw || v.height !== ph) { v.width = pw; v.height = ph; v.style.width = pw / k + 'px'; v.style.height = ph / k + 'px'; }
      this.win = [Math.round(x * k) / k, Math.round(y * k) / k, pw / k, ph / k];
      v.style.transform = `translate(${this.win[0]}px, ${this.win[1]}px)`;
    }
    // b(ページの中の四角。紙の外は除く)が窓に入っているか。入れるときは、b が真ん中にくるように動かす(大きければ広げる)
    paper(b) { return [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(this.size[0], b[2]), Math.min(this.size[1], b[3])]; }
    holds(b) { const q = this.paper(b), w = this.win; return q[0] >= w[0] && q[1] >= w[1] && q[2] <= w[0] + w[2] && q[3] <= w[1] + w[3]; }
    hold(b) {
      if (this.holds(b)) return;
      const q = this.paper(b), room = 100 / this.z, w = [2, 3].map(i => { const need = q[i] - q[i - 2], old = this.win[i], all = this.size[i - 2]; return need + 8 <= old ? old : Math.min(all, need + room * 2); });
      this.pane(...[0, 1].map(i => Math.max(0, Math.min(this.size[i] - w[i], (q[i] + q[i + 2] - w[i]) / 2))), ...w);
    }
    // 見開き: となりのページの書く場所(このページから見た位置)。ページをまたいだ線を、こちらにも描く
    isPage() { return !this.opt.pen && !this.opt.temp && this.page.classList.contains('pg'); }
    partners() {
      const app = document.getElementById('app');
      if (!this.isPage() || !app || !app.classList.contains('spread')) return [];
      return [...layers].filter(l => l !== this && l.isPage() && l.page.getBoundingClientRect().width > 0);
    }
    cross() {
      return this.partners().flatMap(l => places(l.page, this.r, this.z));
    }
    // 書いている線が、となりのページのどの位置にあたるか
    mirrors(key) {
      const out = [];
      for (const l of this.partners()) for (const g of (l.xregions || [])) if (g.key === key) out.push([l, g]);
      return out;
    }
    // 全部描きなおす。box(ページの中の [左, 上, 右, 下])を渡すと、そこだけ描きなおす(見え方は全部描いたときと同じ)
    draw(box) {
      const c = this.ctx, k = this.dpr;
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (box) {
        const x = Math.max(0, Math.floor(box[0] * k)), y = Math.max(0, Math.floor(box[1] * k)), w = Math.min(this.cv.width, Math.ceil(box[2] * k)) - x, h = Math.min(this.cv.height, Math.ceil(box[3] * k)) - y;
        if (!(w > 0 && h > 0)) return;
        c.save();
        c.beginPath(); c.rect(x, y, w, h); c.clip();
        c.clearRect(x, y, w, h);
      } else c.clearRect(0, 0, this.cv.width, this.cv.height);
      c.lineCap = 'round'; c.lineJoin = 'round';
      for (const g of this.regions.concat(this.xregions || [])) {
        let arr = T.store.peek('ink:' + g.key);
        if (!arr || !arr.length || !g.s) continue;
        if (box) arr = arr.filter(st => { const b = this.boxOf(g, st); return b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1]; });
        c.setTransform(this.dpr * g.s, 0, 0, this.dpr * g.s, this.dpr * g.x, this.dpr * g.y);
        drawAll(c, arr, g.s);
      }
      if (box) c.restore();
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // 線が占める四角(ページの中の位置)。p: 線の点(省くと線の全部)
    boxOf(g, st, p) {
      let b = p ? [Infinity, Infinity, -Infinity, -Infinity] : reach(st);
      if (p) for (let i = 0; i < p.length; i += 2) { const q = pull(p, i); b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); }
      const m = (st.w || 1) * 0.6 * g.s + 2;
      return [g.x + b[0] * g.s - m, g.y + b[1] * g.s - m, g.x + b[2] * g.s + m, g.y + b[3] * g.s + m];
    }
    shows(b) { return b[0] < this.cv.width / this.dpr && b[2] > 0 && b[1] < this.cv.height / this.dpr && b[3] > 0; }
    // 変わった線のまわりだけ描きなおす(字の多いページでも、次の線をすぐ書ける・消しゴムが遅れない)
    patch(key, sts) {
      if (this.stale && !this.a) { this.redraw(); return; }
      for (const l of [this, ...this.partners()]) {
        if (l !== this && l.a) continue;
        for (const g of l.regions.concat(l.xregions || [])) {
          if (g.key !== key || !g.s) continue;
          const b = [Infinity, Infinity, -Infinity, -Infinity];
          for (const st of sts) { const q = l.boxOf(g, st); b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); }
          l.draw(b);
        }
      }
    }
    near(x, y) {
      const c = this.regions.filter(g => g.at && g.row), low = c.length && y >= Math.min(...c.map(g => g.y)); // 月: 1週目の線より下は日のマス、上(見出しのまわり)は1週目の行
      let best = null, bd = Infinity;
      for (const g of this.regions) {
        if (g.cell ? !(low && g.at) : low && g.key.startsWith('mr:')) continue;
        const dx = Math.max(g.x - x, 0, x - g.x - g.w), dy = Math.max(g.y - y, 0, y - g.y - g.h), d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = g; }
      }
      return best;
    }
    hit(x, y) {
      const on = (g, m = 0) => x >= g.x - m && x <= g.x + g.w + m && y >= g.y - m && y <= g.y + g.h + m, R = this.regions;
      return R.find(g => g.at && on(g)) || R.find(g => !g.cell && !g.wide && on(g)) || R.find(g => g.cell === 'yc' && on(g, 7)) || R.find(g => !g.cell && on(g)) || null;
    }
    // 月と年: 続けて書いた字は、となりのマスへ入っても、書きはじめたマスのものにする
    stick(x, y, g) {
      const l = this.last, fam = q => q.row || (/^mr:/.test(q.key) ? q.key : /^(yc|yl):/.test(q.key) ? 'y' : '');
      if (!l || !fam(g) || performance.now() - l.t > 4000) return null;
      const h = this.regions.find(q => q.key === l.key), m = 14, b = l.box;
      return h && fam(h) === fam(g) && x > b[0] - m && x < b[2] + m && y > b[1] - m && y < b[3] + m ? h : null;
    }
    /* 書き終わり: 置き場所を決める
       ・日付を囲む印(書きはじめがとなりのマスでも、囲んだ日へ)と、閉じた画面で日をまたいだ線は、専用の場所へ
       ・ほかは、線の真ん中があるマスへ(続けて書いた字は、書きはじめたマスのまま) */
    home(a) {
      const g = a.g, st = a.st, R = this.regions, year = /^(yc|yl):/.test(g.key);
      if (!g.cell && !/^(mr|yl):/.test(g.key)) return;
      const q = bbox(st).slice(0, 4).map((v, i) => v * g.s + (i % 2 ? g.y : g.x)), w = q[2] - q[0], x = (q[0] + q[2]) / 2, y = (q[1] + q[3]) / 2, low = R.filter(c => c.at);
      const day = g.row && R.find(c => c.cell === 'mk' && ring([q[0] - c.x, q[1] - c.y, q[2] - c.x, q[3] - c.y]));
      const wide = g.cell === 'mk' && w > g.w * 1.25 && R.find(c => c.key === 'mz:' + g.row.slice(3));
      const mid = !a.stuck && (g.row || year) && low.length && w <= low[0].w * 1.1 && low.find(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
      const h = day || wide || mid || g, l = this.last;
      if (h !== g) { a.st = carry(Object.assign({}, st), g, h); a.g = h; }
      if (!h.cell) a.st.n = 1; // 見出しのまわりなど、マスの外に書いたもの(前の版の字と見分ける印)
      if (day || wide) return; // 印や線のあとに書く字は、その字の場所で決める
      const box = this.boxOf(h, a.st);
      this.last = { key: h.key, t: performance.now(), box: a.stuck && l ? union([l.box, box]) : box };
    }
    // 紙の位置を見なおす(書いている途中に、紙が動いていることがある。古い位置のままだと、動いた分だけ離れた所に書かれる)
    see() {
      const r = this.page.getBoundingClientRect(), o = this.r;
      if (r.left !== o.left || r.top !== o.top || r.width !== o.width) { this.r = r; this.z = r.width / this.page.offsetWidth || 1; }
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
      else if (T.app.turning()) return; // めくり終わるまでは、中身がまだ前のページ(ペンは app.js の bindPen が待たせる)
      this.r = this.page.getBoundingClientRect();
      this.z = this.r.width / this.page.offsetWidth || 1;
      const x = (e.clientX - this.r.left) / this.z, y = (e.clientY - this.r.top) / this.z;
      let g = this.hit(x, y), wide = g && g.wide;
      if (!g && pen) { const el = e.target.closest('[data-ink]'); g = this.near(x, y); wide = !(g && el && el.dataset.ink === (g.row || g.key)); /* 月の日曜は、列が枠より左へ広い */ } // 枠の外: ペンなら一番近い枠に書く(ページのどこからでも書ける)
      if (!g || e.target.closest('[data-nodraw]')) return; // ペンの窓の上では書かない
      const held = this.stick(x, y, g);
      if (held) g = held;
      const tool = this.opt.pen ? 'pen' : T.state.tool, erase = tool === 'eraser' && !this.opt.noErase;
      // ボタンの上では書かない。枠の外では、押せる字(日付・やること)もそのまま押せる。
      // ペンの消しゴムだけは別: 線に当たっていればその場で消し、当たっていなければ動かしはじめてから消す(動かさずに離せばボタン)
      const on = e.target.closest(CONTROLS) || (wide && e.target.closest('[data-act]'));
      if (on && !(pen && erase)) return;
      let draw = false;
      if (pen) draw = true;
      else if (g.free === 'always') draw = true;
      else if (g.free !== undefined) draw = e.pointerType === 'mouse' || (T.app.fingerDraws() && !T.app.inEdge(e.clientX));
      if (!draw) return;
      if (erase) this.a = { erase: true, id: e.pointerId, pen, removed: [], locks: new Set(), lx: x, ly: y, line: (T.data.settings || {}).eraseMode === 'line' };
      if (on && !this.touches(x, y)) { this.a.pend = [e.clientX, e.clientY]; return; }
      e.preventDefault();
      e.stopPropagation();
      try { this.page.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
      if (erase) {
        this.circle(x, y);
        this.eraseAt(x, y);
        this.wiped();
      } else if (this.opt.pen) { // やることの手書き: いつも黒のペン
        this.a = { id: e.pointerId, pen, g, st: { c: COLORS.black, w: SIZES.pen.m, p: this.loc(x, y, g) } };
        this.begin(e);
        this.tip();
      } else {
        const c = conf(), type = c.type, st = { c: c.color, w: size('pen'), p: this.loc(x, y, g) };
        if (TAG[type]) { st.t = TAG[type]; st.o = (c.op[type] || OPACITY[type]) / 100; }
        this.a = { id: e.pointerId, pen, g, st, type, stuck: !!held, base: { w: st.w, o: st.o }, tilt: [], prs: [] };
        this.begin(e);
        this.feel(e);
        this.tip();
      }
    }
    // 書きはじめ: 描く先(このページと、見開きのとなり)を1回だけ調べておく。tr は最近の点(先の見込みに使う)
    begin(e) {
      const a = this.a;
      a.on = [[this, a.g, 0], ...this.mirrors(a.g.key).map(m => [...m, 0])]; // 3つめ: ページのキャンバスに移し終えた点の数
      a.tr = [[e.timeStamp, e.clientX, e.clientY]];
      a.raw = a.st.p.slice(0, 2);
    }
    move(e) {
      const a = this.a;
      if (!a || e.pointerId !== a.id) return;
      e.preventDefault();
      if (e.pointerType === 'pen') T.app.penTick();
      if (a.pend) { // ボタン・押せる字の上に置いた消しゴム: 動いたら、置いた所から消しはじめる
        if (Math.hypot(e.clientX - a.pend[0], e.clientY - a.pend[1]) < 6) return;
        a.pend = null;
        try { this.page.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
        this.eraseAt(a.lx, a.ly);
      }
      this.see();
      const at = ev => [(ev[0] - this.r.left) / this.z, (ev[1] - this.r.top) / this.z];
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
        a.tr.push([ev.timeStamp || e.timeStamp, ev.clientX, ev.clientY]);
        a.raw = [(x - a.g.x) / a.g.s, (y - a.g.y) / a.g.s];
        const p = this.loc(x, y, a.g), q = a.st.p, n = q.length;
        if (Math.abs(p[0] - q[n - 2]) + Math.abs(p[1] - q[n - 1]) < 0.8) continue;
        q.push(p[0], p[1]);
        this.feel(ev);
      }
      if (a.erase) { this.wiped(); return; }
      if (a.tr.length > 40) a.tr.splice(0, a.tr.length - 40);
      this.tip(ahead(a.tr).flatMap(c => { const [x, y] = at(c); return [(x - a.g.x) / a.g.s, (y - a.g.y) / a.g.s]; }));
    }
    // 書いている線の、もう動かない所をページのキャンバスに移す(ペンだけ。窓から出る・長くなったとき)。最後の2点の手前の真ん中まで(最後の点の形は、次の点で決まる)
    settle(on, st) {
      const [l, g, from] = on, c = l.ctx, k = l.dpr;
      c.setTransform(k * g.s, 0, 0, k * g.s, k * g.x, k * g.y);
      c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = st.c; c.lineWidth = st.w;
      path(c, st.p, from, true); c.stroke();
      c.setTransform(1, 0, 0, 1, 0, 0);
      on[2] = st.p.length / 2 - 2;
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
    // 書いている線を、窓に毎回描きなおす。more: 少し先の見込み(線には残さない)
    // ペン: ページのキャンバスに移した所の続きだけ。マーカー・色鉛筆: 線全体(重なりが濃くならないように。窓は線に合わせて広げる)
    tip(more = []) {
      const a = this.a, st = a.st, q = st.p, n = q.length;
      const p = q.concat(Math.hypot(a.raw[0] - q[n - 2], a.raw[1] - q[n - 1]) > 0.3 ? a.raw : [], more);
      for (const on of a.on) {
        const [l, g] = on, box = () => l.boxOf(g, st, on[2] ? p.slice(Math.max(0, on[2] * 2 - 4)) : p); // 1つ手前から(pull はとなりの点も見る)
        l.wipeLive();
        let b = box();
        if (!l.shows(b)) continue; // となりのページにかからない所は描かない
        if (!st.t && n / 2 - on[2] > 4 && (n / 2 - on[2] > 24 || !l.holds(b))) { this.settle(on, st); b = box(); }
        l.hold(b);
        const c = l.lctx, k = l.dpr;
        c.setTransform(k * g.s, 0, 0, k * g.s, k * (g.x - l.win[0]), k * (g.y - l.win[1]));
        if (st.t || p.length <= 2) strokeOn(c, Object.assign({}, st, { p }), g.s);
        else {
          c.lineCap = 'butt'; c.lineJoin = 'round'; c.lineWidth = st.w; c.strokeStyle = c.fillStyle = st.c;
          path(c, p, on[2]); c.stroke();
          for (const i of on[2] ? [p.length - 2] : [0, p.length - 2]) { c.beginPath(); c.arc(p[i], p[i + 1], st.w / 2, 0, Math.PI * 2); c.fill(); }
        }
        c.setTransform(1, 0, 0, 1, 0, 0);
        l.wet = b;
      }
      clearTimeout(this.still);
      if (more.length) this.still = setTimeout(() => { if (this.a === a) this.tip(); }, 34); // 動きが止まったら、見込みを引っこめる
    }
    wipeLive() {
      const b = this.wet, k = this.dpr, q = this.win;
      if (!b) return;
      this.wet = null;
      this.lctx.clearRect(Math.floor((b[0] - q[0]) * k) - 1, Math.floor((b[1] - q[1]) * k) - 1, Math.ceil((b[2] - b[0]) * k) + 3, Math.ceil((b[3] - b[1]) * k) + 3); // 描いた四角だけ(Safari は変わった四角を塗りなおす)
    }
    clearLive() {
      clearTimeout(this.still);
      for (const l of [this, ...this.partners()]) if (l === this || !l.a) { l.wipeLive(); if (l.win) l.pane(l.win[0], l.win[1]); }
    }
    redraw() { // このページと、見開きのとなりのページ
      if (this.stale) this.layout(); else this.draw();
      for (const l of this.partners()) if (!l.a) l.draw();
    }
    // 消える範囲の丸を出す(x, y はページの中の位置)
    circle(x, y) {
      const d = size('eraser') * 2 / this.z; // 画面の上で同じ大きさ
      if (this.ed !== d) { this.ed = d; this.ec.style.width = this.ec.style.height = d + 'px'; }
      this.ec.style.transform = `translate(${x - d / 2}px, ${y - d / 2}px)`;
      this.ec.hidden = false;
    }
    up(e) {
      const a = this.a;
      if (!a || e.pointerId !== a.id) return;
      if (e.pointerType === 'pen') T.app.penTick();
      if (a.st) this.see();
      const z = a.tr && a.tr[a.tr.length - 1]; // 離した所まで(最後の知らせのあとに進んだ分)
      if (z && Math.hypot(e.clientX - z[1], e.clientY - z[2]) < 20) a.raw = [((e.clientX - this.r.left) / this.z - a.g.x) / a.g.s, ((e.clientY - this.r.top) / this.z - a.g.y) / a.g.s];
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
      if (a.pend) { if (this.stale) this.layout(); return; } // 動かさずに離した: ボタンとして働かせる
      this.ec.hidden = true;
      this.clearLive();
      T.app.suppressClick();
      if (a.erase) {
        if (a.removed.length && !this.opt.noUndo) pushUndo({ t: 'erase', list: a.removed });
        if (!a.removed.length && a.locks.size && T.lasso) T.lasso.showKeys([...a.locks]); // ロックした線だけに触れた: 消えないわけが分かるように鍵を出す
      } else {
        const q = a.st.p, n = q.length, d = Math.hypot(a.raw[0] - q[n - 2], a.raw[1] - q[n - 1]);
        if (d > (n > 2 ? 0.05 : 0.8)) q.push(...a.raw.map(v => Math.round(v * 10) / 10)); // 間引いた最後の点も残す(離したときに、線の終わりが縮まないように)
        this.home(a);
        if (!a.g.cell && !this.opt.temp) rim(a.st, a.g.w / a.g.s, a.g.h / a.g.s, a.g.key);
        const k = 'ink:' + a.g.key;
        const arr = T.store.peek(k) || [];
        arr.push(a.st);
        if (this.opt.temp) T.store.temp(k, arr); else T.store.set(k, arr);
        if (!this.opt.noUndo) pushUndo({ t: 'add', k, st: a.st });
        if (this.opt.onStroke) this.opt.onStroke();
        this.patch(a.g.key, [a.st]);
        return;
      }
      if (this.stale) this.layout();
    }
    // 消しゴムの丸(x, y はページの中の位置)が、消せる線に触れているか
    touches(x, y) {
      const R = size('eraser') / this.z;
      return this.regions.concat(this.xregions || []).some(g => (T.store.peek('ink:' + g.key) || []).some(st => !st.lk && cut(st, (x - g.x) / g.s, (y - g.y) / g.s, R / g.s)));
    }
    // 消しゴム: 触れた所だけ消す(線は切れて残る)。「線ごと」のときは、さわった線を1本まるごと消す
    eraseAt(x, y) {
      const R = size('eraser') / this.z, line = this.a.line;
      for (const g of this.regions.concat(this.xregions || [])) {
        const k = 'ink:' + g.key, arr = T.store.peek(k);
        if (!arr || !arr.length) continue;
        const lx = (x - g.x) / g.s, ly = (y - g.y) / g.s, r = R / g.s;
        let hit = false;
        for (let i = arr.length - 1; i >= 0; i--) {
          const old = arr[i];
          if (old.lk) { if (near(old, lx, ly, r)) this.a.locks.add(old.lk); continue; } // ロックした線は消さない
          const c = cut(old, lx, ly, r), news = c && line ? [] : c;
          if (!news) continue;
          arr.splice(i, 1, ...news);
          this.a.removed.push({ k, old, i, news });
          (this.a.gone = this.a.gone || new Map()).set(g.key, (this.a.gone.get(g.key) || []).concat(old));
          hit = true;
        }
        if (hit) T.store.set(k, arr);
      }
    }
    // 消した所を、まとめて1回だけ描きなおす
    wiped() {
      const m = this.a.gone;
      if (!m) return;
      this.a.gone = null;
      for (const [key, sts] of m) this.patch(key, sts);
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
    for (const pg of pages) for (const { key, x, y, s } of places(pg, r, z)) {
      const arr = T.store.peek('ink:' + key);
      if (!arr || !arr.length || !s) continue;
      for (const st of arr) {
        const q = reach(st), m = (st.w || 1) * s + 2;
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

  const can = k => (k === 'undo' ? undoList : redoList).length > 0;
  function marks() { for (const k of ['undo', 'redo']) { const b = document.querySelector(`.dock [data-act=${k}]`); if (b) b.classList.toggle('off', !can(k)); } } // 押せるものがないときは、ボタンをうすく
  function pushUndo(op) { undoList.push(op); if (undoList.length > 300) undoList.shift(); redoList = []; marks(); } // 新しく書いたら、「一つ進む」の先はなくなる
  function undo() {
    const op = undoList.pop();
    if (!op) { T.toast('元に戻せる操作はありません'); return; }
    redoList.push(op);
    marks();
    if (op.t === 'fn') { op.fn(); return; } // 写真を貼る・動かす・外すなど(戻し方を自分で持つ操作。もう一度呼ぶと、戻す前になる)
    if (op.t === 'add') {
      const arr = T.store.peek(op.k) || [];
      const i = op.i = arr.lastIndexOf(op.st);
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
  // 一つ進む: 「一つ戻る」で戻したものを、もう一度する
  function redo() {
    const op = redoList.pop();
    if (!op) { T.toast('やり直せる操作はありません'); return; }
    undoList.push(op);
    marks();
    if (op.t === 'fn') { op.fn(); return; }
    if (op.t === 'add') {
      const arr = T.store.peek(op.k) || [];
      if (op.i >= 0) { arr.splice(Math.min(op.i, arr.length), 0, op.st); T.store.set(op.k, arr); }
    } else for (const r of op.list) { // 消した順に、もう一度消す
      const arr = T.store.peek(r.k) || [], i = arr.indexOf(r.old);
      if (i >= 0) { arr.splice(i, 1, ...r.news); T.store.set(r.k, arr); }
    }
    layers.forEach(l => l.draw());
  }
  const writing = () => [...layers].some(l => l.a && l.a.pen); // ペンが画面に付いている
  const clearUndo = () => { undoList = []; redoList = []; marks(); };
  const relayoutAll = () => layers.forEach(l => l.layout());
  const redrawAll = () => layers.forEach(l => { if (!l.a) l.draw(); });
  // 見えているページ(閉じた画面で画面の外にある隣のページは除く)
  /* ---------- 前の版で書いた字の置き場所 ----------
     v0.9.17 で道具を画面の下へ移し、紙が横に広く・低くなった。保存してある座標は変えず、出し方だけを合わせる
     ・週・月の行: 前に書いた字が次の行にはみ出すときは、その分だけ上へずらす(data-dy。ページの中の px)
     ・日の時間割: 前に書いた日は、同じ時刻の高さにくるように縮める(幅の基準 data-w0 を大きくする)
     ・メモ欄・ページ全体の枠: 書いたものが紙の外へ出るときだけ、入るように縮める(data-w0) */
  /* v0.9.19 で折り目を画面の真ん中へ移し、開いた画面の書く場所の幅が変わった(367 → 左 431・右 365)。
     ・開いた画面: 字は前と同じ大きさのまま出す(行・時刻・ドットとずれないように)。月の行だけは列に合わせて幅に比例
     ・閉じた画面: 開いた画面の広くなった所に書いた字が紙の外へ出るときだけ、入るように縮める
     ・年: 前に字を書いた年は、カレンダーの幅も前のまま(old18 にその年を覚える) */
  const WAS = 367, PGW = 423, MEMOW = 98.9, YEARS = 'old18';
  /* v0.9.20 で時計の列の下まで広げた。字の大きさは前と同じ(閉じた画面は、前の幅 = 時計の列を除いた幅)。月の行は列に合わせて広がる分、下が次の週に出る字を上へ寄せる
     (old20: このとき字のあった年と、月の行の字の上下。CURH: 前の版の月の行の高さの合計。幅 408 のとき) */
  const NOW = 'old20', CURH = { spread: 246, single: 564 };
  /* v0.9.22 でドットの間隔を全ページ同じにした。月の行が少し低く、日の1時間が 1.4% 低くなり、開いた画面の年は段の間が1目あく
     (old22: このとき、上の2つの記録に無い字のあった月の行の上下・日・年。H22: 前の版の月の行の高さの合計。幅 408 のとき) */
  const N22 = 'old22', H22 = { spread: 223.6, single: 410.9 };
  const base = (kind, el, mode, pg) => kind === 'mr' ? W0 : mode !== 'spread' ? el.getBoundingClientRect().width / ((kind === 'tl' || kind === 'yl' ? PGS : UNIT) * unitOf(pg) / UNIT) : W0 * el.offsetWidth / (kind === 'tl' || kind === 'yl' ? PGW : kind === 'mm' ? MEMOW : WAS);
  const keptYear = y => ((T.store.peek(N22) || {}).years || []).includes(String(y));
  const oldYear = y => (T.state.mode === 'spread' ? T.store.peek(YEARS) || [] : (T.store.peek(NOW) || {}).years || []).includes(String(y));
  const OLD = 'old17', OLDH = { spread: { wr: 89, mr: 315, dg: 458 }, single: { wr: 103, mr: 767, dg: 528 } }; // 前の版の高さ(幅 408 のとき)。mr は月の全部の行
  const boxes = (ink, img) => (ink || []).filter(st => st.p && st.p.length).map(bbox).concat((img || []).map(q => [q.x, q.y, q.x + q.w, q.y + q.h]));
  /* v0.9.23 で、開いた画面の月を上へ詰めた(1週目の線の上のすき間 139px → 71px、6週と4週の月は 57px)。見出しのまわりに書いたものは1週目の行に付いているので、
     そのままだと紙の上へ隠れる。前の版で見えていたもの(行より 64 上まで)だけを、はみ出す分だけまとめて下げる(old23: 済んだ印) */
  async function keepHead() {
    if (await T.store.get('old23', null)) return;
    const box = q => q.p ? (q.p.length ? bbox(q) : [0, 0, 0, 1]) : [q.x, q.y, q.x + q.w, q.y + q.h], up = {};
    const list = [...await T.store.scan('ink:mr:'), ...await T.store.scan('img:mr:')].map(([key, v]) => {
      const w = key.slice(7), ms = T.monthStart(T.addDays(w, 6));
      return ms < w ? null : { key, v, w, ms, on: (v || []).filter(q => { const b = box(q); return b[3] <= 0 && b[1] >= -64; }) };
    }).filter(o => o && o.on.length);
    for (const o of list) up[o.w] = Math.min(up[o.w] || 0, ...o.on.map(q => box(q)[1]));
    for (const o of list) {
      let n = 0;
      for (let s = T.weekStart(o.ms); s < T.addMonths(o.ms, 1); s = T.addDays(s, 7)) n++;
      const d = -up[o.w] - (n === 5 ? 31 : 25);
      if (d <= 0) continue;
      for (const q of o.on) if (q.p) for (let i = 1; i < q.p.length; i += 2) q.p[i] = Math.round((q.p[i] + d) * 10) / 10; else q.y += d;
      T.store.set(o.key, o.v);
    }
    T.store.set('old23', 1);
  }
  /* v0.9.28 で、週の印・時刻・予定の字をドット1マス分左へ寄せた。前に書いたものも、字に付いて見えるように同じだけ左へ。日付のまわり(左から 55 まで)にかかるものは、
     まとまりごとそのまま。元の字と写真は old28:<場所> に残す(old28: 済んだ印) */
  async function weekLeft() {
    if (await T.store.get('old28', null)) return;
    const d = 14.1094 / UNIT, rows = {};
    for (const t of ['ink:', 'img:']) for (const [key, v] of await T.store.scan(t + 'wr:')) if (v && v.length) (rows[key.slice(4)] = rows[key.slice(4)] || []).push({ key, v });
    const done = new Set((await T.store.scan('old28:')).map(([k]) => k.slice(10))); // 前に途中で終わっていたら、控えのある行はもう動かさない
    for (const id in rows) {
      if (done.has(id)) continue;
      const all = rows[id].flatMap(({ key, v }) => v.filter(q => q.p ? q.p.length : q.w).map(q => ({ key, q, b: q.p ? bbox(q) : [q.x, q.y, q.x + q.w, q.y + q.h] }))), go = [];
      for (const g of bunch(all.map(o => o.b), 10)) if (Math.min(...g.map(i => all[i].b[0])) >= 55) go.push(...g.map(i => all[i]));
      if (!go.length) continue;
      for (const { key, v } of rows[id]) if (go.some(o => o.key === key)) T.store.set('old28:' + key, JSON.parse(JSON.stringify(v)));
      for (const { q } of go) if (q.p) q.p = q.p.map((n, i) => i % 2 ? n : Math.round((n - d) * 100) / 100); else q.x -= d;
      for (const { key, v } of rows[id]) if (go.some(o => o.key === key)) T.store.set(key, v);
    }
    T.store.set('old28', 1);
    await T.store.flushAll();
  }
  // はじめて動かしたとき1回だけ: いま字や写真のある行・時間割の、上と下を覚える
  async function markOld() {
    await keepHead();
    await weekLeft();
    if (!(await T.store.get(YEARS, null))) {
      const ys = new Set();
      for (const t of ['ink:yl:', 'img:yl:']) for (const [key, v] of await T.store.scan(t)) if (v && v.length) ys.add(key.slice(7));
      T.store.set(YEARS, [...ys]);
    }
    const o20 = await T.store.get(NOW, null), now = !o20, was = await T.store.get(OLD, null), n22 = !(await T.store.get(N22, null));
    if (!now && was && !n22) return;
    const out = {};
    for (const k of ['wr:', 'mr:', 'dg:']) for (const t of ['ink:', 'img:']) for (const [key, v] of await T.store.scan(t + k)) {
      const b = t === 'ink:' ? boxes(v) : boxes(null, v), id = key.slice(4), o = out[id];
      if (b.length) out[id] = [Math.min(...b.map(q => q[1]), o ? o[0] : Infinity), Math.max(...b.map(q => q[3]), o ? o[1] : -Infinity)].map(Math.round);
    }
    if (!was) T.store.set(OLD, out);
    const ys = new Set(), mr = {};
    for (const t of ['ink:yl:', 'img:yl:']) for (const [key, v] of await T.store.scan(t)) if (v && v.length) ys.add(key.slice(7));
    for (const k in out) if (k.startsWith('mr:')) mr[k] = out[k];
    if (now) T.store.set(NOW, { years: [...ys], mr });
    if (!n22) return;
    const pre = was || out, p20 = now ? mr : o20.mr || {}, new22 = { years: [...ys], mr: {}, dg: [] };
    for (const k in out) if (!pre[k]) { if (k.startsWith('mr:') && !p20[k]) new22.mr[k] = out[k]; if (k.startsWith('dg:')) new22.dg.push(k); }
    T.store.set(N22, new22);
  }
  const kept = new Map(); // いちど縮めた場所は、手帳を開いている間はそのまま(消すたびに大きさが変わらないように)
  const refit = keys => keys.forEach(k => { kept.delete('spread' + k); kept.delete('single' + k); }); // ページの中身を入れかえたとき
  function fit(...pages) {
    const mode = T.state.mode, old = T.store.peek(OLD) || {}, now = (T.store.peek(NOW) || {}).mr || {}, last = T.store.peek(N22) || {};
    for (const pg of pages) {
      const P = pg.getBoundingClientRect(), n = pg.querySelectorAll('.mg > .mr').length;
      if (!P.width) continue;
      if (n) moveIn(pg, n, old, now, last);
      if (P.width) for (const el of pg.querySelectorAll('.pb [data-ink]')) {
        const key = el.dataset.ink, kind = key.slice(0, 2), b = el.getBoundingClientRect(), o = (kind === 'mr' && now[key]) || old[key] || (last.mr || {})[key], like = kind === 'mr' ? mode : 'spread', was = OLDH[like], w = base(kind, el, mode, pg), s = b.width / w; // 月の行のほかは、どちらの画面でも開いた画面の決まりで合わせる
        let w0 = w, dx = 0, dy = 0;
        if (!s) continue;
        if (mode === 'single' && (kind === 'tl' || kind === 'yl')) { // 見出しの線と中身の左はしが、開いた画面と同じ座標になるように
          const hd = pg.querySelector('.hd').getBoundingClientRect(), r = s / PGS;
          dx = hd.left - 26 * r - b.left; dy = hd.bottom - 115 * r - b.top;
          el.dataset.dx = dx.toFixed(2); el.dataset.dy = dy.toFixed(2);
        }
        if (was[kind]) {
          const h = b.height / s, h0 = kind === 'mr' ? (old[key] ? was.mr : now[key] ? CURH[like] : H22[like]) / n : (o && o[1] > was[kind] + 8 ? OLDH.single : was)[kind]; // 前の版の開いた画面の行より下まである字は、閉じた画面(行が高かった)で書いたもの
          if (!o && kind === 'dg' && (last.dg || []).includes(key)) w0 = w * 1.012;
          else if (o && kind === 'dg') w0 = w * Math.max(1, Math.min(1.35, h0 / h));
          else if (o) { const d = Math.min(Math.min(o[1], h0) - h, o[0]); if (d > 0.5) el.dataset.dy = (-d * el.offsetWidth / w).toFixed(1); }
        }
        const H = (P.bottom - b.top - dy) / s, id = like + key;
        const mid = q => q.p ? (bbox(q)[1] + bbox(q)[3]) / 2 : q.y + q.h / 2, old1 = a => (a || []).filter(q => !q.e || (q.e === 2 && mode === 'spread' && mid(q) > H)); // 印の付いたもの(rim)では縮めない。閉じた画面で書いて、開いた画面ではほとんど紙の外になるものだけは別
        const all = was[kind] && like === 'spread' ? [] : boxes(old1(T.store.peek('ink:' + key)), old1(T.store.peek('img:' + key)));
        if (all.length) {
          const free = el.dataset.free !== undefined, W = (P.right - b.left - dx) / s; // 紙の右はし(開いた画面は時計の列の下も紙。そこに書いた字も見えるので、縮めない)まで
          const over = (a, z, lim) => z > lim + 3 && ((a + z) / 2 > lim - 4 || z - a < 60) ? z / (lim - 4) : 1; // 長い線が少し出ているだけなら、そのまま
          let f = kept.get(id) || 1;
          if (mode === 'single' && !was[kind]) for (const q of all) f = Math.max(f, over(q[1], q[3], free ? 532 : 573.9), free ? over(q[0], q[2], 512.4) : 1); // 開いた画面の紙の大きさ(縮め方を、開いた画面とそろえる)
          for (const q of f > 1 && mode === 'single' ? [] : all) {
            if (!was[kind]) f = Math.max(f, over(q[1], q[3], H), free ? over(q[0], q[2], W) : 1);
            if (kind === 'mm' && q[2] > w + 30) f = Math.max(f, q[2] / (w - 4)); // 月のメモの列(99 → 64)から出る字は、入るように縮める
          }
          f = Math.min(1.6, f);
          kept.set(id, f);
          if (f > 1.005) w0 *= f;
        } else kept.delete(id);
        if (Math.abs(w0 - W0) > 0.05) el.dataset.w0 = w0.toFixed(mode === 'single' ? 3 : 1); else delete el.dataset.w0;
      }
      if (n) fitCells(pg, n, mode);
      if (mode === 'spread' && pg.querySelector('.ym[data-cell]')) moveInYear(pg);
    }
  }
  const cellQ = new Map(); // 閉じた画面で決めた、月のマスごとの縮め方(一部を消したときに、残った字の大きさが変わらないように。開いた画面で見たら決めなおす)
  // 月のマスの大きさ(開いた画面・閉じた画面の px)。n: その月の週の数
  const tall = n => [Math.ceil(35 / n) * GO, Math.floor(30 / n) * GC];
  // 閉じた画面: 開いた画面で書いた字を、日のマスに入るだけ縮める。写真がかかっている日は、写真とずれないように列の幅に合わせる
  function fitCells(pg, n, mode) {
    const [Ho, Hc] = tall(n);
    for (const el of pg.querySelectorAll('.mg > .mr')) {
      const key = el.dataset.ink, line = (T.store.peek('ink:mz:' + key.slice(3)) || []).map(bbox)[0], W = el.getBoundingClientRect().width / 7;
      if (mode === 'spread') { el.querySelectorAll(':scope > [data-cell]').forEach(c => cellQ.delete(c.dataset.cell)); if (line) { const y = (line[1] + line[3]) / 2; el.dataset.dz = (y * CROW / W0 * Ho / Hc - y * OROW / W0).toFixed(1); } continue; }
      const pics = T.store.peek('img:' + key) || [], least = W * 7 / OROW, r = unitOf(pg) / UNIT, tr = el.getBoundingClientRect().height / Ho, tall1 = el.getBoundingClientRect().height;
      el.querySelectorAll(':scope > [data-cell]').forEach((c, i) => {
        const arr = T.store.peek('ink:mc:' + c.dataset.cell), had = cellQ.get(c.dataset.cell), sig = [n, W, tall1, pics.length].join();
        if (!arr || !arr.length) return;
        if (had && had.sig === sig) { c.dataset.q = had.q; c.dataset.dy = had.dy; return; }
        const [x0, y0, x1, y1] = union(boxes(arr)).map(v => v * UNIT);
        let q = r, dy = 0;
        if (pics.some(p => p.x < W0 / 7 * (i + 1) && p.x + p.w > W0 / 7 * i)) q = least;
        else {
          if (x1 * q > W - 1) q = Math.max(least, (W - 1) / x1);
          if (x0 < (i ? -10 : -26)) q = least;
          if (y1 * q > tall1 - 1) q = Math.min(q, Math.max(Math.min(tr, r), (tall1 - 1) / y1));
          if (q < tr) dy = Math.max(0, (y0 + y1) / 2 * (tr - q));
        }
        c.dataset.q = (q / r).toFixed(4); c.dataset.dy = dy.toFixed(1);
        cellQ.set(c.dataset.cell, { sig, q: c.dataset.q, dy: c.dataset.dy });
      });
    }
  }
  /* 前の版の月の字(行ごと)を、日のマスへ移す。開いた画面での見え方は変えない。元の字は old24:<場所> に残す
     ・開いた画面で次の週にはみ出していて、閉じた画面ではマスに収まる字は、閉じた画面で書いたものとして扱う
     ・見出しのまわりに書いたもの(1週目の線より上)は、行に残す */
  function moveIn(pg, n, old, now, last) {
    const [Ho, Hc] = tall(n), so = OROW / W0, sc = CROW / W0, cw = OROW / 7, uc = UNIT * GC / GO;
    for (const el of pg.querySelectorAll('.mg > .mr')) {
      const key = el.dataset.ink, w = key.slice(3), arr = T.store.peek('ink:' + key), days = [0, 1, 2, 3, 4, 5, 6].map(i => T.addDays(w, i));
      if (!arr || !arr.some(st => !st.n) || days.some(d => !T.store.peek('ink:mc:' + d) || !T.store.peek('ink:mk:' + d))) continue;
      const o = now[key] || old[key] || (last.mr || {})[key], lift = (m, H, s) => { const d = o ? Math.min(Math.min(o[1], (old[key] ? OLDH[m].mr : now[key] ? CURH[m] : H22[m]) / n) - H / s, o[0]) : 0; return d > 0.5 ? -d * s : 0; };
      const up = lift('spread', Ho, so), upc = lift('single', Hc, sc); // 前の版の高い行に書いた字を、上へ寄せていた分(開いた画面・閉じた画面)
      const sts = arr.filter(st => !st.n && st.p && st.p.length), bs = sts.map(st => bbox(st).map((v, i) => v * so + (i % 2 ? up : 0))), gone = new Set(), put = new Set();
      const send = (st, kind, col, s, y) => {
        const k = 'ink:' + kind + ':' + days[Math.max(0, Math.min(6, col))], c = Math.max(0, Math.min(6, col));
        T.store.peek(k).push(carry(Object.assign({}, st), { s, x: -c * W0 / 7 * s, y }, { s: kind === 'mk' && s === sc ? uc : UNIT, x: 0, y: 0 }));
        gone.add(st); put.add(k);
      };
      for (const g of bunch(bs, 10)) {
        const b = union(g.map(i => bs[i])), y = (b[1] + b[3]) / 2, x = b[2] - b[0] <= cw * 1.1 ? (b[0] + b[2]) / 2 : b[0] + cw * 0.15, col = Math.floor(x / cw);
        if (y < 0) continue;
        const shut = y > Ho + 2 && Math.max(...g.map(i => bbox(sts[i])[3])) * sc + upc <= Hc + 8; // 閉じた画面で書いた字
        for (const i of g) {
          const st = sts[i], q = bbox(st), at = Math.floor((q[0] + q[2]) / 2 / (W0 / 7)), rel = (s, dy) => q.map((v, j) => v * s - (j % 2 ? -dy : at * W0 / 7 * s)), a = rel(so, up), c = rel(sc, 0);
          const off = (e, x1, y1) => Math.hypot((e[0] + e[2]) / 2 - x1, (e[1] + e[3]) / 2 - y1);
          if (ring(a) && off(a, 12, 15) < 9) send(st, 'mk', at, so, up);
          else if (!up && !upc && ring(c) && off(c, 10, 15) < 7 && c[3] - c[1] > 14) send(st, 'mk', at, sc, 0);
          else if (shut) send(st, 'mk', col, sc, upc);
          else send(st, 'mc', col, so, up);
        }
      }
      T.store.set('old24:ink:' + key, JSON.parse(JSON.stringify(arr)));
      T.store.set('ink:' + key, arr.filter(st => !gone.has(st)).map(st => Object.assign(st, { n: 1 })));
      for (const k of put) T.store.set(k, T.store.peek(k));
    }
  }
  // 前の版の年の字(ページごと)を、月のマスへ移す。開いた画面を見たときに、見え方を変えずに移す
  function moveInYear(pg) {
    const R = places(pg, pg.getBoundingClientRect(), 1), g = R.find(q => q.key.startsWith('yl:')), cells = R.filter(q => q.cell === 'yc'), arr = g && T.store.peek('ink:' + g.key);
    if (!arr || !arr.some(st => !st.n) || cells.some(c => !T.store.peek('ink:' + c.key))) return;
    const sts = arr.filter(st => !st.n && st.p && st.p.length), gone = new Set(), put = new Set();
    const to = homes(sts.map(st => bbox(st).map((v, i) => v * g.s + (i % 2 ? g.y : g.x))), cells.map(c => ({ key: c.key, x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h })), 1);
    sts.forEach((st, i) => { const c = to[i] && cells.find(q => q.key === to[i]); if (!c) return; const k = 'ink:' + c.key; T.store.peek(k).push(carry(Object.assign({}, st), g, c)); gone.add(st); put.add(k); });
    T.store.set('old24:ink:' + g.key, JSON.parse(JSON.stringify(arr)));
    T.store.set('ink:' + g.key, arr.filter(st => !gone.has(st)).map(st => Object.assign(st, { n: 1 })));
    for (const k of put) T.store.set(k, T.store.peek(k));
  }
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
      let a = [p[0], p[1]], b = pull(p, 2), s = `M${f(p[0])} ${f(p[1])}L${f((a[0] + b[0]) / 2)} ${f((a[1] + b[1]) / 2)}`;
      for (let i = 2; i < p.length - 2; i += 2) { a = b; b = pull(p, i + 2); s += `Q${f(a[0])} ${f(a[1])} ${f((a[0] + b[0]) / 2)} ${f((a[1] + b[1]) / 2)}`; }
      return s + `L${f(p[p.length - 2])} ${f(p[p.length - 1])}`;
    };
    const w = Math.round(h * vw / vh);
    return `<svg class="inkt" viewBox="${f(vx)} ${f(vy)} ${f(vw)} ${f(vh)}" width="${w}" height="${h}" role="img" aria-label="手書き">${ink.p.map(st => `<path d="${d(st.p)}" stroke="${st.c}"${st.o !== undefined ? ` stroke-opacity="${st.o}"` : ''}/>`).join('')}</svg>`;
  }

  return { refit, Layer, forPics, homes, markOld, oldYear, keptYear, fit, rim, undo, redo, can, writing, pushUndo, clearUndo, relayoutAll, redrawAll, pageLayers, dropFinger, stamp, svg, conf, COLORS, SIZES, PALETTE, TYPES, OPACITY, _cut: cut, _ahead: ahead };
})();
