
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