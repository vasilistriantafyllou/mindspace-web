// Mind Space sync providers: Dropbox, Google Drive, OneDrive, and a folder on this computer (iCloud Drive or any synced folder).
// Every provider stores each map as its own .mindspace file and offers the same six calls:
//   connected(), connect(), list() -> [{name, rev}], read(name) -> {buf, rev}, write(name, data, rev) -> newRev, remove(name)
//   (data is text or bytes)
// write() refuses with err.conflict = true when the file changed since `rev`, so the sync never overwrites another device's edit.
(function () {
  const CFG = window.MINDSPACE_CONFIG || {};
  const here = () => location.origin + location.pathname;
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const store = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
    put: (k, v) => { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch (e) {} }
  };
  const conflict = () => { const e = new Error("changed on another device"); e.conflict = true; return e; };
  async function ok(r) { if (!r.ok) throw new Error(((await r.text().catch(() => "")) || String(r.status)).slice(0, 200)); return r; }
  const isMap = (n) => /^mindspace-[\w-]+\.(json|mindspace)$/.test(n);

  /* ---------- Dropbox (uses the sign-in from dropbox.js; files live in Dropbox/Apps/<app>/maps) ---------- */
  const dropbox = {
    id: "dropbox", label: "Dropbox",
    configured: () => !!(window.DBX && DBX.configured()),
    connected: () => !!(window.DBX && DBX.connected()),
    connect: () => DBX.connect(),
    disconnect: () => DBX.disconnect(),
    list: () => DBX.listMaps(),
    read: (n) => DBX.readFile("/maps/" + n),
    write: (n, t, rev) => DBX.writeFile("/maps/" + n, t, rev),
    remove: (n) => DBX.removeFile("/maps/" + n)
  };

  /* ---------- OneDrive (Microsoft sign-in with PKCE; files live in OneDrive/Apps/<app>) ---------- */
  const OD_TOK = "mindspace.od", OD_KEY = CFG.ONEDRIVE_CLIENT_ID || "";
  const G = "https://graph.microsoft.com/v1.0/me/drive/special/approot";
  async function odToken() {
    const t = store.get(OD_TOK);
    if (!t) throw new Error("OneDrive is not connected");
    if (Date.now() < t.expires - 60000) return t.access;
    const r = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", { method: "POST",
      body: new URLSearchParams({ client_id: OD_KEY, grant_type: "refresh_token", refresh_token: t.refresh, scope: "Files.ReadWrite.AppFolder offline_access" }) });
    if (!r.ok) { store.put(OD_TOK, null); throw new Error("OneDrive sign-in expired; connect again"); }
    const j = await r.json();
    store.put(OD_TOK, { access: j.access_token, refresh: j.refresh_token || t.refresh, expires: Date.now() + j.expires_in * 1000 });
    return j.access_token;
  }
  const odFetch = async (url, opts = {}) => fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: "Bearer " + await odToken() } });
  const enc = (n) => encodeURIComponent(n);
  const onedrive = {
    id: "onedrive", label: "OneDrive",
    configured: () => !!OD_KEY,
    connected: () => !!OD_KEY && !!store.get(OD_TOK),
    async connect() {
      const v = b64url(crypto.getRandomValues(new Uint8Array(48)));
      const c = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
      sessionStorage.setItem("mindspace.pkce.od", v);
      location.href = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?" + new URLSearchParams({
        client_id: OD_KEY, response_type: "code", redirect_uri: here(), response_mode: "query", state: "od",
        scope: "Files.ReadWrite.AppFolder offline_access", code_challenge: c, code_challenge_method: "S256" });
    },
    async init() {
      const q = new URLSearchParams(location.search), v = sessionStorage.getItem("mindspace.pkce.od");
      if (q.get("state") !== "od" || !q.get("code") || !v) return;
      history.replaceState(null, "", here());
      sessionStorage.removeItem("mindspace.pkce.od");
      const r = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", { method: "POST",
        body: new URLSearchParams({ client_id: OD_KEY, grant_type: "authorization_code", code: q.get("code"), redirect_uri: here(), code_verifier: v, scope: "Files.ReadWrite.AppFolder offline_access" }) });
      if (!r.ok) throw new Error("OneDrive sign-in failed");
      const j = await r.json();
      store.put(OD_TOK, { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + j.expires_in * 1000 });
    },
    disconnect: () => store.put(OD_TOK, null),
    async list() {
      const out = []; let url = G + "/children?$select=name,eTag&$top=999";
      while (url) { const j = await (await ok(await odFetch(url))).json(); for (const f of j.value || []) if (isMap(f.name)) out.push({ name: f.name, rev: f.eTag }); url = j["@odata.nextLink"]; }
      return out;
    },
    async read(n) {
      const meta = await (await ok(await odFetch(G + ":/" + enc(n) + "?$select=eTag"))).json();
      const buf = await (await ok(await odFetch(G + ":/" + enc(n) + ":/content"))).arrayBuffer();
      return { buf, rev: meta.eTag };
    },
    async write(n, text, rev) {
      const r = await odFetch(G + ":/" + enc(n) + ":/content" + (rev ? "" : "?@microsoft.graph.conflictBehavior=fail"),
        { method: "PUT", headers: { "Content-Type": "application/octet-stream", ...(rev ? { "If-Match": rev } : {}) }, body: text });
      if (r.status === 412 || r.status === 409) throw conflict();
      return (await (await ok(r)).json()).eTag;
    },
    async remove(n) { const r = await odFetch(G + ":/" + enc(n), { method: "DELETE" }); if (r.status !== 404) await ok(r); }
  };

  /* ---------- Google Drive (Google sign-in; files live in a "Mind space" folder in My Drive) ---------- */
  const GD_TOK = "mindspace.gd", GD_KEY = CFG.GOOGLE_CLIENT_ID || "", GA = "https://www.googleapis.com/drive/v3/files", GU = "https://www.googleapis.com/upload/drive/v3/files";
  let gis = null, gdFolder = null; const gdIds = new Map();
  const loadGis = () => gis || (gis = new Promise((res, rej) => { const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.onload = res; s.onerror = () => rej(new Error("Could not reach Google sign-in")); document.head.appendChild(s); }));
  function gdAsk(prompt) {
    return loadGis().then(() => new Promise((res, rej) => {
      const tc = google.accounts.oauth2.initTokenClient({ client_id: GD_KEY, scope: "https://www.googleapis.com/auth/drive.file",
        callback: (r) => { if (r.error) return rej(new Error(r.error)); store.put(GD_TOK, { access: r.access_token, expires: Date.now() + r.expires_in * 1000 }); res(r.access_token); },
        error_callback: (e) => rej(new Error(e && e.type === "popup_closed" ? "Google sign-in was closed" : "Google sign-in needs a tap: press Connect")) });
      tc.requestAccessToken({ prompt });
    }));
  }
  async function gdToken() { const t = store.get(GD_TOK); if (!t) throw new Error("Google Drive is not connected"); if (Date.now() < t.expires - 60000) return t.access; return gdAsk(""); }
  const gdFetch = async (url, opts = {}) => fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: "Bearer " + await gdToken() } });
  async function gdDir() {
    if (gdFolder) return gdFolder;
    const q = encodeURIComponent("name='Mind space' and mimeType='application/vnd.google-apps.folder' and trashed=false");
    const j = await (await ok(await gdFetch(GA + "?q=" + q + "&fields=files(id)"))).json();
    if (j.files && j.files[0]) return gdFolder = j.files[0].id;
    const c = await (await ok(await gdFetch(GA + "?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Mind space", mimeType: "application/vnd.google-apps.folder" }) }))).json();
    return gdFolder = c.id;
  }
  async function gdIdOf(n) { if (gdIds.has(n)) return gdIds.get(n); await gdrive.list(); return gdIds.get(n) || null; }
  if (GD_KEY) setTimeout(() => loadGis().catch(() => {}), 1500); // ready before the tap, so the Google window isn't blocked
  const gdrive = {
    id: "gdrive", label: "Google Drive",
    configured: () => !!GD_KEY && !window.__TAURI__,   // Google's sign-in window cannot open inside the apps yet: web only for now
    connected: () => { const t = store.get(GD_TOK); return !!GD_KEY && !!t && Date.now() < t.expires - 60000; },
    connect: () => gdAsk("consent"),
    disconnect: () => { store.put(GD_TOK, null); gdFolder = null; gdIds.clear(); },
    async list() {
      const dir = await gdDir(), out = []; let page = "";
      do {
        const q = encodeURIComponent("'" + dir + "' in parents and trashed=false");
        const j = await (await ok(await gdFetch(GA + "?q=" + q + "&fields=nextPageToken,files(id,name,version)&pageSize=1000" + (page ? "&pageToken=" + page : "")))).json();
        for (const f of j.files || []) { gdIds.set(f.name, f.id); if (isMap(f.name)) out.push({ name: f.name, rev: String(f.version) }); }
        page = j.nextPageToken;
      } while (page);
      return out;
    },
    async read(n) {
      const id = await gdIdOf(n); if (!id) throw new Error("not found");
      const meta = await (await ok(await gdFetch(GA + "/" + id + "?fields=version"))).json();
      const buf = await (await ok(await gdFetch(GA + "/" + id + "?alt=media"))).arrayBuffer();
      return { buf, rev: String(meta.version) };
    },
    async write(n, text, rev) {
      const id = await gdIdOf(n);
      if (id) {
        if (rev) { const m = await (await ok(await gdFetch(GA + "/" + id + "?fields=version"))).json(); if (String(m.version) !== rev) throw conflict(); }
        else throw conflict();
        const j = await (await ok(await gdFetch(GU + "/" + id + "?uploadType=media&fields=version", { method: "PATCH", headers: { "Content-Type": "application/octet-stream" }, body: text }))).json();
        return String(j.version);
      }
      const b = "mindspace" + Math.random().toString(36).slice(2), dir = await gdDir();
      const mime = typeof text == "string" ? "application/json" : "application/zip";
      const body = new Blob(["--" + b + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify({ name: n, parents: [dir], mimeType: mime }) +
        "\r\n--" + b + "\r\nContent-Type: " + mime + "\r\n\r\n", text, "\r\n--" + b + "--"]);
      const j = await (await ok(await gdFetch(GU + "?uploadType=multipart&fields=id,version", { method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body }))).json();
      gdIds.set(n, j.id); return String(j.version);
    },
    async remove(n) { const id = await gdIdOf(n); if (!id) return; const r = await gdFetch(GA + "/" + id, { method: "DELETE" }); if (r.status !== 404) await ok(r); gdIds.delete(n); }
  };

  /* ---------- A folder on this computer: pick iCloud Drive (or any synced folder). Chrome and Edge on a computer. ---------- */
  const idb = {
    db: null,
    open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open("mindspace-sync", 1); r.onupgradeneeded = () => r.result.createObjectStore("h"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
    async get(k) { const d = await this.open(); return new Promise((res) => { const q = d.transaction("h").objectStore("h").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); },
    async put(k, v) { const d = await this.open(); return new Promise((res) => { const t = d.transaction("h", "readwrite"); v ? t.objectStore("h").put(v, k) : t.objectStore("h").delete(k); t.oncomplete = res; t.onerror = res; }); }
  };
  let dir = null, dirOk = false;
  const fileRev = (f) => f.lastModified + ":" + f.size;
  const folder = {
    id: "folder", label: "your folder",
    configured: () => !!window.showDirectoryPicker,
    connected: () => !!dir && dirOk,
    needsTap: () => !!dir && !dirOk,
    async init() { if (!window.showDirectoryPicker) return; dir = await idb.get("dir").catch(() => null); if (dir) { folder.label = dir.name; dirOk = (await dir.queryPermission({ mode: "readwrite" })) === "granted"; } },
    async connect() {
      if (dir && (await dir.requestPermission({ mode: "readwrite" })) === "granted") { dirOk = true; return; }
      dir = await showDirectoryPicker({ id: "mindspace-sync", mode: "readwrite" }); dirOk = true; folder.label = dir.name; await idb.put("dir", dir);
    },
    disconnect: async () => { dir = null; dirOk = false; await idb.put("dir", null); },
    async list() { const out = []; for await (const [n, h] of dir.entries()) if (h.kind === "file" && isMap(n)) out.push({ name: n, rev: fileRev(await h.getFile()) }); return out; },
    async read(n) { const f = await (await dir.getFileHandle(n)).getFile(); return { buf: await f.arrayBuffer(), rev: fileRev(f) }; },
    async write(n, text, rev) {
      let h = null; try { h = await dir.getFileHandle(n); } catch (e) {}
      if (h && fileRev(await h.getFile()) !== rev) throw conflict();
      if (!h) { if (rev) throw conflict(); h = await dir.getFileHandle(n, { create: true }); }
      const w = await h.createWritable(); await w.write(text); await w.close();
      return fileRev(await h.getFile());
    },
    async remove(n) { try { await dir.removeEntry(n); } catch (e) {} }
  };

  /* ---------- iCloud Drive (Mac and Windows apps: the "Mind Space" folder in iCloud Drive, through the app) ---------- */
  const T = () => window.__TAURI__ && window.__TAURI__.core;
  let icOK = false;
  const icInv = (c, a, o) => T().invoke(c, a, o).catch((e) => { throw String(e) === "conflict" ? conflict() : new Error(String(e)); });
  const icloud = {
    id: "icloud", label: "iCloud Drive",
    configured: () => icOK,
    connected: () => icOK && localStorage.getItem("mindspace.icloud") === "1",
    async init() { if (!T()) return; try { await T().invoke("icloud_info"); icOK = true; } catch (e) { icOK = false; } },
    async connect() { await icInv("icloud_info"); localStorage.setItem("mindspace.icloud", "1"); },
    disconnect: async () => { localStorage.removeItem("mindspace.icloud"); },
    async list() { return (await icInv("icloud_list")).filter(([n]) => isMap(n)).map(([name, rev]) => ({ name, rev })); },
    async read(n) { const buf = await icInv("icloud_read", { name: n }); return { buf, rev: await icInv("icloud_stat", { name: n }) }; },
    async write(n, text, rev) {
      let body = text; if (body instanceof Blob) body = new Uint8Array(await body.arrayBuffer()); else if (typeof body === "string") body = new TextEncoder().encode(body); else if (body instanceof ArrayBuffer) body = new Uint8Array(body);
      return icInv("icloud_write", body, { headers: { "x-name": n, "x-rev": rev || "" } });
    },
    async remove(n) { await icInv("icloud_remove", { name: n }); }
  };

  window.MSP = { dropbox, gdrive, onedrive, folder, icloud };
})();
