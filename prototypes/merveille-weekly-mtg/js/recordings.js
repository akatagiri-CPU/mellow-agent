/*
 * 録音データの保管：面談の録音（トリミング済みの音声）を保存して再生する。
 * 共有（公開URL）：Firestore の recordings/{recId}（タイトルなどの情報）と recordings/{recId}/chunks/{i}（音声を約500KBずつに分けたもの）。
 *   appState/main には音声を入れない（重くならないように、タイトルだけを recBoxes に持つ）。音声は「再生」「保存」を押したときだけ読み込む。
 * ローカル確認（?localtest=1）：このブラウザの IndexedDB。使えないときは開いている間だけ覚える。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const CHUNK = 512000;
  const MAX = 25 * 1024 * 1024;
  const EXT = /\.(mp3|m4a|wav|ogg|webm|aac|mp4|3gp|flac)$/i;
  const DENY = '保管庫の録音保存ルールが未反映のため保存できませんでした。管理者に確認してください。';
  MV.REC_ACCEPT = 'audio/*,.mp3,.m4a,.wav,.ogg,.webm,.aac,.mp4,.3gp,.flac';
  MV.REC_MAX = MAX;
  MV.recIsAudio = (f) => /^audio\//.test((f && f.type) || '') || EXT.test((f && f.name) || '');
  function check(file) {
    if (!file) throw new Error('音声ファイルを選んでください');
    if (!(/^audio\//.test(file.type || '') || EXT.test(file.name || ''))) throw new Error('音声ファイル（mp3・m4a・wav など）を選んでください');
    if (file.size > MAX) throw new Error('25MBを超える音声は保存できません。トリミングして小さくするか、GoogleドライブのURLを貼ってください');
    if (!file.size) throw new Error('中身が空のファイルです');
  }
  /** http と https のURLだけを通す（javascript: や data: は使わない） */
  function okUrl(u) {
    try { const x = new URL(String(u || '').trim()); return (x.protocol === 'http:' || x.protocol === 'https:') && x.href.length <= 2000 ? x.href : ''; } catch (e) { return ''; }
  }
  MV.recOkUrl = okUrl;
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const newId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const friendly = (e) => (e && e.code === 'permission-denied' ? new Error(DENY) : e instanceof Error ? e : new Error('保存できませんでした'));
  const cut = (v, n) => String(v || '').trim().slice(0, n);
  /** 音声と動画の種類だけを使う（録音の情報に別の種類が書かれていても、ページとして開かせない） */
  const mime = (v) => (/^(audio|video)\/[\w.+-]{1,60}$/.test(v || '') ? v : 'audio/mpeg');
  /** 保存する前に、各項目を上限の文字数にそろえる（firestore.rules の上限と同じ） */
  const cutMeta = (m) => Object.assign({}, m, { title: cut(m.title, 100), interviewer: cut(m.interviewer, 40), dept: cut(m.dept, 40), memo: cut(m.memo, 1000), createdBy: cut(m.createdBy, 60) });
  const fileMeta = (meta, file, n) => Object.assign(cutMeta(meta), { kind: 'file', fileName: cut(file.name, 200) || '録音', mimeType: mime(file.type), sizeBytes: file.size, chunkCount: n, url: '' });
  const urlMeta = (meta, url, label) => {
    const u = okUrl(url);
    if (!u) throw new Error('http:// か https:// で始まるURLを貼ってください');
    return Object.assign(cutMeta(meta), { kind: 'url', fileName: cut(label, 100), mimeType: '', sizeBytes: 0, chunkCount: 0, url: u });
  };
  function hub() {
    const fns = [];
    return { on: (f) => fns.push(f), emit: () => fns.forEach((f) => { try { f(); } catch (e) { /* 画面側の失敗で止めない */ } }) };
  }

  /* ---------- 共有：Firestore ---------- */
  MV.createCloudRecordings = function (fb, session) {
    const { fs, db } = fb;
    const h = hub();
    let cache = [], started = false, err = '', ok = false;
    const chunksOf = (id) => fs.collection(db, 'recordings/' + id + '/chunks');
    function start() {
      if (started) return; started = true;
      try {
        fs.onSnapshot(fs.collection(db, 'recordings'), (qs) => {
          const out = [];
          if (qs && qs.forEach) qs.forEach((d) => out.push(Object.assign({}, d.data() || {}, { id: d.id })));
          cache = out; err = ''; ok = true; h.emit();
        }, (e) => { err = e && e.code === 'permission-denied' ? DENY : '録音データを読み込めませんでした'; h.emit(); });
      } catch (e) { err = '録音データを読み込めませんでした'; }
    }
    async function delChunks(id, n) {
      let ids = [];
      try { const qs = await fs.getDocs(chunksOf(id)); if (qs && qs.forEach) qs.forEach((d) => ids.push(d.id)); } catch (e) { ids = []; }
      for (let i = 0; i < n; i++) if (!ids.includes(String(i))) ids.push(String(i));
      for (const c of ids) await fs.deleteDoc(fs.doc(db, 'recordings/' + id + '/chunks', c));
    }
    return {
      cloud: true, start, onChange: h.on,
      list: () => cache, error: () => err, ready: () => ok, // 一覧が届くまでは、録音が無いとは判断しない
      async addFile(meta, file, prog) {
        check(file);
        const id = newId(), buf = new Uint8Array(await file.arrayBuffer()), n = Math.ceil(buf.length / CHUNK);
        try {
          for (let i = 0; i < n; i++) {
            await fs.setDoc(fs.doc(db, 'recordings/' + id + '/chunks', String(i)), { i, d: b64(buf.subarray(i * CHUNK, (i + 1) * CHUNK)) });
            if (prog) prog(i + 1, n);
          }
          await fs.setDoc(fs.doc(db, 'recordings', id), fileMeta(meta, file, n));
        } catch (e) {
          delChunks(id, n).catch(() => {});
          throw friendly(e);
        }
        return id;
      },
      async addUrl(meta, url, label) {
        const m = urlMeta(meta, url, label), id = newId();
        try { await fs.setDoc(fs.doc(db, 'recordings', id), m); } catch (e) { throw friendly(e); }
        return id;
      },
      async load(rec) {
        const qs = await fs.getDocs(chunksOf(rec.id)).catch((e) => { throw friendly(e); });
        const parts = [];
        if (qs && qs.forEach) qs.forEach((d) => { const x = d.data() || {}; parts.push([Number(x.i), x.d || '']); });
        parts.sort((a, b) => a[0] - b[0]);
        if (!parts.length || parts.length < (rec.chunkCount || 0)) throw new Error('録音の一部が見つかりませんでした');
        return new Blob(parts.map((p) => unb64(p[1])), { type: mime(rec.mimeType) });
      },
      async remove(rec) {
        try { if (rec.kind === 'file') await delChunks(rec.id, rec.chunkCount || 0); await fs.deleteDoc(fs.doc(db, 'recordings', rec.id)); } catch (e) { throw friendly(e); }
      },
    };
  };

  /* ---------- ローカル確認：IndexedDB（使えないときは開いている間だけ） ---------- */
  MV.createLocalRecordings = function () {
    const h = hub();
    const mem = new Map();
    let cache = [], dbp = null, ok = false;
    function idb() {
      if (dbp) return dbp;
      dbp = new Promise((ok) => {
        try {
          const rq = indexedDB.open('merveille-weekly-mtg-rec', 1);
          rq.onupgradeneeded = () => rq.result.createObjectStore('recs', { keyPath: 'id' });
          rq.onsuccess = () => ok(rq.result);
          rq.onerror = () => ok(null);
        } catch (e) { ok(null); }
      });
      return dbp;
    }
    const tx = (mode, f) => idb().then((d) => new Promise((ok, ng) => {
      if (!d) { ok(f(null)); return; }
      const t = d.transaction('recs', mode), st = t.objectStore('recs');
      let out; const r = f(st);
      if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => ok(out); t.onerror = () => ng(t.error || new Error('保存できませんでした'));
    }));
    const strip = (x) => { const o = Object.assign({}, x); delete o.blob; return o; };
    async function refresh() {
      const all = await tx('readonly', (st) => (st ? st.getAll() : null));
      cache = (all || [...mem.values()]).map(strip); ok = true;
      h.emit();
    }
    const put = (x) => tx('readwrite', (st) => { if (st) return st.put(x); mem.set(x.id, x); return null; });
    return {
      cloud: false, start: () => { refresh(); }, onChange: h.on,
      list: () => cache, error: () => '', ready: () => ok,
      async addFile(meta, file, prog) {
        check(file);
        const id = newId(), n = Math.ceil(file.size / CHUNK);
        const blob = new Blob([await file.arrayBuffer()], { type: mime(file.type) });
        for (let i = 0; i < n; i++) { if (prog) prog(i + 1, n); await new Promise((r) => setTimeout(r, 0)); }
        await put(Object.assign(fileMeta(meta, file, n), { id, blob }));
        await refresh();
        return id;
      },
      async addUrl(meta, url, label) {
        const id = newId();
        await put(Object.assign(urlMeta(meta, url, label), { id }));
        await refresh();
        return id;
      },
      async load(rec) {
        const x = await tx('readonly', (st) => (st ? st.get(rec.id) : null));
        const y = x || mem.get(rec.id);
        if (!y || !y.blob) throw new Error('録音が見つかりませんでした');
        return y.blob;
      },
      async remove(rec) {
        await tx('readwrite', (st) => { if (st) return st.delete(rec.id); mem.delete(rec.id); return null; });
        await refresh();
      },
    };
  };
})();
