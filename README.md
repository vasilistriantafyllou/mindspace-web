# Mind Space (standalone)

A 3D mind map that runs entirely in the browser, with no server and no Claude account needed.

## What's in the folder
- `index.html`: the app
- `three.min.js`: the 3D library (r128), bundled so the app works offline
- `dropbox.js`: optional Dropbox sync (sign-in happens in the browser; no secret is stored anywhere)
- `config.js`: your Dropbox app key goes here
- `manifest.json`: lets people "Add to Home Screen" / install it as an app

## Saving
- **This browser:** automatic, every change.
- **Save file / Open file:** in Chrome and Edge, Save file asks where to save the first time, then keeps saving to that same file. Choose a folder in iCloud Drive or Dropbox and the map syncs through it. In Safari and Firefox it downloads the file instead.
- **Dropbox (optional):** Connect Dropbox, then Save to Dropbox / Open from Dropbox, or tick "Save to Dropbox automatically". Maps go in Dropbox/Apps/<your app name>/.

## Put it online (e.g. https://3d360.space/mind/)
1. Upload the whole folder to any static host (Cloudflare Pages, Netlify, GitHub Pages, or your own server). It must be served over **HTTPS** for VR, file saving and Dropbox to work.
2. Dropbox, if you want it:
   - https://www.dropbox.com/developers/apps → Create app → Scoped access → **App folder**.
   - Permissions tab: tick `files.metadata.read`, `files.content.read`, `files.content.write`, then Submit.
   - Settings tab → OAuth 2 → Redirect URIs: add the exact page address, e.g. `https://3d360.space/mind/` (and `http://localhost:8000/` for testing).
   - Copy the **App key** into `config.js`.
3. VR: open the page in the Quest browser (or any WebXR browser) and press **Enter VR**.

## Install it as an app
Once it's online over https (e.g. https://3d360.space/mind/):
- **iPhone / iPad:** open it in Safari, tap Share, then **Add to Home Screen**. It opens full screen with its own icon.
- **Mac / Windows:** open it in Chrome or Edge and click the install icon in the address bar (or menu > Install Mind Space). In Safari on a Mac: File > Add to Dock.
- **Quest:** open it in the Quest browser and choose Install / Add to library.
It keeps working offline after the first visit; maps are saved on the device as before.

## Try it locally
`python3 -m http.server 8000` in this folder, then open http://localhost:8000/


## Quick capture from iPhone (Inbox)

Ideas you send from a Shortcut land in an **Inbox** branch of the open map. Each line becomes one idea; a web link in a line goes into that idea's note.

**Way 1, through Dropbox (no need to open Mind Space):** connect Dropbox in Mind Space first. Then make a Shortcut:
1. Shortcuts app → New Shortcut. Turn on *Show in Share Sheet* (accepts Text and URLs).
2. Add **Ask for Input** (Text), only if you want to type or dictate; otherwise use *Shortcut Input*.
3. Add **Append to Text File**: service *Dropbox*, file path `/Apps/<your Dropbox app name>/Inbox.txt`, make new line on.
4. Name it "Add to Mind Space". Now "Hey Siri, add to Mind Space" or Share → Add to Mind Space works.
Mind Space reads the Inbox file when it opens and every minute while it's open, adds the items, and empties the file.

**Way 2, by link (opens Mind Space briefly):** a Shortcut with **URL** `https://your-site/?add=` followed by the text (use *URL Encode* on it), then **Open URLs**. You can add `&url=` with a link.

The Inbox only works in this self-hosted version; the copy inside Claude can't receive Shortcuts.


## Sync between devices (Dropbox, Google Drive, OneDrive, iCloud Drive)

Settings panel → **Sync between devices** → choose where your maps live, then **Connect**.

- Every map is kept on the device (so the app works offline) **and** as its own `.mindspace` file (`mindspace-<id>.mindspace`) in the place you chose. Edits sync a few seconds after you stop, when the app opens, every minute while it's open, and when you come back online.
- Changes are spotted by content, so just looking around never counts as an edit. If the same map was changed on two devices before they synced, both versions are kept: the other one appears under Maps as "(from another device)".
- Deleting a map deletes its file too, and other devices drop it on their next sync (unless they had changed it).
- **Dropbox:** files go in Dropbox/Apps/<your app>/maps. **Google Drive:** a "Mind Space" folder in My Drive. **OneDrive:** OneDrive/Apps/<your app>.
- **iCloud Drive:** Apple offers no way for a web page to reach iCloud Drive directly. On a Mac in Chrome or Edge, choose "iCloud Drive or another folder" and pick a folder inside iCloud Drive; macOS syncs it. On iPhone this needs the native app version (planned with Tauri), which writes into iCloud Drive itself. The same folder option also works with the Dropbox, OneDrive or Google Drive folders on a computer, without any setup in config.js.
- Set up the keys for Dropbox, Google and OneDrive in `config.js` (each takes a few minutes, free). Services without a key are greyed out.
- Sign-in needs the app served over https (or http://localhost). Google sign-ins last an hour; when one expires, the status line asks you to press Connect again.


## The .mindspace file

A `.mindspace` file is a standard zip (rename it to .zip to look inside) holding:
- `mimetype` — `application/vnd.mindspace+zip`
- `map.json` — the whole map: every idea with its notes, links, tasks, icons, tags, boundaries, folds, hand-placed positions and map links, plus the style, layout and branch shape it was made with (a custom style travels inside it)
- `thumbnail.jpg` — the preview of the map as last seen
- `media/` — pictures and models attached to ideas

Save file writes it, Open file reads it (and still reads the older .json, OPML and Markdown), and sync stores each map this way, so the preview and pictures travel with it. OPML and Markdown stay available as exports.


## Opening MindNode maps

**Open file…** reads classic MindNode files (`.mindnode`, the folder kind and the zipped kind): ideas, notes, tasks with their ticks, folded branches, images and cross-links. Very long ideas show their first line; the full text goes in the note. MindNode Next files use an unpublished format: export OPML from MindNode Next and open that.

## Free and Pro

`config.js` → `EDITION`:
- `"all"` — everything unlocked (default, for your own copy).
- `"store"` — free version with a one-off **Pro** unlock bought in the app store. Use this in the Mac, Windows, iPhone, Android and Quest builds.
- `"free"` — free only, no Pro offered (the Linux build).

Free keeps unlimited maps and ideas, the Flat (underline and squircles), Cosmos and Terminal styles, local saving, files, export, outline, voice, folding, everything for thinking. Reminders sync (Mac, iPhone, iPad) and joining a shared map are free too. **Pro** adds sync between devices, starting a shared live map, every other map style and building your own, animated backdrops, VR, STL export and publishing as a web page. Pro items show a ★ and open the Pro sheet.

The store side is one small bridge each native build provides as `window.MindspaceStore` (see `pro.js`): `price()`, `owned()`, `buy()`, `restore()`. On Mac and iPhone it wraps StoreKit, on Android and Quest Google Play / Meta Horizon billing, on Windows the Microsoft Store. That bridge is built in the Tauri project.
