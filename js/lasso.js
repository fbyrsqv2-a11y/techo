/* なげなわ(範囲選択)
   ・道具の「なげなわ」で、指かペンで手書きと写真を囲んで選ぶ(囲みに少しでもかかった線・写真を選ぶ)
   ・選ぶと点線の四角。中をつかんで動かす、角の丸で大きさを変える。上の帯で 切り取り・コピー・削除・色
   ・なげなわのまま空いた所を長押しすると「貼り付け」(ほかのページにも貼れる)
   ・動かした・貼った線と写真は、置いた先の書く場所(日付)に付けかえる。見開きでは左右のページをまたげる
   ・位置は画面の上の座標(client)で計算し、書く場所の座標(左上から、幅 408 基準)に直して持つ
   ・「ロック」: 選んだものを動かせない・消せない・選べないようにする。なげなわで触れる(タップ・囲む)か、写真に指で触れると
     鍵が出て、鍵を押すと解除(解除したものを選んだ状態にする)。消しゴムでロックした線だけに触れたときも、鍵を出す
   ・どの操作も「元に戻す」で戻せる(操作の前の、見えている場所の線と写真を丸ごと覚えておく) */
'use strict';
T.lasso = (function () {
  const LONG = 550;      // 長押しの時間(ms)
  let path = null;       // 囲んでいる途中 { id, pts: [[x, y]...], timer, x0, y0 }
  let svg = null;        // 囲んでいる線を出す所
  let sel = null;        // 選んでいるもの { items: [{ kind: 'ink'|'img', key, o }] }
  let clip = null;       // 切り取り・コピーしたもの { items: [{ kind, o, src }]} 位置は四角の左上からの画面の長さ(拡大前)
  let box = null, bar = null;
  let op = null;         // 動かす・大きさを変える途中
  let keys = [];         // 出している鍵 [{ id, el }]
  let ate = null;        // 選ぶのをやめた指(そのタップは下に渡さない)
  const eat = () => T.app.suppressClick(700);

  const peekInk = k => T.store.peek('ink:' + k);
  const peekImg = k => T.store.peek('img:' + k);
  const clone = o => JSON.parse(JSON.stringify(o));

  // 見えているページの書く場所(画面の上の位置と倍率)。key → { l, ox, oy, k, x0, y0, x1, y1 }
  function regs() {
    const m = new Map();
    for (const l of T.ink.pageLayers()) {
      const r = l.page.getBoundingClientRect(), z = r.width / (l.page.offsetWidth || 1) || 1;
      for (const g of l.regions) {
        if (m.has(g.key)) continue;
        const ox = r.left + g.x * z, oy = r.top + g.y * z;
        m.set(g.key, { l, ox, oy, k: g.s * z, x0: ox, y0: oy, x1: ox + g.w * z, y1: oy + g.h * z, wide: g.wide, cell: g.cell, at: g.at, row: g.row, pr: r });
      }
    }
    return m;
  }
  const zoomNow = () => { const l = T.ink.pageLayers()[0]; if (!l) return 1; const r = l.page.getBoundingClientRect(); return r.width / (l.page.offsetWidth || 1) || 1; };

  // 置いた先の書く場所: 点を含む場所(ページ全体の枠より、小さい枠を先に)。なければ、点のあるページで一番近い場所
  // 月の日・年の月のマスは homesOf が決めるので、ここでは除く
  function regionAt(R0, x, y) {
    const R = [...R0].filter(([, g]) => !g.cell);
    let best = null, ba = Infinity;
    for (const [key, g] of R) {
      if (x >= g.x0 && x <= g.x1 && y >= g.y0 && y <= g.y1) { const a = (g.x1 - g.x0) * (g.y1 - g.y0) * (g.wide ? 1e6 : 1); if (a < ba) { ba = a; best = key; } }
    }
    if (best) return best;
    let bd = Infinity;
    for (const [key, g] of R) {
      const pr = g.pr; if (x < pr.left || x > pr.right || y < pr.top || y > pr.bottom) continue;
      const dx = Math.max(g.x0 - x, 0, x - g.x1), dy = Math.max(g.y0 - y, 0, y - g.y1), d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = key; }
    }
    if (best) return best;
    for (const [key, g] of R) { const dx = Math.max(g.x0 - x, 0, x - g.x1), dy = Math.max(g.y0 - y, 0, y - g.y1), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = key; } }
    return best;
  }

  // 線の置き場所: 月は日のマス、年は月のマス。まとまった字は同じマスへ。マスの外なら null
  function homesOf(R, bs) {
    const cells = [...R].filter(([, g]) => g.at).map(([key, g]) => ({ key, row: g.row, x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 }));
    return T.ink.homes(bs, cells, zoomNow());
  }

  // 1つのものの、画面の上の外形 [x0, y0, x1, y1]
  function bounds(it, R) {
    const g = R.get(it.key); if (!g) return null;
    if (it.kind === 'img') { const p = it.o; return [g.ox + p.x * g.k, g.oy + p.y * g.k, g.ox + (p.x + p.w) * g.k, g.oy + (p.y + p.h) * g.k]; }
    const p = it.o.p, hw = (it.o.f ? T.ink.girth(it.o) : it.o.w || 2) * g.k / 2;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < p.length; i += 2) { const x = g.ox + p[i] * g.k, y = g.oy + p[i + 1] * g.k; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return [x0 - hw, y0 - hw, x1 + hw, y1 + hw];
  }
  function bbox(items, R) {
    let b = null;
    for (const it of items) { const q = bounds(it, R); if (!q) continue; b = b ? [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] : q; }
    return b;
  }
  function inside(poly, x, y) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  // ---------- 元に戻す: 見えている場所の線と写真を丸ごと覚える ----------
  // a: 線そのもの(同じものを使いつづける。写しに替えると、その前に書いた線を「一つ戻る」で消せなくなる)、c: そのときの中身
  function snapshot(R) {
    const s = {};
    for (const key of R.keys()) for (const k of ['ink:' + key, 'img:' + key]) { const a = T.store.peek(k) || []; s[k] = { a: a.slice(), c: clone(a) }; }
    return s;
  }
  function pushUndo(s) {
    T.ink.pushUndo({
      t: 'fn',
      fn() { // 押すたびに、いまの中身と入れかわる(「一つ戻る」と「一つ進む」で同じもの)
        const now = snapshot(new Map(Object.keys(s).map(k => [k.slice(4), 1])));
        clear();
        for (const k in s) {
          if (JSON.stringify(now[k].c) === JSON.stringify(s[k].c)) continue;
          s[k].a.forEach((o, i) => { for (const p in o) delete o[p]; Object.assign(o, clone(s[k].c[i])); });
          T.store.set(k, s[k].a.slice());
        }
        s = now;
        repaint();
      }
    });
  }
  // 紙の端から出たものの印(T.ink.rim)を付けなおす
  const rims = (items, R) => { for (const it of items) { const g = R.get(it.key); if (g && !g.cell) T.ink.rim(it.o, (g.x1 - g.x0) / g.k, (g.y1 - g.y0) / g.k, it.key); } };
  function save(keys) {
    for (const k of keys.ink) T.store.set('ink:' + k, peekInk(k) || []);
    for (const k of keys.img) T.store.set('img:' + k, peekImg(k) || []);
  }
  function repaint() { T.ink.redrawAll(); T.pics.renderAll(); }

  // ---------- 囲む ----------
  function ensureSvg() {
    if (svg) return svg;
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'lsv');
    svg.innerHTML = '<path/>';
    document.body.appendChild(svg);
    return svg;
  }
  function down(e) {
    if (path) { if (e.pointerId !== path.id) { clearTimeout(path.timer); stopPath(); path = null; hideSvg(); } return; } // 2本目の指 = 拡大なのでやめる
    clear();
    e.preventDefault();
    e.stopPropagation();
    try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
    path = { id: e.pointerId, pts: [[e.clientX, e.clientY]], x0: e.clientX, y0: e.clientY, moved: false };
    if (clip) path.timer = setTimeout(() => { const p = path; if (p && !p.moved) { path = null; stopPath(); hideSvg(); eat(); showPaste(p.x0, p.y0); } }, LONG);
    ensureSvg().style.display = '';
    draw();
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
  }
  function move(e) {
    if (!path || e.pointerId !== path.id) return;
    e.preventDefault();
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    for (const ev of (list && list.length ? list : [e])) path.pts.push([ev.clientX, ev.clientY]);
    if (Math.hypot(e.clientX - path.x0, e.clientY - path.y0) > 8) { path.moved = true; clearTimeout(path.timer); }
    draw();
  }
  function up(e) {
    if (!path || e.pointerId !== path.id) return;
    stopPath();
    const p = path;
    path = null;
    clearTimeout(p.timer);
    hideSvg();
    if (!p.moved && ate === p.id) eat(); // 選ぶのをやめるために押したので、下の行(予定の入力など)は開かない
    if (!p.moved) { const id = lockedAt(p.x0, p.y0); if (id) { eat(); showKeys([id]); } return; }
    if (p.pts.length < 3) return;
    T.app.suppressClick();
    pick(p.pts);
  }
  function stopPath() {
    removeEventListener('pointermove', move, true);
    removeEventListener('pointerup', up, true);
    removeEventListener('pointercancel', up, true);
  }
  function draw() {
    const d = path.pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('');
    svg.firstChild.setAttribute('d', d + (path.pts.length > 2 ? 'Z' : ''));
  }
  function hideSvg() { if (svg) svg.style.display = 'none'; }

  // 囲んだ中の線と写真を選ぶ
  function pick(poly) {
    const R = regs(), items = [], locked = new Set();
    const take = (it) => { if (it.o.lk) locked.add(it.o.lk); else items.push(it); };
    for (const [key, g] of R) {
      for (const st of (peekInk(key) || [])) {
        const p = st.p;
        for (let i = 0; i < p.length; i += 2) if (inside(poly, g.ox + p[i] * g.k, g.oy + p[i + 1] * g.k)) { take({ kind: 'ink', key, o: st }); break; }
      }
      for (const im of (peekImg(key) || [])) {
        const x0 = g.ox + im.x * g.k, y0 = g.oy + im.y * g.k, x1 = x0 + im.w * g.k, y1 = y0 + im.h * g.k;
        const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, (y0 + y1) / 2]];
        if (pts.some(q => inside(poly, q[0], q[1])) || poly.some(q => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1)) take({ kind: 'img', key, o: im });
      }
    }
    if (items.length) select(items);
    else if (locked.size) showKeys([...locked]); // ロックしたものだけ囲んだ: 鍵を出す
  }

  // ---------- 選んだ四角と帯 ----------
  function select(items) {
    sel = { items };
    if (!box) {
      box = document.createElement('div');
      box.className = 'lsbox';
      box.dataset.nodraw = '';
      box.innerHTML = ['nw', 'ne', 'sw', 'se'].map(c => `<span class="lsh ${c}" data-c="${c}"></span>`).join('');
      box.addEventListener('pointerdown', boxDown);
      document.body.appendChild(box);
      bar = document.createElement('div');
      bar.className = 'lsbar';
      bar.dataset.nodraw = '';
      bar.addEventListener('pointerdown', e => { e.stopPropagation(); });
      bar.addEventListener('pointerup', barUp);
      document.body.appendChild(bar);
    }
    barMain();
    refresh();
  }
  const btn = (a, label, extra = '') => `<button type="button" data-ls="${a}"${extra}>${label}</button>`;
  function barMain() {
    const hasInk = sel && sel.items.some(it => it.kind === 'ink');
    bar.innerHTML = btn('cut', '切り取り') + btn('copy', 'コピー') + btn('del', '削除') + (hasInk ? btn('color', '<i></i>色') : '') + btn('lock', T.icon.lock + 'ロック');
    bar.classList.remove('colors');
    const i = bar.querySelector('[data-ls=color] i'); if (i) i.style.background = (sel.items.find(it => it.kind === 'ink') || {}).o.c;
  }
  function barColors() {
    bar.innerHTML = T.ink.PALETTE.map(c => `<button type="button" data-ls="c" data-c="${c}" aria-label="色 ${c}"><i style="background:${c}"></i></button>`).join('');
    bar.classList.add('colors');
    place();
  }
  // 四角と帯を、選んでいるものに合わせて置きなおす(拡大・画面の大きさが変わったときも)
  function refresh() {
    placeKeys();
    if (!sel || !box) return;
    const b = bbox(sel.items, regs());
    if (!b) { clear(); return; }
    sel.b = [b[0] - 6, b[1] - 6, b[2] + 6, b[3] + 6];
    place();
  }
  // 帯を出してよい右はしと下はし(時計の帯・下の道具の列にかからないように)
  const edges = () => [document.querySelector('.vp').getBoundingClientRect().right - T.app.safeR() - 6, document.getElementById('dock').getBoundingClientRect().top - 6];
  function place() {
    const [x0, y0, x1, y1] = sel.b;
    Object.assign(box.style, { display: '', left: x0 + 'px', top: y0 + 'px', width: (x1 - x0) + 'px', height: (y1 - y0) + 'px' });
    bar.style.display = '';
    const bw = bar.offsetWidth, bh = bar.offsetHeight;
    const [lim, low] = edges();
    let bx = Math.max(6, Math.min(lim - bw, x0)), by = y0 - bh - 10;
    if (by < 50) by = y1 + 10; // 上に入らなければ下に
    if (by + bh > low) by = Math.max(50, y0 + 10);
    Object.assign(bar.style, { left: bx + 'px', top: by + 'px' });
  }
  function clear() {
    sel = null;
    op = null;
    if (box) box.style.display = 'none';
    if (bar) bar.style.display = 'none';
    hideSvg();
  }

  // ---------- 動かす・大きさを変える ----------
  function boxDown(e) {
    if (!sel) return;
    e.preventDefault();
    e.stopPropagation();
    try { box.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
    const R = regs(), c = e.target.dataset.c;
    op = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY, R, snap: snapshot(R), c,
      orig: sel.items.map(it => clone(it.o)), b: sel.b.slice(), moved: false
    };
    if (c) { const [x0, y0, x1, y1] = op.b; op.ax = c.includes('w') ? x1 : x0; op.ay = c.includes('n') ? y1 : y0; op.cx = c.includes('w') ? x0 : x1; op.cy = c.includes('n') ? y0 : y1; }
    bar.style.display = 'none';
    box.onpointermove = boxMove;
    box.onpointerup = box.onpointercancel = boxUp;
  }
  function boxMove(e) {
    if (!op || e.pointerId !== op.id) return;
    e.preventDefault();
    const dx = e.clientX - op.x0, dy = e.clientY - op.y0;
    if (!op.moved && Math.hypot(dx, dy) < 3) return;
    op.moved = true;
    if (op.c) { // 大きさ: 向かいの角を止めて、同じ比で
      const vx = op.cx - op.ax, vy = op.cy - op.ay, L = vx * vx + vy * vy || 1;
      op.f = Math.max(0.1, ((e.clientX - op.ax) * vx + (e.clientY - op.ay) * vy) / L);
    }
    apply(dx, dy);
    T.ink.redrawAll(); T.pics.renderAll();
    const R = op.R;
    const b = bbox(sel.items, R);
    if (b) { sel.b = [b[0] - 6, b[1] - 6, b[2] + 6, b[3] + 6]; Object.assign(box.style, { left: sel.b[0] + 'px', top: sel.b[1] + 'px', width: (sel.b[2] - sel.b[0]) + 'px', height: (sel.b[3] - sel.b[1]) + 'px' }); }
  }
  // 元の位置から、動かした分・大きくした分を当てる(場所はまだ元のまま)
  function apply(dx, dy) {
    const R = op.R;
    sel.items.forEach((it, n) => {
      const g = R.get(it.key), o0 = op.orig[n];
      const tx = x => op.c ? op.ax + (x - op.ax) * op.f : x + dx;
      const ty = y => op.c ? op.ay + (y - op.ay) * op.f : y + dy;
      if (it.kind === 'ink') {
        const p = it.o.p;
        for (let i = 0; i < p.length; i += 2) { p[i] = r2((tx(g.ox + o0.p[i] * g.k) - g.ox) / g.k); p[i + 1] = r2((ty(g.oy + o0.p[i + 1] * g.k) - g.oy) / g.k); }
        if (op.c) it.o.w = r2(o0.w * op.f);
      } else {
        const x = tx(g.ox + o0.x * g.k), y = ty(g.oy + o0.y * g.k);
        it.o.x = r2((x - g.ox) / g.k); it.o.y = r2((y - g.oy) / g.k);
        if (op.c) { it.o.w = r2(o0.w * op.f); it.o.h = r2(o0.h * op.f); }
      }
    });
  }
  const r2 = v => Math.round(v * 100) / 100;
  function boxUp(e) {
    if (!op || e.pointerId !== op.id) return;
    box.onpointermove = box.onpointerup = box.onpointercancel = null;
    const o = op;
    op = null;
    T.app.suppressClick();
    if (!o.moved) { place(); return; }
    const keys = rehome(o.R);
    pushUndo(o.snap);
    save(keys);
    repaint();
    refresh();
  }
  // 置いた先の書く場所に付けかえる(ものの真ん中がある場所)。変えた場所の一覧を返す
  function rehome(R) {
    const keys = { ink: new Set(), img: new Set() }, inks = sel.items.filter(it => it.kind === 'ink' && R.get(it.key)), hs = homesOf(R, inks.map(it => bounds(it, R)));
    for (const it of sel.items) {
      const kind = it.kind;
      keys[kind].add(it.key);
      const b = bounds(it, R); if (!b) continue;
      const to = (kind === 'ink' && hs[inks.indexOf(it)]) || regionAt(R, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
      if (!to || to === it.key) continue;
      const g = R.get(it.key), h = R.get(to), f = g.k / h.k;
      const from = (kind === 'ink' ? peekInk : peekImg)(it.key) || [];
      const i = from.indexOf(it.o); if (i >= 0) from.splice(i, 1);
      if (kind === 'ink') {
        const p = it.o.p;
        for (let j = 0; j < p.length; j += 2) { p[j] = r2((g.ox + p[j] * g.k - h.ox) / h.k); p[j + 1] = r2((g.oy + p[j + 1] * g.k - h.oy) / h.k); }
        it.o.w = r2((it.o.w || 2) * f);
      } else {
        const x = g.ox + it.o.x * g.k, y = g.oy + it.o.y * g.k;
        it.o.x = r2((x - h.ox) / h.k); it.o.y = r2((y - h.oy) / h.k); it.o.w = r2(it.o.w * f); it.o.h = r2(it.o.h * f);
      }
      const dst = (kind === 'ink' ? peekInk : peekImg)(to);
      const arr = dst || [];
      arr.push(it.o);
      if (!dst) T.store.set((kind === 'ink' ? 'ink:' : 'img:') + to, arr);
      it.key = to;
      keys[kind].add(to);
    }
    rims(sel.items, R);
    return keys;
  }

  // ---------- 帯の操作 ----------
  function barUp(e) {
    const b = e.target.closest('[data-ls]');
    if (!b || !sel) return;
    e.stopPropagation();
    T.app.suppressClick();
    const a = b.dataset.ls;
    if (a === 'copy') { copy(); clear(); T.toast('コピーしました。なげなわで空いた所を長押しすると貼り付け'); }
    else if (a === 'cut') { copy(); remove(); T.toast('切り取りました。なげなわで空いた所を長押しすると貼り付け'); }
    else if (a === 'del') remove();
    else if (a === 'color') barColors();
    else if (a === 'c') recolor(b.dataset.c);
    else if (a === 'lock') lock();
  }
  function copy() {
    const R = regs(), z = zoomNow(), [bx, by] = sel.b;
    clip = { items: sel.items.map(it => {
      const g = R.get(it.key), o = clone(it.o);
      if (it.kind === 'ink') {
        for (let i = 0; i < o.p.length; i += 2) { o.p[i] = (g.ox + o.p[i] * g.k - bx) / z; o.p[i + 1] = (g.oy + o.p[i + 1] * g.k - by) / z; }
        o.w = (o.w || 2) * g.k / z;
        return { kind: 'ink', o };
      }
      const src = T.store.peek('pic:' + o.id);
      o.x = (g.ox + o.x * g.k - bx) / z; o.y = (g.oy + o.y * g.k - by) / z; o.w = o.w * g.k / z; o.h = o.h * g.k / z;
      return { kind: 'img', o, src };
    }) };
  }
  function remove() {
    const R = regs(), s = snapshot(R), keys = { ink: new Set(), img: new Set() };
    for (const it of sel.items) {
      const arr = (it.kind === 'ink' ? peekInk : peekImg)(it.key) || [];
      const i = arr.indexOf(it.o); if (i >= 0) arr.splice(i, 1);
      keys[it.kind].add(it.key);
    }
    pushUndo(s);
    save(keys);
    clear();
    repaint();
  }
  function recolor(c) {
    const R = regs(), s = snapshot(R), keys = { ink: new Set(), img: new Set() };
    for (const it of sel.items) if (it.kind === 'ink') { it.o.c = c; keys.ink.add(it.key); }
    pushUndo(s);
    save(keys);
    T.ink.redrawAll();
    barMain();
    place();
  }

  // ---------- 貼り付け ----------
  function showPaste(x, y) {
    if (!bar) select([]), clear();
    sel = null;
    bar.innerHTML = btn('paste', '貼り付け');
    bar.classList.remove('colors');
    bar.style.display = '';
    const [lim] = edges();
    Object.assign(bar.style, { left: Math.max(6, Math.min(lim - bar.offsetWidth, x - bar.offsetWidth / 2)) + 'px', top: Math.max(50, y - bar.offsetHeight - 14) + 'px' });
    bar.onpointerup = e => {
      if (!e.target.closest('[data-ls=paste]')) return;
      e.stopPropagation();
      bar.onpointerup = null;
      T.app.suppressClick();
      paste(x, y);
    };
  }
  function paste(px, py) {
    if (!clip) return;
    const R = regs(), z = zoomNow(), s = snapshot(R), keys = { ink: new Set(), img: new Set() }, items = [];
    const inks = clip.items.filter(c => c.kind === 'ink'), hs = homesOf(R, inks.map(c => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < c.o.p.length; i += 2) { const x = px + c.o.p[i] * z, y = py + c.o.p[i + 1] * z; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; } return b; }));
    for (const c of clip.items) {
      const o = clone(c.o);
      let cx, cy;
      if (c.kind === 'ink') {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < o.p.length; i += 2) { const x = px + o.p[i] * z, y = py + o.p[i + 1] * z; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
      } else { cx = px + (o.x + o.w / 2) * z; cy = py + (o.y + o.h / 2) * z; }
      const key = (c.kind === 'ink' && hs[inks.indexOf(c)]) || regionAt(R, cx, cy); if (!key) continue;
      const g = R.get(key);
      if (c.kind === 'ink') {
        for (let i = 0; i < o.p.length; i += 2) { o.p[i] = r2((px + o.p[i] * z - g.ox) / g.k); o.p[i + 1] = r2((py + o.p[i + 1] * z - g.oy) / g.k); }
        o.w = r2(o.w * z / g.k);
      } else {
        if (!c.src) continue;
        o.id = T.uid();
        T.store.set('pic:' + o.id, c.src);
        o.x = r2((px + o.x * z - g.ox) / g.k); o.y = r2((py + o.y * z - g.oy) / g.k); o.w = r2(o.w * z / g.k); o.h = r2(o.h * z / g.k);
      }
      const get = c.kind === 'ink' ? peekInk : peekImg, arr = get(key) || [];
      arr.push(o);
      if (!get(key)) T.store.set((c.kind === 'ink' ? 'ink:' : 'img:') + key, arr);
      keys[c.kind].add(key);
      items.push({ kind: c.kind, key, o });
    }
    bar.onpointerup = null;
    rims(items, R);
    pushUndo(s);
    save(keys);
    repaint();
    if (items.length) select(items); else clear();
  }

  // ---------- ロック ----------
  function lock() {
    const R = regs(), s = snapshot(R), ks = { ink: new Set(), img: new Set() }, id = T.uid();
    for (const it of sel.items) { it.o.lk = id; ks[it.kind].add(it.key); }
    pushUndo(s);
    save(ks);
    clear();
    T.toast('ロックしました。なげなわで触れると鍵が出て、押すと解除できます');
  }
  // ロックの仲間(同じ id)を、見えている場所から集める
  function group(id, R) {
    const out = [];
    for (const key of R.keys()) {
      for (const st of (peekInk(key) || [])) if (st.lk === id) out.push({ kind: 'ink', key, o: st });
      for (const im of (peekImg(key) || [])) if (im.lk === id) out.push({ kind: 'img', key, o: im });
    }
    return out;
  }
  // 画面の点の下にあるロックしたもの(線は近く 12px まで)
  function lockedAt(x, y) {
    const R = regs();
    for (const [key, g] of R) {
      for (const im of (peekImg(key) || [])) if (im.lk) {
        const x0 = g.ox + im.x * g.k, y0 = g.oy + im.y * g.k;
        if (x >= x0 && x <= x0 + im.w * g.k && y >= y0 && y <= y0 + im.h * g.k) return im.lk;
      }
      for (const st of (peekInk(key) || [])) if (st.lk) {
        const p = st.p, r = 12 + (st.f ? T.ink.girth(st) : st.w || 2) * g.k / 2;
        for (let i = 0; i < p.length; i += 2) if (Math.hypot(g.ox + p[i] * g.k - x, g.oy + p[i + 1] * g.k - y) <= r) return st.lk;
      }
    }
    return null;
  }
  let keepId = null;     // 鍵を出したタッチ(そのタッチでは消さない)
  function showKeys(ids, pid = null) {
    hideKeys();
    keepId = pid;
    clear();
    for (const id of ids) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'lskey';
      el.dataset.nodraw = '';
      el.setAttribute('aria-label', 'ロックを解除');
      el.innerHTML = T.icon.lock;
      el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
      el.addEventListener('pointerup', e => { e.stopPropagation(); T.app.suppressClick(); unlock(id); });
      document.body.appendChild(el);
      keys.push({ id, el });
    }
    placeKeys();
  }
  function placeKeys() {
    if (!keys.length) return;
    const R = regs();
    for (const k of keys) {
      const b = bbox(group(k.id, R), R);
      if (!b) { k.el.style.display = 'none'; continue; }
      const x = Math.min(innerWidth - T.app.safeR() - 44, Math.max(6, b[2] + 4)), y = Math.max(50, b[1] - 46); // 押す所(まわり8px)が、ものに重ならない位置
      Object.assign(k.el.style, { display: '', left: x + 'px', top: y + 'px' });
    }
  }
  function hideKeys() { keys.forEach(k => k.el.remove()); keys = []; }
  function unlock(id) {
    const R = regs(), s = snapshot(R), items = group(id, R), ks = { ink: new Set(), img: new Set() };
    for (const it of items) { delete it.o.lk; ks[it.kind].add(it.key); }
    pushUndo(s);
    save(ks);
    hideKeys();
    if (items.length && T.state.tool !== 'eraser') select(items); // 消しゴムのときは選ばない(選ぶ四角が線をおおって、消せなくなる)
    T.toast('ロックを解除しました');
  }

  // 四角と帯の外にさわったら選ぶのをやめる(なげなわのままなら、そのまま次を囲める)
  document.addEventListener('pointerdown', e => {
    let hid = false;
    if (keys.length && !e.target.closest('.lskey') && e.pointerId !== keepId) { hideKeys(); hid = true; }
    ate = hid ? e.pointerId : null;
    if (!box && !bar) return;
    if ((box && box.contains(e.target)) || (bar && bar.contains(e.target))) return;
    if (sel || (bar && bar.style.display !== 'none')) { if (bar) bar.onpointerup = null; clear(); ate = e.pointerId; }
  }, true);

  return { down, clear: () => { clear(); hideKeys(); }, refresh, showKeys, active: () => !!sel, hasClip: () => !!clip, _sel: () => sel };
})();
