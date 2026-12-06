/* 日本の祝日(今の祝日法の規則で計算。振替休日・国民の休日を含む) */
'use strict';
T.holiday = (function () {
  const cache = {};
  const nthMonday = (y, m, n) => { const first = new Date(y, m - 1, 1).getDay(); return 1 + ((8 - first) % 7) + (n - 1) * 7; };
  const equinox = (y, base) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));

  function build(y) {
    const h = {};
    const add = (m, d, name) => { h[`${y}-${T.pad(m)}-${T.pad(d)}`] = name; };
    add(1, 1, '元日');
    add(1, nthMonday(y, 1, 2), '成人の日');
    add(2, 11, '建国記念の日');
    add(2, 23, '天皇誕生日');
    add(3, equinox(y, 20.8431), '春分の日');
    add(4, 29, '昭和の日');
    add(5, 3, '憲法記念日');
    add(5, 4, 'みどりの日');
    add(5, 5, 'こどもの日');
    add(7, nthMonday(y, 7, 3), '海の日');
    add(8, 11, '山の日');
    add(9, nthMonday(y, 9, 3), '敬老の日');
    add(9, equinox(y, 23.2488), '秋分の日');
    add(10, nthMonday(y, 10, 2), 'スポーツの日');
    add(11, 3, '文化の日');
    add(11, 23, '勤労感謝の日');
    // 国民の休日: 祝日にはさまれた日
    for (const k of Object.keys(h)) {
      const mid = T.addDays(k, 1);
      if (h[T.addDays(k, 2)] && !h[mid] && T.dow(mid) !== 0) h[mid] = '国民の休日';
    }
    // 振替休日: 祝日が日曜なら、その後の最初の平日
    for (const k of Object.keys(h).sort()) {
      if (T.dow(k) !== 0) continue;
      let d = T.addDays(k, 1);
      while (h[d]) d = T.addDays(d, 1);
      h[d] = '振替休日';
    }
    return h;
  }
  return s => {
    const y = +s.slice(0, 4);
    if (!cache[y]) cache[y] = build(y);
    return cache[y][s] || null;
  };
})();
