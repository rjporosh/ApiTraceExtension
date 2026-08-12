File: NETWORK-CAPTURE.md
Network Capture
Primary Mechanism: MAIN World Interception
The core capture mechanism wraps window.fetch and XMLHttpRequest in the page's MAIN JavaScript world.

How It Works
Service worker injects injected-interceptor.js using chrome.scripting.executeScript({ world: 'MAIN' })
The interceptor saves references to the original fetch and XMLHttpRequest.prototype.open/send/setRequestHeader
It replaces them with wrappers that:
Capture request details before the original method runs
Clone the response to read the body without consuming it
Post all data to the content script via window.postMessage
Why MAIN World?
Content scripts run in an ISOLATED world — they share the DOM but NOT the JavaScript environment. If Angular's code calls fetch(), a content script's wrapped fetch would NOT be called. Only MAIN world code shares the same window.fetch reference.

Fetch Interception Details
const origFetch = window.fetch;window.fetch = async function(input, init) {  // 1. Create Request object to normalize input  // 2. Clone request to read body without consuming it  // 3. Post REQUEST_START to content script  // 4. Call origFetch  // 5. Clone response to read body without consuming it  // 6. Post REQUEST_END to content script  // 7. Return original response};
Key: The original response is returned unmodified. The clone is only used for capture.

XHR Interception Details
javascript

// Override open() to capture method + URL
// Override setRequestHeader() to capture headers
// Override send() to capture body and attach load/error listeners
Key: XHR doesn't have a clone mechanism like fetch. We read responseText in the load event, which is safe because the event fires after the response is complete.

Coverage
Fully Captured (method, URL, headers, request body, response body, status, timing)
fetch() calls
XMLHttpRequest calls
All HTTP methods (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS)
JSON, text, HTML, XML, URL-encoded bodies
FormData (shown as [FormData] — individual fields not readable from wrapper)
Partially Captured (metadata only, no bodies)
<img> tags
<script> tags
<link> stylesheets
<iframe> loads
WebSocket connections (not HTTP, different protocol)
EventSource / SSE
navigator.sendBeacon
Not Captured
Browser-internal requests (service worker fetches, extension requests)
Requests made before interceptor injection
Requests in iframes (different context, separate injection needed)
chrome.* API calls
Response Body Reading
Strategy
Check Content-Type for binary signatures
If binary → skip body read, show metadata only
If text → response.clone().text() with 10-second timeout
Truncate if over 256KB
JSON pretty-printing is done at display time, not storage time
Binary Detection
text

application/octet-stream, image/*, audio/*, video/*,
font/*, application/pdf, application/zip, application/wasm,
application/x-protobuf, application/grpc
Timeout
A 10-second Promise.race prevents hanging if the body stream stalls.

Request Body Reading
Strategy
Check body type (string, Blob, ArrayBuffer, FormData, URLSearchParams, etc.)
Strings → capture directly (truncated if needed)
Blobs → check type; if text-like, read as text; otherwise show [Binary data]
ArrayBuffer/TypedArrays → show [TypedArray, N bytes]
FormData → show [FormData]
ReadableStream → show [ReadableStream]
Fallback Injection
If chrome.scripting.executeScript({ world: 'MAIN' }) fails (e.g., on some Chrome versions or CSP restrictions), a fallback creates a <script> element pointing to the web-accessible interceptor file. This fallback is blocked by strict CSP (script-src 'self' without the extension's origin), but works on most sites.

webRequest Supplement
chrome.webRequest.onHeadersReceived is registered but currently provides limited value because:

webRequest request IDs don't match our generated IDs
Correlating webRequest events with MAIN-world intercepted requests is unreliable
Response bodies are not available via webRequest in MV3
This is documented as a known limitation. Future Chrome APIs (like chrome.declarativeNetRequest with body access, if ever added) could improve this.