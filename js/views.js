/* 画面の中身。各画面は left(左ページ)・right(右ページ=メモ)・keys(手書きの保存キー)を持つ */
'use strict';
(function () {
  const esc = T.esc, pad = T.pad;
  const TABS = [['month', '月', 'MONTH'], ['week', '週', 'WEEK'], ['day', '日', 'DAY'], ['todo', 'ToDo', 'ToDo'], ['year', '年', 'YEAR']];
  const tabs = (cur, cls) => `<nav class="${cls || 'tabs'}" aria-label="ページ切替">` +
    TABS.map(([k, l]) => `<button class="nav${k === cur ? ' on' : ''}" data-act="tab" data-v="${k}"${k === cur ? ' aria-current="page"' : ''}><span class="jp jpc">${l}</span></button>`).join('') + '</nav>';

  // ページの上に出る見出しのつめ
  const topTabs = cur => TABS.map(([k, l, en]) => `<button class="tt${k === cur ? ' on' : ''}" data-act="tab" data-v="${k}"${k === cur ? ' aria-current="page"' : ''} aria-label="${l}"><span class="mono">${en}</span></button>`).join('');

  // 閉じた画面のページのいちばん下: 左右どちらのページかの印(●○)。紙の一部なので、いっしょにめくれる。押してもめくれる
  const FOOT = { week: ['1週間', 'この週のメモ'], day: ['時間割', 'この日のメモ'], todo: ['ToDo', 'メモ帳'], year: ['1年', 'この年のメモ'] };
  function foot(c, side) {
    const f = c.single && FOOT[T.state.view]; // 月はカレンダーだけなので、印はなし
    if (!f) return '';
    const L = side === 'L';
    return `<div class="foot"><button class="dots" data-act="flip" aria-label="${f[L ? 1 : 0]}へめくる"><i${L ? ' class="on"' : ''}></i><i${L ? '' : ' class="on"'}></i></button></div>`;
  }

  // 下の列の月の数字: 表示中の年の 1〜12月と TODO・MEMO。今いる月は黒い丸、今日の月にオレンジの点
  function index(c) {
    const S = T.state, base = T.parse(S.view === 'week' ? T.weekStart(S.date) : S.date), y = base.getFullYear();
    const cur = S.view === 'todo' || S.view === 'year' ? -1 : base.getMonth(), td = T.parse(c.today), tm = td.getFullYear() === y ? td.getMonth() : -1;
    let h = `<span class="y mono">${y}</span>`;
    for (let m = 0; m < 12; m++) {
      h += `<button class="m${m === cur ? ' on' : ''}${m === tm ? ' today' : ''}" data-act="month" data-y="${y}" data-m="${m}" aria-label="${y}年${m + 1}月${m === tm ? '(今月)' : ''}"${m === cur ? ' aria-current="true"' : ''}>${m + 1}</button>`;
    }
    const memo = c.single && S.side === 'R';
    const s = (side, label, on, ja) => `<button class="m s${on ? ' on' : ''}" data-act="tab" data-v="todo" data-side="${side}" aria-label="${ja}"${on ? ' aria-current="true"' : ''}><span>${label}</span></button>`;
    return h + '<span class="gap"></span>' + s('L', 'TODO', S.view === 'todo' && !memo, 'ToDo') + s('R', 'MEMO', S.view === 'todo' && memo, '日付のないメモ帳');
  }

  const arrows = (unit, extra) => `<div class="arrs">${extra || ''}<button class="arr" data-act="prev" aria-label="前の${unit}">${T.icon.prev}</button><button class="arr" data-act="next" aria-label="次の${unit}">${T.icon.next}</button></div>`;

  // やること・メモの1行
  const sgOf = it => it.kind === 'note' ? '―' : it.done ? '×' : it.important ? '!' : '・';
  const cls = it => it.kind !== 'task' ? '' : it.done ? ' done' : it.important ? ' imp' : '';
  const sgEl = it => it.kind === 'task'
    ? `<button class="sg" data-act="toggle" data-id="${it.id}" aria-label="${it.done ? '済みを取り消す' : '済みにする'}">${sgOf(it)}</button>`
    : `<span class="sg">${sgOf(it)}</span>`;
  const body = (it, h) => it.ink ? T.ink.svg(it.ink, h || 20) : `<span class="tx">${esc(it.title)}</span>`;
  const itemLine = it => `<p class="it${cls(it)}">${sgEl(it)}<span class="tw" data-act="edit" data-id="${it.id}">${body(it)}</span></p>`;
  // 予定の印: 点の数と並び = Google の色(0 = 手帳で書いた予定と、メインのカレンダーの色)、塗り = 終日・線だけ = 時刻のある予定
  // [点の半径, 点の真ん中 …](12×12 の中)。1つだけのときは、やることの「・」とまぎれないように少し大きく
  const SHAPE = [[2.7, 6, 6], [2.1, 2.9, 6, 9.1, 6], [2.1, 6, 2.9, 6, 9.1], [2.1, 3.2, 8.8, 8.8, 3.2], [2.1, 3.2, 3.2, 8.8, 8.8], [2.1, 6, 3.1, 2.9, 8.6, 9.1, 8.6], [2.1, 6, 8.9, 2.9, 3.4, 9.1, 3.4], [2.1, 3, 3, 9, 3, 3, 9, 9, 9],
    [1.6, 1.7, 6, 6, 6, 10.3, 6], [1.6, 6, 1.7, 6, 6, 6, 10.3], [1.8, 6, 1.8, 1.8, 6, 10.2, 6, 6, 10.2], [1.6, 2, 2, 10, 2, 6, 6, 2, 10, 10, 10]].map(([r, ...p]) => {
    let d = '';
    for (let i = 0; i < p.length; i += 2) d += `M${+(p[i] + r).toFixed(1)} ${p[i + 1]}a${r} ${r} 0 1 1 ${-2 * r} 0a${r} ${r} 0 1 1 ${2 * r} 0Z`;
    return d;
  });
  const shape = (k, fill) => `<svg class="evm${fill ? ' fill' : ''}" viewBox="0 0 12 12" aria-hidden="true"><path d="${SHAPE[(k || 0) % SHAPE.length]}"/></svg>`;
  const mark = e => shape(e.k, e.allDay);
  const evLine = e => `<p class="it" data-act="ev" data-id="${esc(e.id)}"><span class="sg"${e.allDay ? ' role="img" aria-label="終日"' : ''}>${mark(e)}</span><span class="tw"><span class="tx">${esc(e.title)}</span>${e.allDay ? '' : `<span class="mono tm">${e.start}</span>`}</span></p>`;

  // 画面の下の道具箱(ペン・色・消しゴム・なげなわ・一つ戻る・一つ進む・写真)。どの画面でも、指で拡大しても同じ所に出る
  function dock() {
    const t = T.state.tool, c = T.ink.conf();
    const b = (k, inner, label) => `<button class="tool${k === 'eraser' ? ' er' : k === 'lasso' ? ' ls' : ' pn'}${t === k ? ' on' : ''}" data-act="tool" data-t="${k}" aria-label="${label}" aria-pressed="${t === k}">${inner}</button>`;
    return `${b('pen', T.icon[c.type === 'pen' ? 'tpen' : c.type], T.ink.TYPES[c.type])}<button class="tool cl" data-act="pcolorOpen" aria-label="ペンの色"><span class="swc" style="background:${c.color}"></span></button>${b('eraser', T.icon.eraser, '消しゴム')}${b('lasso', T.icon.lasso, 'なげなわ(囲んで選ぶ)')}${['undo', 'redo'].map(k => `<button class="tool${T.ink.can(k) ? '' : ' off'}" data-act="${k}" aria-label="${k === 'undo' ? '一つ戻る' : '一つ進む'}">${T.icon[k]}</button>`).join('')}<button class="tool" data-act="photo" aria-label="写真を貼る">${T.icon.photo}</button>`;
  }
  // 年・週・日のメモ欄のページ: 1ページ目は今までの場所(nw:日付 など)、2ページ目から ~2, ~3 …
  const npCount = base => T.data.npages[base] || 1;
  const npIndex = base => Math.min((T.state.npi || {})[base] || 0, npCount(base) - 1);
  const pkey = base => { const i = npIndex(base); return i ? base + '~' + (i + 1) : base; };
  // いま見ているメモのページ送り(‹ 1 / 3 ›)。1ページだけのときは出さない(メモ帳はいつも出す)
  const NP = { week: () => 'nw:' + T.weekStart(T.state.date), day: () => 'nd:' + T.state.date, year: () => 'ny:' + T.state.date.slice(0, 4) };
  function pager() {
    const memo = T.state.view === 'todo', base = memo ? '' : NP[T.state.view](), n = memo ? T.data.memos.length : npCount(base), i = memo ? T.state.memo : npIndex(base);
    if (!memo && n < 2) return '';
    const b = (act, label, off, icon) => `<button class="arr" data-act="${act}"${memo ? '' : ` data-b="${base}"`} aria-label="${label}"${off ? ' disabled' : ''}>${icon}</button>`;
    return `<div class="npg">${b(memo ? 'memoPrev' : 'npPrev', '前のページ', i <= 0, T.icon.prev)}<span class="mono">${i + 1} / ${n}</span>${b(memo ? 'memoNext' : 'npNext', '次のページ', i >= n - 1, T.icon.next)}</div>`;
  }
  // いちばん上の段(つめの右): ページ送り・＋ページ・Google・＋予定。どのページでもいつも同じものを出す(閉じた画面は幅が足りないので、ページ送りはメモの見出しの行)
  function tools(c) {
    const S = T.state, v = S.view, g = T.google.label();
    const gl = `<button class="gl" data-act="settings" aria-label="${g.aria}"><span class="mono">GOOGLE</span><span class="jp ${g.cls}">${g.txt}</span></button>`;
    const btn = (act, t) => `<button class="btn" data-act="${act}"><span class="jp jpc">${t}</span></button>`;
    return (c.single || v === 'month' ? '' : pager()) +
      (NP[v] ? `<button class="npa" data-act="npAdd" data-b="${NP[v]()}" aria-label="メモのページを足す"><span class="jp">＋ ページ</span></button>` : '') +
      '<span class="sp"></span>' + gl + (v === 'todo' ? btn('memoAdd', '＋ ページ') : btn('addEvent', '＋ 予定'));
  }
  // メモのページ。o.sub: 閉じた画面で見出しの横に出す日付
  function notes(c, o) {
    if (NP[T.state.view]) o.key = pkey(NP[T.state.view]());
    const nav = c.single ? pager() : '';
    const n = T.app.pages(NP[T.state.view] ? NP[T.state.view]() : '').n;
    const del = n > 1 ? `<button class="pgd" data-act="pageDel" data-b="${NP[T.state.view] ? NP[T.state.view]() : ''}" aria-label="このメモのページを消す">${T.icon.trash}</button>` : '';
    return `<div class="nh"><span class="mono nt">${o.title || 'NOTES'}</span>${c.single && o.sub ? `<span class="mono ns">${o.sub}</span>` : ''}${o.title ? `<span class="jp nl0">${o.label}</span>` : ''}${nav}${del}</div>` +
      `<div class="notes" data-ink="${o.key}" data-free></div>`;
  }

  /* ---------- 週 ---------- */
  function weekRow(d, c) {
    const D = T.parse(d), hol = T.holiday(d), red = D.getDay() === 0 || !!hol;
    const evs = T.data.eventsOn(d).map(evLine).join('');
    const its = T.data.itemsOn(d).map(itemLine).join('');
    return `<div class="row" data-ink="wr:${d}">` +
      `<button class="dl${d === c.today ? ' now' : ''}${hol ? ' hd' : ''}" data-act="day" data-d="${d}" aria-label="${D.getMonth() + 1}月${D.getDate()}日${d === c.today ? '(今日)' : ''}${hol ? ' ' + hol : ''}を開く"><span class="dw${red ? ' red' : ''}">${T.DOW[D.getDay()]}</span><span class="dn${red ? ' red' : ''}">${pad(D.getDate())}</span>${hol ? `<span class="dh jp${hol.length > 5 ? ' lo' : ''}">${hol}</span>` : ''}</button>` +
      `<div class="items" data-act="add" data-d="${d}">${evs}${its}</div>` +
      `<span class="more mono" hidden></span></div>`;
  }
  const week = {
    keys() {
      const sw = T.weekStart(T.state.date), k = [];
      for (let i = 0; i < 7; i++) k.push('wr:' + T.addDays(sw, i));
      return k.concat(pkey('nw:' + sw));
    },
    left(c) {
      const sw = T.weekStart(T.state.date), A = T.parse(sw);
      let rows = '';
      for (let i = 0; i < 7; i++) rows += weekRow(T.addDays(sw, i), c);
      return `<div class="hd wkh"><h1 class="mono big">${A.getMonth() + 1}</h1><div class="mono sub wym"><span>${T.MON[A.getMonth()]}</span><br>${A.getFullYear()}</div>${arrows('週')}</div>` +
        `<div class="wk">${rows}</div>`;
    },
    right(c) {
      const sw = T.weekStart(T.state.date), A = T.parse(sw), B = T.parse(T.addDays(sw, 6));
      return notes(c, { sub: `${T.MON[A.getMonth()]} ${pad(A.getDate())} — ${pad(B.getDate())}` });
    }
  };

  /* ---------- 月 ---------- */
  function monthWeeks() {
    const ms = T.monthStart(T.state.date), me = T.addDays(T.addMonths(ms, 1), -1), out = [];
    for (let s = T.weekStart(ms); s <= me; s = T.addDays(s, 7)) out.push(s);
    return out;
  }
  function monthCell(d, m, c) {
    const D = T.parse(d), hol = T.holiday(d), red = D.getDay() === 0 || !!hol;
    const num = d === c.today ? `<span class="td">${D.getDate()}</span>` : `${D.getDate()}`;
    let h = '';
    for (const e of T.data.eventsOn(d)) {
      h += e.allDay
        ? `<span class="ca">${mark(e)}${esc(e.title)}</span>`
        : `<span class="ce">${mark(e)}<span class="mono ct">${e.start}</span>${esc(e.title)}</span>`;
    }
    for (const it of T.data.itemsOn(d)) {
      const k = cls(it), mark = it.kind === 'task' && it.important && !it.done ? '! ' : '';
      h += it.ink ? `<span class="ch ink${k}">${T.ink.svg(it.ink, 12)}</span>` : `<span class="ch${k}">${mark}${esc(it.title)}</span>`;
    }
    return `<div class="mc${d.slice(0, 7) !== m ? ' mo' : ''}" data-act="day" data-d="${d}" data-cell="${d}"><span class="mn${red ? ' red' : ''}">${num}${hol ? `<span class="hn">${hol}</span>` : ''}</span>${h}<span class="cm mono" hidden></span></div>`;
  }
  // 月は見開き全体(閉じた画面も1ページ)がカレンダー。メモのページはない(週・日だけ)
  const month = {
    full: true,
    keys() { return monthWeeks().flatMap(w => ['mr:' + w, 'mz:' + w].concat(...[0, 1, 2, 3, 4, 5, 6].map(i => ['mc:' + T.addDays(w, i), 'mk:' + T.addDays(w, i)]))).concat('mm:' + T.state.date.slice(0, 7)); },
    left(c) {
      const ms = T.monthStart(T.state.date), A = T.parse(ms), m = ms.slice(0, 7), ws = monthWeeks();
      // 表の高さ(ドットの目の数)。閉じた画面は時計の下から始めるので 30目、開いた画面は 35目か 36目(ドットの間隔はどちらもほかのページと同じ)
      const all = ws.length * (c.single ? Math.floor(30 / ws.length) : Math.ceil(35 / ws.length));
      // 見開き: 右端に上から下まで通しのメモの列を足して 4列 | 4列。折り目が水曜と木曜の境になる
      const wd = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x, i) => `<span${i === 0 ? ' class="red"' : ''}>${x}</span>`).join('') + (c.single ? '' : '<span class="wm">MEMO</span>');
      const rows = ws.map(w => {
        let h = '';
        for (let i = 0; i < 7; i++) h += monthCell(T.addDays(w, i), m, c);
        return `<div class="mr" data-ink="mr:${w}">${h}</div>`;
      }).join('');
      return `<div class="hd"><h1 class="mono big">${A.getMonth() + 1}</h1><div class="mono sub">${T.MON[A.getMonth()]} ${A.getFullYear()}<br>MONTH</div>${arrows('月')}</div>` +
        `<div class="wd" style="--up:${35 - all}">${wd}</div><div class="mg" style="--rows:${all};grid-template-rows:repeat(${ws.length},minmax(0,1fr))">${rows}${c.single ? '' : `<div class="mw" data-ink="mm:${m}"></div>`}</div>`;
    },
    right() { return ''; }
  };

  /* ---------- 日 ---------- */
  // 重なった予定を横に並べる
  function layoutEvents(list) {
    const ev = list.map(e => { const s = T.toMin(e.start); return { e, s, en: Math.max(T.toMin(e.endTime || e.start), s + 30) }; })
      .sort((a, b) => a.s - b.s || b.en - a.en);
    const out = [];
    let group = [], gEnd = -1;
    const flush = () => {
      const cols = [];
      for (const x of group) {
        let i = cols.findIndex(end => end <= x.s);
        if (i < 0) { i = cols.length; cols.push(0); }
        cols[i] = x.en; x.col = i;
      }
      group.forEach(x => { x.cols = cols.length; x.g0 = group[0].s; out.push(x); });
      group = [];
    };
    for (const x of ev) {
      if (group.length && x.s >= gEnd) { flush(); gEnd = -1; }
      group.push(x); gEnd = Math.max(gEnd, x.en);
    }
    if (group.length) flush();
    return out;
  }
  const day = {
    keys() { return ['dg:' + T.state.date, pkey('nd:' + T.state.date)]; },
    left(c) {
      const d = T.state.date, D = T.parse(d), hol = T.holiday(d), red = D.getDay() === 0 || !!hol;
      const evs = T.data.eventsOn(d), all = evs.filter(e => e.allDay), timed = evs.filter(e => !e.allDay);
      const ad = (hol ? `<span class="jp hol">${hol}</span>` : '') + (all.length
        ? all.map(e => `<button class="adb" data-act="ev" data-id="${esc(e.id)}"><span class="jp">${mark(e)}${esc(e.title)}</span></button>`).join('')
        : (hol ? '' : '<span class="jp none">終日の予定なし</span>'));
      // 時間割は 0時〜24時(24時間)。高さ 324 を基準にした % で置く(1時間 = 13)
      const Y = min => 6 + min / 60 * 13;
      const P = y => (y / 324 * 100).toFixed(3) + '%';
      let g = '';
      for (let h = 0; h <= 24; h++) { const y = 6 + h * 13; g += `<div class="hr" style="top:${P(y)}"></div><span class="hl mono" style="top:${P(y)}">${pad(h)}</span>`; }
      const blocks = layoutEvents(timed).map(({ e, s, en, col, cols, g0 }) => {
        let top = Y(Math.max(s, 0)), bot = Y(Math.min(en, 1440));
        if (bot - top < 13) { if (top > 305) top = 305; bot = top + 13; }
        const hgt = bot - top, two = hgt >= 32;
        const time = two && e.endTime ? `${e.start} — ${e.endTime}` : e.start;
        const pos = `top:${P(top)};height:${P(hgt)};left:calc(10.8% + (89.2% - var(--c0)) * ${col} / ${cols});width:calc((89.2% - var(--c0)) / ${cols} - ${cols > 1 ? 3 : 0}px)`;
        return `<div class="eb${two ? '' : ' one'}${g0 < 10 ? ' e0' : ''}" data-act="ev" data-id="${esc(e.id)}" style="${pos}"><span class="mono">${mark(e)} ${time}</span><span class="jp t">${esc(e.title)}</span>${!two && e.note && cols === 1 ? `<span class="jp jpr nt">${esc(e.note)}</span>` : ''}</div>`;
      }).join('');
      const items = T.data.itemsOn(d).map(itemLine).join('');
      return `<div class="hd"><h1 class="mono big${red ? ' red' : ''}">${D.getDate()}</h1><div class="mono sub">${T.DOW[D.getDay()]}<br>${T.MON[D.getMonth()]} ${D.getFullYear()}</div>${arrows('日', '<button class="btn sm" data-act="today"><span class="jp jpc">今日</span></button>')}</div>` +
        `<div class="ad" aria-label="終日の予定">${ad}</div>` +
        `<div class="tg" data-ink="dg:${d}">${g}${blocks}</div>` +
        `<div class="tdh"><span class="mono">TODAY</span><span class="jp jpr lbl">この日のやること</span><button class="plus" data-act="add" data-d="${d}" aria-label="この日のやることを追加">＋</button></div>` +
        `<div class="tl" data-act="add" data-d="${d}">${items || '<p class="empty"><span class="jp">まだありません(タップで追加)</span></p>'}</div>`;
    },
    right(c) {
      const D = T.parse(T.state.date);
      return notes(c, { sub: `${T.MON[D.getMonth()]} ${pad(D.getDate())}` });
    }
  };

  /* ---------- ToDo ---------- */
  const todo = {
    keys() { return ['memo:' + T.data.memos[T.state.memo], 'tl:todo']; },
    left(c) {
      const tasks = T.data.items.filter(i => i.kind === 'task');
      const due = tasks.filter(i => !i.done && i.date).sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
      const some = tasks.filter(i => !i.done && !i.date).sort((a, b) => a.created - b.created);
      const doneAll = tasks.filter(i => i.done);
      const done = doneAll.slice().sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 30);
      const row = it => {
        const warn = !it.done && (it.important || (it.date && it.date < c.today));
        return `<div class="ti${cls(it)}">${sgEl(it)}<span class="tw" data-act="edit" data-id="${it.id}">${body(it, 22)}</span>${it.date ? `<span class="dd${warn ? ' red' : ''}">${it.date.slice(5, 7)}/${it.date.slice(8, 10)}</span>` : ''}</div>`;
      };
      const sec = (en, ja, list) => `<div class="sh"><span class="mono">${en}</span><span class="sj">${ja}</span></div>` +
        (list.length ? list.map(row).join('') : '<p class="empty"><span class="jp">なし</span></p>');
      return '<div class="pgink" data-ink="tl:todo"></div>' +
        `<div class="hd"><h1 class="mono big todo">TO DO</h1><div class="mono sub">${due.length + some.length} OPEN<br>${doneAll.length} DONE</div></div>` +
        `<div class="tdl">${sec('DUE', '期限あり', due)}${sec('SOMEDAY', 'いつか', some)}${sec('DONE', '済み', done)}</div>` +
        `<div class="adds"><button class="add" data-act="addTask"><span class="jp jpc">＋ キーボードで追加</span></button><button class="add" data-act="addInk">${T.icon.pen}<span class="jp jpc">手書きで追加</span></button></div>`;
    },
    right(c) {
      return notes(c, { key: 'memo:' + T.data.memos[T.state.memo], title: 'MEMO', label: '日付のないメモ帳' });
    }
  };

  /* ---------- 年 ---------- */
  // 12か月のカレンダー。日を押すとその日、月の見出しを押すとその月の画面へ。右ページは「この年のメモ」
  const year = {
    keys() { const y = T.state.date.slice(0, 4); return [pkey('ny:' + y), 'yl:' + y].concat(T.MON.map((m, i) => `yc:${y}-${pad(i + 1)}`)); },
    left(c) {
      const y = +T.state.date.slice(0, 4), tm = c.today.slice(0, 4) === String(y) ? +c.today.slice(5, 7) - 1 : -1;
      const wd = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x, i) => `<i${i === 0 ? ' class="red"' : ''}>${x}</i>`).join('');
      let g = '';
      for (let m = 0; m < 12; m++) {
        const first = `${y}-${pad(m + 1)}-01`, st = T.weekStart(first);
        let cells = '';
        for (let i = 0; i < 42; i++) {
          const d = T.addDays(st, i);
          if (d.slice(0, 7) !== first.slice(0, 7)) { cells += '<span></span>'; continue; }
          const red = T.dow(d) === 0 || !!T.holiday(d);
          cells += `<span class="mono${red ? ' red' : ''}${d === c.today ? ' now' : ''}" data-act="day" data-d="${d}">${+d.slice(8)}</span>`;
        }
        g += `<div class="ym${m === tm ? ' cur' : ''}" data-cell="${first.slice(0, 7)}"><button class="ymh" data-act="ymonth" data-y="${y}" data-m="${m}" aria-label="${y}年${m + 1}月の月の画面"><b class="mono">${m + 1}</b><span class="mono">${T.MON[m]}</span></button>` +
          `<div class="ywd mono">${wd}</div><div class="ydays">${cells}</div></div>`;
      }
      return `<div class="pgink" data-ink="yl:${y}"></div>` +
        `<div class="hd${T.ink.oldYear(y) ? '' : ' yhd'}"><h1 class="mono big">${y}</h1><div class="mono sub">YEAR<br>JAN — DEC</div>${arrows('年')}</div>` +
        `<div class="yg${T.ink.oldYear(y) ? ' was' : T.ink.keptYear(y) ? ' was2' : ''}">${g}</div>`;
    },
    right(c) {
      const y = T.state.date.slice(0, 4);
      return notes(c, { sub: `YEAR ${y}` });
    }
  };

  T.views = { month, week, day, todo, year, tabs, topTabs, tools, index, foot, shape, SHAPES: SHAPE.length, dock };
})();
