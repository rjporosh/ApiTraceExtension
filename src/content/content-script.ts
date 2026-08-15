import { CapturedRequest, NavigationEntry, ExtensionSettings, RequestStartData, RequestEndData, RequestErrorData } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/constants';
import { generateId, parseUrl, truncateBody, getContentType, isBinaryContentType } from '../shared/utils';
import { ApiTraceOverlay } from './overlay';

const INTERCEPTOR_SOURCE = 'api-trace-interceptor';
let overlay: ApiTraceOverlay | null = null;
let tabId = -1;
let sessionId = generateId();
let isRecording = true;
let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let pendingStarts = new Map<string, RequestStartData>();
let pendingNavigations: NavigationEntry[] = [];
let lastNavigationUrl = '';
let initRetryCount = 0;
const MAX_INIT_RETRIES = 5;
const RETRY_DELAY = 300;

// The interceptor can start posting REQUEST_START/END for the page's very
// first fetch/XHR calls before the async GET_TAB_ID round-trip below
// resolves. Any CapturedRequest built in that window would otherwise be
// tagged with the placeholder tabId (-1) and become invisible to the
// overlay/background, which key everything by the real tab id. Queue
// them here and flush with the correct tabId once it's known, instead of
// sending (and losing) them immediately.
let tabIdReady = false;
const outbox: CapturedRequest[] = [];

function sendStoreRequest(request: CapturedRequest) {
  if (!tabIdReady) {
    outbox.push(request);
    return;
  }
  request.tabId = tabId;
  chrome.runtime.sendMessage({ type: 'STORE_REQUEST', request }).catch(() => {});
}

function flushOutbox() {
  tabIdReady = true;
  while (outbox.length > 0) {
    const request = outbox.shift()!;
    request.tabId = tabId;
    chrome.runtime.sendMessage({ type: 'STORE_REQUEST', request }).catch(() => {});
  }
}

// Attached synchronously, at document_start, before anything async runs.
// The MAIN-world interceptor (declared directly in manifest.json, run_at:
// document_start) can start posting REQUEST_START messages as soon as the
// page's first script calls fetch/XHR. window.postMessage is fire-and-forget
// with no queueing for late listeners, so if this listener were attached
// only after an async round-trip (e.g. awaiting GET_TAB_ID first), any
// requests fired by the page before that round-trip resolved would be
// silently lost. Attaching here, before init() does anything async,
// guarantees no capture window is missed.
window.addEventListener('message', handleMessage);

async function init() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_TAB_ID' });
    if (response && response.tabId !== undefined) {
      tabId = response.tabId;
    }
  } catch {
    return;
  }
  flushOutbox();

  await loadSettings();
  // Declarative MAIN-world injection (manifest.json content_scripts) is the
  // primary, race-free path and already ran before this point. This is a
  // best-effort fallback only, for browsers/contexts where the declarative
  // "world": "MAIN" content script doesn't apply; the interceptor guards
  // itself against double-patching via window.__apiTraceInjected.
  requestInterceptorInjection();
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  detectNavigation();

  overlay = new ApiTraceOverlay(tabId, {
    onToggleRecording: () => {
      isRecording = !isRecording;
      overlay?.setRecording(isRecording);
      chrome.runtime.sendMessage({ type: 'SET_RECORDING', tabId, isRecording }).catch(() => {});
    },
    onClear: () => {
      chrome.runtime.sendMessage({ type: 'CLEAR_TAB', tabId }).catch(() => {});
    },
    onDeleteRequest: (id: string) => {
      chrome.runtime.sendMessage({ type: 'DELETE_REQUEST', tabId, id }).catch(() => {});
    },
    onReplay: (req: CapturedRequest) => {
      replayRequest(req);
    },
    onExport: () => {
      chrome.runtime.sendMessage({ type: 'EXPORT_TAB', tabId }).catch(() => {});
    },
    onSettingsChange: (s: Partial<ExtensionSettings>) => {
      settings = { ...settings, ...s };
      chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', settings }).catch(() => {});
      overlay?.updateSettings(settings);
    },
  });

  loadExistingData();
}

async function loadSettings() {
  try {
    const result = await chrome.storage.local.get('settings');
    if (result.settings) {
      settings = { ...DEFAULT_SETTINGS, ...result.settings };
    }
  } catch { /* use defaults */ }
}

async function loadExistingData() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'LOAD_TAB_DATA', tabId });
    if (response) {
      if (response.requests) overlay?.updateRequests(response.requests);
      if (response.navigations) overlay?.updateNavigations(response.navigations);
      if (response.settings) {
        settings = response.settings;
        overlay?.updateSettings(settings);
      }
      if (response.isRecording !== undefined) {
        isRecording = response.isRecording;
        overlay?.setRecording(isRecording);
      }
    }
  } catch { /* ignore */ }
}

function requestInterceptorInjection() {
  chrome.runtime.sendMessage({ type: 'INJECT_INTERCEPTOR', tabId }).catch(() => {
    if (initRetryCount < MAX_INIT_RETRIES) {
      initRetryCount++;
      setTimeout(requestInterceptorInjection, RETRY_DELAY);
    }
  });
}

function handleMessage(event: MessageEvent) {
  if (event.source !== window) return;
  if (event.data?.source !== INTERCEPTOR_SOURCE) return;

  switch (event.data.type) {
    case 'INTERCEPTOR_READY':
      break;
    case 'REQUEST_START':
      handleRequestStart(event.data.data as RequestStartData);
      break;
    case 'REQUEST_END':
      handleRequestEnd(event.data.data as RequestEndData);
      break;
    case 'REQUEST_ERROR':
      handleRequestError(event.data.data as RequestErrorData);
      break;
  }
}

function handleRuntimeMessage(message: any, _sender: chrome.runtime.MessageSender, _sendResponse: (response?: any) => void) {
  switch (message.type) {
    case 'REQUESTS_UPDATED':
      if (message.requests) overlay?.updateRequests(message.requests);
      if (message.navigations) overlay?.updateNavigations(message.navigations);
      break;
    case 'SETTINGS_UPDATED':
      settings = message.settings;
      overlay?.updateSettings(settings);
      break;
    case 'RECORDING_UPDATED':
      isRecording = message.isRecording;
      overlay?.setRecording(isRecording);
      break;
    case 'EXPORT_DATA':
      overlay?.showExportData(message.data);
      break;
    case 'SHOW_ERROR':
      overlay?.showError(message.message);
      break;
    case 'TOGGLE_OVERLAY':
      if (overlay) {
        if (!overlay.isOpenState) {
          overlay.openPanel();
        } else {
          overlay.closePanel();
        }
      }
      break;
  }
  return false;
}

function handleRequestStart(data: RequestStartData) {
  if (!isRecording) return;
  pendingStarts.set(data.id, data);
}

function handleRequestEnd(data: RequestEndData) {
  const start = pendingStarts.get(data.id);
  if (!start) return;
  pendingStarts.delete(data.id);

  const { query, protocol } = parseUrl(start.url);
  const isBinary = data.isBinary || isBinaryContentType(data.bodyType);
  let responseBody: string | null = data.body;
  let bodyTruncated = false;

  if (responseBody && !isBinary) {
    const truncated = truncateBody(responseBody);
    responseBody = truncated.body;
    bodyTruncated = truncated.truncated;
  }

  const request: CapturedRequest = {
    id: start.id,
    tabId,
    sessionId,
    timestamp: start.timestamp,
    pageUrl: start.pageUrl,
    url: start.url,
    method: start.method,
    protocol,
    requestType: start.requestType,
    queryParameters: query,
    requestHeaders: start.headers,
    requestBody: start.body,
    requestBodyType: start.bodyType,
    responseStatus: data.status,
    responseStatusText: null,
    responseHeaders: data.headers,
    responseBody,
    responseBodyType: data.bodyType,
    duration: data.duration,
    requestSize: start.body ? new Blob([start.body]).size : null,
    responseSize: data.bodySize || null,
    initiator: null,
    error: null,
    redirectUrl: null,
    isBinary,
    isReplay: false,
    navigationId: null,
    bodyTruncated,
  };

  sendStoreRequest(request);
}

function handleRequestError(data: RequestErrorData) {
  const start = pendingStarts.get(data.id);
  if (!start) return;
  pendingStarts.delete(data.id);

  const { query, protocol } = parseUrl(start.url);

  const request: CapturedRequest = {
    id: start.id,
    tabId,
    sessionId,
    timestamp: start.timestamp,
    pageUrl: start.pageUrl,
    url: start.url,
    method: start.method,
    protocol,
    requestType: start.requestType,
    queryParameters: query,
    requestHeaders: start.headers,
    requestBody: start.body,
    requestBodyType: start.bodyType,
    responseStatus: null,
    responseStatusText: null,
    responseHeaders: {},
    responseBody: null,
    responseBodyType: '',
    duration: data.duration,
    requestSize: start.body ? new Blob([start.body]).size : null,
    responseSize: null,
    initiator: null,
    error: data.error,
    redirectUrl: null,
    isBinary: false,
    isReplay: false,
    navigationId: null,
    bodyTruncated: false,
  };

  sendStoreRequest(request);
}

function detectNavigation() {
  lastNavigationUrl = location.href;
  const initialNav: NavigationEntry = {
    id: generateId(),
    tabId,
    timestamp: Date.now(),
    url: location.href,
    type: 'load',
  };
  pendingNavigations.push(initialNav);
  setTimeout(() => flushNavigations(), 500);

  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;

  history.pushState = function(data: any, unused: string, url?: string | URL | null) {
    const result = origPushState.call(this, data, unused, url);
    onSpaNavigation('pushState');
    return result;
  };

  history.replaceState = function(data: any, unused: string, url?: string | URL | null) {
    const result = origReplaceState.call(this, data, unused, url);
    onSpaNavigation('replaceState');
    return result;
  };

  window.addEventListener('popstate', () => {
    onSpaNavigation('popstate');
  });
}

function onSpaNavigation(type: 'pushState' | 'replaceState' | 'popstate') {
  if (location.href === lastNavigationUrl) return;
  lastNavigationUrl = location.href;
  const nav: NavigationEntry = {
    id: generateId(),
    tabId,
    timestamp: Date.now(),
    url: location.href,
    type,
  };
  pendingNavigations.push(nav);
  flushNavigations();
}

function flushNavigations() {
  if (pendingNavigations.length === 0) return;
  const navs = [...pendingNavigations];
  pendingNavigations = [];
  chrome.runtime.sendMessage({ type: 'STORE_NAVIGATIONS', navigations: navs, tabId }).catch(() => {});
}

async function replayRequest(req: CapturedRequest) {
  const replayId = generateId();
  const startTime = performance.now();

  const replayReq: CapturedRequest = {
    ...req,
    id: replayId,
    timestamp: Date.now(),
    isReplay: true,
    responseStatus: null,
    responseStatusText: null,
    responseHeaders: {},
    responseBody: null,
    duration: null,
    error: null,
    bodyTruncated: false,
  };

  chrome.runtime.sendMessage({ type: 'STORE_REQUEST', request: replayReq }).catch(() => {});

  try {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.requestHeaders)) {
      if (k.toLowerCase() !== 'cookie') {
        headers.set(k, v);
      }
    }

    const fetchOpts: RequestInit = {
      method: req.method,
      headers,
      credentials: 'include',
    };

    if (req.requestBody && !['GET', 'HEAD'].includes(req.method)) {
      fetchOpts.body = req.requestBody;
    }

    const response = await fetch(req.url, fetchOpts);
    const duration = performance.now() - startTime;
    const respHeaders: Record<string, string> = {};
    response.headers.forEach((v, k) => { respHeaders[k] = v; });

    const ct = getContentType(respHeaders);
    const isBin = isBinaryContentType(ct);
    let respBody: string | null = null;
    let bodySize = 0;

    if (!isBin) {
      try {
        respBody = await response.text();
        bodySize = new Blob([respBody]).size;
        const truncated = truncateBody(respBody);
        respBody = truncated.body;
      } catch {
        respBody = '[Could not read response]';
      }
    }

    chrome.runtime.sendMessage({
      type: 'UPDATE_REQUEST', tabId, id: replayId,
      updates: {
        responseStatus: response.status,
        responseStatusText: response.statusText,
        responseHeaders: respHeaders,
        responseBody: respBody,
        responseBodyType: ct,
        duration,
        responseSize: bodySize,
        isBinary: isBin,
        bodyTruncated: respBody !== null && respBody.includes('truncated'),
      },
    }).catch(() => {});

  } catch (err) {
    const duration = performance.now() - startTime;
    chrome.runtime.sendMessage({
      type: 'UPDATE_REQUEST', tabId, id: replayId,
      updates: { error: (err as Error).message || 'Replay failed', duration },
    }).catch(() => {});
  }
}

window.addEventListener('unload', () => {
  flushNavigations();
  overlay?.destroy();
});

init().catch(() => {});