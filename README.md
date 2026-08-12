File: README.md
API Trace
A production-quality, DevTools-independent, floating in-page API/network tracing Chrome extension for developers.

Features
No DevTools Required — Floating overlay captures and displays API traffic directly in the page
Universal Compatibility — Works with Angular, React, Vue, jQuery, vanilla JS, SPAs, MPAs, legacy apps
Full Body Capture — Request and response bodies for fetch, XHR, JSON, text, HTML, XML
Persistent History — Requests survive SPA navigation, page reloads, and full navigations
Security First — Sensitive headers and body fields (passwords, tokens, API keys) redacted by default
Professional UI — Dark/light themes, draggable/resizable panel, keyboard shortcuts, search, filters
Request Replay — Replay any captured request with confirmation for destructive methods
Export — Export sessions as JSON
Copy as cURL — One-click cURL command generation with redaction support
Quick Start
Prerequisites
Node.js 18+
npm 9+
Build
npm installnpm run build
Load into Chrome
Open Chrome and navigate to chrome://extensions/
Enable Developer mode (toggle in top-right corner)
Click Load unpacked
Select the dist/ folder
The API Trace icon appears in the toolbar
Navigate to any website — the floating badge appears in the top-right corner
Test
Open tests/test-page.html in Chrome (File → Open, or drag into browser)
Click the API Trace badge to open the panel
Click test buttons to generate various request types
Verify capture, redaction, filtering, and export
Keyboard Shortcuts
Shortcut
Action
Ctrl/Cmd + K	Focus search
Escape	Close detail panel / close overlay
Delete	Delete selected request
Space	Pause/resume recording

Architecture
See ARCHITECTURE.md for full details.

┌─────────────────────────────────────────────────────┐
│  Web Page (MAIN world)                               │
│  ┌──────────────────────────────────────────────┐   │
│  │  injected-interceptor.js                      │   │
│  │  - Wraps window.fetch                         │   │
│  │  - Wraps XMLHttpRequest                       │   │
│  │  - postMessage → content script               │   │
│  └──────────────┬───────────────────────────────┘   │
│                 │ window.postMessage                  │
│  ┌──────────────▼───────────────────────────────┐   │
│  │  content-script.ts (ISOLATED world)           │   │
│  │  - Receives request data                      │   │
│  │  - Manages overlay UI (Shadow DOM)            │   │
│  │  - chrome.runtime.sendMessage → SW            │   │
│  └──────────────┬───────────────────────────────┘   │
│                 │ chrome.runtime.sendMessage          │
├─────────────────┼───────────────────────────────────┤
│  Extension      │                                    │
│  ┌──────────────▼───────────────────────────────┐   │
│  │  service-worker.ts                            │   │
│  │  - Injects interceptor (chrome.scripting)     │   │
│  │  - IndexedDB persistence                      │   │
│  │  - Tab state management                       │   │
│  └──────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────┘

Documentation
ARCHITECTURE.md — Full architecture and data flow
PERMISSIONS.md — Every permission and why it's needed
NETWORK-CAPTURE.md — Capture mechanism details
SECURITY.md — Security model and redaction
LIMITATIONS.md — Chrome API limitations
TESTING.md — Test strategy and procedures
License
MIT



## File: ARCHITECTURE.md

```markdown
# Architecture

## Overview

API Trace uses a three-layer architecture to capture network requests without depending on Chrome DevTools:

1. **MAIN World Interceptor** — Wraps `fetch` and `XMLHttpRequest` in the page's JavaScript context
2. **Content Script Bridge** — Receives data via `postMessage`, manages the Shadow DOM overlay
3. **Service Worker** — Handles injection, IndexedDB persistence, and cross-context coordination

## Why Not DevTools?

- `chrome.devtools.network` requires the DevTools panel to be open
- DevTools data is lost when the panel closes
- Our approach works standalone, persists across navigation, and requires no user setup

## Why Not Just webRequest?

- `chrome.webRequest` cannot read request or response bodies in Manifest V3
- It provides only metadata (URLs, headers, status codes)
- We use it only as a supplementary metadata source

## Capture Flow

### Request Start

Page calls fetch()/XHR.send()
→ Interceptor captures method, URL, headers, body
→ postMessage to content script
→ Content script stores in pending map


### Request End

Response received by interceptor
→ Clone response, read body
→ postMessage to content script
→ Content script builds CapturedRequest object
→ chrome.runtime.sendMessage to service worker
→ Service worker stores in IndexedDB
→ Service worker notifies content script
→ Overlay updates


### Navigation Detection

history.pushState/replaceState intercepted
popstate event listened
→ NavigationEntry created
→ Sent to service worker
→ Stored in IndexedDB
→ Used to group requests in UI


## Persistence Model

**IndexedDB** is used (not `chrome.storage.local`) because:
- Response bodies can be 100KB+
- `chrome.storage.local` has a 10MB quota and serialized JSON overhead
- IndexedDB supports efficient binary storage and indexed queries
- No serialization overhead for large payloads

### Stores

- `requests` — Indexed by `id` (primary), `tabId`, `[tabId, timestamp]` (compound)
- `navigations` — Same indexing scheme

### Eviction

When request count exceeds `maxRequests` (default 500), oldest records are evicted per-tab.

## CSS Isolation

The overlay uses **Shadow DOM** (`mode: 'closed'`) to:
- Prevent host page CSS from leaking in
- Prevent overlay CSS from affecting the host page
- Provide complete style isolation

Additionally, the host element uses `all: initial` and explicit `!important` overrides as defense-in-depth.

## SPA vs MPA Handling

### SPA (Angular, React, Vue, etc.)
- `history.pushState`/`replaceState` are intercepted before frameworks wrap them
- Navigation markers are created without page reload
- Content script persists across SPA navigations
- Request history is continuous

### MPA (full page navigation)
- Content script re-runs on new page load
- Requests are stored in IndexedDB keyed by `tabId`
- New content script loads existing data from service worker
- History appears continuous

### Reload
- Same as MPA — data survives because it's in IndexedDB, not memory

## Service Worker Lifecycle

Manifest V3 service workers can be suspended after ~30 seconds of inactivity. API Trace handles this:

- All state is persisted in IndexedDB (not in-memory variables, except a small recording-state map)
- `tabRecordingState` is a Map that may be lost on restart — recording defaults to `true` on recovery
- IndexedDB connection is opened fresh on each message (connection pooling is unreliable in SW)
- No background intervals or alarms needed — all activity is message-driven