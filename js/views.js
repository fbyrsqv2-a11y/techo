/* 画面の中身。各画面は left(左ページ)・right(右ページ=メモ)・keys(手書きの保存キー)を持つ */
'use strict';
(function () {
  const esc = T.esc, pad = T.pad;
  const TABS = [['month', '月', 'MONTH'], ['week', '週', 'WEEK'], ['day', '日', 'DAY'], ['todo', 'ToDo', ''], ['year', '年', 'YEAR']];
  const LEG = {
    std: '<i class="gd"></i> 予定(Google)　・ やること　× 済み　― メモ',
    month: '<i class="gd"></i> 予定(Google)　<span class="lgbar"></span> 終日の予定　・ やること　× 済み',
    todo: '・ やること(タップで ×)　! 大事　― メモ'
  };

  const tabs = (cur, cls) => `<nav class="${cls || 'tabs'}" aria-label="ページ切替">` +
    TABS.map(([k, l]) => `<button class="nav${k === cur ? ' on' : ''}" data-act="tab" data-v="${k}"${k === cur ? ' aria-current="page"' : ''}><span class="jp jpc">${l}</span></button>`).join('') + '</nav>';

  // 開いた画面: ページの上に出る見出しのつめ。左ページの上はその分あけておく(右ページの道具と高さをそろえる)
  const topTabs = cur => TABS.map(([k, l, en]) => `<button class="tt${k === cur ? ' on' : ''}" data-act="tab" data-v="${k}"${k === cur ? ' aria-current="page"' : ''}><span>${l}</span>${en ? `<span class="mono">${en}</span>` : ''}</button>`).join('');
  const top = c => c.single ? '' : '<div class="tsp"></div>';

  // 右端の月のつめ: 表示中の年の 1〜12月と TODO・MEMO。今いる月は黒、今日の月に赤い点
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
  // Google の予定は、Googleカレンダーで決めてある色(予定の色 → なければカレンダーの色)を ○ などに付ける
  const col = e => (/^#[0-9a-f]{6}$/i.test(e.color || '') ? e.color : '');
  const dot = c => `<i class="gd" style="background:${c}"></i>`; // 色の付いた予定は、塗った丸(枠だけより色がわかりやすい)
  const mark = e => { const c = col(e); return c ? `<span class="sg gc">${dot(c)}</span>` : '<span class="sg">○</span>'; };
  const evLine = e => `<p class="it" data-act="ev" data-id="${esc(e.id)}">${mark(e)}<span class="mono tm">${e.allDay ? 'ALL DAY' : e.start}</span><span class="tw"><span class="tx">${esc(e.title)}</span></span></p>`;

  // 画面の右端の道具箱(ペン・色・消しゴム・元に戻す・写真)。どの画面でも、指で拡大しても同じ所に出る
  function dock() {
    const t = T.state.tool, c = T.ink.conf();
    const b = (k, inner, label) => `<button class="tool${k === 'eraser' ? ' er' : k === 'lasso' ? ' ls' : ' pn'}${t === k ? ' on' : ''}" data-act="tool" data-t="${k}" aria-label="${label}" aria-pressed="${t === k}">${inner}</button>`;
    return `${b('pen', T.icon[c.type === 'pen' ? 'tpen' : c.type], T.ink.TYPES[c.type])}<button class="tool cl" data-act="pcolorOpen" aria-label="ペンの色"><span class="swc" style="background:${c.color}"></span></button>${b('eraser', T.icon.eraser, '消しゴム')}${b('lasso', T.icon.lasso, 'なげなわ(囲んで選ぶ)')}<button class="tool" data-act="undo" aria-label="元に戻す">${T.icon.undo}</button><button class="tool" data-act="photo" aria-label="写真を貼る">${T.icon.photo}</button>`;
  }
  // 右ページ(メモ)の上: Google と「＋ 予定」「＋ ページ」
  const gbtn = cls => { const g = T.google.label(); return `<button class="gl${cls}" data-act="settings" aria-label="${g.aria}"><span class="mono">GOOGLE</span><span class="jp ${g.cls}">${g.txt}</span></button>`; };
  function toolbar(kind, left = '') {
    const gl = gbtn(' push');
    const add = kind === 'page'
      ? `<button class="btn" data-act="memoAdd"><span class="jp jpc">＋ ページ</span></button>`
      : `<button class="btn" data-act="addEvent"><span class="jp jpc">＋ 予定</span></button>`;
    return `<div class="tb">${left}${gl}${add}</div>`;
  }
  // 年・週・日のメモ欄のページ: 1ページ目は今までの場所(nw:日付 など)、2ページ目から ~2, ~3 …
  const npCount = base => T.data.npages[base] || 1;
  const npIndex = base => Math.min((T.state.npi || {})[base] || 0, npCount(base) - 1);
  const pkey = base => { const i = npIndex(base); return i ? base + '~' + (i + 1) : base; };
  function pager(base) {
    const n = npCount(base), i = npIndex(base);
    const nav = n > 1 ? `<button class="arr" data-act="npPrev" data-b="${base}" aria-label="前のページ"${i <= 0 ? ' disabled' : ''}>${T.icon.prev}</button><span class="mono">${i + 1} / ${n}</span><button class="arr" data-act="npNext" data-b="${base}" aria-label="次のページ"${i >= n - 1 ? ' disabled' : ''}>${T.icon.next}</button>` : '';
    return `<div class="mp npg">${nav}<button class="arr npa" data-act="npAdd" data-b="${base}" aria-label="メモのページを足す"><span class="jp">＋ ページ</span></button></div>`;
  }
  function notes(c, o) {
    if (o.base) o.key = pkey(o.base);
    const head = o.head || `<div class="nh"><span class="mono nt">NOTES</span>${c.single ? `<span class="mono ns">${o.sub}</span>` : ''}<span class="jp jpr nl">${o.label}</span></div>`;
    return toolbar(o.kind, o.base ? pager(o.base) : '') + head + `<div class="notes" data-ink="${o.key}" data-free><div class="legend jp">${o.legend}</div></div>`;
  }

  function ymLabel(a, b) {
    const A = T.parse(a), B = T.parse(b), ma = T.MON[A.getMonth()], mb = T.MON[B.getMonth()];
    if (A.getFullYear() !== B.getFullYear()) return `${ma} ${A.getFullYear()} — ${mb} ${B.getFullYear()}`;
    return ma !== mb ? `${ma} — ${mb} ${B.getFullYear()}` : `${ma} ${A.getFullYear()}`;
  }

  /* ---------- 週 ---------- */
  function weekRow(d, c) {
    const D = T.parse(d), hol = T.holiday(d), red = D.getDay() === 0 || !!hol;
    const evs = T.data.eventsOn(d).map(evLine).join('');
    const its = T.data.itemsOn(d).map(itemLine).join('');
    return `<div class="row" data-ink="wr:${d}">` +
      `<button class="dl" data-act="day" data-d="${d}" aria-label="${D.getMonth() + 1}月${D.getDate()}日を開く"><span class="dw${red ? ' red' : ''}">${T.DOW[D.getDay()]}</span><span class="dn${red ? ' red' : ''}">${pad(D.getDate())}</span>${d === c.today ? '<span class="tdy">今日</span>' : ''}</button>` +
      `<div class="items" data-act="add" data-d="${d}">${hol ? `<p class="hol"><span class="jp">${hol}</span></p>` : ''}${evs}${its}</div>` +
      `<span class="more mono" hidden></span></div>`;
  }
  const week = {
    keys() {
      const sw = T.weekStart(T.state.date), k = [];
      for (let i = 0; i < 7; i++) k.push('wr:' + T.addDays(sw, i));
      return k.concat(pkey('nw:' + sw));
    },
    left(c) {
      const sw = T.weekStart(T.state.date), ew = T.addDays(sw, 6), A = T.parse(sw), B = T.parse(ew);
      let rows = '';
      for (let i = 0; i < 7; i++) rows += weekRow(T.addDays(sw, i), c);
      return top(c) +
        `<div class="hd"><h1 class="mono big">${A.getMonth() + 1}</h1><div class="mono sub">${ymLabel(sw, ew)}<br>${pad(A.getDate())} — ${pad(B.getDate())}</div>${arrows('週')}</div>` +
        `<div class="wk">${rows}</div>`;
    },
    right(c) {
      const sw = T.weekStart(T.state.date), A = T.parse(sw), B = T.parse(T.addDays(sw, 6));
      return notes(c, { base: 'nw:' + sw, label: 'この週のメモ', sub: `${T.MON[A.getMonth()]} ${pad(A.getDate())} — ${pad(B.getDate())}`, legend: LEG.std });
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
      const c = col(e);
      h += e.allDay
        ? `<span class="ca"${c ? ` style="box-shadow:inset 3px 0 0 ${c}"` : ''}>${esc(e.title)}</span>`
        : `<span class="ce">${c ? `<span class="cs cc" style="background:${c}"></span>` : '<span class="cs">○</span>'}<span class="mono ct">${e.start}</span>${esc(e.title)}</span>`;
    }
    for (const it of T.data.itemsOn(d)) {
      const k = cls(it), mark = it.kind === 'task' && it.important && !it.done ? '! ' : '';
      h += it.ink ? `<span class="ch ink${k}">${T.ink.svg(it.ink, 12)}</span>` : `<span class="ch${k}">${mark}${esc(it.title)}</span>`;
    }
    return `<div class="mc${d.slice(0, 7) !== m ? ' mo' : ''}" data-act="day" data-d="${d}"><span class="mn${red ? ' red' : ''}">${num}${hol ? `<span class="hn">${hol}</span>` : ''}</span>${h}<span class="cm mono" hidden></span></div>`;
  }
  // 月は見開き全体(閉じた画面も1ページ)がカレンダー。メモのページはない(週・日だけ)
  const month = {
    full: true,
    keys() { return monthWeeks().map(w => 'mr:' + w).concat('mm:' + T.state.date.slice(0, 7)); },
    left(c) {
      const ms = T.monthStart(T.state.date), A = T.parse(ms), m = ms.slice(0, 7), ws = monthWeeks();
      // 見開き: 右端に上から下まで通しのメモの列を足して 4列 | 4列。折り目が水曜と木曜の境になる
      const wd = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x, i) => `<span${i === 0 ? ' class="red"' : ''}>${x}</span>`).join('') + (c.single ? '' : '<span class="wm">MEMO</span>');
      const rows = ws.map(w => {
        let h = '';
        for (let i = 0; i < 7; i++) h += monthCell(T.addDays(w, i), m, c);
        return `<div class="mr" data-ink="mr:${w}">${h}</div>`;
      }).join('');
      const add = `<button class="btn sm" data-act="addEvent"><span class="jp jpc">＋ 予定</span></button>`;
      return `<div class="hd"><h1 class="mono big">${A.getMonth() + 1}</h1><div class="mono sub">${T.MON[A.getMonth()]} ${A.getFullYear()}<br>MONTH</div>${arrows('月', (c.single ? '' : gbtn(' mg-g')) + add)}</div>` +
        `<div class="wd">${wd}</div><div class="mg" style="grid-template-rows:repeat(${ws.length},minmax(0,1fr))">${rows}${c.single ? '' : `<div class="mw" data-ink="mm:${m}"></div>`}</div>`;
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
      group.forEach(x => { x.cols = cols.length; out.push(x); });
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
        ? all.map(e => `<button class="adb" data-act="ev" data-id="${esc(e.id)}"${col(e) ? ` style="box-shadow:inset 4px 0 0 ${col(e)}"` : ''}><span class="jp">${esc(e.title)}</span></button>`).join('')
        : (hol ? '' : '<span class="jp none">終日の予定なし</span>'));
      // 時間割は 0時〜24時(24時間)。高さ 324 を基準にした % で置く(1時間 = 13)
      const Y = min => 6 + min / 60 * 13;
      const P = y => (y / 324 * 100).toFixed(3) + '%';
      let g = '';
      for (let h = 0; h <= 24; h++) { const y = 6 + h * 13; g += `<div class="hr" style="top:${P(y)}"></div><span class="hl mono" style="top:${P(y)}">${pad(h)}</span>`; }
      const blocks = layoutEvents(timed).map(({ e, s, en, col, cols }) => {
        let top = Y(Math.max(s, 0)), bot = Y(Math.min(en, 1440));
        if (bot - top < 13) { if (top > 305) top = 305; bot = top + 13; }
        const hgt = bot - top, two = hgt >= 32;
        const time = two && e.endTime ? `${e.start} — ${e.endTime}` : e.start;
        const c = T.views.col(e), pos = `top:${P(top)};height:${P(hgt)};left:calc(10.8% + 89.2% * ${col} / ${cols});width:calc(89.2% / ${cols} - ${cols > 1 ? 3 : 0}px)${c ? ';border-left-color:' + c : ''}`;
        return `<div class="eb${two ? '' : ' one'}" data-act="ev" data-id="${esc(e.id)}" style="${pos}"><span class="mono">${c ? `<span class="gc">${dot(c)}</span>` : '○'} ${time}</span><span class="jp t">${esc(e.title)}</span>${!two && e.note && cols === 1 ? `<span class="jp jpr nt">${esc(e.note)}</span>` : ''}</div>`;
      }).join('');
      const items = T.data.itemsOn(d).map(itemLine).join('');
      return top(c) +
        `<div class="hd"><h1 class="mono big${red ? ' red' : ''}">${D.getDate()}</h1><div class="mono sub">${T.DOW[D.getDay()]}<br>${T.MON[D.getMonth()]} ${D.getFullYear()}</div>${arrows('日', '<button class="btn sm" data-act="today"><span class="jp jpc">今日</span></button>')}</div>` +
        `<div class="ad"><span class="mono adl">ALL DAY</span>${ad}</div>` +
        `<div class="tg" data-ink="dg:${d}">${g}${blocks}</div>` +
        `<div class="tdh"><span class="mono">TODAY</span><span class="jp jpr lbl">この日のやること</span><button class="plus" data-act="add" data-d="${d}" aria-label="この日のやることを追加">＋</button></div>` +
        `<div class="tl" data-act="add" data-d="${d}">${items || '<p class="empty"><span class="jp">まだありません(タップで追加)</span></p>'}</div>`;
    },
    right(c) {
      const D = T.parse(T.state.date);
      return notes(c, { base: 'nd:' + T.state.date, label: `${D.getMonth() + 1}月${D.getDate()}日のメモ`, sub: `${T.MON[D.getMonth()]} ${pad(D.getDate())}`, legend: LEG.std });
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
      return top(c) + '<div class="pgink" data-ink="tl:todo"></div>' +
        `<div class="hd"><h1 class="mono big todo">TO DO</h1><div class="mono sub">${due.length + some.length} OPEN<br>${doneAll.length} DONE</div></div>` +
        `<div class="tdl">${sec('DUE', '期限あり', due)}${sec('SOMEDAY', 'いつか', some)}${sec('DONE', '済み', done)}</div>` +
        `<div class="adds"><button class="add" data-act="addTask"><span class="jp jpc">＋ キーボードで追加</span></button><button class="add" data-act="addInk">${T.icon.pen}<span class="jp jpc">手書きで追加</span></button></div>`;
    },
    right(c) {
      const n = T.data.memos.length, i = T.state.memo;
      const head = `<div class="nh"><span class="mono nt">MEMO</span><span class="jp nl0">日付のないメモ帳</span><div class="mp"><button class="arr" data-act="memoPrev" aria-label="前のページ"${i <= 0 ? ' disabled' : ''}>${T.icon.prev}</button><span class="mono">${i + 1} / ${n}</span><button class="arr" data-act="memoNext" aria-label="次のページ"${i >= n - 1 ? ' disabled' : ''}>${T.icon.next}</button></div></div>`;
      return notes(c, { key: 'memo:' + T.data.memos[i], legend: LEG.todo, kind: 'page', head });
    }
  };

  /* ---------- 年 ---------- */
  // 12か月のカレンダー。日を押すとその日、月の見出しを押すとその月の画面へ。右ページは「この年のメモ」
  const year = {
    keys() { return [pkey('ny:' + T.state.date.slice(0, 4)), 'yl:' + T.state.date.slice(0, 4)]; },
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
        g += `<div class="ym${m === tm ? ' cur' : ''}"><button class="ymh" data-act="ymonth" data-y="${y}" data-m="${m}" aria-label="${y}年${m + 1}月の月の画面"><b class="mono">${m + 1}</b><span class="mono">${T.MON[m]}</span></button>` +
          `<div class="ywd mono">${wd}</div><div class="ydays">${cells}</div></div>`;
      }
      return top(c) + `<div class="pgink" data-ink="yl:${y}"></div>` +
        `<div class="hd"><h1 class="mono big">${y}</h1><div class="mono sub">YEAR<br>JAN — DEC</div>${arrows('年')}</div>` +
        `<div class="yg">${g}</div>`;
    },
    right(c) {
      const y = T.state.date.slice(0, 4);
      return notes(c, { base: 'ny:' + y, label: `${y}年のメモ`, sub: `YEAR ${y}`, legend: LEG.std });
    }
  };

  T.views = { month, week, day, todo, year, tabs, topTabs, index, col, dock };
})();
