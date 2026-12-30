/* 共通の小さな道具(日付・文字・アイコン) */
'use strict';
const T = window.T = {};
T.VERSION = '0.9.33';

// 画面の状態。view = month | week | day | todo | year、cal = 最後に見た暦の画面、date = 表示の基準日('YYYY-MM-DD')
T.state = { view: 'week', cal: 'week', date: '', side: 'L', tool: 'pen', memo: 0, mode: 'spread' };

T.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
T.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
T.pad = n => String(n).padStart(2, '0');

// 日付は 'YYYY-MM-DD' の文字列で持つ(文字列のまま大小比較できる)
T.ymd = d => `${d.getFullYear()}-${T.pad(d.getMonth() + 1)}-${T.pad(d.getDate())}`;
T.parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
T.today = () => T.ymd(new Date());
T.addDays = (s, n) => { const d = T.parse(s); d.setDate(d.getDate() + n); return T.ymd(d); };
T.addMonths = (s, n) => { const d = T.parse(s); return T.ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
T.weekStart = s => { const d = T.parse(s); d.setDate(d.getDate() - d.getDay()); return T.ymd(d); }; // 日曜はじまり
T.monthStart = s => s.slice(0, 8) + '01';
T.dow = s => T.parse(s).getDay();
T.MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
T.DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
T.DOWJ = ['日', '月', '火', '水', '木', '金', '土'];
T.md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}(${T.DOWJ[T.dow(s)]})`;
T.toMin = t => { if (!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
T.fromMin = n => { n = Math.max(0, Math.min(n, 23 * 60 + 59)); return `${T.pad(Math.floor(n / 60))}:${T.pad(n % 60)}`; };

T.toast = (msg, ms = 2600) => {
  const el = document.querySelector('.toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(T._toastTimer);
  T._toastTimer = setTimeout(() => el.classList.remove('on'), ms);
};

const svg = (w, sw, d) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
T.icon = {
  prev: svg(18, 1.8, '<path d="M15 6l-6 6 6 6"/>'),
  next: svg(18, 1.8, '<path d="M9 6l6 6-6 6"/>'),
  eraser: svg(18, 1.6, '<path d="M8 20h12"/><path d="M4.5 14.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 18H8z"/>'),
  lasso: svg(18, 1.6, '<path stroke-dasharray="2.6 2.4" d="M12 5c4.7 0 8 2.3 8 5.5S16.7 16 12 16s-8-2.3-8-5.5S7.3 5 12 5z"/><path d="M9 15.5c-.6 1.6-.2 3 1.3 3.5"/>'),
  lock: svg(16, 1.8, '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  undo: svg(18, 1.6, '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  redo: svg(18, 1.6, '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>'),
  pen: svg(16, 1.6, '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>'),
  tpen: svg(21, 1.6, '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>'),
  fountain: svg(21, 1.6, '<path d="M12 21l-4.6-8.2L10 4h4l2.6 8.8z"/><path d="M12 21v-6.6"/><circle cx="12" cy="12.6" r="1.5"/>'),
  brush: svg(21, 1.6, '<path d="M19.5 3.5L11 12"/><path d="M11 12c-3-1-5.2 1-5.2 3.6 0 2-1 3.4-2.3 4.4 4.6 1 9.4-1 9.4-5 0-1.4-.8-2.4-1.9-3z" fill="currentColor"/>'),
  dash: svg(21, 1.6, '<path d="M9 15l1-3 7.5-7.5 2 2L12 14z"/><path d="M3 19.5h4M10 19.5h4M17 19.5h4"/>'),
  reed: svg(21, 1.6, '<path d="M20.5 3.5L10 14"/><path d="M12.6 7.6l3.8 3.8-6 7.4-5.2-5.2z"/><path d="M5.2 13.6L3 21l7.4-2.2z" fill="currentColor"/>'),
  crayon: svg(21, 1.6, '<path d="M8.2 8.5L10.6 3h2.8l2.4 5.5z" fill="currentColor"/><path d="M8.2 8.5h7.6V21H8.2z"/><path d="M8.2 12h7.6M8.2 17.5h7.6"/>'),
  water: svg(21, 1.6, '<path d="M20 3l-7.6 7.6"/><path d="M12.4 10.6l2 2-2 2-4-4 2-2z"/><path d="M6.2 13.2c-1.6 2-2.4 3.2-2.4 4.5a2.4 2.4 0 0 0 4.8 0c0-1.3-.8-2.5-2.4-4.5z" fill="currentColor"/><path d="M12 20.5h8"/>'),
  marker: svg(21, 1.6, '<path d="M7 17l-2 3h5l1-2"/><path d="M8 16l8-11 4 3-8 11z"/><path d="M8 16l4 3"/>'),
  pencil: svg(21, 1.6, '<path d="M4 20l1.5-5L16 4.5l3.5 3.5L9 18.5z"/><path d="M5.5 15l3.5 3.5"/><path d="M4 20l2.2-.7-1.5-1.5z" fill="currentColor"/>'),
  close: svg(18, 1.6, '<path d="M6 6l12 12M18 6L6 18"/>'),
  trash: svg(17, 1.5, '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10.3 10.5v5.5M13.7 10.5v5.5"/>'),
  photo: svg(19, 1.6, '<rect x="3" y="5" width="18" height="14" rx="1.5"/><circle cx="8.5" cy="10" r="1.6"/><path d="M21 15.5l-5-5L7 19"/>')
};
