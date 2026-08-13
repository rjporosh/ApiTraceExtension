# API Trace — Build, Run & Package Guide

API Trace is a Manifest V3 Chrome extension that captures `fetch`/`XHR`
network requests via a MAIN-world injected script and displays them in a
floating Shadow DOM overlay. Written in TypeScript, bundled with webpack,
persisted to IndexedDB.

This guide covers building from source, loading it in Chrome for
development, and packaging a distributable `.crx`.

---

## 1. Prerequisites

- Node.js 18+ and npm (this project has no other runtime dependency)
- Google Chrome or Chromium
- Network access for `npm install` (only needed once, to fetch
  devDependencies — the extension itself has zero runtime dependencies)

## 2. Install dependencies

```bash
npm install
```

This installs the devDependencies declared in `package.json`:
`typescript`, `webpack`, `webpack-cli`, `ts-loader`, `copy-webpack-plugin`,
and `@types/chrome`.

## 3. Typecheck

```bash
npx tsc --noEmit
```

Typechecks the main project (content script, service worker, shared
code) against `tsconfig.json`. This must report **zero errors**.

The MAIN-world interceptor is typechecked/compiled **separately** — it's
intentionally excluded from `tsconfig.json` because it must not import
from the rest of the project (it runs in the page's MAIN world with no
access to extension APIs):

```bash
npx tsc --project tsconfig.injected.json
```

## 4. Build

Production build (minified, `NODE_ENV=production`):

```bash
npm run build
```

Development build (unminified, easier to debug):

```bash
npm run build:dev
```

Both scripts run, in order:
1. `scripts/generate-icons.js` → writes `public/icons/icon{16,48,128}.png`
2. `tsc --project tsconfig.injected.json` → compiles
   `src/injected/interceptor.ts` to `dist/injected/interceptor.js` as a
   dependency-free IIFE
3. `webpack` → bundles the content script and service worker, typechecks
   them via `ts-loader` against `tsconfig.json`, and copies:
   - `public/manifest.json` → `dist/manifest.json`
   - `public/icons/` → `dist/icons/`
   - `dist/injected/interceptor.js` → `dist/injected-interceptor.js`
     (the name referenced by `web_accessible_resources` in the manifest)

Expect **zero errors and zero warnings** from this command. If webpack
prints an asset-size or entrypoint-size warning, check
`webpack.config.js` — `performance.hints` should be `false` for this
project.

### Expected `dist/` output

```
dist/
├── manifest.json
├── content-script.js
├── service-worker.js
├── injected-interceptor.js
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

Verify it after building:

```bash
ls dist/
```

## 5. Load the extension in Chrome (development)

1. Run `npm run build:dev` (or `npm run build`).
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `dist/` folder.
5. Open any page, then click the API Trace toolbar icon (or the action
   shortcut, if configured) to toggle the floating overlay.
6. Trigger some `fetch`/`XHR` requests on the page — captured requests
   should appear in the overlay in real time.

To pick up code changes, re-run the build and click the reload icon for
the extension on `chrome://extensions` (webpack doesn't watch/reload the
extension automatically; MV3 service workers need an explicit reload).

## 6. Package a `.crx`

Chrome can pack an unpacked extension into a signed `.crx` plus a
`.pem` private key.

### Option A — Chrome UI

1. Build first: `npm run build`.
2. Go to `chrome://extensions`, enable Developer mode.
3. Click **Pack extension**.
4. **Extension root directory**: point at `dist/`.
5. **Private key file**: leave blank the *first* time (Chrome generates
   one alongside the output); on subsequent packs, point at the
   `.pem` Chrome generated before, so the extension ID stays stable.
6. Click **Pack Extension**. Chrome writes `dist.crx` (or similarly
   named) and `dist.pem` next to the `dist/` folder.

**Keep the `.pem` file safe and out of version control** — it's already
excluded via `.gitignore` (`*.pem`, `*.crx`). Losing it means any future
`.crx` you pack will get a new extension ID; committing it publicly lets
anyone impersonate updates to your extension.

### Option B — Chrome CLI (scriptable / CI)

```bash
# macOS
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --pack-extension=dist --pack-extension-key=extension.pem

# Linux
google-chrome --pack-extension=dist --pack-extension-key=extension.pem

# Windows
"C:\Program Files\Google\Chrome\Application\chrome.exe" ^
  --pack-extension=dist --pack-extension-key=extension.pem
```

Omit `--pack-extension-key` on the very first pack to have Chrome
generate `dist.pem`; pass the same `.pem` on every subsequent pack to
keep a stable extension ID (needed for self-hosted update manifests).

### Note on the Chrome Web Store

For distribution via the Chrome Web Store, upload a **zipped `dist/`
folder** (not the `.crx`) through the Developer Dashboard — the Store
does its own signing and assigns the extension ID. The `.crx`/`.pem`
workflow above is for self-hosted or side-loaded distribution only.

## 7. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `npm run build` fails during the injected step | Check `npx tsc --project tsconfig.injected.json` output directly — its `outDir` must be `dist/injected` to match the path `webpack.config.js`'s `CopyPlugin` copies from. |
| Extension loads but overlay never appears | Confirm `dist/injected-interceptor.js` exists and is listed under `web_accessible_resources` in `dist/manifest.json`; confirm the service worker successfully calls `chrome.scripting.executeScript({ world: "MAIN" })`. |
| `chrome://extensions` shows a manifest error | Run `python3 -m json.tool dist/manifest.json` (or any JSON validator) to rule out a malformed copy; also confirm every file `manifest.json` references (`service_worker`, `content_scripts[].js`, `icons`, `web_accessible_resources[].resources`) exists under `dist/`. |
| Service worker shows "Inactive" | Normal for MV3 — service workers unload when idle and wake on events. Click "service worker" on `chrome://extensions` to open its DevTools and inspect logs directly. |
