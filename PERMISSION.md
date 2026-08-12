File: PERMISSIONS.md
Permissions
Required Permissions
storage
Why: Stores extension settings (dark mode, redaction preferences, max requests) in chrome.storage.local.Could we avoid it? We could use IndexedDB for settings too, but chrome.storage.local is simpler for small key-value config and syncs naturally.

scripting
Why: Required to inject injected-interceptor.js into the MAIN world via chrome.scripting.executeScript({ world: 'MAIN' }). Content scripts cannot inject MAIN world scripts — only the service worker can use this API.Could we avoid it? Without it, we'd have to use the <script> tag fallback, which is blocked by CSP on many sites.

activeTab
Why: Allows the extension to know which tab is active when the toolbar icon is clicked. Minimal permission — grants access only to the current tab when the user interacts with the extension.Could we avoid it? We'd need <all_urls> in permissions (not just host_permissions), which is worse.

tabs
Why: Needed for chrome.tabs.query({}) to broadcast settings changes to all tabs, and chrome.tabs.sendMessage() to communicate with content scripts by tab ID.Could we avoid it? We could skip cross-tab settings sync, but that would be a degraded experience.

webRequest
Why: Registered as a listener for potential metadata enhancement. Currently minimal usage due to ID correlation limitations.Could we avoid it? Yes — this permission could be removed in a future version. It's kept as a hook for potential enhancement.

Host Permissions
<all_urls>
Why: The extension must work on ANY website the developer wants to trace. There is no way to predict which domains a developer needs. This is a host_permission (not a regular permission), which means:

It doesn't appear as a scary "read all browsing data" warning
It grants access to chrome.scripting and chrome.webRequest for all URLs
It's required for content_scripts with <all_urls> matches
Could we avoid it? Only by making the extension opt-in per-domain (e.g., right-click → "Enable API Trace on this site"), which would significantly reduce usability for developers who test across many domains.

What We Do NOT Request
notifications — No need
clipboardWrite — We use navigator.clipboard from the content script context
downloads — Export uses Blob download in-page
background — Not needed in MV3 (service worker is declared, not permitted)
cookies — We don't need programmatic cookie access
webNavigation — We detect navigation via history interception instead
