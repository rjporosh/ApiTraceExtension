File: TESTING.md
Testing
Test Page
Open tests/test-page.html in Chrome after loading the extension. This page uses httpbin.org as a test API and covers all major scenarios.

Test Matrix
Basic Capture
#	Test	Method	Expected Result
1	fetch GET	GET	Method, URL, query params, response body captured
2	fetch POST JSON	POST	Request body (JSON) and response captured
3	fetch PUT	PUT	Full capture
4	fetch PATCH	PATCH	Full capture
5	fetch DELETE	DELETE	Full capture, replay shows confirmation
6	fetch HEAD	HEAD	Method, URL, status captured; no body
7	XHR GET	GET	Same as fetch GET
8	XHR POST JSON	POST	Headers captured via setRequestHeader
9	XHR POST Form	POST	URL-encoded body captured
Response Types
#	Test	Expected Result
10	JSON response	Pretty-printed in Response tab
11	Text/HTML response	Raw text displayed
12	Malformed JSON	Warning indicator, raw text shown
13	Empty response (204)	"No Content" message
14	404	Status shown in red (4xx)
15	401	Status shown in red, Auth header redacted
16	403	Status shown in red
17	500	Status shown in red (5xx)
18	Network error	"ERR" status, error message in detail
Timing
#	Test	Expected Result
19	Slow request (3s)	Duration ~3000ms, filterable by "Slow"
20	Redirect (302)	Final status shown
Navigation
#	Test	Expected Result
21	SPA navigation	Navigation marker appears, previous requests preserved
22	Full page navigation	History preserved after reload
23	Reload	All previous requests still visible
Concurrency
#	Test	Expected Result
24	5 concurrent requests	All 5 captured in chronological order
25	Polling (5 rounds)	All polling requests captured, filterable
Body Types
#	Test	Expected Result
26	Large response (~500KB)	Truncated with size notice
27	Binary response	"[Binary response]" notice with Content-Type and size
28	FormData	"[FormData]" label
29	URL encoded	Key-value pairs displayed
Security
#	Test	Expected Result
30	Auth headers	Authorization, X-API-Key, Cookie show "[REDACTED]"
31	Password in body	Password field shows "[REDACTED]" in JSON
32	Enable sensitive data	All redacted values become visible
33	Copy as cURL (redacted)	cURL has [REDACTED] in place of secrets
Features
#	Test	Expected Result
34	Search	Filters by URL/method/status text
35	Method filter	Dropdown to select/deselect methods
36	Status filter	Dropdown to select 2xx/3xx/4xx/5xx/error
37	Failed filter	Shows only errors
38	Slow filter	Shows only requests > threshold
39	Pause/Resume	No new requests while paused
40	Clear	All requests removed
41	Delete single	Only selected request removed
42	Copy URL	URL in clipboard
43	Copy cURL	Valid cURL in clipboard
44	Replay GET	New REPLAY-marked request appears
45	Replay DELETE	Confirmation dialog shown
46	Export JSON	File downloads with session data
47	Dark/Light theme	Toggle in settings
48	Drag panel	Panel moves with mouse
49	Resize panel	Panel resizes from corner handle
Real-World Testing
http://team.airaccess.cloud/Login
Navigate to the URL
Verify the API Trace badge appears (top-right)
Click to open the panel
Fill in login credentials and submit
Verify POST /api/login (or equivalent) is captured
Verify request body shows username with password redacted
Verify response shows token/session data with sensitive fields redacted
After login, navigate to dashboard
Verify navigation marker appears
Verify new API calls are captured
Verify ALL previous requests are still visible
Reload the page
Verify all history is preserved
Known Issues with Specific Sites
Strict CSP: If a site has script-src 'self' without the chrome-extension origin, the fallback injection fails. The primary chrome.scripting.executeScript method should still work.
Service Workers: If the site uses a service worker that makes fetch calls, those calls happen in the SW context, not the page context, and won't be captured.
Web Workers: Same limitation — worker fetch calls are in a separate context.