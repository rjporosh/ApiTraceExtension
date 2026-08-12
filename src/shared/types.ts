export interface CapturedRequest {
  id: string;
  tabId: number;
  sessionId: string;
  timestamp: number;
  pageUrl: string;
  url: string;
  method: string;
  protocol: string;
  requestType: 'fetch' | 'xhr' | 'metadata';
  queryParameters: Record<string, string>;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  requestBodyType: string;
  responseStatus: number | null;
  responseStatusText: string | null;
  responseHeaders: Record<string, string>;
  responseBody: string | null;
  responseBodyType: string;
  duration: number | null;
  requestSize: number | null;
  responseSize: number | null;
  initiator: string | null;
  error: string | null;
  redirectUrl: string | null;
  isBinary: boolean;
  isReplay: boolean;
  navigationId: string | null;
  bodyTruncated: boolean;
}

export interface NavigationEntry {
  id: string;
  tabId: number;
  timestamp: number;
  url: string;
  type: 'load' | 'pushState' | 'replaceState' | 'popstate';
}

export interface ExtensionSettings {
  showSensitiveData: boolean;
  darkMode: boolean;
  maxRequests: number;
  maxBodySize: number;
  captureNonApi: boolean;
}

export interface RequestStartData {
  id: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  bodyType: string;
  requestType: 'fetch' | 'xhr';
  timestamp: number;
  pageUrl: string;
}

export interface RequestEndData {
  id: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string | null;
  bodyType: string;
  bodySize: number;
  duration: number;
  isBinary: boolean;
}

export interface RequestErrorData {
  id: string;
  error: string;
  duration: number;
}

export interface WebRequestMeta {
  requestId: string;
  url: string;
  method: string;
  resourceType: string;
  statusCode: number;
  statusLine: string;
  responseHeaders: Array<{ name: string; value: string }>;
  fromCache: boolean;
  timestamp: number;
  tabId: number;
}

export type FilterState = {
  search: string;
  methods: Set<string>;
  statuses: Set<string>;
  types: Set<string>;
  failedOnly: boolean;
  slowOnly: boolean;
  slowThreshold: number;
};