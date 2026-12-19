/* MindNode import: classic MindNode files (.mindnode: a folder, or a zip of one) become Mind Space maps.
   Brings in ideas, notes, tasks (ticked or not), folding, images and the cross-links between ideas.
   MindNode Next files use a different, unpublished format: those are recognised and the person is
   asked to export OPML from MindNode Next instead (Mind Space opens OPML). */
(function (g) {
  /* ---- property lists: binary (bplist00) and XML ---- */
  function bplist(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = u8.length;
    const tr = n - 32, offSize = u8[tr + 6], refSize = u8[tr + 7];
    const num = (p, s) => { let v = 0; for (let i = 0; i < s; i++) v = v * 256 + u8[p + i]; return v; };
    const count = num(tr + 8 + 4, 4), top = num(tr + 16 + 4, 4), table = num(tr + 24 + 4, 4);
    const offs = []; for (let i = 0; i < count; i++) offs.push(num(table + i * offSize, offSize));
    const cache = new Map();
    function obj(r) {
      if (cache.has(r)) return cache.get(r);
      let p = offs[r]; const m = u8[p], t = m >> 4; let l = m & 15; p++;
      const len = () => { if (l === 15) { const im = u8[p] & 15, s = 1 << im; l = num(p + 1, s); p += 1 + s; } return l; };
      let v;
      if (t === 0) v = l === 8 ? false : l === 9 ? true : null;
      else if (t === 1) { const s = 1 << l; v = s === 8 ? Number(dv.getBigInt64(p)) : num(p, s); }
      else if (t === 2) v = l === 2 ? dv.getFloat32(p) : dv.getFloat64(p);
      else if (t === 3) v = new Date((dv.getFloat64(p) + 978307200) * 1000);
      else if (t === 4) { const k = len(); v = u8.slice(p, p + k); }
      else if (t === 5) { const k = len(); v = String.fromCharCode(...u8.subarray(p, p + k)); }
      else if (t === 6) { const k = len(); let s = ''; for (let i = 0; i < k; i++) s += String.fromCharCode(dv.getUint16(p + i * 2)); v = s; }
      else if (t === 8) v = { uid: num(p, l + 1) };
      else if (t === 10 || t === 12) { const k = len(); v = []; cache.set(r, v); for (let i = 0; i < k; i++) v.push(obj(num(p + i * refSize, refSize))); return v; }
      else if (t === 13) { const k = len(); v = {}; cache.set(r, v); for (let i = 0; i < k; i++) v[obj(num(p + i * refSize, refSize))] = obj(num(p + (k + i) * refSize, refSize)); return v; }
      else v = null;
      cache.set(r, v); return v;
    }
    return obj(top);
  }
  function xmlPlist(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const el = doc.querySelector('plist > *'); if (!el) throw new Error('not a property list');
    const v = e => {
      switch (e.tagName) {
        case 'dict': { const o = {}, c = [...e.children]; for (let i = 0; i < c.length; i += 2) o[c[i].textContent] = v(c[i + 1]); return o; }
        case 'array': return [...e.children].map(v);
        case 'string': return e.textContent;
        case 'integer': return parseInt(e.textContent, 10);
        case 'real': return parseFloat(e.textContent);
        case 'true': return true; case 'false': return false;
        case 'date': return new Date(e.textContent);
        case 'data': return e.textContent.trim();
        default: return null;
      }
    };
    return v(el);
  }
  function plist(u8) {
    if (u8[0] === 0x62 && String.fromCharCode(...u8.subarray(0, 8)) === 'bplist00') return bplist(u8);
    return xmlPlist(new TextDecoder().decode(u8));
  }

  /* ---- MindNode → Mind Space ---- */
  // MindNode keeps each title and note as a little HTML snippet (<p style=…>text</p>)
  function plain(html) {
    if (!html) return '';
    if (!/[<&]/.test(html)) return html.trim();
    const d = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
    const ps = d.querySelectorAll('p,li');
    const lines = ps.length ? [...ps].map(p => p.textContent) : [d.body.textContent];
    return lines.join('\n').replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);

  // files: { path: Uint8Array } of the .mindnode package; thumb(blob) → image preview for an idea
  async function convert(files, fileName, thumb) {
    const names = Object.keys(files);
    const pick = re => names.find(k => re.test(k));
    let base = (fileName || 'MindNode map').replace(/\.(mindnode|zip)$/i, '').replace(/^.*[\\/]/, '');
    if (pick(/(^|\/)Contents\.data$/) && !pick(/(^|\/)contents\.xml$/))
      throw new Error('“' + base + '” is a MindNode Next file. In MindNode Next choose File › Export › OPML, then open that OPML file here.');
    const ck = pick(/(^|\/)contents\.xml$/);
    if (!ck) throw new Error('This does not look like a MindNode file.');
    const dir = ck.slice(0, ck.length - 'contents.xml'.length);
    const pkg = dir.split('/').filter(Boolean).pop(); if (pkg && /\.mindnode$/i.test(pkg)) base = pkg.replace(/\.mindnode$/i, '');
    const d = plist(files[ck]);
    const c = d.canvas || d;
    const mains = c.mindMaps ? c.mindMaps.map(m => m.mainNode) : ((c.mindMap && c.mindMap.mainNodes) || []);
    const cross = c.crossConnections || (c.mindMap && c.mindMap.crossConnections) || [];
    const tagNames = {}; for (const t of (c.tags || [])) if (t && t.tagID) tagNames[t.tagID] = plain(t.title && (t.title.text || t.title)) || t.name || '';
    if (!mains.length) throw new Error('This MindNode file has no ideas in it.');
    const byMN = {}, pending = [];
    let images = 0;
    function node(n) {
      const o = { text: plain(n.title && n.title.text) || '', kids: [], uid: uuid() };
      byMN[n.nodeID] = o;
      let note = plain(n.note && n.note.text); if (note === '--') note = '';
      if (o.text.length > 100 || o.text.includes('\n')) {   // a paragraph as an idea: its first line shows, all of it goes in the note
        const full = o.text; let first = full.split('\n')[0].trim();
        if (first.length > 80) { const cut = first.slice(0, 80); first = cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).trim(); }
        o.text = first + (first.length < full.trim().length ? '…' : '');
        note = full + (note ? '\n\n' + note : '');
      }
      if (note) o.note = note;
      if (n.task && n.task.state) { o.task = true; o.done = n.task.state === 2; }    // 1 to do, 2 done, 3 partly done
      if (n.hasFoldedSubnodes && (n.subnodes || []).length) o.fold = true;
      const tags = (n.tags || []).map(t => typeof t === 'string' ? (tagNames[t] || t) : t && (tagNames[t.tagID] || plain(t.title && t.title.text) || t.name)).filter(Boolean);
      if (tags.length) o.tags = tags;
      const a = n.attachment || n.image;
      if (a && a.fileName) {
        const f = files[dir + 'resources/' + a.fileName] || files['resources/' + a.fileName] || files[names.find(k => k.endsWith('/' + a.fileName) || k === a.fileName)];
        if (f) pending.push(async () => {
          try { const ext = a.fileName.split('.').pop().toLowerCase(), mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/png';
            o.media = { kind: 'image', name: a.fileName, size: f.length, thumb: await thumb(new Blob([f], { type: mime }), 256) }; images++; } catch (e) {}
        });
      }
      for (const s of (n.subnodes || [])) o.kids.push(node(s));
      return o;
    }
    let root;
    if (mains.length === 1) root = node(mains[0]);
    else root = { text: base, kids: mains.map(node), uid: uuid() };   // several separate maps on one MindNode canvas
    if (!root.text) root.text = base;
    for (const x of cross) {
      const e = x.endPoints || x, a = byMN[e.startNodeID], b = byMN[e.endNodeID];
      if (a && b && a !== b) { a.links = a.links || []; if (!a.links.includes(b.uid)) a.links.push(b.uid); }
    }
    for (const p of pending) await p();
    let ideas = 0; (function w(n) { ideas++; n.kids.forEach(w); })(root);
    return { map: root, title: root.text, ideas, images, links: cross.length };
  }

  g.MindNode = { convert, plist, plain };
})(typeof self !== 'undefined' ? self : globalThis);
