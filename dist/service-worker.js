/* API Trace - service-worker bundle */
(function(){
"use strict";
var __modules = {};
var __cache = {};
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  var m = { exports: {} };
  __cache[id] = m;
  __modules[id](m, m.exports, __require);
  return m.exports;
}
__modules["shared/constants"] = function(module, exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NAVIGATIONS_STORE = exports.REQUESTS_STORE = exports.DB_VERSION = exports.DB_NAME = exports.STATUS_COLORS = exports.METHOD_COLORS = exports.BODY_READ_TIMEOUT = exports.TRUNCATE_SIZE = exports.MAX_BODY_STORE = exports.DEFAULT_SETTINGS = exports.SENSITIVE_BODY_FIELDS = exports.SENSITIVE_HEADERS = void 0;
exports.SENSITIVE_HEADERS = [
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
exports.SENSITIVE_BODY_FIELDS = [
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
exports.DEFAULT_SETTINGS = {
    showSensitiveData: false,
    darkMode: true,
    maxRequests: 500,
    maxBodySize: 512 * 1024,
    captureNonApi: false,
};
exports.MAX_BODY_STORE = 512 * 1024;
exports.TRUNCATE_SIZE = 256 * 1024;
exports.BODY_READ_TIMEOUT = 10000;
exports.METHOD_COLORS = {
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
exports.STATUS_COLORS = {
    '2': '#49cc90',
    '3': '#fca130',
    '4': '#f93e3e',
    '5': '#f93e3e',
    'err': '#999',
};
exports.DB_NAME = 'api-trace-db';
exports.DB_VERSION = 1;
exports.REQUESTS_STORE = 'requests';
exports.NAVIGATIONS_STORE = 'navigations';

};
__modules["background/service-worker"] = function(module, exports, require) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const constants_1 = require("shared/constants");
const tabRecordingState = new Map();
let settings = { ...constants_1.DEFAULT_SETTINGS };
function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open('api-trace-db', 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('requests')) {
                const store = db.createObjectStore('requests', { keyPath: 'id' });
                store.createIndex('tabId', 'tabId', { unique: false });
                store.createIndex('tabTimestamp', ['tabId', 'timestamp'], { unique: false });
            }
            if (!db.objectStoreNames.contains('navigations')) {
                const store = db.createObjectStore('navigations', { keyPath: 'id' });
                store.createIndex('tabId', 'tabId', { unique: false });
                store.createIndex('tabTimestamp', ['tabId', 'timestamp'], { unique: false });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
async function dbPut(storeName, data) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(data);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
async function dbGetByTab(storeName, tabId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const idx = tx.objectStore(storeName).index('tabTimestamp');
        const req = idx.getAll(IDBKeyRange.only(tabId));
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
}
async function dbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
async function dbClearTab(tabId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['requests', 'navigations'], 'readwrite');
        const reqStore = tx.objectStore('requests');
        const navStore = tx.objectStore('navigations');
        let rc = reqStore.index('tabId').openCursor(IDBKeyRange.only(tabId));
        rc.onsuccess = () => { const c = rc.result; if (c) {
            c.delete();
            c.continue();
        } };
        let nc = navStore.index('tabId').openCursor(IDBKeyRange.only(tabId));
        nc.onsuccess = () => { const c = nc.result; if (c) {
            c.delete();
            c.continue();
        } };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
async function evictIfNeeded(tabId) {
    const requests = await dbGetByTab('requests', tabId);
    const max = settings.maxRequests;
    if (requests.length <= max)
        return;
    const toDelete = requests.slice(0, requests.length - max);
    for (const r of toDelete) {
        await dbDelete('requests', r.id);
    }
}
async function notifyContentScript(tabId) {
    try {
        const requests = await dbGetByTab('requests', tabId);
        const navigations = await dbGetByTab('navigations', tabId);
        await chrome.tabs.sendMessage(tabId, {
            type: 'REQUESTS_UPDATED',
            requests,
            navigations,
        });
    }
    catch { /* content script not ready */ }
}
async function loadSettings() {
    try {
        const result = await chrome.storage.local.get('settings');
        if (result.settings) {
            settings = { ...constants_1.DEFAULT_SETTINGS, ...result.settings };
        }
    }
    catch { /* defaults */ }
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const handler = async () => {
        try {
            switch (message.type) {
                case 'GET_TAB_ID': {
                    const tid = sender.tab?.id ?? -1;
                    if (!tabRecordingState.has(tid))
                        tabRecordingState.set(tid, true);
                    sendResponse({ tabId: tid });
                    break;
                }
                case 'INJECT_INTERCEPTOR': {
                    const tid = message.tabId;
                    if (!tid) {
                        sendResponse({ success: false });
                        break;
                    }
                    try {
                        await chrome.scripting.executeScript({
                            target: { tabId: tid },
                            files: ['injected-interceptor.js'],
                            world: 'MAIN',
                        });
                        sendResponse({ success: true });
                    }
                    catch (e) {
                        // If world: 'MAIN' fails, fallback: inject via script element
                        try {
                            await chrome.scripting.executeScript({
                                target: { tabId: tid },
                                func: () => {
                                    const s = document.createElement('script');
                                    s.src = chrome.runtime.getURL('injected-interceptor.js');
                                    s.onload = () => s.remove();
                                    (document.head || document.documentElement).appendChild(s);
                                },
                            });
                            sendResponse({ success: true, fallback: true });
                        }
                        catch (e2) {
                            sendResponse({ success: false, error: e2.message });
                        }
                    }
                    break;
                }
                case 'STORE_REQUEST': {
                    const req = message.request;
                    await dbPut('requests', req);
                    await evictIfNeeded(req.tabId);
                    await notifyContentScript(req.tabId);
                    sendResponse({ success: true });
                    break;
                }
                case 'UPDATE_REQUEST': {
                    const { tabId: tId, id, updates } = message;
                    const requests = await dbGetByTab('requests', tId);
                    const req = requests.find((r) => r.id === id);
                    if (req) {
                        Object.assign(req, updates);
                        await dbPut('requests', req);
                        await notifyContentScript(tId);
                    }
                    sendResponse({ success: true });
                    break;
                }
                case 'STORE_NAVIGATIONS': {
                    const navs = message.navigations;
                    const tId = message.tabId;
                    for (const nav of navs)
                        await dbPut('navigations', nav);
                    await notifyContentScript(tId);
                    sendResponse({ success: true });
                    break;
                }
                case 'LOAD_TAB_DATA': {
                    const tId = message.tabId;
                    const requests = await dbGetByTab('requests', tId);
                    const navigations = await dbGetByTab('navigations', tId);
                    const isRec = tabRecordingState.get(tId) ?? true;
                    sendResponse({ requests, navigations, settings, isRecording: isRec });
                    break;
                }
                case 'CLEAR_TAB': {
                    await dbClearTab(message.tabId);
                    await notifyContentScript(message.tabId);
                    sendResponse({ success: true });
                    break;
                }
                case 'DELETE_REQUEST': {
                    await dbDelete('requests', message.id);
                    await notifyContentScript(message.tabId);
                    sendResponse({ success: true });
                    break;
                }
                case 'SET_RECORDING': {
                    tabRecordingState.set(message.tabId, message.isRecording);
                    try {
                        await chrome.tabs.sendMessage(message.tabId, { type: 'RECORDING_UPDATED', isRecording: message.isRecording });
                    }
                    catch { /* */ }
                    sendResponse({ success: true });
                    break;
                }
                case 'UPDATE_SETTINGS': {
                    settings = { ...settings, ...message.settings };
                    await chrome.storage.local.set({ settings });
                    const tabs = await chrome.tabs.query({});
                    for (const tab of tabs) {
                        if (tab.id) {
                            try {
                                await chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings });
                            }
                            catch { /* */ }
                        }
                    }
                    sendResponse({ success: true });
                    break;
                }
                case 'EXPORT_TAB': {
                    const tId = message.tabId;
                    const requests = await dbGetByTab('requests', tId);
                    const navigations = await dbGetByTab('navigations', tId);
                    const exportData = { exportedAt: new Date().toISOString(), tabId: tId, settings, navigations, requests };
                    try {
                        await chrome.tabs.sendMessage(tId, { type: 'EXPORT_DATA', data: JSON.stringify(exportData, null, 2) });
                    }
                    catch { /* */ }
                    sendResponse({ success: true });
                    break;
                }
                default:
                    sendResponse({ error: 'Unknown message type' });
            }
        }
        catch (e) {
            console.error('API Trace SW error:', e);
            sendResponse({ error: e.message });
        }
    };
    handler();
    return true;
});
chrome.tabs.onRemoved.addListener((tabId) => {
    tabRecordingState.delete(tabId);
});
chrome.action.onClicked.addListener(async (tab) => {
    if (!tab.id)
        return;
    try {
        await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY' });
    }
    catch { /* */ }
});
loadSettings().catch(() => { });

};
__require("background/service-worker");
})();
