/*
 * AIと壁打ちする：送る内容の匿名化、ai-server への送信、返答の表示。
 * 登録済みの氏名は端末の中で仮ID（新人は M-01、担当者は L-01 の形）に置き換え、氏名のまま外へ出さない。
 * 返答と、押す直前に書いてあった内容は、1回ずつ別の保存先に残す（js/ai-logs.js）。入力欄には書き込まない。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const DEFAULT = 'https://merveille-weekly-mtg-ai.onrender.com';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const HON = '(?=\\s*(?:さん|くん|君|氏|ちゃん|様))';
  /** 1文字の氏は「原因」のような言葉を壊さないよう、漢字の続きでないところだけを置き換える */
  const ONE = (c) => `(?<![一-龠々])${rx(c)}(?![因則価本点理稿案材文作動料付告油形状始色罪気])`;

  /** 氏名と仮IDの対応。members = [氏名]、staff = [氏名] */
  function alias(members, staff) {
    const pats = [], names = {}, seen = new Set();
    const put = (src, id) => { if (!seen.has(src)) { seen.add(src); pats.push([src, id]); } };
    const each = (list, pre) => list.forEach((raw, i) => {
      const n = String(raw || '').normalize('NFKC').trim(), id = `${pre}-${String(i + 1).padStart(2, '0')}`;
      if (!n) return;
      names[id] = n;
      const ps = n.split(/[\s・]+/).filter(Boolean);
      if (ps.length > 1) put(ps.map(rx).join('[\\s・]*'), id);
      ps.forEach((p) => {
        if (p.length === 1) { put(ONE(p), id); return; }
        put(rx(p), id);
        // 姓と名の間に空きがない氏名は、姓だけで書かれたときも置き換える
        if (ps.length === 1 && p.length >= 3 && /^[一-龠々ぁ-んァ-ヶー]+$/.test(p)) { put(rx(p.slice(0, 2)), id); put(rx(p[0]) + HON, id); if (p.length >= 4) put(rx(p.slice(-2)), id); }
      });
    });
    each(members, 'M'); each(staff, 'L');
    pats.sort((a, b) => b[0].length - a[0].length);
    // 長い氏名から順に、1回の走査で置き換える（置き換えた仮IDを、もう一度置き換えない）
    const one = pats.filter(([s]) => s.startsWith('(?<!')), many = pats.filter(([s]) => !s.startsWith('(?<!')), all = many.concat(one);
    const re = all.length ? new RegExp(all.map(([s]) => `(${s})`).join('|'), 'g') : null;
    return {
      mask: (t) => { const s = String(t ?? '').normalize('NFKC').replace(/[^\s@、。()<>]+@[^\s@、。()<>]+\.[A-Za-z]{2,}/g, '（連絡先）').replace(/(?<!\d)0\d{1,4}[-ー ]?\d{1,4}[-ー ]?\d{3,4}(?!\d)/g, '（連絡先）'); return re ? s.replace(re, (...a) => all[a.slice(1, all.length + 1).findIndex((x) => x !== undefined)][1]) : s; },
      unmask: (t) => String(t ?? '').replace(/\b[ML]-\d{2,4}\b/g, (id) => names[id] || id),
      id: (i) => `M-${String(i + 1).padStart(2, '0')}`,
    };
  }
  /** アクションプランの文と、以前の形式で別に持っていた完了条件を1行につなげる */
  const line = (what, cond) => { const a = String(what ?? ''), b = String(cond ?? '').trim(); return b ? `${a}（完了条件：${b}）` : a; };
  /** 送る内容。文はすべて匿名化し、決めた項目だけを入れる */
  function payload(c) {
    const m = c.al.mask, n = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number' && isFinite(v)));
    return {
      memberId: c.memberId, kpi: n(c.kpi),
      comparison: Object.fromEntries(Object.entries(c.comparison || {}).map(([k, v]) => [k, { ...(v.from ? { from: v.from, to: v.to } : {}), ...n(v) }])),
      days: c.days.map((d) => ({ date: d.date, kind: d.kind, ...n(d.v) })),
      recent: c.recent.map((r) => ({ week: r.week, issue: m(r.issue), plan: m(r.plan), results: r.results.map((x) => ({ what: m(x.what), judge: x.judge, note: m(x.note), why: m(x.why) })) })),
      lastMisses: (c.lastMisses || []).map((x) => ({ what: m(x.what), why: m(x.why), note: m(x.note) })),
      input: { issue: m(c.input.issue), cause: m(c.input.cause), evidence: m(c.input.evidence), plan: m(c.input.plan), goal: m(c.input.goal), promises: c.input.promises.map((p) => ({ what: m(p.what) })) },
    };
  }
  const url = () => String(window.AI_API_URL || DEFAULT).replace(/\/+$/, '') + '/api/ai-coach';
  const strs = (a) => Array.isArray(a) && a.length > 0 && a.every((x) => typeof x === 'string');
  async function ask(body, ms = 60000) {
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw Object.assign(new Error((j && typeof j.error === 'string' && j.error.slice(0, 200)) || 'AIサーバーにつながりませんでした。もう一度押してください'), { shown: 1 });
      if (!formOf(j)) throw Object.assign(new Error('AIの返答を読み取れませんでした。もう一度押してください'), { shown: 1 });
      return j;
    } catch (e) {
      throw new Error(e.shown ? e.message : 'AIサーバーにつながりませんでした。もう一度押してください');
    } finally { clearTimeout(tm); }
  }
  /* ---------- 壁打ちの記録（保存は js/ai-logs.js。新しい回が末尾） ---------- */
  const ITEMS = [['issue', '課題と事実'], ['cause', '本当の原因'], ['evidence', '根拠'], ['plan', '解決策'], ['goal', '合格基準'], ['promises', '翌週のアクションプラン']];
  const clip = (v) => String(v ?? '').slice(0, 2000), obj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const li = (a) => a.map((x) => `<li>${esc(x)}</li>`).join('');
  const cards = (list) => `<div class="aic">${list.map(([h, body], i) => `<section><h4><i>${i + 1}</i>${h}</h4>${body}</section>`).join('')}</div>`;
  const NOTE = '課題・解決策と翌週アクションプランをまとめてAIと壁打ちできます（登録済みの氏名は仮IDに置き換えて送信）';
  const ul = (a) => `<ul>${li(a)}</ul>`, texts = (a) => a === undefined || (Array.isArray(a) && a.every((x) => typeof x === 'string')), has = (a) => Array.isArray(a) && a.length > 0;
  /**
   * 返答の形：確かめ方、残す形、見せ方。
   *   今の形  review（課題・解決策）、points・plans（アクションプランがあるとき）、questions。以前のアクションプランだけの記録も、review の無い同じ形として読める
   *   以前の形 facts・questions・options（課題と打ち手だけを見ていたころの記録）
   */
  const FORMS = [
    { ok: (r) => obj(r) && strs(r.questions) && [r.review, r.points, r.plans].every(texts) && (has(r.points) && has(r.plans) || has(r.review)),
      res: (r, f) => ({ review: (r.review || []).slice(0, 3).map(f), points: (r.points || []).slice(0, 3).map(f), questions: r.questions.slice(0, 2).map(f), plans: (r.plans || []).slice(0, 3).map(f) }),
      card: (r) => { const p = r.plans.length > 0; return cards([
        [p ? '課題・解決策とのつながり・抜け漏れ' : '課題・解決策の深掘り・抜け漏れ', r.review.length && ul(r.review)], ['あいまいな点・抜けている点', r.points.length && ul(r.points)],
        [p ? 'リーダーへの問いかけ' : '次のアクションを決めるための問いかけ', ul(r.questions)], ['アクションプランの書き直し案（このまま使える1行）', p && `<ol>${li(r.plans)}</ol>`]].filter(([, x]) => x)); } },
    { ok: (r) => obj(r) && strs(r.facts) && strs(r.questions) && Array.isArray(r.options) && r.options.every((o) => obj(o) && strs([o.action, o.aim, o.verify])),
      res: (r, f) => ({ facts: r.facts.slice(0, 3).map(f), questions: r.questions.slice(0, 2).map(f), options: r.options.slice(0, 3).map((o) => ({ action: f(o.action), aim: f(o.aim), verify: f(o.verify) })) }),
      card: (r) => cards([['事実の整理', ul(r.facts)], ['リーダーへの問いかけ', ul(r.questions)], ['打ち手の候補と検証方法', `<ol>${r.options.map((o) => `<li><b>${esc(o.action)}</b><p><span>狙い</span>${esc(o.aim)}</p><p><span>検証方法</span>${esc(o.verify)}</p></li>`).join('')}</ol>`]]) },
  ];
  const formOf = (r) => FORMS.find((x) => x.ok(r)), card = (r) => formOf(r).card(r);
  /** 残すのは見比べる項目だけ。以前のアクションプランだけの記録は、残っている項目だけを使う。アクションプランは1行の文で持つ */
  const cleanBefore = (b) => Object.fromEntries(ITEMS.filter(([k]) => k in b).map(([k]) => [k, k === 'promises' ? (Array.isArray(b.promises) ? b.promises : []).filter(obj).slice(0, 20).map((p) => ({ what: clip(line(p.what, p.cond)) })) : clip(b[k])]));
  /** 1回分の記録。仮IDは氏名に戻してから残す */
  const makeLog = (at, by, res, al, before) => ({ at, by: clip(by), res: formOf(res).res(res, (s) => clip(al.unmask(s))), before: cleanBefore(before) });
  /** 保管先から読んだ記録のうち、形の正しいものだけを使う。直前の入力（before）は管理者の画面にだけ届く */
  const cleanLogs = (a) => (Array.isArray(a) ? a : []).filter((x) => obj(x) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x.at) && formOf(x.res)).map((x) => ({ id: String(x.id || x.at), at: x.at, by: clip(x.by), res: formOf(x.res).res(x.res, clip), before: obj(x.before) ? cleanBefore(x.before) : null }));

  const fold = (h, k, cls, sum, body, def) => `<details class="${cls}" data-k="${esc(k)}"${(h.open[k] ?? def) ? ' open' : ''}><summary>${sum}</summary>${body}</details>`;
  const head = (h, i) => `第${i + 1}回${i === h.logs.length - 1 ? '（最新）' : ''}<span>${esc(h.fmt(h.logs[i].at))}　${esc(h.logs[i].by)}</span>`;
  const textOf = (v) => (Array.isArray(v) ? v.map((p) => line(p.what, p.cond)).join('\n') : String(v || ''));
  /** 前後で同じ書き出しと終わりを除いた、変わったところだけに印を付ける */
  function marks(a, b) {
    const x = [...a], y = [...b]; let s = 0, e = 0;
    while (s < x.length && s < y.length && x[s] === y[s]) s++;
    while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
    const w = (c, tag) => { const m = c.slice(s, c.length - e).join(''); return esc(c.slice(0, s).join('')) + (m ? `<${tag}>${esc(m)}</${tag}>` : '') + esc(c.slice(c.length - e).join('')); };
    return [w(x, 'del'), w(y, 'ins')];
  }
  /** 管理者だけに出す、AIを使う前の入力と今の入力の見比べ（中身） */
  function compare(h) {
    return h.logs.map((l, i) => {
      if (!l.before) return fold(h, `aic_${h.key}_${l.id}`, 'aicr', `${head(h, i)}<b>壁打ち前の入力を読み込めていません</b>`, '');
      const rows = ITEMS.filter(([k]) => k in l.before).map(([k, name]) => { const a = textOf(l.before[k]), b = textOf(h.now[k]), st = a === b ? '変更なし' : !a ? '追加' : !b ? '削除' : '変更あり', [p, q] = marks(a, b); return { name, st, html: `<div class="aid${a === b ? '' : ' ch'}"><h5>${name}<em>${st}</em></h5><div><p><small>壁打ち前</small>${p || '-'}</p><p><small>今の入力</small>${q || '-'}</p></div></div>` }; });
      const ch = rows.filter((r) => r.st !== '変更なし');
      return fold(h, `aic_${h.key}_${l.id}`, 'aicr', `${head(h, i)}<b>${ch.length ? `変わった項目 ${ch.length}件：${ch.map((r) => r.name).join('・')}` : '変わった項目はありません'}</b>`, rows.map((r) => r.html).join(''), i === h.logs.length - 1);
    }).reverse().join('');
  }
  /** st = { busy, err }、ready = 押せるだけの入力があるか、h = { logs, loading, err, saveErr, unsaved, key, open, fmt, owner, now }、ro = 月間レビューの週の詳細で読むだけのとき */
  function view(st, ready, h, ro) {
    st = st || {};
    const n = h.logs.length, last = h.logs[n - 1];
    const btn = ro ? '' : `<div class="aib"><button type="button" class="btn" id="aibtn" data-a="aiAsk"${ready && !st.busy ? '' : ' disabled'}>${last ? 'もう一度AIと壁打ちする' : 'AIと壁打ちする'}</button><span id="aihint" class="mut sm"${ready ? ' hidden' : ''}>課題・解決策、または翌週アクションプランを書くと押せます</span><span class="mut sm">お客様の名前や連絡先は書かないでください</span></div>`;
    const msg = st.busy ? '<p class="aiw" role="status"><i aria-hidden="true"></i>AIサーバーを起動して分析しています</p>' : st.err ? `<p class="aie" role="alert">${esc(st.err)}</p>` : '';
    // 保存や読み込みに失敗したとき。返答は画面に残し、閉じる前にやり直せるようにする
    const warn = (h.unsaved ? `<div class="aie aiu" role="alert"><p>${esc(h.saveErr)}</p><p>この画面を閉じると、保存できていない${h.unsaved}回分は消えます。</p><button type="button" class="btn sec sm" data-a="aiSave">もう一度保存する</button></div>` : '')
      + (h.err && !h.unsaved ? `<p class="aie" role="alert">${esc(h.err)}</p>` : '');
    if (st.busy || !last) return btn + msg + warn + (h.loading && !st.busy ? '<p class="mut sm ail">これまでの履歴を読み込んでいます</p>' : ro && !h.err ? '<p class="empty-note">この週の壁打ちはありません。</p>' : '');
    const past = h.logs.slice(0, -1).map((l, i) => fold(h, `aip_${h.key}_${l.id}`, 'aipr', head(h, i), card(l.res))).reverse().join('');
    return btn + msg + warn + `<div role="status"><p class="aih">${head(h, n - 1)}</p>${card(last.res)}</div>${ro ? '' : '<p class="ain">参考にした視点を自分の言葉で上の欄に反映してください</p>'}`
      + (n > 1 ? fold(h, `aih_${h.key}`, 'aif', `過去の壁打ち履歴（全${n}回）`, past) : '')
      + (h.owner ? fold(h, `aia_${h.key}`, 'aif aia', '管理者用：壁打ち前の入力と見比べる', `<div id="aicmp">${compare(h)}</div>`) : '');
  }
  MV.coach = { NOTE, alias, line, payload, ask, view, compare, makeLog, cleanLogs, url };
})();
