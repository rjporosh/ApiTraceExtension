import { ExtensionSettings } from "./types";

export const SENSITIVE_HEADERS = [
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-access-token',
  'x-refresh-token',
  'access_token',
  'refresh_token',
  'x-csrf-token',
  'xsrf-token',
];

export const SENSITIVE_BODY_FIELDS = [
  'password',
  'passwd',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'api_key',
  'apikey',
  'authorization',
  'credit_card',
  'card_number',
  'cvv',
  'ssn',
];

export const DEFAULT_SETTINGS: ExtensionSettings = {
  showSensitiveData: false,
  darkMode: true,
  maxRequests: 500,
  maxBodySize: 512 * 1024,
  captureNonApi: false,
};

export const MAX_BODY_STORE = 512 * 1024;
export const TRUNCATE_SIZE = 256 * 1024;
export const BODY_READ_TIMEOUT = 10000;

export const METHOD_COLORS: Record<string, string> = {
  GET: '#61affe',
  POST: '#49cc90',
  PUT: '#fca130',
  PATCH: '#50e3c2',
  DELETE: '#f93e3e',
  HEAD: '#9012fe',
  OPTIONS: '#0d5aa7',
  CONNECT: '#000000',
  TRACE: '#000000',
};

export const STATUS_COLORS: Record<string, string> = {
  '2': '#49cc90',
  '3': '#fca130',
  '4': '#f93e3e',
  '5': '#f93e3e',
  'err': '#999',
};

export const DB_NAME = 'api-trace-db';
export const DB_VERSION = 1;
export const REQUESTS_STORE = 'requests';
export const NAVIGATIONS_STORE = 'navigations';