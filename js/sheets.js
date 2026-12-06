/* 入力のカード(やること・メモ・予定・手書きのやること・設定)
   キーボードで隠れないよう、画面の上側に出す */
'use strict';
T.sheets = (function () {
  const esc = T.esc;
  let cur = null;

  function open(html, o = {}) {
    close();
    const app = document.getElementById('app');
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.dataset.act = 'sh-close';
    const el = document.createElement('div');
    el.className = 'sheet ' + (o.side || 'L');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', o.label || '入力');
    el.innerHTML = html;
    app.append(scrim, el);
    cur = { el, scrim, o };
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); act('sh-save'); }
      if (e.key === 'Escape') close();
    });
    requestAnimationFrame(() => { el.classList.add('on'); scrim.classList.add('on'); });
    return el;
  }
  function close() {
    if (!cur) return;
    const c = cur;
    cur = null;
    if (c.o.onClose) c.o.onClose();
    c.el.remove();
    c.scrim.remove();
  }
  function act(a, btn) {
    if (!cur) return;
    if (a === 'sh-close') { close(); return; }
    if (cur.o.onAct) cur.o.onAct(a, btn);
  }
  const isOpen = () => !!cur;

  const hd = (en, ja) => `<div class="sh-hd"><span class="mono">${en}</span><span class="jp">${ja}</span><button class="x" data-act="sh-close" aria-label="閉じる">${T.icon.close}</button></div>`;
  const chk = (a, on, label) => `<button class="chk${on ? ' on' : ''}" data-act="${a}" aria-pressed="${!!on}"><span class="box"></span><span class="jp">${label}</span></button>`;
  const done = () => { close(); T.app.render(); };

  /* ---------- やること・メモ ---------- */
  function item(o) {
    const D = T.data, ex = o.id ? D.items.find(i => i.id === o.id) : null;
    if (o.id && !ex) return;
    const st = ex
      ? { kind: ex.kind, title: ex.title, date: ex.date, important: ex.important, done: ex.done, ink: ex.ink }
      : { kind: 'task', title: '', date: o.date || null, important: false, done: false, ink: null };
    let armed = false, el;
    const html = () => hd(ex ? 'EDIT' : 'NEW', ex ? '書きかえる' : (st.kind === 'task' ? 'やることを追加' : 'メモを追加')) +
      `<div class="f"><span class="k jp">種類</span><div class="seg"><button data-act="sh-kind" data-k="task" class="${st.kind === 'task' ? 'on' : ''}"><span class="jp jpc">・ やること</span></button><button data-act="sh-kind" data-k="note" class="${st.kind === 'note' ? 'on' : ''}"${st.ink ? ' disabled' : ''}><span class="jp jpc">― メモ</span></button></div></div>` +
      (st.ink
        ? `<div class="f"><span class="k jp">手書き</span>${T.ink.svg(st.ink, 30)}</div>`
        : `<div class="f"><span class="k jp">内容</span><input type="text" name="title" value="${esc(st.title)}" placeholder="${st.kind === 'task' ? '例：図面を送る' : '例：夜は会食'}" autocomplete="off" enterkeyhint="done"></div>`) +
      `<div class="f"><span class="k jp">日付</span><input type="date" name="date" value="${st.date || ''}">${st.kind === 'task' ? chk('sh-nodate', !st.date, '日付なし') : ''}</div>` +
      (st.kind === 'task' ? `<div class="f"><span class="k jp">しるし</span>${chk('sh-imp', st.important, '! 大事')}${ex ? chk('sh-done', st.done, '× 済み') : ''}</div>` : '') +
      `<div class="sh-ft">${ex ? `<button class="btn warn" data-act="sh-del"><span class="jp jpc">${armed ? 'もう一度押すと削除' : '削除'}</span></button>` : ''}<button class="btn solid" data-act="sh-save"><span class="jp jpc">${ex ? '保存' : '追加'}</span></button></div>`;
    const sync = () => {
      const t = el.querySelector('[name=title]'), d = el.querySelector('[name=date]');
      if (t) st.title = t.value;
      if (d) st.date = d.value || null;
    };
    const redraw = () => { el.innerHTML = html(); };
    const onAct = (a, btn) => {
      sync();
      if (a === 'sh-kind') {
        st.kind = btn.dataset.k;
        if (st.kind === 'note' && !st.date) st.date = o.date || T.state.date;
        redraw();
      } else if (a === 'sh-nodate') { st.date = st.date ? null : (o.date || T.today()); redraw(); }
      else if (a === 'sh-imp') { st.important = !st.important; redraw(); }
      else if (a === 'sh-done') { st.done = !st.done; redraw(); }
      else if (a === 'sh-del') {
        if (!armed) { armed = true; redraw(); return; }
        D.items.splice(D.items.indexOf(ex), 1);
        D.saveItems();
        done();
        T.toast('削除しました');
      } else if (a === 'sh-save') {
        const title = st.title.trim();
        if (!st.ink && !title) { T.toast('内容を入れてください'); const t = el.querySelector('[name=title]'); if (t) t.focus(); return; }
        if (st.kind === 'note' && !st.date) st.date = T.today();
        const task = st.kind === 'task';
        if (ex) {
          Object.assign(ex, { kind: st.kind, title, date: st.date, important: task && st.important, done: task && st.done, doneAt: task && st.done ? (ex.done ? ex.doneAt : Date.now()) : 0 });
        } else {
          D.items.push({ id: T.uid(), kind: st.kind, title, ink: null, date: st.date, important: task && st.important, done: false, doneAt: 0, created: Date.now() });
        }
        D.saveItems();
        done();
      }
    };
    el = open(html(), { side: 'L', label: ex ? 'やることを書きかえる' : 'やることを追加', onAct });
    el.addEventListener('change', e => { if (e.target.name === 'date') { sync(); redraw(); } });
    if (!ex) { const t = el.querySelector('[name=title]'); if (t) t.focus(); }
  }

  /* ---------- 予定 ---------- */
  function event(o) {
    const D = T.data, ex = o.id ? D.findEvent(o.id) : null;
    if (o.id && !ex) return;
    if (ex && ex.src === 'sample') { // サンプルは見るだけ
      const when = ex.allDay ? '終日' : `${ex.start}${ex.endTime ? ' — ' + ex.endTime : ''}`;
      open(hd('EVENT', '予定') +
        `<div class="f"><span class="k jp">予定</span><span class="jp v">${esc(ex.title)}</span></div>` +
        `<div class="f"><span class="k jp">日時</span><span class="jp v">${T.md(ex.date)}</span><span class="mono v">${when}</span></div>` +
        (ex.note ? `<div class="f"><span class="k jp">メモ</span><span class="jp v">${esc(ex.note)}</span></div>` : '') +
        `<p class="note-txt">これはサンプルの予定です。Googleカレンダーとつなぐと、実際の予定に置きかわります。</p>` +
        `<div class="sh-ft"><button class="btn" data-act="sh-close"><span class="jp jpc">閉じる</span></button></div>`, { side: o.side || 'L', label: '予定' });
      return;
    }
    const st = ex ? Object.assign({}, ex) : { title: '', date: o.date || T.today(), allDay: false, start: '10:00', endTime: '11:00', note: '' };
    let armed = false, el;
    const html = () => hd(ex ? 'EDIT' : 'NEW EVENT', ex ? '予定を書きかえる' : '予定を追加') +
      `<div class="f"><span class="k jp">予定</span><input type="text" name="title" value="${esc(st.title)}" placeholder="例：定例打合せ" autocomplete="off" enterkeyhint="done"></div>` +
      `<div class="f"><span class="k jp">日付</span><input type="date" name="date" value="${st.date}">${chk('sh-allday', st.allDay, '終日')}</div>` +
      (st.allDay ? '' : `<div class="f"><span class="k jp">時間</span><input type="time" name="start" value="${st.start}"><span class="mono dash">—</span><input type="time" name="end" value="${st.endTime}"></div>`) +
      `<div class="f"><span class="k jp">メモ</span><input type="text" name="note" value="${esc(st.note)}" placeholder="例：4名・予約済み" autocomplete="off" enterkeyhint="done"></div>` +
      `<p class="note-txt">Googleカレンダーとつないだら、ここで入れた予定も送ります。</p>` +
      `<div class="sh-ft">${ex ? `<button class="btn warn" data-act="sh-del"><span class="jp jpc">${armed ? 'もう一度押すと削除' : '削除'}</span></button>` : ''}<button class="btn solid" data-act="sh-save"><span class="jp jpc">${ex ? '保存' : '追加'}</span></button></div>`;
    const sync = () => {
      const q = n => el.querySelector(`[name=${n}]`);
      st.title = q('title').value;
      st.date = q('date').value || st.date;
      st.note = q('note').value;
      if (q('start')) { st.start = q('start').value || st.start; st.endTime = q('end').value || st.endTime; }
    };
    const onAct = a => {
      sync();
      if (a === 'sh-allday') { st.allDay = !st.allDay; el.innerHTML = html(); }
      else if (a === 'sh-del') {
        if (!armed) { armed = true; el.innerHTML = html(); return; }
        D.events.splice(D.events.indexOf(ex), 1);
        D.saveEvents();
        done();
        T.toast('削除しました');
      } else if (a === 'sh-save') {
        const title = st.title.trim();
        if (!title) { T.toast('予定の名前を入れてください'); el.querySelector('[name=title]').focus(); return; }
        if (!st.allDay && T.toMin(st.endTime) <= T.toMin(st.start)) st.endTime = T.fromMin(T.toMin(st.start) + 60);
        const v = { title, date: st.date, end: st.date, allDay: st.allDay, start: st.allDay ? '' : st.start, endTime: st.allDay ? '' : st.endTime, note: st.note.trim() };
        if (ex) Object.assign(ex, v);
        else D.events.push(Object.assign({ id: 'l' + T.uid(), src: 'local' }, v));
        D.saveEvents();
        done();
      }
    };
    el = open(html(), { side: o.side || 'R', label: '予定を追加', onAct });
    if (!ex) el.querySelector('[name=title]').focus();
  }

  /* ---------- 手書きのやること ---------- */
  function inkTask() {
    T.store.temp('ink:tmp', []);
    let layer = null;
    const st = { date: null, important: false };
    const onAct = (a, btn) => {
      const di = el.querySelector('[name=date]');
      st.date = di.value || null;
      if (a === 'sh-nodate') {
        st.date = st.date ? null : T.today();
        di.value = st.date || '';
        btn.classList.toggle('on', !st.date);
      } else if (a === 'sh-imp') {
        st.important = !st.important;
        btn.classList.toggle('on', st.important);
      } else if (a === 'sh-clear') {
        T.store.temp('ink:tmp', []);
        el.querySelector('.ph').hidden = false;
        layer.draw();
      } else if (a === 'sh-save') {
        const p = T.store.peek('ink:tmp') || [];
        if (!p.length) { T.toast('四角の中に書いてから追加してください'); return; }
        T.data.items.push({ id: T.uid(), kind: 'task', title: '', ink: { p }, date: st.date, important: st.important, done: false, doneAt: 0, created: Date.now() });
        T.data.saveItems();
        done();
      }
    };
    const el = open(hd('NEW', '手書きでやることを追加') +
      `<div class="inkbox" data-ink="tmp" data-free="always" data-w0="330"><span class="ph jp">ここに書く</span></div>` +
      `<div class="f"><span class="k jp">日付</span><input type="date" name="date">${chk('sh-nodate', true, '日付なし')}</div>` +
      `<div class="f"><span class="k jp">しるし</span>${chk('sh-imp', false, '! 大事')}</div>` +
      `<div class="sh-ft"><button class="btn" data-act="sh-clear"><span class="jp jpc">書き直す</span></button><button class="btn solid" data-act="sh-save"><span class="jp jpc">追加</span></button></div>`,
      { side: 'L', label: '手書きでやることを追加', onAct, onClose: () => { if (layer) layer.destroy(); T.store.drop('ink:tmp'); } });
    el.addEventListener('change', e => {
      if (e.target.name === 'date') el.querySelector('[data-act=sh-nodate]').classList.toggle('on', !e.target.value);
    });
    layer = new T.ink.Layer(el, { pen: 'black', noErase: true, noUndo: true, temp: true, onStroke: () => { el.querySelector('.ph').hidden = true; } });
    requestAnimationFrame(() => layer.layout());
  }

  /* ---------- 設定 ---------- */
  function settings() {
    const st = T.data.settings;
    let armed = false, el, pending = null;
    const html = () => hd('SETTINGS', '設定') +
      `<div class="set"><div class="k2 jp">Googleカレンダー</div><p class="note-txt">まだつないでいません。いまはサンプルの予定を表示しています。つなぐ機能は次の段階で作ります。</p></div>` +
      `<div class="set">${chk('sh-finger', st.fingerDraw, 'メモのページで指でも書く')}<p class="note-txt">Apple Pencil を使うときはオフがおすすめです(指はページめくりなどの操作だけになります)。</p></div>` +
      `<div class="set">${chk('sh-cover', T.app.coverOn(), '開いたときに表紙を出す')}</div>` +
      `<div class="set"><div class="k2 jp">サンプル</div>` + (st.sample
        ? `<button class="btn wide${armed ? ' warn' : ''}" data-act="sh-sample-off"><span class="jp jpc">${armed ? 'もう一度押すと消します' : 'サンプルの予定とやることを消す'}</span></button>`
        : `<button class="btn wide" data-act="sh-sample-on"><span class="jp jpc">サンプルを表示する</span></button>`) + `</div>` +
      `<div class="set"><div class="k2 jp">バックアップ</div><p class="note-txt">手書き・やること・予定をファイルに書き出します。iPhone を替えるときや、念のための控えに。</p>` +
      (pending
        ? `<p class="note-txt warn-txt">「${esc(pending.name)}」を読み込むと、いまのデータはすべて置きかわります。</p><div class="row2"><button class="btn" data-act="sh-import-cancel"><span class="jp jpc">やめる</span></button><button class="btn warn" data-act="sh-import-go"><span class="jp jpc">置きかえて読み込む</span></button></div>`
        : `<div class="row2"><button class="btn" data-act="sh-export"><span class="jp jpc">書き出す</span></button><button class="btn" data-act="sh-import"><span class="jp jpc">読み込む</span></button></div>`) +
      `<input type="file" name="file" accept="application/json,.json" hidden></div>` +
      `<p class="ver mono">TECHO ${T.VERSION}</p>`;
    const redraw = () => { el.innerHTML = html(); };
    const onAct = async a => {
      if (a === 'sh-finger') { st.fingerDraw = !st.fingerDraw; T.data.saveSettings(); redraw(); }
      else if (a === 'sh-cover') { T.app.setCover(!T.app.coverOn()); redraw(); }
      else if (a === 'sh-sample-off') {
        if (!armed) { armed = true; redraw(); return; }
        T.data.setSample(false); armed = false; redraw(); T.app.render(); T.toast('サンプルを消しました');
      } else if (a === 'sh-sample-on') { T.data.setSample(true); redraw(); T.app.render(); }
      else if (a === 'sh-export') exportBackup();
      else if (a === 'sh-import') el.querySelector('[name=file]').click();
      else if (a === 'sh-import-cancel') { pending = null; redraw(); }
      else if (a === 'sh-import-go') {
        try {
          const j = JSON.parse(await pending.text());
          if (!j || j.app !== 'techo' || !j.data) throw new Error('形式がちがいます');
          await T.store.restore(j.data);
          location.reload();
        } catch (e) { T.toast('読み込めませんでした: ' + e.message); pending = null; redraw(); }
      }
    };
    el = open(html(), { side: 'R', label: '設定', onAct });
    el.addEventListener('change', e => { if (e.target.name === 'file' && e.target.files[0]) { pending = e.target.files[0]; redraw(); } });
  }

  async function exportBackup() {
    const data = await T.store.dump();
    const name = `techo-backup-${T.today().replace(/-/g, '')}.json`;
    const file = new File([JSON.stringify({ app: 'techo', v: 1, savedAt: new Date().toISOString(), data })], name, { type: 'application/json' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  return { open, close, act, isOpen, item, event, inkTask, settings };
})();
