
## File: SECURITY.md

```markdown
# Security

## Threat Model

API Trace sees ALL application-level HTTP traffic, including:
- Authentication tokens (Bearer, JWT, API keys)
- Cookies and session identifiers
- Passwords in login requests
- PII (emails, names, addresses)
- Payment information
- Internal API endpoints and data structures

## Defense Strategy

### 1. Default Redaction (OFF = Safe)

Sensitive data is **redacted by default**. The user must explicitly enable "Show sensitive data" in settings.

### 2. Header Redaction

These headers are replaced with `[REDACTED]` when sensitive data display is OFF:

password, passwd, secret, token, access_token, refresh_token,
api_key, apikey, authorization, credit_card, card_number, cvv, ssn


Matching is substring-based on the key name (case-insensitive):
- `password` → matches `password`, `current_password`, `newPassword`
- `token` → matches `token`, `access_token`, `refreshToken`

### 4. Copy as cURL Redaction

cURL generation respects the same redaction settings. Even if the user copies a cURL command, sensitive headers and body fields remain redacted unless explicitly enabled.

### 5. No External Transmission

- No telemetry
- No analytics
- No error reporting to external services
- No phone-home of any kind
- Export is local-only (JSON file download)

### 6. No Backend

There is no server component. All data stays in the user's browser IndexedDB.

### 7. Memory Handling

- Request bodies are truncated at 256KB for display
- Maximum stored body size is 512KB
- Binary responses are never stored
- Oldest requests are evicted when limits are reached

### 8. Console Logging

The interceptor and content script minimize `console.log` usage. When errors occur, they are caught and stored as diagnostic messages in the request record, not logged to the console with sensitive data.

## Warning

When the user enables "Show sensitive data":
- A yellow warning banner appears in the settings panel
- The warning explicitly states what will be visible
- This setting persists in `chrome.storage.local`

## CSP Considerations

The extension does not modify the page's Content Security Policy. If the page has a strict CSP that blocks inline scripts, the fallback `<script>` injection method will fail, but the primary `chrome.scripting.executeScript({ world: 'MAIN' })` method will still work.

## Data Lifetime

- Data persists in IndexedDB until:
  - User clicks "Clear" in the overlay
  - User clears browsing data
  - Extension is uninstalled (Chrome clears extension storage)
  - Eviction limits are reached (oldest first)