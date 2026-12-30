/* 写真を貼る
   ・ページの中の書く場所(data-ink の週の行・月の週・日の時間割・メモ欄)に、ドラッグ&ドロップか「写真」ボタンで貼る
   ・位置と大きさは手書きの線と同じく、場所の左上からの座標で、幅 408(data-w0 で変更可)を基準にして持つ
       img:<場所> = [{ id, x, y, w, h }]   pic:<id> = 長い辺 1600px までに縮めた JPEG(dataURL)
     画面には幅に対する割合(%)で置くので、開いた画面と閉じた画面で同じ場所に出る(描きなおし不要)
   ・写真は線の下。ペンは写真の上にも書ける。選ぶ・動かす・大きさ・外すは指(とマウス) */
'use strict';
T.pics = (function () {
  const W0 = 408, MAX = 1600, Q = 0.85, MIN_W = 24;
  const REG = '.pb [data-ink]';
  let sel = null;      // 選んでいる写真(.pic)
  let act = null;      // 動かしている途中
  let tap = null;      // 拡大中に、選んでいない写真に触れた指
  let over = null, overT = 0;   // ドラッグ中に光らせている場所
  let pickKey = null, input = null;
  const trash = [];    // 外した写真(元に戻せる間はデータを残し、画面が変わったら消す)

  const list = key => T.store.peek('img:' + key) || [];
  const w0 = el => +el.dataset.w0 || W0;
  const pct = (v, el) => (v / w0(el) * 100).toFixed(4) + '%';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const r1 = v => Math.round(v * 10) / 10;
  const regionOf = key => [...document.querySelectorAll(REG)].find(el => el.dataset.ink === key) || null;

  // 表示する場所の写真を、描く前に読み込んでおく
  async function preload(keys) {
    const lists = await Promise.all(keys.map(k => T.store.get('img:' + k, [])));
    await Promise.all(lists.flat().map(p => T.store.get('pic:' + p.id)));
  }

  // めくる写し用: 写真を先に読み終えておく(新しいものから 8枚まで)
  const bank = new Map();
  async function warm(keys) {
    const ids = [...new Set(keys.flatMap(k => list(k).map(p => p.id)))].filter(id => T.store.peek('pic:' + id));
    await Promise.all(ids.map(id => {
      const src = T.store.peek('pic:' + id), old = bank.get(id);
      if (old && old.src === src) return null;
      const im = new Image();
      im.src = src;
      bank.set(id, im);
      return im.decode().catch(() => {});
    }));
    while (bank.size > Math.max(8, ids.length)) bank.delete(bank.keys().next().value);
  }
  const image = d => [bank.get(d.dataset.pic), d.querySelector('img')].find(im => im && im.complete && im.naturalWidth) || null;

  // 場所の中での位置(margin-top の % は幅に対する割合なので、縦も幅を基準にできる)
  function put(d, p, el) {
    d.style.top = (el.dataset.dy || 0) + 'px';
    d.style.left = el.dataset.dx ? `calc(${pct(p.x, el)} + ${el.dataset.dx}px)` : pct(p.x, el);
    d.style.marginTop = pct(p.y, el);
    d.style.width = pct(p.w, el);
    d.style.aspectRatio = `${p.w} / ${p.h}`;
  }
  function make(p, el) {
    const src = T.store.peek('pic:' + p.id);
    if (!src) return null;
    const d = document.createElement('div');
    d.className = 'pic';
    d.dataset.pic = p.id;
    d.setAttribute('role', 'img');
    d.setAttribute('aria-label', '貼った写真');
    const im = document.createElement('img');
    im.src = src;
    im.alt = '';
    im.draggable = false;
    d.appendChild(im);
    put(d, p, el);
    el.appendChild(d);
    return d;
  }
  // ページ(.pb)の中の写真を置きなおす
  function render(root) {
    if (sel && root.contains(sel)) sel = null;
    root.querySelectorAll('.pic').forEach(d => d.remove());
    for (const el of root.querySelectorAll('[data-ink]')) for (const p of list(el.dataset.ink)) make(p, el);
  }
  const renderAll = () => document.querySelectorAll('.pb').forEach(render);

  // 写真の一覧を変える(「一つ戻る」で前の一覧に、「一つ進む」で変えたあとの一覧に。押すたびに入れかわる)
  function setList(key, arr) {
    let before = list(key);
    T.store.set('img:' + key, arr);
    T.ink.pushUndo({
      t: 'fn',
      fn() {
        const now = list(key);
        now.filter(q => !before.some(b => b.id === q.id)).forEach(q => trash.push({ key, id: q.id }));
        T.store.set('img:' + key, before);
        before = now;
        renderAll();
      }
    });
  }
  const toss = (key, ids) => ids.forEach(id => trash.push({ key, id })); // ページごと消した写真
  // 元に戻せなくなった(画面が変わった)ので、外した写真のデータを消す
  function purge() {
    while (trash.length) {
      const { key, id } = trash.pop();
      if (!list(key).some(q => q.id === id)) T.store.set('pic:' + id, undefined);
    }
  }

  // 画像を縮めて JPEG にする(長い辺 1600px まで。透明な部分は白)。表紙は max を大きく
  function shrink(file, max = MAX) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
        const w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, w, h);
        g.drawImage(im, 0, 0, w, h);
        URL.revokeObjectURL(u);
        res({ url: c.toDataURL('image/jpeg', Q), w, h });
      };
      im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('decode')); };
      im.src = u;
    });
  }
  const isImage = f => /^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|gif|webp)$/i.test(f.name);

  // 写真を足す。at は落とした位置(画面の座標)。ないときはメモ欄の左上から少しずつずらして置く
  async function add(el, files, at) {
    const imgs = [...files].filter(isImage);
    if (!imgs.length) { T.toast('画像だけ貼れます'); return; }
    const key = el.dataset.ink;
    let n = 0, last = null;
    for (const f of imgs) {
      let src;
      try { src = await shrink(f); } catch (e) { T.toast('この画像は読み込めませんでした'); continue; }
      const cur = regionOf(key) || el;
      const r = cur.getBoundingClientRect(), s = r.width / w0(cur), W = w0(cur), H = r.height / s, ratio = src.w / src.h;
      // 大きい場所(メモ欄)は幅の半分ほど、小さい場所(週の行など)は高さに合わせる
      const w = Math.max(MIN_W, Math.min(W * 0.56, (H - 8) * ratio)), h = w / ratio;
      let x, y;
      if (at) { x = (at[0] - r.left) / s - (+cur.dataset.dx || 0) / cur.offsetWidth * W - w / 2 + n * 12; y = (at[1] - r.top) / s - (+cur.dataset.dy || 0) / cur.offsetWidth * W - h / 2 + n * 12; }
      else { const k = list(key).length + n; x = W * 0.04 + k * 12; y = W * 0.05 + k * 12; }
      const p = { id: T.uid(), x: r1(clamp(x, 0, W - w)), y: r1(clamp(y, 0, H - h)), w: r1(w), h: r1(h) };
      T.store.set('pic:' + p.id, src.url);
      setList(key, list(key).concat([p]));
      last = make(p, cur);
      n++;
    }
    if (last) select(last);
  }

  // 選ぶ: 点線の枠・× で外す・右下の丸で大きさ
  function select(d) {
    deselect();
    sel = d;
    d.classList.add('sel');
    d.insertAdjacentHTML('beforeend',
      `<button class="pic-x" data-act="picDel" aria-label="写真を外す">${T.icon.close}</button>` +
      '<button class="pic-h" tabindex="-1" aria-label="大きさを変える(ドラッグ)"></button>');
  }
  function deselect() {
    if (!sel) return;
    sel.classList.remove('sel');
    sel.querySelectorAll('.pic-x, .pic-h').forEach(b => b.remove());
    sel = null;
  }
  function del() {
    if (!sel) return;
    const d = sel, el = d.parentElement, key = el.dataset.ink, id = d.dataset.pic;
    deselect();
    setList(key, list(key).filter(q => q.id !== id));
    trash.push({ key, id });
    d.remove();
    T.toast('写真を外しました(元に戻すで戻せます)');
  }

  // 指・マウスで写真を選ぶ・動かす・大きさを変える。ペンは写真の上でも書く(ここでは何もしない)
  function pinchAbort() {
    tap = null;
    if (!act) return;
    put(act.d, act.p0, act.el);
    if (act.was === false && sel === act.d) deselect();
    act = null;
  }
  function down(e) {
    if (e.button > 0) return;
    if (e.pointerType === 'touch' && ((act && e.pointerId !== act.pid) || (tap && e.pointerId !== tap.id))) { pinchAbort(); return; } // 2本目の指
    const d = e.target.closest && e.target.closest('.pb .pic');
    if (d && e.target.closest('.pic-h')) { start(e, d, 'size'); return; }
    if (d && e.target.closest('.pic-x')) return; // 外すのはクリックで
    if (d && e.pointerType !== 'pen') { // ロックした写真: 動かさず、鍵を出す(鍵を押すと解除)
      const q = list(d.parentElement.dataset.ink).find(x => x.id === d.dataset.pic);
      if (q && q.lk) { e.preventDefault(); e.stopPropagation(); if (sel) deselect(); if (T.lasso) T.lasso.showKeys([q.lk], e.pointerId); T.app.suppressClick(700); return; }
    }
    if (d && e.pointerType !== 'pen' && !(e.pointerType === 'touch' && T.app.penActive())) {
      // 拡大中: 選んでいない写真はつかまない(指はページを動かす)。動かさずに離したら選ぶ
      if (d !== sel && document.getElementById('app').classList.contains('zoomed')) {
        if (sel) deselect();
        tap = { id: e.pointerId, x: e.clientX, y: e.clientY, d };
        return;
      }
      const was = d === sel;
      if (!was) select(d);
      start(e, d, 'move');
      if (act) act.was = was;
      return;
    }
    if (sel) deselect(); // ほかの所にさわったら、選ぶのをやめる
  }
  function start(e, d, mode) {
    const el = d.parentElement, key = el.dataset.ink, p = list(key).find(q => q.id === d.dataset.pic);
    if (!p) return;
    e.preventDefault();
    e.stopPropagation(); // 線を書かない・ページをめくらない
    const r = el.getBoundingClientRect(), s = r.width / w0(el);
    act = { mode, pid: e.pointerId, sx: e.clientX, sy: e.clientY, d, el, key, s, W: w0(el), H: r.height / s, p0: { ...p }, cur: { ...p }, moved: false };
    try { d.setPointerCapture(e.pointerId); } catch (err) { /* なくてもよい */ }
  }
  function move(e) {
    if (!act || e.pointerId !== act.pid) return;
    e.preventDefault();
    const dx = (e.clientX - act.sx) / act.s, dy = (e.clientY - act.sy) / act.s;
    if (!act.moved && Math.hypot(e.clientX - act.sx, e.clientY - act.sy) < 3) return;
    act.moved = true;
    const { p0: p, cur: c, W, H } = act;
    if (act.mode === 'move') {
      c.x = clamp(p.x + dx, 0, W - p.w);
      c.y = clamp(p.y + dy, 0, H - p.h);
    } else {
      const ratio = p.w / p.h;
      c.w = clamp(p.w + (dx + dy * ratio) / 2, MIN_W, Math.min(W - p.x, (H - p.y) * ratio));
      c.h = c.w / ratio;
    }
    put(act.d, c, act.el);
  }
  function up(e) {
    if (tap && e.pointerId === tap.id) {
      const t = tap;
      tap = null;
      if (Math.hypot(e.clientX - t.x, e.clientY - t.y) < 8 && t.d.isConnected) { select(t.d); T.app.suppressClick(); }
    }
    if (!act || e.pointerId !== act.pid) return;
    const a = act;
    act = null;
    if (!a.moved) return;
    T.app.suppressClick();
    const c = { id: a.cur.id, x: r1(a.cur.x), y: r1(a.cur.y), w: r1(a.cur.w), h: r1(a.cur.h) };
    setList(a.key, list(a.key).map(q => (q.id === c.id ? c : q)));
  }
  // 2本指で拡大しはじめたときなど: 元の位置に戻す
  function cancel(e) {
    if (tap && e.pointerId === tap.id) tap = null;
    if (!act || e.pointerId !== act.pid) return;
    put(act.d, act.p0, act.el);
    act = null;
  }

  // ドラッグ&ドロップ: 置ける場所を赤い点線で光らせる
  const hasFiles = e => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  function hilite(el) {
    clearTimeout(overT);
    if (el !== over) {
      if (over) over.classList.remove('drop-on', 'big');
      over = el;
      if (el) el.classList.add('drop-on', ...(el.getBoundingClientRect().height > 140 ? ['big'] : []));
    }
    if (el) overT = setTimeout(() => hilite(null), 400); // ドラッグが外に出たら消す(dragover は動かなくても続けて届く)
  }
  function dragover(e) {
    if (!hasFiles(e)) return;
    e.preventDefault(); // 置ける場所以外でも、ブラウザが画像を開いてしまわないように
    const el = e.target.closest && e.target.closest(REG);
    e.dataTransfer.dropEffect = el ? 'copy' : 'none';
    hilite(el);
  }
  function drop(e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const el = e.target.closest && e.target.closest(REG);
    hilite(null);
    if (el) add(el, e.dataTransfer.files, [e.clientX, e.clientY]);
  }

  // 「写真」ボタン: 写真アプリから選ぶ・カメラで撮る。そのページのメモ欄に貼る
  function pick(btn) {
    const pg = btn.closest('.pg') || T.app.page(); // 下の道具箱から: いま見ているページ(見開きは右のメモ)
    const el = pg.querySelector('.pb .notes[data-ink]') || pg.querySelector(REG);
    if (!el) return;
    pickKey = el.dataset.ink;
    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.hidden = true;
      input.className = 'pic-in';
      input.addEventListener('change', () => {
        const target = regionOf(pickKey);
        if (target && input.files.length) add(target, input.files, null);
        input.value = '';
      });
      document.body.appendChild(input);
    }
    input.click();
  }

  // 2本目の指 = 拡大・縮小: つかんだ写真を元に戻し、このタッチで選んだのなら選ぶのもやめる
  document.addEventListener('touchstart', e => {
    if (e.touches.length < 2) return;
    pinchAbort();
  }, true);
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener('dragover', dragover);
  document.addEventListener('drop', drop);

  return { toss, letGo: pinchAbort, warm, image, preload, render, renderAll, purge, pick, del, add, deselect, shrink, isImage };
})();
