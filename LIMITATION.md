File: LIMITATIONS.md
Limitations
Chrome Extension Platform Limitations
1. Response Bodies via webRequest
Limitation: chrome.webRequest in Manifest V3 does not expose request or response bodies.Impact: We must use MAIN world interception for body capture.Mitigation: Our primary capture mechanism is MAIN world interception, which DOES capture bodies.

2. MAIN World Injection Timing
Limitation: The interceptor can only capture requests that occur AFTER injection. Requests made during page load before document_start content scripts run may be missed.Impact: Very early requests (e.g., in inline <script> tags in <head>) may not be captured.Mitigation: Content script runs at document_start. Service worker injects immediately. Most framework requests happen after DOM is ready.

3. iframe Isolation
Limitation: Each iframe has its own JavaScript context. The interceptor only runs in the top-level frame.Impact: Requests made by iframes are not captured.Mitigation: Could be extended to inject into all frames, but this increases complexity and permission surface.

4. Service Worker Suspension
Limitation: Manifest V3 service workers can be suspended after ~30 seconds of inactivity.Impact: In-memory state (like tabRecordingState map) may be lost.Mitigation: Critical state is in IndexedDB. Recording state defaults to true on recovery.

5. CSP Blocking Fallback Injection
Limitation: If chrome.scripting.executeScript({ world: 'MAIN' }) fails and the page has strict CSP, the <script> tag fallback is blocked.Impact: No capture on such pages.Mitigation: The primary injection method works on most sites. This is an edge case.

6. Content Security Policy of Host Page
Limitation: Some pages have CSP that prevents certain JavaScript operations.Impact: Generally doesn't affect MAIN world interception since the interceptor runs in the page's own context and is subject to the same CSP as the page's code.Mitigation: None needed — if the page's code can make fetch calls, our wrapper can too.

Capture Limitations
7. Non-XHR/Fetch Requests
Limitation: <img>, <script>, <link>, <video>, <audio>, WebSocket, EventSource, sendBeacon are NOT intercepted.Impact: These resource loads don't appear in the panel.Reason: Wrapping these would require modifying DOM APIs, which is much more invasive and likely to break pages.

8. FormData Fields
Limitation: When FormData is passed to fetch() or XHR.send(), individual field names and values are not readable from the wrapper.Impact: FormData bodies show as [FormData] without field details.Reason: Reading FormData fields would require iterating the FormData object, which is possible but risks breaking if the FormData contains file blobs that can't be read synchronously.

9. Stream Bodies
Limitation: ReadableStream bodies show as [ReadableStream].Impact: Streaming request bodies are not captured.Reason: Reading a stream consumes it, which would break the original request.

10. Response Type: blob/arraybuffer (XHR)
Limitation: When XHR responseType is set to blob or arraybuffer, the response body is not captured.Impact: Binary XHR responses show metadata only.Reason: Reading response after the type is set to blob/arraybuffer would require converting it back, which is lossy.

11. Request Size Calculation
Limitation: Request size is estimated from the string representation of the body, not the actual bytes on the wire.Impact: Size may not match network-level transfer size (doesn't include header overhead, chunked encoding, etc.)

12. Timing Precision
Limitation: Duration is measured via performance.now() in the MAIN world, which may differ slightly from network-level timing.Impact: Duration is "user-perceived" time, not precise network timing.Reason: Resource Timing API provides more detail but requires different correlation.

UI Limitations
13. Shadow DOM and Accessibility
Limitation: Shadow DOM (mode: 'closed') prevents screen readers from accessing overlay content.Impact: The overlay is not fully accessible.Mitigation: Could be changed to mode: 'open' with careful styling to prevent leakage.

14. Multiple Overlays
Limitation: If the extension is loaded in multiple windows/tabs, each has its own overlay.Impact: No cross-tab unified view.Reason: Each content script instance manages its own overlay. A popup or side panel could provide a cross-tab view in a future version.

15. Very Large Sessions
Limitation: With 500+ requests, the overlay list may become slow.Impact: Scrolling lag on very active applications.Mitigation: Max request limit (default 500) with eviction. Virtual scrolling could be added.

