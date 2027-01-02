/**
 * HPの相談フォームを、Googleフォームで作る。
 * 使い方：script.google.com で新しいプロジェクトを作り、この内容を貼り付けて「実行」を押す。
 * 実行のたびに新しいフォームが1つできるため、実行は1回だけにする。
 */
function createForm() {
  const form = FormApp.create('営業についてのご相談｜MELLOW株式会社', true);
  form.setDescription(
    '営業のことで、いま気になっていることをお書きください。まとまっていなくてもかまいません。\n\n' +
    'ご記入いただいた内容は、ご相談への返信と、ご相談の対応のために使います。');
  form.setCollectEmail(false);
  form.setLimitOneResponsePerUser(false);
  form.setShowLinkToRespondAgain(false);
  form.setConfirmationMessage('ご相談を受け付けました。内容を確認し、ご記入のメールアドレスへご連絡します。');

  const email = FormApp.createTextValidation()
    .setHelpText('メールアドレスの形で入力してください。')
    .requireTextIsEmail()
    .build();
  form.addTextItem().setTitle('会社名').setRequired(true);
  form.addTextItem().setTitle('お名前').setRequired(true);
  form.addTextItem().setTitle('メールアドレス').setValidation(email).setRequired(true);
  form.addParagraphTextItem().setTitle('いま、いちばん困っていること').setRequired(true);
  form.addTextItem().setTitle('営業の人数と、それぞれの役割').setHelpText('例：営業3名。新規の担当が2名、既存のお客様の担当が1名');
  form.addParagraphTextItem().setTitle('これまでに試したこと');

  console.log('HPに載せるURL：' + form.getPublishedUrl());
  console.log('編集用のURL（外に出さない）：' + form.getEditUrl());
}
