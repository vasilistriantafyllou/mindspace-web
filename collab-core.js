/* Mind Space shared maps: the merge rules, used the same way by the app and by the sharing service.
   A shared map is a tree of ideas keyed by uid. Changes travel as small operations:
     {t:'add', u, p, a, f}  new idea u under parent p, after sibling a (null = first), with fields f
     {t:'put', u, k, v}     set field k of u (no v = remove it)
     {t:'mv',  u, p, a}     move u under p, after a
     {t:'del', u}           remove u and everything under it
   The service applies everyone's operations in the order they arrive; each app replays its own
   unconfirmed ones on top, so every copy ends up the same. Last change to a field wins. */
(function (g) {
  // fields that belong to one person's device, never shared: ids, Reminders links, folding, sharing info
  const LOCAL = new Set(['id', 'uid', 'kids', 'rid', 'rsnap', 'rem', 'share', 'fold']);

  function fields(n) { const f = {}; for (const k in n) if (!LOCAL.has(k) && n[k] !== undefined) f[k] = n[k]; return f; }

  function index(root) {
    const m = new Map();
    (function w(n, p) { m.set(n.uid, { n, p }); for (const k of n.kids) w(k, n); })(root, null);
    return m;
  }

  // a flat picture of the tree: uid → parent, previous sibling, and each field as text
  function flatten(root) {
    const m = new Map(), order = [];
    (function w(n, p, a) {
      const f = {}; for (const k in n) if (!LOCAL.has(k) && n[k] !== undefined) f[k] = JSON.stringify(n[k]);
      m.set(n.uid, { p: p ? p.uid : null, a, f }); order.push(n.uid);
      let prev = null; for (const k of n.kids) { w(k, n, prev); prev = k.uid; }
    })(root, null, null);
    return { m, order };
  }

  // what changed between two flat pictures, as operations (parents before children, removals last)
  function diff(A, B, root) {
    const ops = [], ix = index(root);
    for (const u of B.order) {
      const b = B.m.get(u), a = A.m.get(u);
      if (!a) { if (b.p !== null) ops.push({ t: 'add', u, p: b.p, a: b.a, f: fields(ix.get(u).n) }); continue; }
      if (b.p !== null && (a.p !== b.p || a.a !== b.a)) ops.push({ t: 'mv', u, p: b.p, a: b.a });
      for (const k in b.f) if (a.f[k] !== b.f[k]) ops.push({ t: 'put', u, k, v: JSON.parse(b.f[k]) });
      for (const k in a.f) if (!(k in b.f)) ops.push({ t: 'put', u, k });
    }
    for (const u of A.order) if (!B.m.has(u)) { const p = A.m.get(u).p; if (p === null || B.m.has(p)) ops.push({ t: 'del', u }); }
    return ops;
  }

  function insert(par, n, a) {
    let i = 0;
    if (a) { const j = par.kids.findIndex(k => k.uid === a); i = j < 0 ? par.kids.length : j + 1; }
    par.kids.splice(i, 0, n);
  }
  function inside(n, u) { if (n.uid === u) return true; return n.kids.some(k => inside(k, u)); }

  // apply one operation to a tree; mk(node) gives a new idea its device-local bits (the app's numeric id)
  function apply(root, op, ix, mk) {
    ix = ix || index(root);
    const e = ix.get(op.u);
    if (op.t === 'put') {
      if (!e) return;
      if ('v' in op && op.v !== undefined) e.n[op.k] = op.v; else delete e.n[op.k];
    } else if (op.t === 'del') {
      if (!e || !e.p) return;
      const i = e.p.kids.indexOf(e.n); if (i >= 0) e.p.kids.splice(i, 1);
      (function w(n) { ix.delete(n.uid); n.kids.forEach(w); })(e.n);
    } else if (op.t === 'add' || op.t === 'mv') {
      const pe = ix.get(op.p);
      if (!pe) return;                                   // its branch was removed meanwhile
      if (e) {                                           // already here: becomes a move (plus fields)
        if (!e.p || inside(e.n, op.p)) return;           // never the centre, never under itself
        if (op.t === 'add') for (const k in op.f) e.n[k] = op.f[k];
        const i = e.p.kids.indexOf(e.n); if (i >= 0) e.p.kids.splice(i, 1);
        insert(pe.n, e.n, op.a); e.p = pe.n;
      } else if (op.t === 'add') {
        const n = Object.assign({}, op.f, { uid: op.u, kids: [] });
        if (mk) mk(n);
        insert(pe.n, n, op.a); ix.set(op.u, { n, p: pe.n });
      }
    }
  }
  function applyAll(root, ops, mk) { const ix = index(root); for (const op of ops) apply(root, op, ix, mk); }

  // the shared part of a tree, for the service and for checking two copies match
  function project(n) { const o = fields(n); o.uid = n.uid; o.kids = n.kids.map(project); return o; }
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  function hash(n) { const s = canon(project(n)); let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36) + '.' + s.length; }

  g.CollabCore = { LOCAL, fields, flatten, diff, apply, applyAll, project, hash, index };
})(typeof self !== 'undefined' ? self : globalThis);
