/* サンプルの予定とやること(Googleカレンダーとつなぐまでの仮のデータ)
   base = 最初に開いた週の日曜。日付はそこからの日数で決める */
'use strict';
T.sample = {
  events(base) {
    const ev = (n, title, start, end, note) => ({
      id: `sample-${n}-${title}`, src: 'sample', title,
      date: T.addDays(base, n), end: T.addDays(base, n),
      allDay: !start, start: start || '', endTime: end || '', note: note || ''
    });
    return [
      ev(-3, '設計打合せ', '15:00', '16:00'),
      ev(1, '定例打合せ', '10:00', '11:00'),
      ev(2, '現場確認', '14:00', '15:30'),
      ev(4, 'クライアント打合せ', '13:00', '15:00'),
      ev(4, '会食', '18:30', '20:30', '4名・予約済み'),
      ev(5, '図面提出日'),
      ev(8, '定例打合せ', '10:00', '11:00'),
      ev(9, '現場確認', '14:00', '15:30'),
      ev(12, '忘年会', '19:00', '21:00'),
      ev(15, '定例打合せ', '10:00', '11:00'),
      ev(16, '設計打合せ', '15:00', '16:00'),
      ev(22, '仕事納め')
    ];
  },
  items(base) {
    let t = Date.now();
    const it = (title, n, o = {}) => ({
      id: T.uid() + (t % 1000), kind: o.note ? 'note' : 'task', title, ink: null,
      date: n == null ? null : T.addDays(base, n),
      done: !!o.done, doneAt: o.done ? t : 0, important: !!o.imp, created: t++, sample: true
    });
    return [
      it('大掃除のつづき', 0), it('夜：来週の準備', 0, { note: 1 }),
      it('資料を前日までに印刷', 1),
      it('メジャー・カメラ持参', 2, { note: 1 }),
      it('図面チェック', 3, { done: 1 }), it('模型材料の見積もり依頼', 3),
      it('プレゼン資料の最終確認', 4), it('模型を車に積む', 4), it('名刺を補充', 4, { done: 1 }),
      it('図面提出 17時まで', 5, { imp: 1 }),
      it('車のオイル交換', 6),
      it('申請書類をそろえる', 7), it('年賀状を書く', 14), it('ケーキを受け取る', 18), it('大掃除', 21),
      it('買い出し', -1, { done: 1 }), it('図面を送る', -2, { done: 1 }),
      it('本棚の整理', null), it('カメラのレンズを調べる', null)
    ];
  }
};
