import { SENSITIVE_HEADERS, SENSITIVE_BODY_FIELDS } from './constants';

export function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADERS.some(h => name.toLowerCase() === h.toLowerCase());
}

export function redactValue(value: string): string {
  if (value.length <= 8) return '••••••••';
  return value.substring(0, 4) + '••••' + value.substring(value.length - 4);
}

export function redactHeaders(headers: Record<string, string>, showSensitive: boolean): Record<string, string> {
  if (showSensitive) return headers;
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    result[key] = isSensitiveHeader(key) ? '[REDACTED]' : value;
  }
  return result;
}

export function redactBody(body: string | null, contentType: string, showSensitive: boolean): string | null {
  if (!body || showSensitive) return body;
  if (!contentType.includes('json') && !contentType.includes('x-www-form-urlencoded')) return body;

  try {
    if (contentType.includes('json')) {
      const parsed = JSON.parse(body);
      return JSON.stringify(redactObject(parsed), null, 2);
    }
    if (contentType.includes('x-www-form-urlencoded')) {
      return body.split('&').map(pair => {
        const eq = pair.indexOf('=');
        if (eq === -1) return pair;
        const key = decodeURIComponent(pair.substring(0, eq));
        const val = decodeURIComponent(pair.substring(eq + 1));
        if (SENSITIVE_BODY_FIELDS.some(f => key.toLowerCase().includes(f))) {
          return key + '=[REDACTED]';
        }
        return pair;
      }).join('&');
    }
  } catch {
    // Return as-is if parsing fails
  }
  return body;
}

function redactObject(obj: unknown, depth = 0): unknown {
  if (depth > 20) return '[MAX DEPTH]';
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') return obj;

  if (Array.isArray(obj)) {
    return obj.map(item => redactObject(item, depth + 1));
  }

  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (SENSITIVE_BODY_FIELDS.some(f => key.toLowerCase().includes(f))) {
        result[key] = '[REDACTED]';
      } else {
        result[key] = redactObject(value, depth + 1);
      }
    }
    return result;
  }
  return obj;
}