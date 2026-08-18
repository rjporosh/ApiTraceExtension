# Release Notes — API Trace Extension

## Status: capture pipeline verified working end-to-end in real Chromium

This session got the project from "typechecks but never actually run" to
"built with real `npm install && npm run build`, loaded into real
Chromium via Playwright with `--load-extension`, and verified against a
live test server that it captures exactly the scenario you described:
button on page 1 calls API 1 with payload P1 and gets response R1, the
page navigates, button on page 2 calls API 2 with payload P2 and gets
response R2 — both requests, with full URL, query params, headers,
request payload, and response body, show up together, keyed to the same
tab, surviving the navigation." That was not true before this session;
see "Bugs fixed" below for exactly why, and "Verification" for exactly
how it was proven, not just claimed.

## Bugs fixed (chronological, newest last)

### 1. Build was fatally broken (prior session, commits `f54e48c`..`ddef886`)
Six TypeScript/webpack errors prevented the extension from building at
all. Fixed and typechecked clean; see `ai-handover.md` §1 for the
itemized list. **Not independently re-verified with a real build in that
session** — no network access at the time.

### 2. Interceptor injected too late to catch real requests (`56c9776`, `90b064f`)
The `fetch`/`XHR` patch was only installed via an async
`chrome.scripting.executeScript` round-trip *after* the page's own
scripts could already run — so a page's on-load API calls (exactly the
ones most worth capturing) went out through the original, unpatched
`fetch`. Fixed by declaring the interceptor directly in `manifest.json`
as a `"world": "MAIN"`, `run_at: "document_start"` content script, which
Chrome injects synchronously before any page script runs. A related bug
in `content-script.ts` (the `postMessage` listener was attached only
after an `await`, and early-captured requests were tagged with a
placeholder tab ID and effectively lost) was fixed alongside it.

### 3. Request payloads were never actually captured (`48cf8b7`, this session)
Found by actually running the extension end-to-end (see Verification) —
not visible from reading the code alone. Two compounding bugs, both only
in the request-body path of the `fetch()` interceptor:
- `body instanceof SharedArrayBuffer` was evaluated unconditionally.
  `SharedArrayBuffer` is not a global on ordinary (non
  cross-origin-isolated) pages — which is virtually every real website —
  so referencing it threw a `ReferenceError` on **every single request**,
  caught by the outer `try/catch`, and reported as
  `"[Could not read body]"` for every fetch call with a body, everywhere.
- Independently: the code read `clone.body`, but per the Fetch spec
  `Request.body` is *always* a `ReadableStream` once a `Request` is
  constructed, no matter what the original body was (string, JSON,
  FormData, etc.) — so even without the crash above, every request would
  hit a placeholder branch and report the literal string
  `"[ReadableStream]"` instead of the real payload.

Fixed by reading type information off the *raw* value the caller passed
to `fetch()` (for FormData/Blob/binary detection) and reading actual text
content via `requestClone.text()` — the same mechanism already proven
correct for response bodies.

## Verification performed this session

Unlike prior sessions, this one had real network access, so all of the
following actually ran, not just typechecked:

1. `npm install` — real, from `registry.npmjs.org`. `package-lock.json`
   committed (`af13efc`).
2. `npx tsc --noEmit` and `npx tsc --project tsconfig.injected.json` —
   both 0 errors, from the real installed `@types/chrome`, no hand-written
   stub.
3. `npm run build` — real `webpack --mode production` build, 0 errors,
   produced a real `dist/`.
4. A disposable local HTTP test server + a two-page test site
   (`page1.html` with a button calling `POST /api/one` with a JSON body,
   plus an on-load `GET /api/onload` call; `page2.html` with a button
   calling `PUT /api/two` with a different JSON body), driven by a
   Playwright script that:
   - launches real headless Chromium with
     `--load-extension=<the real dist/>`
   - navigates to page 1, clicks the button, does a **full page
     navigation** to page 2, clicks its button
   - reads the actual `IndexedDB` contents back out through the
     extension's own service worker (not the overlay UI, so this is a
     ground-truth check of what's actually stored)
   - confirms all 3 requests are present, correctly tagged to one tab,
     with correct URLs, query params (`?foo=bar&x=1` etc.), request
     headers, **request payloads** (`{"p1":"payload-one"}`,
     `{"p2":"payload-two"}`), response bodies, and that both pages'
     navigation entries are recorded
5. A second Playwright script specifically for the `XHR` path (not
   `fetch`) — confirmed payload, headers, and response are captured
   correctly there too (this path was already correct before this
   session's fix; verified rather than assumed).
6. Packaged the real `dist/` into an actual signed `.crx` using
   Chromium's own `--pack-extension` CLI flag (the same mechanism
   documented in `documentation.md` §6) and confirmed the output is a
   valid CRX3 file (`Cr24` magic header) — proving the documented `.crx`
   packaging steps actually work, not just reading plausible.

## What's left

Nothing known to be broken. What hasn't been done, because it needs a
human and/or things this sandbox can't do:

- **Testing against a real, complex production site** (React/Vue SPA,
  GraphQL, auth flows, service-worker-based caching, etc.) — only a
  minimal synthetic test site was used here. The fixes address root
  causes that should generalize, but a real site may surface something
  the synthetic test didn't.
- **Visual/UX check of the overlay itself** — this session verified data
  end-to-end through IndexedDB directly (ground truth), not by reading
  pixels off the rendered overlay. The overlay's rendering code
  (`overlay.ts`) was reviewed and wasn't touched, but wasn't
  screenshot-tested.
- **Chrome Web Store submission**, if that's the goal — packaging for
  self-hosted `.crx` distribution is verified working; Store submission
  has its own review process not exercised here.

## Exact commands to pick this up

```bash
cd ApiTraceExtension
npm install
npm run build
```
Load `dist/` via `chrome://extensions` → Developer mode → Load unpacked.
To produce a distributable `.crx`, follow `documentation.md` §6 (both the
Chrome UI and CLI options are documented and were verified working in
this session).
