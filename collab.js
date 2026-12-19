/* Mind Space shared maps, in the app: share a map by link, edit it together live, on any device.
   Needs COLLAB_URL in config.js (the sharing service). Uses the app's own MS.root, save(), sync()… */
(function () {
  const CC = window.CollabCore, CFG = window.MINDSPACE_CONFIG || {};
  let dev = ''; try { dev = localStorage.getItem('mindspace.collab') || ''; } catch (e) {}
  const SERVER = (dev || CFG.COLLAB_URL || '').replace(/\/+$/, '');
  const WEB = CFG.SHARE_PAGE || (/^https?:/.test(location.protocol) && !window.__TAURI__ ? location.origin + location.pathname : 'https://vasilistriantafyllou.github.io/mindspace-web/');
  const NAMEK = 'mindspace.name';
  const C = { ws: null, room: null, S: null, P: [], base: null, seq: 0, peers: [], state: 'off', retry: 0, rt: null, sendT: null, chkT: null, quiet: false, cid: Math.random().toString(36).slice(2, 10) };
  window.COLLAB = C;
  const on = () => !!SERVER && !window.MINDSPACE_VIEW;
  const myName = () => { try { return localStorage.getItem(NAMEK) || ''; } catch (e) { return ''; } };
  const setName = n => { try { localStorage.setItem(NAMEK, n); } catch (e) {} };
  const newRoom = () => { const a = new Uint8Array(18); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  const linkOf = room => WEB + '#join=' + room;

  // every idea needs its own uid; a pasted copy can carry its original's, so give the copy a fresh one
  function uids() { const seen = new Set(); walk(MS.root, n => { if (!n.uid || seen.has(n.uid)) n.uid = uuid(); seen.add(n.uid); }); }
  const mk = n => { n.id = MS.nextId++; };
  const quietSave = () => { C.quiet = true; try { sync(); save(); } finally { C.quiet = false; } };

  /* local edits → operations, kept until the service confirms them (also across restarts) */
  function capture() {
    if (!MS.root.share || !C.base) return;
    uids();
    const cur = CC.flatten(MS.root), ops = CC.diff(C.base, cur, MS.root);
    C.base = cur;
    if (ops.length) { C.P.push({ c: ++C.seq, ops, sent: false }); sendSoon(); }
    MS.root.share.pend = C.P.map(b => b.ops);
  }
  window.colSave = function () { if (!C.quiet && MS.root && MS.root.share) capture(); };
  function sendSoon() { clearTimeout(C.sendT); C.sendT = setTimeout(flush, 200); }
  function flush() {
    if (!C.ws || C.ws.readyState !== 1 || C.state !== 'live') return;
    // unsent batches go out as one
    const un = C.P.filter(b => !b.sent); if (!un.length) return;
    const ops = [].concat(...un.map(b => b.ops)), c = ++C.seq;
    C.P = C.P.filter(b => b.sent).concat([{ c, ops, sent: true }]);
    C.ws.send(JSON.stringify({ t: 'ops', ops, c }));
  }
  function checkSoon() {
    clearTimeout(C.chkT);
    C.chkT = setTimeout(() => { if (C.ws && C.ws.readyState === 1 && !C.P.length && C.S) C.ws.send(JSON.stringify({ t: 'chk', h: CC.hash(MS.root) })); }, 2500);
  }

  /* the service's copy arrived (on joining, or to repair a difference): rebuild the map from it */
  function takeDoc(doc) {
    capture();
    C.S = doc;
    const old = new Map(); walk(MS.root, n => old.set(n.uid, n));
    const fresh = JSON.parse(JSON.stringify(doc));
    CC.applyAll(fresh, [].concat(...C.P.map(b => b.ops)));
    const selU = (find(MS.sel)[0] || {}).uid;
    (function w(n) {
      const o = old.get(n.uid);
      if (o) for (const k of CC.LOCAL) if (k !== 'kids' && k !== 'uid' && o[k] !== undefined) n[k] = o[k];
      n.kids.forEach(w);
    })(fresh);
    for (const k of ['share', 'rem']) if (MS.root[k] !== undefined) fresh[k] = MS.root[k]; else delete fresh[k];
    walk(fresh, n => { if (n.id === undefined) n.id = -1; });
    MS.nextId = Math.max(MS.nextId, maxId(fresh) + 1);
    const ids = new Set(); walk(fresh, n => { if (n.id < 0 || ids.has(n.id)) n.id = MS.nextId++; ids.add(n.id); });
    MS.root = fresh;
    let s = null; walk(MS.root, n => { if (n.uid === selU) s = n.id; }); MS.sel = s !== null ? s : MS.root.id;
    C.base = CC.flatten(MS.root);
    quietSave();
    if (typeof fitView == 'function' && !C.everFit) { C.everFit = true; fitView(); }
  }

  /* someone else's changes: fold them in, then put our own unconfirmed ones back on top */
  function takeOps(ops, from) {
    capture();
    CC.applyAll(C.S, ops);
    CC.applyAll(MS.root, ops, mk);
    const mine = [].concat(...C.P.map(b => b.ops)); if (mine.length) CC.applyAll(MS.root, mine, mk);
    if (!find(MS.sel)[0]) MS.sel = MS.root.id;
    C.base = CC.flatten(MS.root);
    quietSave();
    note(from + ' changed the map');
    checkSoon();
  }

  /* connection to the map's room */
  function close() { clearTimeout(C.rt); if (C.ws) { C.ws.onclose = null; try { C.ws.close(); } catch (e) {} } C.ws = null; C.state = 'off'; C.peers = []; pill(); }
  function connect() {
    close();
    if (!on() || !MS.root.share) return;
    C.room = MS.root.share.room; C.state = 'connecting'; pill();
    let ws; try { ws = new WebSocket(SERVER.replace(/^http/, 'ws') + '/r/' + C.room); } catch (e) { return later(); }
    C.ws = ws;
    ws.onopen = () => { C.retry = 0; ws.send(JSON.stringify({ t: 'join', name: myName(), cid: C.cid, owner: MS.root.share.owner || undefined, init: MS.root.share.owner ? CC.project(MS.root) : undefined })); };
    ws.onmessage = e => {
      let o; try { o = JSON.parse(e.data); } catch (x) { return; }
      if (C.ws !== ws) return;
      if (o.t === 'doc') {
        const first = C.state !== 'live'; C.state = 'live';
        if (first) C.P.forEach(b => b.sent = false);          // anything not confirmed goes again (harmless if it arrived)
        takeDoc(o.doc); flush(); pill(); checkSoon();
      } else if (o.t === 'ops') takeOps(o.ops, o.from || 'Someone');
      else if (o.t === 'ack') {
        const i = C.P.findIndex(b => b.c === o.c);
        if (i >= 0) { const done = C.P.splice(0, i + 1); for (const b of done) CC.applyAll(C.S, b.ops); }
        if (MS.root.share) MS.root.share.pend = C.P.map(b => b.ops);
        if (!C.P.length) checkSoon();
      } else if (o.t === 'peers') { C.peers = o.list || []; pill(); }
      else if (o.t === 'gone') ended(o.closed);
      else if (o.t === 'err') showToast(o.m);
    };
    ws.onclose = () => { if (C.ws === ws) { C.ws = null; C.state = 'offline'; C.peers = []; pill(); later(); } };
  }
  function later() { clearTimeout(C.rt); const d = Math.min(30000, 1500 * Math.pow(1.7, C.retry++)); C.rt = setTimeout(() => { if (MS.root.share && MS.root.share.room === C.room) connect(); }, d); }
  function ended(closed) {
    close();
    if (MS.root.share) { delete MS.root.share; C.P = []; C.base = null; save(); }
    showToast(closed ? 'Sharing of this map was stopped. Your copy stays here, as your own map.' : 'This shared map is no longer available. Your copy stays here, as your own map.', 9000);
  }

  // the app calls this whenever a map is opened (and once at start)
  window.colOpen = function () {
    if (!on()) return pill();
    if (MS.root.share && MS.root.share.room) {
      if (C.ws && C.room === MS.root.share.room) return;
      C.P = (MS.root.share.pend || []).map(ops => ({ c: ++C.seq, ops, sent: false }));
      uids(); C.base = CC.flatten(MS.root); C.S = null; C.everFit = false;
      connect();
    } else { close(); C.P = []; C.base = null; }
  };

  /* look: a small pill showing who is here; a note when someone changes something */
  function pill() {
    let p = document.getElementById('colpill');
    if (!p) {
      p = document.createElement('button'); p.id = 'colpill'; p.type = 'button';
      p.style.cssText = 'position:fixed;right:12px;z-index:25;display:none;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid var(--line,#444);background:var(--panel,#1e2028);color:var(--ink,#fff);font:500 13px/1.2 inherit;cursor:pointer;max-width:70vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      p.onclick = () => shareDialog();
      document.body.appendChild(p);
    }
    const bar = document.getElementById('bar'); p.style.top = ((bar ? bar.getBoundingClientRect().bottom : 60) + 8) + 'px';
    const home = document.getElementById('home');
    if (!on() || !MS.root || !MS.root.share || (home && !home.hidden)) { p.style.display = 'none'; return; }
    p.style.display = 'inline-flex'; whoLine();
    const others = C.peers.filter(x => x.cid !== C.cid).map(x => x.name || 'Someone');
    const dot = c => '<span style="width:8px;height:8px;border-radius:50%;background:' + c + ';flex:none"></span>';
    if (C.state === 'live') p.innerHTML = dot('#4cd964') + '<span>' + (others.length ? 'Live · ' + esc(others.join(', ')) : 'Live · only you here') + '</span>';
    else if (C.state === 'connecting') p.innerHTML = dot('#e6c463') + '<span>Connecting…</span>';
    else p.innerHTML = dot('#999') + '<span>Offline · changes will be sent</span>';
  }
  window.colPill = pill;
  function proMark() { const b = document.getElementById('colshare'); if (!b) return; const pro = !window.MSPRO || MSPRO.isPro(); b.textContent = 'Share live with others…' + (pro ? '' : ' ★'); }
  if (window.MSPRO) MSPRO.onChange(proMark);
  function whoLine() {
    const w = document.getElementById('colwho'); if (!w) return;
    const names = C.peers.map(x => (x.cid === C.cid ? 'You' : x.name || 'Someone'));
    w.textContent = C.state === 'live' ? 'Here now: ' + (names.length ? names.join(', ') : 'you') : C.state === 'connecting' ? 'Connecting…' : 'Not connected right now. Your changes are kept and sent when it reconnects.';
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let noteT = null;
  function note(t) { const p = document.getElementById('colpill'); if (!p || p.style.display === 'none') return; const span = p.lastChild; if (!span) return; span.textContent = t; clearTimeout(noteT); noteT = setTimeout(pill, 2500); }

  /* dialogs */
  function dialog(title, sub) {
    document.getElementById('coldlg') && document.getElementById('coldlg').remove();
    const d = document.createElement('div'); d.id = 'coldlg'; d.setAttribute('role', 'dialog');
    d.style.cssText = 'position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)';
    const box = document.createElement('div');
    box.style.cssText = 'background:var(--panel,#1e2028);color:var(--ink,#fff);border:1px solid var(--line,#333);border-radius:16px;padding:18px;width:min(400px,92vw);max-height:80vh;overflow:auto;display:flex;flex-direction:column;gap:10px';
    box.innerHTML = '<b style="font-size:17px">' + esc(title) + '</b>' + (sub ? '<span style="color:var(--mute,#999);font-size:13px;line-height:1.4">' + sub + '</span>' : '');
    d.appendChild(box); d.onclick = e => { if (e.target === d) d.remove(); };
    document.body.appendChild(d);
    return { d, box };
  }
  function button(box, label, fn, primary) {
    const b = document.createElement('button'); b.textContent = label;
    b.style.cssText = 'min-height:42px;padding:0 14px;border-radius:10px' + (primary ? ';background:var(--accent,#3b82f6);color:#fff;border:0;font-weight:600' : '');
    b.onclick = fn; box.appendChild(b); return b;
  }
  function nameField(box) {
    const l = document.createElement('label'); l.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mute,#999)';
    l.textContent = 'Your name, so others see who is who';
    const i = document.createElement('input'); i.value = myName(); i.placeholder = 'Your name'; i.maxLength = 40;
    i.style.cssText = 'min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line,#444);background:transparent;color:inherit;font-size:15px';
    l.appendChild(i); box.appendChild(l); return i;
  }
  function useName(i) { const n = i.value.trim(); if (n && n !== myName()) { setName(n); if (C.ws && C.ws.readyState === 1) C.ws.send(JSON.stringify({ t: 'name', name: n })); } }

  function shareDialog() {
    if (typeof closeMenus == 'function') closeMenus();
    if (!on()) return showToast('Sharing is not set up in this copy of Mind Space.');
    if (!MS.root.share) {
      // starting a share is Pro; joining one someone sent you is free
      if (window.MSPRO && !MSPRO.isPro()) { if (typeof openPro == 'function') openPro('Starting a shared map is part of Pro. Joining a map someone shares with you is free.'); return; }
      const { d, box } = dialog('Share this map live', 'Anyone with the link can open and edit it, on any device: iPhone, Mac, Windows, Android, Quest or the web. Changes show for everyone right away. Your Reminders link stays your own.');
      const nm = nameField(box);
      button(box, 'Start sharing', () => {
        useName(nm); if (!myName()) { nm.focus(); return; }
        uids(); MS.root.share = { room: newRoom(), owner: newRoom(), pend: [] };
        C.P = []; C.base = CC.flatten(MS.root); C.S = null; C.everFit = true;
        save(); connect(); shareDialog();
      }, true);
      button(box, 'Cancel', () => d.remove());
      return;
    }
    const link = linkOf(MS.root.share.room);
    const { d, box } = dialog('Shared live', 'Send this link to the people you want to work with. Anyone who has it can edit the map.');
    const li = document.createElement('input'); li.readOnly = true; li.value = link;
    li.style.cssText = 'min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line,#444);background:transparent;color:inherit;font-size:13px';
    li.onclick = () => li.select(); box.appendChild(li);
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px'; box.appendChild(row);
    const cp = button(row, 'Copy link', async () => { try { await navigator.clipboard.writeText(link); cp.textContent = 'Copied'; } catch (e) { li.select(); document.execCommand && document.execCommand('copy'); cp.textContent = 'Copied'; } }, true); cp.style.flex = '1';
    if (navigator.share) { const sh = button(row, 'Send…', () => navigator.share({ title: MS.root.text || 'Mind Space', text: 'Work on “' + (MS.root.text || 'this map') + '” with me in Mind Space:', url: link }).catch(() => {})); sh.style.flex = '1'; }
    const who = document.createElement('div'); who.id = 'colwho'; who.style.cssText = 'font-size:13px;color:var(--mute,#999)';
    box.appendChild(who); whoLine();
    const nm = nameField(box); nm.onchange = () => useName(nm);
    if (MS.root.share.owner) button(box, 'Stop sharing', () => {
      if (!confirm('Stop sharing “' + (MS.root.text || 'this map') + '”? The link stops working for everyone. Each person keeps their own copy.')) return;
      if (C.ws && C.ws.readyState === 1) C.ws.send(JSON.stringify({ t: 'close', owner: MS.root.share.owner }));
      else { showToast('Connect to the internet first, so the link can be switched off.'); return; }
      d.remove();
    });
    else button(box, 'Leave', () => {
      if (!confirm('Leave this shared map? You keep a copy as your own map; it no longer updates.')) return;
      close(); delete MS.root.share; C.P = []; C.base = null; save(); d.remove(); showToast('You left. The map stays here as your own copy.');
    });
    button(box, 'Done', () => { useName(nm); d.remove(); });
  }
  window.colShare = shareDialog;

  async function join(room) {
    if (!on()) return showToast('Sharing is not set up in this copy of Mind Space.');
    const have = lib.maps.find(m => { try { const o = m.id == lib.cur ? { map: MS.root } : JSON.parse(localStorage.getItem(MS.slotKey(m.id))); return o && o.map && o.map.share && o.map.share.room === room; } catch (e) { return false; } });
    if (have) { if (typeof showHome == 'function') showHome(false); if (have.id != lib.cur) await MS.openMap(have.id); return; }
    if (typeof showHome == 'function') showHome(false);
    await MS.libNew(false, true);
    MS.root.text = 'Opening shared map…'; MS.root.uid = uuid(); MS.root.share = { room, pend: [] };
    C.base = null; save(); colOpen();
  }
  function joinDialog(prefill) {
    const { d, box } = dialog('Join a shared map', 'Paste the link someone sent you.');
    const li = document.createElement('input'); li.placeholder = 'Link to the map'; li.value = prefill || '';
    li.style.cssText = 'min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line,#444);background:transparent;color:inherit;font-size:14px';
    box.appendChild(li);
    const nm = nameField(box);
    button(box, 'Join', () => {
      const m = li.value.trim().match(/(?:join=)?([A-Za-z0-9_-]{20,64})\s*$/);
      if (!m) { li.focus(); li.style.borderColor = '#e8847c'; return; }
      useName(nm); d.remove(); join(m[1]);
    }, true);
    button(box, 'Cancel', () => d.remove());
    setTimeout(() => (li.value ? nm : li).focus(), 50);
  }
  window.colJoin = joinDialog;

  // opened from a link: …#join=ROOM
  function fromLink() {
    const m = location.hash.match(/join=([A-Za-z0-9_-]{20,64})/); if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (myName()) join(m[1]); else joinDialog(m[1]);
  }
  addEventListener('hashchange', fromLink);
  addEventListener('online', () => { if (MS.root && MS.root.share && !C.ws) connect(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && MS.root && MS.root.share && (!C.ws || C.ws.readyState > 1)) connect(); });
  addEventListener('resize', () => pill());

  window.colStart = function () {
    const sb = document.getElementById('colshare'), hj = document.getElementById('homejoin');
    if (sb) sb.hidden = !on(); if (hj) hj.hidden = !on(); proMark();
    colOpen(); fromLink();
  };
})();
