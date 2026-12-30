/* データ: 設定・やること/メモ(items)・自分で入れた予定(events)・メモ帳のページ(memos)
   Googleカレンダーの予定は T.google が持つ(つないでいるときはサンプルの予定の代わりに出す) */
'use strict';
T.data = {
  settings: null, items: [], events: [], memos: [], npages: {}, _sample: null,

  async load() {
    let st = await T.store.get('settings', null);
    if (!st) { // はじめて開いたとき
      st = { v: 1, startAt: Date.now(), fingerDraw: true, penSeen: false, sample: true, sampleBase: T.weekStart(T.today()) };
      T.store.set('settings', st);
      T.store.set('items', T.sample.items(st.sampleBase));
      T.store.set('events', []);
      T.store.set('memos', [T.uid()]);
    }
    this.settings = st;
    this.items = await T.store.get('items', []);
    this.events = await T.store.get('events', []);
    this.memos = await T.store.get('memos', null);
    if (!this.memos || !this.memos.length) { this.memos = [T.uid()]; this.saveMemos(); }
    this.npages = await T.store.get('npages', {}); // 年・週・日のメモ欄のページ数 { 'nw:2026-12-06': 2, ... }
    this._sample = null;
  },

  saveSettings() { T.store.set('settings', this.settings); },
  saveItems() { T.store.set('items', this.items); },
  saveEvents() { T.store.set('events', this.events); },
  saveMemos() { T.store.set('memos', this.memos); },
  savePages() { T.store.set('npages', this.npages); },

  allEvents() {
    if (T.google.on()) return T.google.events().concat(this.events);
    if (!this.settings.sample) return this.events;
    if (!this._sample) this._sample = T.sample.events(this.settings.sampleBase);
    return this._sample.concat(this.events);
  },
  // その日の予定: 終日 → 時刻順
  eventsOn(d) {
    return this.allEvents()
      .filter(e => e.date <= d && d <= (e.end || e.date))
      .sort((a, b) => (b.allDay - a.allDay) || (a.start || '').localeCompare(b.start || ''));
  },
  itemsOn(d) { return this.items.filter(i => i.date === d).sort((a, b) => a.created - b.created); },
  findEvent(id) { return this.allEvents().find(e => e.id === id); },

  setSample(on) {
    const st = this.settings;
    this.items = this.items.filter(i => !i.sample);
    if (on) {
      st.sampleBase = T.weekStart(T.today());
      this.items = this.items.concat(T.sample.items(st.sampleBase));
    }
    st.sample = on;
    this._sample = null;
    this.saveItems();
    this.saveSettings();
  }
};
