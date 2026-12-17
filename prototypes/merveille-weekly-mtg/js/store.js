/*
 * 保存レイヤー（試作）：ブラウザ内（localStorage）にだけ保存する。端末間では共有されない。
 * 本運用では共有DB＋既存認証＋サーバー側の閲覧制限に置き換え、
 * 更新者・更新日時・版（version）を付けて、同時編集時は競合を通知する。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const KEY = 'merveille-weekly-mtg:v1';
  let memoryOnly = false;

  MV.Store = {
    get memoryOnly() { return memoryOnly; },
    load() {
      try {
        const raw = localStorage.getItem(KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        memoryOnly = true;
        return null;
      }
    },
    /** 成功時 true。失敗時は例外を投げる（画面側で「保存失敗・再試行」を表示） */
    save(state) {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    },
    clear() {
      try { localStorage.removeItem(KEY); } catch (e) { /* 何もしない */ }
    },
  };
})();
