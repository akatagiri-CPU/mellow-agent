/*
 * Firebase の接続設定（プロジェクト merveille-weekly-mtg）。
 * apiKey などは Firebase の Web アプリ用の公開識別子で、秘密情報ではない。
 * 誰が読み書きできるかは、Firestore のセキュリティルール（招待制）で決まる。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  // 公開URLでは、ログインの受け渡し（/__/auth/）も同じドメインで行う。別のドメインだと、iPhoneなどが保存を制限してログインが止まる。
  // Render の Rewrite（/__/* を firebaseapp.com へ渡す設定）が前提。ほかのホストでは firebaseapp.com を使う
  const PUBLIC_HOST = 'merveille-weekly-mtg.onrender.com';
  const samePlace = typeof location !== 'undefined' && location.hostname === PUBLIC_HOST;
  MV.firebaseConfig = {
    apiKey: 'AIzaSyBdV0yxdhh1AQN-bmpPLoQSOkiRHyYYJUQ',
    authDomain: samePlace ? PUBLIC_HOST : 'merveille-weekly-mtg.firebaseapp.com',
    projectId: 'merveille-weekly-mtg',
    storageBucket: 'merveille-weekly-mtg.firebasestorage.app',
    messagingSenderId: '1096195615855',
    appId: '1:1096195615855:web:7d93b2c92fc8712778f19a',
  };
  // 管理者（招待メンバーを管理できる人）。比較は小文字で行う
  MV.OWNER_EMAIL = 'akatagiri@mellow-jp.biz';
  // 管理者の画面上の氏名（招待メンバーに表示名を登録したときは、そちらを使う）
  MV.OWNER_NAME = '片桐';
  // 招待した人に伝える公開URL
  MV.APP_URL = 'https://merveille-weekly-mtg.onrender.com';
  // Firebase SDK（公式CDNのESモジュール）
  MV.FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  // 共有データの置き場所
  MV.STATE_DOC = ['appState', 'main'];
  MV.INVITES = 'invites';
})();
