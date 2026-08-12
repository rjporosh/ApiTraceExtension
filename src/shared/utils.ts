import { CapturedRequest, FilterState } from './types';
import { TRUNCATE_SIZE } from './constants';

export function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 10);
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return val.toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
}

export function formatDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return Math.round(ms) + 'ms';
  return (ms / 1000).toFixed(2) + 's';
}

export function formatTime(timestamp: number): string {
  const d = new Date(timestamp);
  return d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) +
    '.' + String(d.getMilliseconds()).padStart(3, '0');
}

export function parseUrl(url: string): { origin: string; pathname: string; search: string; query: Record<string, string>; protocol: string } {
  try {
    const u = new URL(url);
    const query: Record<string, string> = {};
    u.searchParams.forEach((v, k) => { query[k] = v; });
    return {
      origin: u.origin,
      pathname: u.pathname,
      search: u.search,
      query,
      protocol: u.protocol.replace(':', ''),
    };
  } catch {
    return { origin: '', pathname: url, search: '', query: {}, protocol: '' };
  }
}

export function truncateBody(body: string): { body: string; truncated: boolean } {
  if (body.length <= TRUNCATE_SIZE) return { body, truncated: false };
  return {
    body: body.substring(0, TRUNCATE_SIZE) + '\n\n/* ... truncated, original size: ' + formatBytes(body.length) + ' ... */',
    truncated: true,
  };
}

export function getContentType(headers: Record<string, string>): string {
  const ct = headers['content-type'] || headers['Content-Type'] || '';
  return ct.split(';')[0].trim().toLowerCase();
}

export function isBinaryContentType(ct: string): boolean {
  const binaryTypes = [
    'application/octet-stream', 'application/pdf', 'application/zip',
    'application/x-gzip', 'application/x-tar', 'image/', 'audio/',
    'video/', 'application/x-binary', 'font/', 'application/font',
    'application/vnd.', 'application/x-protobuf', 'application/grpc',
    'application/wasm',
  ];
  return binaryTypes.some(t => ct.includes(t));
}

export function isApiRequest(url: string, captureNonApi: boolean): boolean {
  if (captureNonApi) return true;
  const apiPatterns = ['/api/', '/graphql', '/rest/', '/v1/', '/v2/', '/v3/', '.json', '/oauth', '/auth/', '/token'];
  const pathname = parseUrl(url).pathname.toLowerCase();
  return apiPatterns.some(p => pathname.includes(p));
}

export function matchesFilter(req: CapturedRequest, filter: FilterState): boolean {
  if (filter.search) {
    const s = filter.search.toLowerCase();
    const match = req.url.toLowerCase().includes(s) ||
      req.method.toLowerCase().includes(s) ||
      String(req.responseStatus || '').includes(s);
    if (!match) return false;
  }
  if (filter.methods.size > 0 && !filter.methods.has(req.method)) return false;
  if (filter.failedOnly && !req.error && req.responseStatus && req.responseStatus < 400) return false;
  if (filter.slowOnly && req.duration !== null && req.duration < filter.slowThreshold) return false;
  if (filter.statuses.size > 0) {
    const cat = getStatusCategory(req.responseStatus, req.error);
    if (!filter.statuses.has(cat)) return false;
  }
  return true;
}

function getStatusCategory(status: number | null, error: string | null): string {
  if (error) return 'error';
  if (!status) return 'pending';
  if (status >= 200 && status < 300) return '2xx';
  if (status >= 300 && status < 400) return '3xx';
  if (status >= 400 && status < 500) return '4xx';
  if (status >= 500) return '5xx';
  return 'other';
}

export function generateCurl(req: CapturedRequest, showSensitive: boolean): string {
  const lines: string[] = [`curl '${req.url}'`];
  lines.push(`  -X ${req.method}`);

  for (const [name, value] of Object.entries(req.requestHeaders)) {
    if (!showSensitive && isSensitiveHeader(name)) {
      lines.push(`  -H '${name}: [REDACTED]'`);
    } else {
      lines.push(`  -H '${name}: ${value.replace(/'/g, "\\'")}'`);
    }
  }

  if (req.requestBody) {
    const body = showSensitive ? req.requestBody : redactBodyForCurl(req.requestBody, req.requestBodyType);
    lines.push(`  --data-raw '${body.replace(/'/g, "\\'")}'`);
  }

  return lines.join(' \\\n');
}

function isSensitiveHeader(name: string): boolean {
  const sensitive = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key', 'api-key'];
  return sensitive.some(h => name.toLowerCase() === h);
}

function redactBodyForCurl(body: string, contentType: string): string {
  if (!contentType.includes('json')) return body;
  try {
    const parsed = JSON.parse(body);
    const redacted = redactCurlObj(parsed);
    return JSON.stringify(redacted);
  } catch {
    return body;
  }
}

function redactCurlObj(obj: unknown, depth = 0): unknown {
  if (depth > 15 || obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(v => redactCurlObj(v, depth + 1));
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const sensitiveKeys = ['password', 'token', 'secret', 'api_key', 'authorization'];
    if (sensitiveKeys.some(s => k.toLowerCase().includes(s))) {
      result[k] = '[REDACTED]';
    } else {
      result[k] = redactCurlObj(v, depth + 1);
    }
  }
  return result;
}

export function tryParseJson(text: string): { parsed: unknown; error: string | null } {
  try {
    return { parsed: JSON.parse(text), error: null };
  } catch (e) {
    return { parsed: null, error: (e as Error).message };
  }
}