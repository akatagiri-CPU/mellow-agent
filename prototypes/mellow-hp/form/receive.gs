/**
 * HPの相談フォームを受け取り、スプレッドシートに残して、メールで知らせる。
 * 使い方は launch.md の「相談フォーム」。最初に setup を1回だけ実行する。
 */
const LABELS = { company: '会社名', name: 'お名前', email: 'メールアドレス', trouble: 'いま、いちばん困っていること', team: '営業の人数と、それぞれの役割', tried: 'これまでに試したこと', check: '自社の点検で選んだ項目' };
const REQUIRED = ['company', 'name', 'email', 'trouble'];

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SHEET')) { console.log('準備は済んでいます。'); return; }
  const book = SpreadsheetApp.create('HPからのご相談');
  book.getSheets()[0].appendRow(['受付日時'].concat(Object.values(LABELS)));
  props.setProperty('SHEET', book.getId());
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'HPの相談フォーム：準備ができました', '相談が届くと、このアドレスに知らせます。\n記録先：' + book.getUrl());
  console.log('準備ができました。記録先：' + book.getUrl());
}

function doPost(e) {
  try {
    const p = (e && e.parameter) || {};
    if (p.website) return reply(true); // 人には見えない欄。機械の投稿だけが埋める
    const v = {};
    Object.keys(LABELS).forEach(k => { v[k] = String(p[k] || '').trim().slice(0, 3000); });
    if (REQUIRED.some(k => !v[k]) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return reply(false);

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET')).getSheets()[0];
      // 先頭が記号の入力を、数式として動かさない
      sheet.appendRow([new Date()].concat(Object.keys(LABELS).map(k => /^[=+\-@]/.test(v[k]) ? "'" + v[k] : v[k])));
    } finally { lock.releaseLock(); }

    // 記録は済んでいるため、知らせのメールに失敗しても受付は成功とする
    try {
      MailApp.sendEmail({
        to: Session.getEffectiveUser().getEmail(),
        replyTo: v.email,
        subject: 'HPからのご相談：' + v.company.replace(/\s+/g, ' ').slice(0, 80),
        body: Object.keys(LABELS).map(k => LABELS[k] + '\n' + (v[k] || '（未記入）')).join('\n\n'),
      });
    } catch (err) { console.error(err); }
    return reply(true);
  } catch (err) { console.error(err); return reply(false); }
}

function reply(ok) {
  return ContentService.createTextOutput(JSON.stringify({ ok: ok })).setMimeType(ContentService.MimeType.JSON);
}
