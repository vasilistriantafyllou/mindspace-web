// Minimal Dropbox client for Mind Space: OAuth 2 with PKCE (no server, no secret), App-folder file access.
(function () {
  const KEY = (window.MINDSPACE_CONFIG || {}).DROPBOX_APP_KEY || "";
  const TOK = "mindspace.dbx";
  const redirect = () => location.origin + location.pathname;
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const get = () => { try { return JSON.parse(localStorage.getItem(TOK) || "null"); } catch (e) { return null; } };
  const put = (t) => { try { t ? localStorage.setItem(TOK, JSON.stringify(t)) : localStorage.removeItem(TOK); } catch (e) {} };

  async function token() {
    const t = get();
    if (!t) throw new Error("not connected");
    if (t.expires && Date.now() < t.expires - 60000) return t.access;
    const r = await tfetch("https://api.dropboxapi.com/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: KEY })
    });
    if (!r.ok) { put(null); throw new Error("Dropbox sign-in expired; connect again"); }
    const j = await r.json();
    put({ ...t, access: j.access_token, expires: Date.now() + j.expires_in * 1000 });
    return j.access_token;
  }

  async function api(url, opts) {
    const r = await tfetch(url, opts);
    if (!r.ok) throw new Error((await r.text()).slice(0, 200) || r.status);
    return r;
  }

  const PORT = 53682;
  // every Dropbox call gives up after 30 s, so a stuck request shows an error instead of spinning forever
  function tfetch(url, opts) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 30000);
    return fetch(url, { ...(opts || {}), signal: c.signal })
      .catch((e) => { throw e && e.name === "AbortError" ? new Error("Dropbox did not answer in time") : e; })
      .finally(() => clearTimeout(t));
  }
  // while the browser is open: a quiet note in the app
  function waiting() {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:50;background:var(--panel,#1e2028);color:var(--ink,#fff);border:1px solid var(--line,#333);border-radius:12px;padding:10px 16px;font-size:14px";
    d.textContent = "Finish signing in to Dropbox in your browser, then come back here.";
    document.body.appendChild(d); return d;
  }
  // a small box to paste the code Dropbox shows after signing in
  function askCode() {
    return new Promise((done) => {
      const d = document.createElement("div");
      d.style.cssText = "position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)";
      d.innerHTML = '<div style="background:var(--panel,#1e2028);color:var(--ink,#fff);border:1px solid var(--line,#333);border-radius:16px;padding:18px;width:min(380px,90vw);display:flex;flex-direction:column;gap:10px">' +
        '<b style="font-size:17px">Connect Dropbox</b><span style="font-size:14px;color:var(--mute,#aaa)">Sign in in the browser that just opened and click Allow. Dropbox then shows a code: copy it and paste it here.</span>' +
        '<input placeholder="Paste the code" style="min-height:40px;font-size:16px;padding:0 10px;border-radius:8px;border:1px solid var(--line,#444);background:var(--bg,#111);color:inherit">' +
        '<div style="display:flex;gap:8px;justify-content:flex-end"><button data-x>Cancel</button><button data-ok>Connect</button></div></div>';
      const inp = d.querySelector("input"), end = (v) => { d.remove(); done(v); };
      d.querySelector("[data-x]").onclick = () => end("");
      d.querySelector("[data-ok]").onclick = () => end(inp.value);
      inp.onkeydown = (e) => { if (e.key === "Enter") end(inp.value); };
      document.body.appendChild(d); inp.focus();
    });
  }

  window.DBX = {
    configured: () => !!KEY,
    connected: () => !!KEY && !!get(),
    async connect() {
      if (window.__TAURI__) return this.connectApp();
      const v = b64url(crypto.getRandomValues(new Uint8Array(48)));
      const c = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
      sessionStorage.setItem("mindspace.pkce", v);
      location.href = "https://www.dropbox.com/oauth2/authorize?" + new URLSearchParams({
        client_id: KEY, response_type: "code", code_challenge: c, code_challenge_method: "S256",
        redirect_uri: redirect(), token_access_type: "offline", state: "dbx"
      });
    },
    async init() {   // finishes the sign-in when Dropbox sends the user back with ?code=
      const q0 = new URLSearchParams(location.search), code = q0.get("code");
      if (q0.get("state") && q0.get("state") !== "dbx") return;
      const v = sessionStorage.getItem("mindspace.pkce");
      if (!code || !v || !KEY) return;
      history.replaceState(null, "", redirect());
      sessionStorage.removeItem("mindspace.pkce");
      const r = await tfetch("https://api.dropboxapi.com/oauth2/token", {
        method: "POST",
        body: new URLSearchParams({ code, grant_type: "authorization_code", code_verifier: v, client_id: KEY, redirect_uri: redirect() })
      });
      if (!r.ok) throw new Error("Dropbox sign-in failed");
      const j = await r.json();
      put({ access: j.access_token, refresh: j.refresh_token, expires: Date.now() + j.expires_in * 1000 });
    },
    // in the Mac, Windows, iPhone and Android apps: sign in in the browser, Dropbox shows a code, paste it here
    async connectApp() {
      const v = b64url(crypto.getRandomValues(new Uint8Array(48)));
      const c = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
      const inv = window.__TAURI__.core.invoke, ua = navigator.userAgent;
      // Mac and Windows: Dropbox sends the browser back to this computer and the app picks it up (one click)
      const desktop = /Macintosh|Windows|Linux/.test(ua) && !/Android/.test(ua) && (navigator.maxTouchPoints || 0) < 2;
      const back = desktop ? "http://127.0.0.1:" + PORT + "/" : "", st = b64url(crypto.getRandomValues(new Uint8Array(12)));
      const q = { client_id: KEY, response_type: "code", code_challenge: c, code_challenge_method: "S256", token_access_type: "offline" };
      if (back) Object.assign(q, { redirect_uri: back, state: st });
      const url = "https://www.dropbox.com/oauth2/authorize?" + new URLSearchParams(q);
      const wait = back ? inv("oauth_wait", { port: PORT }) : null;
      if (wait) wait.catch(() => {});
      try { await inv("plugin:opener|open_url", { url }); } catch (e) { window.open(url, "_blank"); }
      let code;
      if (wait) {
        const note = waiting();
        try { const p = new URLSearchParams(await wait); if (p.get("state") !== st || !p.get("code")) throw new Error(p.get("error_description") || "Dropbox sign-in was cancelled."); code = p.get("code"); }
        finally { note.remove(); }
      } else {
        code = await askCode();
        if (!code) return false;
      }
      const body = { code: code.trim(), grant_type: "authorization_code", code_verifier: v, client_id: KEY };
      if (back) body.redirect_uri = back;
      const r = await tfetch("https://api.dropboxapi.com/oauth2/token", { method: "POST", body: new URLSearchParams(body) });
      if (!r.ok) throw new Error("Dropbox did not accept that code. Try Connect again.");
      const j = await r.json();
      put({ access: j.access_token, refresh: j.refresh_token, expires: Date.now() + j.expires_in * 1000 });
      return true;
    },
    disconnect() {
      const t = get();
      if (t) tfetch("https://api.dropboxapi.com/2/auth/token/revoke", { method: "POST", headers: { Authorization: "Bearer " + t.access } }).catch(() => {});
      put(null);
    },
    async upload(name, text) {
      await api("https://content.dropboxapi.com/2/files/upload", {
        method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/octet-stream",
          "Dropbox-API-Arg": JSON.stringify({ path: "/" + name, mode: "overwrite", mute: true }).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) },
        body: text
      });
    },
    async list() {
      const r = await api("https://api.dropboxapi.com/2/files/list_folder", {
        method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/json" },
        body: JSON.stringify({ path: "" })
      });
      return (await r.json()).entries.filter((e) => e[".tag"] === "file" && /\.(json|mindspace)$/.test(e.name));
    },
    // library sync: every map is its own file in /maps
    async listMaps() {
      const out = []; let r = await tfetch("https://api.dropboxapi.com/2/files/list_folder", { method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/json" }, body: JSON.stringify({ path: "/maps" }) });
      if (r.status === 409) return out;
      if (!r.ok) throw new Error((await r.text()).slice(0, 200));
      let j = await r.json();
      for (;;) {
        for (const e of j.entries) if (e[".tag"] === "file" && /^mindspace-[\w-]+\.(json|mindspace)$/.test(e.name)) out.push({ name: e.name, rev: e.rev });
        if (!j.has_more) break;
        j = await (await api("https://api.dropboxapi.com/2/files/list_folder/continue", { method: "POST",
          headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/json" }, body: JSON.stringify({ cursor: j.cursor }) })).json();
      }
      return out;
    },
    async readFile(path) {
      const r = await api("https://content.dropboxapi.com/2/files/download", { method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Dropbox-API-Arg": JSON.stringify({ path }) } });
      let rev = null; try { rev = JSON.parse(r.headers.get("Dropbox-API-Result") || "{}").rev || null; } catch (e) {}
      return { buf: await r.arrayBuffer(), rev };
    },
    async writeFile(path, text, rev) {
      const r = await tfetch("https://content.dropboxapi.com/2/files/upload", { method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/octet-stream",
          "Dropbox-API-Arg": JSON.stringify({ path, mode: rev ? { ".tag": "update", update: rev } : "add", autorename: false, mute: true }) }, body: text });
      if (r.status === 409) { const e = new Error("changed on another device"); e.conflict = true; throw e; }
      if (!r.ok) throw new Error((await r.text()).slice(0, 200));
      return (await r.json()).rev;
    },
    async removeFile(path) {
      const r = await tfetch("https://api.dropboxapi.com/2/files/delete_v2", { method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
      if (!r.ok && r.status !== 409) throw new Error(String(r.status));
    },
    async readInbox() {   // the quick-capture file a Shortcut appends to; null when it does not exist yet
      const r = await tfetch("https://content.dropboxapi.com/2/files/download", {
        method: "POST", headers: { Authorization: "Bearer " + await token(), "Dropbox-API-Arg": JSON.stringify({ path: "/Inbox.txt" }) } });
      if (r.status === 409) return null;
      if (!r.ok) throw new Error(String(r.status));
      let rev = null; try { rev = JSON.parse(r.headers.get("Dropbox-API-Result") || "{}").rev || null; } catch (e) {}
      return { text: await r.text(), rev };
    },
    async writeInbox(text, rev) {   // only replaces the version that was read, so nothing appended meanwhile is lost
      await api("https://content.dropboxapi.com/2/files/upload", {
        method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/octet-stream",
          "Dropbox-API-Arg": JSON.stringify({ path: "/Inbox.txt", mode: rev ? { ".tag": "update", update: rev } : "overwrite", mute: true }) },
        body: text
      });
    },
    async downloadBytes(path) {
      const r = await api("https://content.dropboxapi.com/2/files/download", { method: "POST",
        headers: { Authorization: "Bearer " + await token(), "Dropbox-API-Arg": JSON.stringify({ path }).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) } });
      return r.arrayBuffer();
    },
    async download(path) {
      const r = await api("https://content.dropboxapi.com/2/files/download", {
        method: "POST",
        headers: { Authorization: "Bearer " + await token(),
          "Dropbox-API-Arg": JSON.stringify({ path }).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) }
      });
      return r.text();
    }
  };
})();
