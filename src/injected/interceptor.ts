(function apiTraceInterceptor() {
  if ((window as any).__apiTraceInjected) return;
  (window as any).__apiTraceInjected = true;

  const SOURCE = 'api-trace-interceptor';
  const MAX_BODY = 512 * 1024;
  const READ_TIMEOUT = 10000;

  function genId(): string {
    return Date.now().toString(36) + Math.random().toString(36).substring(2, 10);
  }

  function post(type: string, data: unknown) {
    try {
      window.postMessage({ source: SOURCE, type, data }, '*');
    } catch { /* ignore */ }
  }

  function safeReadBody(body: BodyInit | null | undefined, contentType: string): Promise<string | null> {
    if (!body) return Promise.resolve(null);
    if (body instanceof ArrayBuffer || body instanceof SharedArrayBuffer) return Promise.resolve('[Binary data]');
    if (body instanceof Blob) {
      if (body.size > MAX_BODY) return Promise.resolve('[Binary data, size: ' + body.size + ' bytes]');
      if (body.type && (body.type.includes('image') || body.type.includes('audio') || body.type.includes('video') || body.type === 'application/octet-stream')) {
        return Promise.resolve('[Binary response]\nContent-Type: ' + body.type + '\nSize: ' + body.size + ' bytes');
      }
      return new Promise((resolve) => {
        const reader = new FileReader();
        const timer = setTimeout(() => { reader.abort(); resolve('[Body read timeout]'); }, READ_TIMEOUT);
        reader.onload = () => { clearTimeout(timer); resolve(typeof reader.result === 'string' ? reader.result : '[Binary data]'); };
        reader.onerror = () => { clearTimeout(timer); resolve('[Body read error]'); };
        reader.onabort = () => { clearTimeout(timer); resolve('[Body read timeout]'); };
        reader.readAsText(body);
      });
    }
    if (body instanceof URLSearchParams) return Promise.resolve(body.toString());
    if (body instanceof FormData) return Promise.resolve('[FormData]');
    if (typeof body === 'string') return Promise.resolve(body.length > MAX_BODY ? body.substring(0, MAX_BODY) + '\n[truncated]' : body);
    if (body instanceof ReadableStream) return Promise.resolve('[ReadableStream]');
    if (body instanceof Uint8Array || body instanceof Int8Array || body instanceof Uint16Array || body instanceof Int16Array || body instanceof Uint32Array || body instanceof Int32Array || body instanceof Float32Array || body instanceof Float64Array) {
      return Promise.resolve('[TypedArray, ' + body.byteLength + ' bytes]');
    }
    try {
      const str = String(body);
      return Promise.resolve(str.length > MAX_BODY ? str.substring(0, MAX_BODY) + '\n[truncated]' : str);
    } catch {
      return Promise.resolve('[Unsupported body type]');
    }
  }

  function isBinaryContentType(ct: string): boolean {
    const t = ct.toLowerCase();
    return t.includes('octet-stream') || t.includes('image/') || t.includes('audio/') || t.includes('video/') || t.includes('font/') || t.includes('pdf') || t.includes('zip') || t.includes('wasm') || t.includes('protobuf') || t.includes('grpc');
  }

  function headersToObject(headers: Headers): Record<string, string> {
    const obj: Record<string, string> = {};
    headers.forEach((v, k) => { obj[k] = v; });
    return obj;
  }

  function parseQuery(url: string): Record<string, string> {
    try {
      const u = new URL(url);
      const q: Record<string, string> = {};
      u.searchParams.forEach((v, k) => { q[k] = v; });
      return q;
    } catch { return {}; }
  }

  // ---- Fetch Interception ----
  const origFetch = window.fetch;
  window.fetch = async function(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let request: Request;
    try {
      request = new Request(input, init);
    } catch {
      return origFetch.apply(this, arguments as any);
    }

    const id = genId();
    const startTime = performance.now();
    const method = request.method.toUpperCase();
    const url = request.url;
    let reqBody: string | null = null;
    let reqBodyType = '';

    try {
      const ct = request.headers.get('content-type') || '';
      reqBodyType = ct;
      const clone = request.clone();
      reqBody = await safeReadBody(clone.body, ct);
      if (reqBody && reqBody.length > MAX_BODY) {
        reqBody = reqBody.substring(0, MAX_BODY) + '\n[truncated]';
      }
    } catch {
      reqBody = '[Could not read body]';
    }

    const reqHeaders = headersToObject(request.headers);

    post('REQUEST_START', {
      id, method, url, headers: reqHeaders, body: reqBody,
      bodyType: reqBodyType, requestType: 'fetch', timestamp: Date.now(),
      pageUrl: location.href,
    });

    try {
      const response = await origFetch.apply(this, arguments as any);
      const duration = performance.now() - startTime;
      const cloned = response.clone();
      const respHeaders = headersToObject(response.headers);
      const ct = response.headers.get('content-type') || '';
      const isBinary = isBinaryContentType(ct);

      let respBody: string | null = null;
      let bodySize = 0;

      if (isBinary) {
        const cl = response.headers.get('content-length');
        bodySize = cl ? parseInt(cl, 10) : 0;
        respBody = null;
      } else {
        try {
          const timer = new Promise<string | null>(res => setTimeout(() => res('[Body read timeout]'), READ_TIMEOUT));
          const readPromise = cloned.text().then(text => {
            bodySize = new Blob([text]).size;
            if (text.length > MAX_BODY) {
              return text.substring(0, MAX_BODY) + '\n[truncated, original size: ' + bodySize + ' bytes]';
            }
            return text;
          });
          respBody = await Promise.race([readPromise, timer]);
        } catch {
          respBody = '[Could not read response body]';
          bodySize = 0;
        }
      }

      post('REQUEST_END', {
        id, status: response.status, statusText: response.statusText,
        headers: respHeaders, body: respBody, bodyType: ct,
        bodySize, duration, isBinary,
      });

      return response;
    } catch (err) {
      const duration = performance.now() - startTime;
      post('REQUEST_ERROR', {
        id, error: (err as Error).message || 'Network error', duration,
      });
      throw err;
    }
  };

  // ---- XHR Interception ----
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  interface XhrData {
    id: string;
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
    bodyType: string;
    startTime: number;
    pageUrl: string;
  }

  const xhrMap = new WeakMap<XMLHttpRequest, XhrData>();

  XMLHttpRequest.prototype.open = function(method: string, url: string | URL, async?: boolean, username?: string | null, password?: string | null) {
    const fullUrl = typeof url === 'string' ? url : url.toString();
    const absoluteUrl = new URL(fullUrl, location.href).href;
    xhrMap.set(this, {
      id: genId(), method: method.toUpperCase(), url: absoluteUrl,
      headers: {}, body: null, bodyType: '', startTime: 0, pageUrl: location.href,
    });
    return origOpen.apply(this, arguments as any);
  };

  XMLHttpRequest.prototype.setRequestHeader = function(name: string, value: string) {
    const data = xhrMap.get(this);
    if (data) data.headers[name] = value;
    return origSetHeader.apply(this, arguments as any);
  };

  XMLHttpRequest.prototype.send = function(body?: Document | XMLHttpRequestBodyInit | null) {
    const data = xhrMap.get(this);
    if (data) {
      data.startTime = performance.now();
      const ct = data.headers['Content-Type'] || data.headers['content-type'] || '';
      data.bodyType = ct;

      if (body !== undefined && body !== null) {
        if (typeof body === 'string') {
          data.body = body.length > MAX_BODY ? body.substring(0, MAX_BODY) + '\n[truncated]' : body;
        } else if (body instanceof FormData) {
          data.body = '[FormData]';
        } else if (body instanceof URLSearchParams) {
          data.body = body.toString();
        } else if (body instanceof ArrayBuffer || body instanceof Blob) {
          data.body = '[Binary data' + (body instanceof Blob ? ', size: ' + body.size + ' bytes, type: ' + body.type : ', ' + body.byteLength + ' bytes') + ']';
        } else if (body instanceof Document) {
          data.body = '[Document]';
        } else {
          try { data.body = String(body); } catch { data.body = '[Unsupported body]'; }
        }
      }

      post('REQUEST_START', {
        id: data.id, method: data.method, url: data.url,
        headers: data.headers, body: data.body, bodyType: data.bodyType,
        requestType: 'xhr', timestamp: Date.now(), pageUrl: data.pageUrl,
      });

      const self = this;
      const onLoad = function() {
        const duration = performance.now() - data.startTime;
        const respHeaders: Record<string, string> = {};
        try {
          self.getAllResponseHeaders().split('\r\n').filter(Boolean).forEach(line => {
            const idx = line.indexOf(':');
            if (idx > 0) respHeaders[line.substring(0, idx).trim()] = line.substring(idx + 1).trim();
          });
        } catch { /* ignore */ }

        let respBody: string | null = null;
        let bodySize = 0;
        const ct = respHeaders['content-type'] || '';
        const isBinary = isBinaryContentType(ct);

        if (self.responseType === '' || self.responseType === 'text') {
          try {
            respBody = self.responseText;
            bodySize = new Blob([respBody]).size;
            if (respBody && respBody.length > MAX_BODY) {
              respBody = respBody.substring(0, MAX_BODY) + '\n[truncated]';
            }
          } catch { respBody = '[Could not read response]'; }
        } else if (self.responseType === 'json') {
          try {
            respBody = JSON.stringify(self.response);
            bodySize = new Blob([respBody]).size;
            if (respBody.length > MAX_BODY) respBody = respBody.substring(0, MAX_BODY) + '\n[truncated]';
          } catch { respBody = '[Could not serialize JSON response]'; }
        } else if (self.responseType === 'document') {
          try {
            respBody = self.responseXML
              ? new XMLSerializer().serializeToString(self.responseXML)
              : '[Empty document]';
            bodySize = new Blob([respBody]).size;
          } catch { respBody = '[Could not read document response]'; }
        } else if (self.responseType === 'blob' || self.responseType === 'arraybuffer') {
          isBinary;
          const cl = respHeaders['content-length'];
          bodySize = cl ? parseInt(cl, 10) : 0;
          respBody = null;
        } else {
          respBody = '[ResponseType: ' + self.responseType + ']';
        }

        post('REQUEST_END', {
          id: data.id, status: self.status, statusText: self.statusText,
          headers: respHeaders, body: respBody, bodyType: ct,
          bodySize, duration, isBinary,
        });
      };

      const onError = function() {
        const duration = performance.now() - data.startTime;
        post('REQUEST_ERROR', {
          id: data.id, error: 'XHR network error', duration,
        });
      };

      self.addEventListener('load', onLoad, { once: true });
      self.addEventListener('error', onError, { once: true });
      self.addEventListener('abort', () => {
        const duration = performance.now() - data.startTime;
        post('REQUEST_ERROR', { id: data.id, error: 'Request aborted', duration });
      }, { once: true });
    }

    return origSend.apply(this, arguments as any);
  };

  post('INTERCEPTOR_READY', {});
})();