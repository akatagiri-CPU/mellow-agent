/*
 * AIに壁打ちする：送る内容の匿名化、ai-server への送信、返答の表示。
 * 登録済みの氏名は端末の中で仮ID（新人は M-01、担当者は L-01 の形）に置き換え、氏名のまま外へ出さない。
 * 返答は表示するだけで、保存も入力欄への書き込みもしない。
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
  /** 送る内容。文はすべて匿名化し、決めた項目だけを入れる */
  function payload(c) {
    const m = c.al.mask, n = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number' && isFinite(v)));
    return {
      memberId: c.memberId, kpi: n(c.kpi),
      comparison: Object.fromEntries(Object.entries(c.comparison || {}).map(([k, v]) => [k, { ...(v.from ? { from: v.from, to: v.to } : {}), ...n(v) }])),
      days: c.days.map((d) => ({ date: d.date, kind: d.kind, ...n(d.v) })),
      recent: c.recent.map((r) => ({ week: r.week, issue: m(r.issue), plan: m(r.plan), results: r.results.map((x) => ({ what: m(x.what), judge: x.judge, note: m(x.note), why: m(x.why) })) })),
      input: { issue: m(c.input.issue), cause: m(c.input.cause), evidence: m(c.input.evidence), plan: m(c.input.plan), goal: m(c.input.goal), promises: c.input.promises.map((p) => ({ what: m(p.what), who: m(p.who), cond: m(p.cond) })) },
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
      if (!j || !strs(j.facts) || !strs(j.questions) || !Array.isArray(j.options) || !j.options.every((o) => o && strs([o.action, o.aim, o.verify]))) throw Object.assign(new Error('AIの返答を読み取れませんでした。もう一度押してください'), { shown: 1 });
      return { facts: j.facts.slice(0, 3), questions: j.questions.slice(0, 2), options: j.options.slice(0, 3) };
    } catch (e) {
      throw new Error(e.shown ? e.message : 'AIサーバーにつながりませんでした。もう一度押してください');
    } finally { clearTimeout(tm); }
  }
  /** st = { busy, err, res, al }、ready = 課題と打ち手がそろっているか */
  function view(st, ready) {
    st = st || {};
    const t = (s) => esc(st.al ? st.al.unmask(s) : s), li = (a) => a.map((x) => `<li>${t(x)}</li>`).join('');
    const btn = `<div class="aib"><button type="button" class="btn" id="aibtn" data-a="aiAsk"${ready && !st.busy ? '' : ' disabled'}>${st.res ? 'もう一度AIに壁打ちする' : 'AIに壁打ちする'}</button><span id="aihint" class="mut sm"${ready ? ' hidden' : ''}>先に課題と打ち手を自分の言葉で入力すると押せます</span></div>`;
    const msg = st.busy ? '<p class="aiw" role="status"><i aria-hidden="true"></i>AIサーバーを起動して分析しています</p>' : st.err ? `<p class="aie" role="alert">${esc(st.err)}</p>` : '';
    const r = !st.busy && st.res;
    return btn + msg + (r ? `<div class="aic" role="status"><section><h4><i>1</i>事実の整理</h4><ul>${li(r.facts)}</ul></section><section><h4><i>2</i>リーダーへの問いかけ</h4><ul>${li(r.questions)}</ul></section><section><h4><i>3</i>打ち手の候補と検証方法</h4><ol>${r.options.map((o) => `<li><b>${t(o.action)}</b><p><span>狙い</span>${t(o.aim)}</p><p><span>検証方法</span>${t(o.verify)}</p></li>`).join('')}</ol></section></div><p class="ain">参考にした視点を自分の言葉で上の欄に反映してください</p>` : '');
  }
  MV.coach = { alias, payload, ask, view, url };
})();
