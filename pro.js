// Mind Space Pro: one-off unlock bought through each platform's own store.
// The app asks only three things of the store: is Pro owned, buy it, restore it.
// Native builds (Tauri) provide window.MindspaceStore with:
//   price() -> Promise<string>   e.g. "€9.99"
//   owned() -> Promise<boolean>
//   buy()   -> Promise<boolean>  true once the purchase went through
//   restore() -> Promise<boolean>
// Mac / iPhone: StoreKit. Android and Quest: Google Play / Meta Horizon billing. Windows: Microsoft Store.
// config.js EDITION: "all" = everything unlocked (your own web copy), "store" = free + Pro in the store, "free" = free only (Linux).
(function () {
  const CFG = window.MINDSPACE_CONFIG || {};
  const edition = CFG.EDITION || "all";
  const KEY = "mindspace.pro";
  const listeners = [];
  let pro = edition === "all" || (edition === "store" && localStorage.getItem(KEY) === "1");
  const set = (v) => { pro = edition === "all" || !!v; try { localStorage.setItem(KEY, v ? "1" : "0"); } catch (e) {} listeners.forEach((f) => f(pro)); };
  const store = () => window.MindspaceStore || null;
  window.MSPRO = {
    edition,
    isPro: () => pro,
    canBuy: () => edition === "store" && !!store(),
    onChange: (f) => listeners.push(f),
    async price() { try { return store() ? await store().price() : ""; } catch (e) { return ""; } },
    async check() { if (edition !== "store" || !store()) return pro; try { set(await store().owned()); } catch (e) {} return pro; },
    async buy() { if (!store()) throw new Error("Pro is bought through the app store version of Mind Space."); const ok = await store().buy(); if (ok) set(true); return ok; },
    async restore() { if (!store()) throw new Error("Restore works in the app store version of Mind Space."); const ok = await store().restore(); set(ok); return ok; }
  };
  window.MSPRO.check();
})();
