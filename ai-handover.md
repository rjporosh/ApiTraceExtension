# AI Handover — API Trace Extension

Status as of this handover: **the extension is fixed and verified
working end-to-end in real Chromium** — real `npm install`, real
`npm run build`, loaded into real headless Chromium via Playwright with
`--load-extension`, driven against a live two-page test site, and the
actual `IndexedDB` contents read back out. URL, query params, request
headers, **request payload**, response headers, and response body all
came back correct for both `fetch` and `XHR`, across a full page
navigation, all attributed to one tab. A real signed `.crx` was also
produced via Chromium's own `--pack-extension` and confirmed valid.

For the full narrative of every bug found and fixed and exactly how each
was verified, read **`release-notes.md`** — it supersedes the
now-resolved caveats earlier in this file (§1a's "not yet verified"
language and the old §4 next-steps below are from before real network
access was available in this sandbox; §4 has been updated to match
current reality but is kept for history).

Read this fully before doing anything else in this repo.

---

## 1. What was actually done (build-fix pass, prior handover)

Starting point: user-uploaded `ApiTraceExtension.zip`, a MV3 Chrome
extension (TypeScript + webpack + IndexedDB) that failed to build.

Six commits on `main`, in order (`git log --oneline --reverse`):

```
2b7d0f2 Initial commit                                          (pre-existing, LICENSE only)
2479429 Import API Trace extension source (MV3, TS, webpack, IndexedDB)   (pristine upload)
f54e48c Fix fatal syntax error: isOpenState getter declared outside class
a817afd Fix injected interceptor output path to match webpack CopyPlugin
90588a7 Fix type error: RequestStartData has no queryParameters/protocol
b2eca05 Fix strict-mode typing for patched history.pushState/replaceState
ddef886 Fix Element.dataset type errors from Element.closest()
```

Each commit message has a full explanation of the bug and fix in its
body (`git show <hash>`). Summary of the six bugs fixed:

1. **`src/content/overlay.ts`** — a `get isOpenState()` accessor was
   physically placed *after* the closing `}` of the `ApiTraceOverlay`
   class (dangling top-level accessor = hard syntax error, broke the
   entire compile). Moved inside the class.
2. **`tsconfig.injected.json`** — `outDir` was `dist` but `rootDir` was
   `src/injected`, so the interceptor compiled to `dist/interceptor.js`
   while `webpack.config.js`'s `CopyPlugin` copies from
   `dist/injected/interceptor.js` (silently no-op'd because
   `noErrorOnMissing: true` swallowed the miss — the extension would
   have shipped with no MAIN-world interceptor at all). Fixed `outDir`
   to `dist/injected`. Also removed `resolveJsonModule: true`, which is
   invalid combined with `module: "none"` (classic resolution) and
   raised `TS5070`.
3. **`src/content/content-script.ts`** (`handleRequestStart`) — spread
   in `queryParameters`/`protocol` fields that don't exist on
   `RequestStartData` (`TS2353`); also dead code, since
   `handleRequestEnd`/`handleRequestError` recompute those from
   `start.url` via `parseUrl()` anyway. Simplified to store `data`
   as-is.
4. **`src/content/content-script.ts`** (`history.pushState`/
   `replaceState` patch) — `(...args: any[]) => orig.apply(this, args)`
   doesn't satisfy the native methods' fixed 3-tuple signature under
   `strict` (`TS2345`). Rewrote wrappers with the real
   `(data, unused, url?)` signature and `.call(this, ...)`.
5. **`src/content/overlay.ts`** (4 call sites) — `Element.closest()`
   called with a class/attribute selector resolves to the generic
   `Element` overload, which has no `.dataset` (`TS2339`). Added
   `as HTMLElement | null` casts, matching the pattern already used
   elsewhere in the same file for `.at-badge`/`.at-panel`.
6. Same commit — `attachSettingsEvents` used `toggle.dataset.setting`
   (typed `string | undefined`) directly as a computed property key /
   index (`TS2538`/`TS2464`). Added an `if (!key) return;` guard.

No `@ts-ignore` or `any`-as-suppression was used anywhere. No
architecture, manifest fields, or aliasing (`@shared`/`@storage`) was
changed. `.gitignore` already excluded `node_modules/`, `dist/`,
`*.crx`, `*.pem`.

## 1a. What was actually done (this session — functional capture bug)

User's report: after loading the extension it **doesn't catch API calls
happening on the current tab at all**, and doesn't reliably hold onto
captured URL/payload/response/headers/query-params data. Two commits on
`main`, in order:

```
56c9776 Fix core capture failure: inject interceptor via declarative MAIN-world content script
90b064f Fix early-request message loss and tabId misattribution in content script
```

Root cause (both commits fix parts of the same startup race — read
`git show 56c9776` and `git show 90b064f` for full detail):

The MAIN-world `fetch`/`XHR` patch in `src/injected/interceptor.ts` was
only ever installed **programmatically**: content-script.ts (isolated
world, `run_at: document_start`) would `await` a `GET_TAB_ID` round trip
to the service worker, then ask the service worker to
`chrome.scripting.executeScript(..., world: 'MAIN')` the interceptor into
the page. That's two message round-trips before `window.fetch` /
`XMLHttpRequest.prototype.open` ever get patched — plenty of time for a
real page's own bundle to fire its first API calls (auth/config calls on
load are exactly what most users want to see) through the *original*,
unpatched `fetch`/XHR. Those calls were never seen at all. This is the
literal cause of "doesn't catch API calls happening on the current tab."

Two fixes, both required together:

1. **`public/manifest.json`** — declared the interceptor directly as a
   second `content_scripts` entry with `"world": "MAIN"` and
   `"run_at": "document_start"`. Chrome injects declaratively-listed
   content scripts synchronously, before the page's own scripts run —
   no message-passing latency, so `fetch`/XHR are patched before the page
   gets a chance to call them. This is the primary fix. The old
   programmatic injection path in content-script.ts was kept as a
   best-effort fallback (interceptor already no-ops on double-injection
   via `window.__apiTraceInjected`, so keeping both is harmless).

2. **`src/content/content-script.ts`** — two smaller bugs in the same
   startup window:
   - `window.addEventListener('message', handleMessage)` was registered
     only after `await`ing `GET_TAB_ID`. `postMessage` has no queueing for
     late listeners, so any interceptor message posted before that
     `await` resolved was dispatched to nobody and lost. Moved the
     listener to module scope so it's live the instant the script loads.
   - Requests captured before `GET_TAB_ID` resolves were being sent to
     the background tagged with the placeholder `tabId = -1`. Since
     storage and the overlay are both keyed by real tab id, those
     requests were saved under a tab nobody looks at — effectively
     dropped from the user's point of view. Added a small outbox
     (`sendStoreRequest`/`flushOutbox`) that queues those requests and
     re-stamps them with the real `tabId` once it's known, instead of
     sending them immediately.

**Not changed, because it was already correct** (verified by reading, not
guessed): per-tab persistence across navigation. `CapturedRequest`/
`NavigationEntry` are stored in IndexedDB keyed by `tabId`
(`src/background/service-worker.ts`, `dbGetByTab`/`dbPut`) and are never
cleared except by an explicit user-initiated `CLEAR_TAB` (the overlay's
"Clear" button). On every content-script (re)load — including full page
navigations — `loadExistingData()` re-fetches everything already stored
for that `tabId` via `LOAD_TAB_DATA` and repopulates the overlay. SPA
navigations (`pushState`/`replaceState`/`popstate`) are separately logged
as `NavigationEntry` rows without touching request data. So "hold data
even when pages change" was already architecturally correct — the reason
it *looked* broken was that almost nothing was being captured in the
first place (§1a bug above), not that captured data was being lost on
navigation. Query params, request/response headers, and base URL are
already parsed (`src/shared/utils.ts: parseUrl`) and rendered in the
overlay (`src/content/overlay.ts: renderOverview/renderHeaders/renderQuery`)
— that storage/display layer was already complete and was not touched.

**Note on `dist/` after this session:** `public/manifest.json` was copied
over `dist/manifest.json` (cheap, no bundler needed) so a local load of
the existing hand-bundled `dist/` at least picks up the new
`content_scripts` block. **`dist/content-script.js` was NOT
re-bundled** — the hand-rolled bundler (`/tmp/bundle.js`) from the prior
session no longer exists in this sandbox, and recreating it just to
re-bundle one file that a real `npm run build` will regenerate anyway
would be rework outside this session's scope. **Do not manually test
`dist/` and conclude the fix doesn't work** — `dist/content-script.js`
in the working tree still reflects the pre-fix source. Run a real
`npm run build` (§4 below) before load-testing.

## 2. Verification performed (and its limits)

**This sandbox has no network access**, so `npm install` fails
(`403` from the registry proxy) and the real `webpack`/`ts-loader`/
`copy-webpack-plugin`/`@types/chrome` packages could never be
installed or run. What *was* verified, using a global `typescript`
install (`tsc` 6.0.3, newer than the project's pinned `^5.5.3` —
irrelevant deprecation-only diagnostics like `TS5107`/`TS5101` for
`moduleResolution=node10`/`baseUrl` were silenced with
`ignoreDeprecations: "6.0"` for testing purposes only; **that flag is
NOT and should NOT be added to the repo's real tsconfig files** —
it's an artifact of the sandbox's newer compiler, not a project fix):

- `npx tsc --noEmit` against `tsconfig.json` (with a hand-written
  `chrome-stub.d.ts` ambient declaration standing in for the
  unavailable `@types/chrome` package, covering only the API surface
  actually used: `chrome.runtime`, `chrome.storage.local`,
  `chrome.scripting.executeScript`, `chrome.tabs`, `chrome.action`) →
  **0 errors**.
- `npx tsc --project tsconfig.injected.json` → **0 errors**, emits
  `dist/injected/interceptor.js` as a dependency-free IIFE (confirmed
  no `import`/`export` in the output).
- Re-ran both from a **fresh copy of the actual committed repo state**
  (not my working scratch copies) to confirm the commits match what
  was tested.
- **This session:** re-ran the identical two `tsc` checks (main
  `tsconfig.json` + `tsconfig.injected.json`) from a fresh `git clone` of
  the repo *after* commits `56c9776`/`90b064f` — both **0 errors**. The
  `chrome-stub.d.ts` and `tsconfig.typecheck.json` used to do this are
  scratch files, not part of the repo (same as last session — recreate
  them the same way if you need to re-typecheck; see the exact stub
  content in `git show f54e48c` or reconstruct from the API surface
  listed at the top of §2). Manifest JSON validity was also checked
  (`python3 -c "import json; json.load(open('public/manifest.json'))"`).
  **What was NOT re-verified this session, for the same reason as
  before (no network):** a real `npm run build`, and actual runtime
  behavior in a loaded browser (no Playwright load test was run this
  session — see §4 item 3, still outstanding from before).

**What was NOT verified: a real `npm run build` / `webpack` pass.**
The pinned `@types/chrome@^0.0.268` was never actually installed and
checked against; it's very likely fine (the API surface used —
`world: "MAIN"` scripting, promise-returning `chrome.runtime`/
`chrome.storage` — has been stable in `@types/chrome` for a long time)
but this is an assumption, not a verified fact. Webpack warnings
(asset size, etc.) were reasoned about by reading `webpack.config.js`
(`performance.hints: false` is set) but never actually observed from
a real webpack run.

## 3. About the `dist/` folder currently in the working tree

`dist/` is gitignored (correctly) and **is not part of any commit**.
The `dist/` present in the working tree right now was produced by a
**hand-rolled CommonJS bundler** (`/tmp/bundle.js`, not part of the
repo), *not* by webpack — because webpack could not be installed in
this sandbox. It was built like this:

1. `node scripts/generate-icons.js` → `public/icons/*.png`
2. `tsc -p tsconfig.injected.json` → `dist/injected/interceptor.js`
3. A separate throwaway `tsc` pass compiled `content-script.ts`,
   `service-worker.ts`, `shared/*`, `storage/*` to CommonJS in
   `/tmp/cjs_build`
4. `/tmp/bundle.js` walked the `require()` graph from each entry point
   and inlined everything into single-file IIFE bundles
   (`dist/content-script.js`, `dist/service-worker.js`) using a tiny
   hand-written module registry — functionally equivalent to what
   webpack would produce for this codebase, but **not webpack output**
   and never officially validated against the real toolchain.
5. `public/manifest.json` → `dist/manifest.json`, `public/icons/` →
   `dist/icons/`, `dist/injected/interceptor.js` →
   `dist/injected-interceptor.js` (matching what `CopyPlugin` would
   do).

All files the manifest references were confirmed present (`manifest.json`,
`content-script.js`, `service-worker.js`, `injected-interceptor.js`,
`icons/icon{16,48,128}.png`), and both bundles pass `node -c` (syntax
check).

A Playwright + real Chromium load test
(`chromium.launchPersistentContext` with
`--load-extension=<dist>`) was **started but not completed** — it was
interrupted mid-run before its output was captured. It used
`headless: false`, which likely needs `xvfb-run` or Chromium's
`--headless=new` mode in this container (no X display otherwise). Its
script is reproduced in §5 below so it can be re-run and actually read
to completion.

## 4. Next steps for whoever picks this up

**Update: as of this session, steps 1–3 below were actually completed and
verified** (real `npm install`/`npm run build`, real Chromium load test,
real `.crx` pack) — see `release-notes.md` for exactly what was run and
what it proved. Left below for reference/history and because step 4
(testing against a real production site) is still genuinely open.

1. ~~Run the real build in a networked environment~~ — done this
   session:
   ```bash
   cd ApiTraceExtension
   npm install        # real, verified — package-lock.json committed
   npm run build       # real webpack build, 0 errors
   ```

2. ~~Delete the stale hand-bundled `dist/`~~ — done; `dist/` in the
   working tree now is a real webpack build output, not hand-bundled.
   (It's still gitignored, as it should be — regenerate with the command
   above, don't expect it to persist in a fresh clone.)

3. ~~Load it in real Chrome and confirm the capture fix~~ — done via
   Playwright + real headless Chromium against a synthetic two-page test
   site; see `release-notes.md` for the exact scenario and results.
   **Still worth doing by hand once**: load `dist/` via
   `chrome://extensions` → Load unpacked on a real, complex site (a
   React/Vue SPA, GraphQL API, etc.) — the automated test used a minimal
   synthetic site, and a real production site's quirks (service workers,
   `credentials: 'include'`, streaming responses, etc.) haven't been
   exercised.

4. **(Still open)** Verify `@types/chrome@^0.0.268` resolves cleanly —
   done this session as part of `npm install`, no issue found, but worth
   knowing this is no longer an open question if you were about to
   re-check it.

5. ~~Package a `.crx`~~ — done this session via
   `chrome --pack-extension=dist`; produced a valid CRX3 file. Follow
   `documentation.md` §6 for the repeatable steps (Chrome UI or CLI).

**What's genuinely still open:** testing against a real production site
(see item 3 above), and a visual/UX pass on the overlay itself (this
session verified data correctness through IndexedDB directly, not by
looking at the rendered overlay).

## 5. Environment notes for the next agent

- **Network access now works in this sandbox** (as of this session) —
  `npm install` succeeds against `registry.npmjs.org`. The earlier note
  below about no network access was true in a prior session but is
  **no longer accurate**; don't skip a real build/install on that
  assumption. If it's unavailable again in a future session, that's a
  regression in sandbox config, not expected behavior.
- A global `typescript@6.0.3` is available at
  `/home/claude/.npm-global/bin/tsc` for spot-checks, but it is newer
  than the project's pinned `^5.5.3` and emits deprecation diagnostics
  (`TS5107` moduleResolution=node10, `TS5101` baseUrl) that the real
  pinned version won't. Don't "fix" those in the repo's tsconfig files.
  Prefer `npx tsc` (uses the pinned local version) when network access
  is available, which it now is.
- Playwright 1.56.0 and a real Chromium (`/opt/pw-browsers/chromium-1194/`)
  are available in this sandbox for load-testing — this is what this
  session used for the end-to-end verification in `release-notes.md`.
  The same Chromium binary's `--pack-extension` flag can produce a real
  `.crx` (used this session to verify `documentation.md` §6).
- `.gitignore` already handles `node_modules/`, `dist/`, `*.crx`,
  `*.pem`. `public/icons/*.png` are generated by
  `scripts/generate-icons.js` at build time and are also untracked in
  git (not currently listed in `.gitignore` by name, but they're
  build output — treat them the same as `dist/`).
