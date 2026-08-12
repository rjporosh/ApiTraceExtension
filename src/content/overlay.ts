import { CapturedRequest, NavigationEntry, ExtensionSettings, FilterState } from '../shared/types';
import { DEFAULT_SETTINGS, METHOD_COLORS, STATUS_COLORS } from '../shared/constants';
import { redactHeaders, redactBody } from '../shared/redaction';
import { formatBytes, formatDuration, formatTime, parseUrl, generateCurl, tryParseJson, matchesFilter } from '../shared/utils';

type DetailTab = 'overview' | 'headers' | 'request' | 'response' | 'query' | 'timing';

export class ApiTraceOverlay {
  private host: HTMLElement;
  private shadow: ShadowRoot;
  private panel: HTMLElement | null = null;
  private isOpen = false;
  private isRecording = true;
  private requests: CapturedRequest[] = [];
  private navigations: NavigationEntry[] = [];
  private selectedRequest: CapturedRequest | null = null;
  private activeTab: DetailTab = 'overview';
  private settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
  private filter: FilterState = {
    search: '', methods: new Set(), statuses: new Set(),
    types: new Set(), failedOnly: false, slowOnly: false, slowThreshold: 1000,
  };
  private prettyJson = true;
  private tabId: number;
  private onToggleRecording: () => void;
  private onClear: () => void;
  private onDeleteRequest: (id: string) => void;
  private onReplay: (req: CapturedRequest) => void;
  private onExport: () => void;
  private onSettingsChange: (settings: Partial<ExtensionSettings>) => void;
  private searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private dragState: { active: boolean; offsetX: number; offsetY: number } = { active: false, offsetX: 0, offsetY: 0 };
  private resizeState: { active: boolean; startX: number; startY: number; startW: number; startH: number } = { active: false, startX: 0, startY: 0, startW: 0, startH: 0 };

  constructor(tabId: number, callbacks: {
    onToggleRecording: () => void;
    onClear: () => void;
    onDeleteRequest: (id: string) => void;
    onReplay: (req: CapturedRequest) => void;
    onExport: () => void;
    onSettingsChange: (settings: Partial<ExtensionSettings>) => void;
  }) {
    this.tabId = tabId;
    this.onToggleRecording = callbacks.onToggleRecording;
    this.onClear = callbacks.onClear;
    this.onDeleteRequest = callbacks.onDeleteRequest;
    this.onReplay = callbacks.onReplay;
    this.onExport = callbacks.onExport;
    this.onSettingsChange = callbacks.onSettingsChange;

    this.host = document.createElement('div');
    this.host.id = 'api-trace-host';
    this.host.style.cssText = 'all:initial;position:fixed!important;z-index:2147483647!important;top:12px!important;right:12px!important;display:block!important;width:auto!important;height:auto!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important;border:none!important;padding:0!important;margin:0!important;box-shadow:none!important;background:none!important;font:initial!important;color:initial!important;text-align:initial!important;transform:none!important;transition:none!important;animation:none!important;overflow:visible!important;contain:layout!important;';

    this.shadow = this.host.attachShadow({ mode: 'closed' });
    this.shadow.innerHTML = this.buildStyles() + this.buildBadge();
    this.attachBadgeEvents();
    document.documentElement.appendChild(this.host);
  }

  get element(): HTMLElement { return this.host; }

  private get theme(): string { return this.settings.darkMode ? 'dark' : 'light'; }

  private cssVar(name: string, dark: string, light: string): string {
    return `--${name}: ${this.settings.darkMode ? dark : light};`;
  }

  private buildStyles(): string {
    return `<style>
:host{all:initial;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:12px;${this.cssVar('bg','#1a1a2e','#f0f2f5')}${this.cssVar('surface','#232340','#ffffff')}${this.cssVar('surface2','#2a2a4a','#e8eaed')}${this.cssVar('border','#3a3a5a','#d0d5dd')}${this.cssVar('text','#e0e0e0','#1f2937')}${this.cssVar('text-muted','#8888aa','#6b7280')}${this.cssVar('accent','#4fc3f7','#1d4ed8')}${this.cssVar('success','#66bb6a','#16a34a')}${this.cssVar('warning','#ffa726','#d97706')}${this.cssVar('error','#ef5350','#dc2626')}${this.cssVar('redirect','#42a5f5','#2563eb')}${this.cssVar('method-bg','#2a2a4a','#e5e7eb')}}
*{box-sizing:border-box;margin:0;padding:0}
.at-badge{display:flex;align-items:center;gap:6px;padding:6px 12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;cursor:pointer;user-select:none;font-size:12px;font-weight:600;color:var(--text);box-shadow:0 2px 8px rgba(0,0,0,.3);transition:background .15s}
.at-badge:hover{background:var(--surface2)}
.at-dot{width:8px;height:8px;border-radius:50%;background:var(--success);animation:at-pulse 2s infinite}
.at-dot.paused{background:var(--warning);animation:none}
.at-count{font-variant-numeric:tabular-nums}
.at-panel{position:fixed;top:12px;right:12px;width:640px;height:520px;display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 32px rgba(0,0,0,.4);overflow:hidden;font-size:12px;color:var(--text)}
.at-header{display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--surface);border-bottom:1px solid var(--border);flex-shrink:0;cursor:move;user-select:none}
.at-header-title{font-weight:700;font-size:13px;letter-spacing:.3px}
.at-header-dot{width:7px;height:7px;border-radius:50%;background:var(--success);flex-shrink:0}
.at-header-dot.paused{background:var(--warning)}
.at-header-count{color:var(--text-muted);font-size:11px;margin-left:auto;font-variant-numeric:tabular-nums}
.at-header-btn{background:none;border:none;color:var(--text-muted);cursor:pointer;padding:2px 6px;border-radius:4px;font-size:14px;line-height:1}
.at-header-btn:hover{color:var(--text);background:var(--surface2)}
.at-toolbar{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--border);flex-shrink:0;flex-wrap:wrap}
.at-search{flex:1;min-width:120px;padding:4px 8px;background:var(--surface);border:1px solid var(--border);border-radius:4px;color:var(--text);font-size:11px;outline:none}
.at-search:focus{border-color:var(--accent)}
.at-search::placeholder{color:var(--text-muted)}
.at-filter-btn{padding:3px 8px;background:var(--surface);border:1px solid var(--border);border-radius:4px;color:var(--text-muted);cursor:pointer;font-size:10px;white-space:nowrap}
.at-filter-btn:hover,.at-filter-btn.active{color:var(--text);border-color:var(--accent)}
.at-filter-btn.active{background:var(--accent);color:#fff}
.at-body{flex:1;overflow:hidden;display:flex;flex-direction:column;position:relative}
.at-list{flex:1;overflow-y:auto;overflow-x:hidden}
.at-list::-webkit-scrollbar{width:6px}
.at-list::-webkit-scrollbar-track{background:transparent}
.at-list::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
.at-nav-marker{padding:4px 10px;font-size:10px;color:var(--text-muted);background:var(--surface);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:6px;position:sticky;top:0;z-index:2}
.at-nav-marker .at-time{font-variant-numeric:tabular-nums;color:var(--accent)}
.at-req-row{display:flex;align-items:center;padding:3px 10px;cursor:pointer;border-bottom:1px solid var(--border);font-size:11px;gap:8px;min-height:28px}
.at-req-row:hover{background:var(--surface2)}
.at-req-row.selected{background:var(--accent);color:#fff}
.at-req-row.selected .at-method,.at-req-row.selected .at-status,.at-req-row.selected .at-duration,.at-req-row.selected .at-time-col{color:#fff!important}
.at-req-row.error-row{opacity:.7}
.at-method{font-weight:700;font-size:10px;width:42px;flex-shrink:0;text-transform:uppercase}
.at-url{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:'SF Mono',Monaco,Consolas,'Courier New',monospace;font-size:11px}
.at-status{width:36px;text-align:right;font-weight:600;font-size:11px;flex-shrink:0}
.at-duration{width:56px;text-align:right;font-size:10px;color:var(--text-muted);flex-shrink:0;font-variant-numeric:tabular-nums}
.at-time-col{width:72px;text-align:right;font-size:10px;color:var(--text-muted);flex-shrink:0;font-variant-numeric:tabular-nums}
.at-replay-badge{font-size:8px;padding:1px 3px;background:var(--warning);color:#000;border-radius:2px;font-weight:700;margin-left:4px}
.at-detail{flex:1;overflow:hidden;display:flex;flex-direction:column}
.at-detail-header{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border);flex-shrink:0}
.at-detail-back{background:none;border:none;color:var(--accent);cursor:pointer;font-size:12px;padding:2px 6px;border-radius:4px}
.at-detail-back:hover{background:var(--surface2)}
.at-detail-title{font-weight:700;font-size:12px;font-family:'SF Mono',Monaco,Consolas,'Courier New',monospace;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.at-detail-actions{display:flex;gap:4px}
.at-detail-actions button{background:var(--surface);border:1px solid var(--border);color:var(--text-muted);cursor:pointer;padding:2px 8px;border-radius:4px;font-size:10px;white-space:nowrap}
.at-detail-actions button:hover{color:var(--text);border-color:var(--accent)}
.at-tabs{display:flex;border-bottom:1px solid var(--border);flex-shrink:0;overflow-x:auto}
.at-tab{padding:6px 14px;cursor:pointer;color:var(--text-muted);font-size:11px;border-bottom:2px solid transparent;white-space:nowrap}
.at-tab:hover{color:var(--text)}
.at-tab.active{color:var(--accent);border-bottom-color:var(--accent)}
.at-tab-content{flex:1;overflow:auto;padding:10px 12px}
.at-tab-content::-webkit-scrollbar{width:6px}
.at-tab-content::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
.at-kv{display:flex;border-bottom:1px solid var(--border);font-size:11px;min-height:24px}
.at-kv-key{width:140px;flex-shrink:0;padding:3px 8px;color:var(--text-muted);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.at-kv-val{flex:1;padding:3px 8px;word-break:break-all;font-family:'SF Mono',Monaco,Consolas,'Courier New',monospace;font-size:11px}
.at-code{background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:10px;font-family:'SF Mono',Monaco,Consolas,'Courier New',monospace;font-size:11px;white-space:pre-wrap;word-break:break-all;overflow:auto;max-height:100%;line-height:1.5}
.at-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:var(--text-muted);gap:8px}
.at-empty-icon{font-size:32px;opacity:.4}
.at-empty-text{font-size:12px}
.at-binary-notice{padding:16px;text-align:center;color:var(--text-muted);background:var(--surface);border-radius:6px;border:1px solid var(--border)}
.at-toggle-row{display:flex;align-items:center;justify-content:space-between;padding:6px 0}
.at-toggle-label{font-size:11px;color:var(--text-muted)}
.at-toggle{width:32px;height:18px;border-radius:9px;background:var(--border);cursor:pointer;position:relative;transition:background .2s;border:none}
.at-toggle.on{background:var(--accent)}
.at-toggle::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s}
.at-toggle.on::after{left:16px}
.at-dropdown{position:absolute;top:100%;right:0;background:var(--surface);border:1px solid var(--border);border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.3);z-index:100;min-width:200px;padding:6px 0;display:none}
.at-dropdown.show{display:block}
.at-dropdown-item{padding:6px 12px;cursor:pointer;font-size:11px;color:var(--text);display:flex;align-items:center;gap:8px}
.at-dropdown-item:hover{background:var(--surface2)}
.at-dropdown-item.active{color:var(--accent)}
.at-dropdown-sep{height:1px;background:var(--border);margin:4px 0}
.at-resize{position:absolute;bottom:0;right:0;width:16px;height:16px;cursor:nwse-resize;opacity:.4}
.at-resize::after{content:'';position:absolute;bottom:3px;right:3px;width:8px;height:8px;border-right:2px solid var(--text-muted);border-bottom:2px solid var(--text-muted)}
.at-confirm-overlay{position:absolute;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:200;border-radius:10px}
.at-confirm-box{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:16px;max-width:320px;text-align:center}
.at-confirm-box p{margin-bottom:12px;font-size:12px;line-height:1.5}
.at-confirm-box .at-btn-row{display:flex;gap:8px;justify-content:center}
.at-confirm-box button{padding:6px 16px;border-radius:4px;border:1px solid var(--border);cursor:pointer;font-size:11px}
.at-confirm-box .at-btn-danger{background:var(--error);color:#fff;border-color:var(--error)}
.at-confirm-box .at-btn-cancel{background:var(--surface2);color:var(--text)}
.at-settings-panel{position:absolute;top:0;right:0;bottom:0;width:280px;background:var(--surface);border-left:1px solid var(--border);z-index:50;display:none;flex-direction:column;padding:12px}
.at-settings-panel.show{display:flex}
.at-settings-panel h3{font-size:12px;margin-bottom:10px;font-weight:700}
.at-warn-banner{padding:6px 10px;background:var(--warning);color:#000;font-size:10px;font-weight:600;border-radius:4px;margin-bottom:8px}
@keyframes at-pulse{0%,100%{opacity:1}50%{opacity:.4}}
</style>`;
  }

  private buildBadge(): string {
    return `<div class="at-badge"><span class="at-dot"></span><span class="at-count">API TRACE</span></div>`;
  }

  private attachBadgeEvents() {
    const badge = this.shadow.querySelector('.at-badge') as HTMLElement;
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.isOpen) this.openPanel();
      else this.closePanel();
    });
  }

  openPanel() {
    this.isOpen = true;
    const badge = this.shadow.querySelector('.at-badge') as HTMLElement;
    badge.style.display = 'none';
    this.shadow.innerHTML = this.buildStyles() + this.buildPanel();
    this.attachPanelEvents();
    this.renderRequestList();
  }

  closePanel() {
    this.isOpen = false;
    this.selectedRequest = null;
    this.shadow.innerHTML = this.buildStyles() + this.buildBadge();
    this.attachBadgeEvents();
  }

  private buildPanel(): string {
    const count = this.requests.length;
    const dotClass = this.isRecording ? '' : ' paused';
    return `<div class="at-panel">
      <div class="at-header">
        <span class="at-header-dot${dotClass}"></span>
        <span class="at-header-title">API TRACE</span>
        <span class="at-header-count">${count} request${count !== 1 ? 's' : ''}</span>
        <button class="at-header-btn" data-action="settings" title="Settings">⚙</button>
        <button class="at-header-btn" data-action="clear" title="Clear">✕</button>
      </div>
      <div class="at-toolbar">
        <input class="at-search" type="text" placeholder="Search... (Ctrl+K)" />
        <button class="at-filter-btn" data-filter="method">Method</button>
        <button class="at-filter-btn" data-filter="status">Status</button>
        <button class="at-filter-btn" data-filter="failed">Failed</button>
        <button class="at-filter-btn" data-filter="slow">Slow</button>
        <button class="at-header-btn" data-action="toggle-record" title="${this.isRecording ? 'Pause' : 'Resume'} recording">${this.isRecording ? '⏸' : '▶'}</button>
      </div>
      <div class="at-body">
        <div class="at-list" id="at-request-list"></div>
        <div class="at-detail" id="at-request-detail" style="display:none"></div>
        <div class="at-settings-panel" id="at-settings"></div>
      </div>
      <div class="at-resize"></div>
    </div>`;
  }

  private attachPanelEvents() {
    const panel = this.shadow.querySelector('.at-panel') as HTMLElement;
    this.panel = panel;

    // Header drag
    const header = panel.querySelector('.at-header') as HTMLElement;
    header.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      this.dragState = { active: true, offsetX: e.clientX - panel.offsetLeft, offsetY: e.clientY - panel.offsetTop };
    });

    // Resize
    const resizeHandle = panel.querySelector('.at-resize') as HTMLElement;
    resizeHandle.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      this.resizeState = { active: true, startX: e.clientX, startY: e.clientY, startW: panel.offsetWidth, startH: panel.offsetHeight };
    });

    document.addEventListener('mousemove', (e) => {
      if (this.dragState.active) {
        panel.style.left = (e.clientX - this.dragState.offsetX) + 'px';
        panel.style.top = (e.clientY - this.dragState.offsetY) + 'px';
        panel.style.right = 'auto';
      }
      if (this.resizeState.active) {
        const w = Math.max(400, this.resizeState.startW + (e.clientX - this.resizeState.startX));
        const h = Math.max(280, this.resizeState.startH + (e.clientY - this.resizeState.startY));
        panel.style.width = w + 'px';
        panel.style.height = h + 'px';
      }
    });

    document.addEventListener('mouseup', () => {
      this.dragState.active = false;
      this.resizeState.active = false;
    });

    // Buttons
    panel.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-action]');
      if (!btn) return;
      const action = (btn as HTMLElement).dataset.action;
      if (action === 'clear') this.onClear();
      if (action === 'toggle-record') this.onToggleRecording();
      if (action === 'settings') this.toggleSettings();
    });

    // Search
    const search = panel.querySelector('.at-search') as HTMLInputElement;
    search.addEventListener('input', () => {
      if (this.searchDebounceTimer) clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = setTimeout(() => {
        this.filter.search = search.value;
        this.renderRequestList();
      }, 150);
    });

    // Filter buttons
    panel.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-filter]');
      if (!btn) return;
      const filterType = (btn as HTMLElement).dataset.filter;
      this.handleFilterClick(filterType!, btn as HTMLElement);
    });

    // Keyboard shortcuts
    panel.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        search.focus();
      }
      if (e.key === 'Escape') {
        if (this.selectedRequest) this.showList();
        else this.closePanel();
      }
      if (e.key === 'Delete' && this.selectedRequest) {
        this.onDeleteRequest(this.selectedRequest.id);
        this.selectedRequest = null;
        this.showList();
      }
      if (e.key === ' ' && document.activeElement === panel) {
        e.preventDefault();
        this.onToggleRecording();
      }
    });
    panel.setAttribute('tabindex', '0');
    panel.focus();

    // Close dropdowns on outside click
    this.shadow.addEventListener('click', (e) => {
      const dropdowns = this.shadow.querySelectorAll('.at-dropdown.show');
      dropdowns.forEach(d => {
        if (!(e.target as HTMLElement).closest('.at-filter-btn') && !(e.target as HTMLElement).closest('.at-dropdown')) {
          d.classList.remove('show');
        }
      });
    });
  }

  private handleFilterClick(type: string, btn: HTMLElement) {
    if (type === 'method') {
      const dd = this.shadow.querySelector('.at-dropdown.method-dd');
      if (dd) { dd.classList.toggle('show'); return; }
      this.showMethodDropdown(btn);
    } else if (type === 'status') {
      const dd = this.shadow.querySelector('.at-dropdown.status-dd');
      if (dd) { dd.classList.toggle('show'); return; }
      this.showStatusDropdown(btn);
    } else if (type === 'failed') {
      this.filter.failedOnly = !this.filter.failedOnly;
      btn.classList.toggle('active', this.filter.failedOnly);
      this.renderRequestList();
    } else if (type === 'slow') {
      this.filter.slowOnly = !this.filter.slowOnly;
      btn.classList.toggle('active', this.filter.slowOnly);
      this.renderRequestList();
    }
  }

  private showMethodDropdown(anchor: HTMLElement) {
    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
    let html = '<div class="at-dropdown method-dd" style="position:fixed">';
    methods.forEach(m => {
      const active = this.filter.methods.has(m) ? ' active' : '';
      html += `<div class="at-dropdown-item${active}" data-method="${m}"><span style="color:${METHOD_COLORS[m] || '#999'};font-weight:700;width:50px">${m}</span></div>`;
    });
    if (this.filter.methods.size > 0) {
      html += '<div class="at-dropdown-sep"></div><div class="at-dropdown-item" data-method="clear">Clear filter</div>';
    }
    html += '</div>';
    anchor.insertAdjacentHTML('afterend', html);

    const dd = this.shadow.querySelector('.at-dropdown.method-dd') as HTMLElement;
    const rect = anchor.getBoundingClientRect();
    dd.style.top = (rect.bottom + 2) + 'px';
    dd.style.left = rect.left + 'px';

    dd.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest('.at-dropdown-item') as HTMLElement | null;
      if (!item) return;
      const method = item.dataset.method;
      if (method === 'clear') {
        this.filter.methods.clear();
      } else {
        if (this.filter.methods.has(method!)) this.filter.methods.delete(method!);
        else this.filter.methods.add(method!);
      }
      dd.remove();
      this.shadow.querySelectorAll('.at-filter-btn[data-filter="method"]').forEach(b => b.classList.toggle('active', this.filter.methods.size > 0));
      this.renderRequestList();
    });
  }

  private showStatusDropdown(anchor: HTMLElement) {
    const statuses = [
      { key: '2xx', label: '2xx Success', color: STATUS_COLORS['2'] },
      { key: '3xx', label: '3xx Redirect', color: STATUS_COLORS['3'] },
      { key: '4xx', label: '4xx Client Error', color: STATUS_COLORS['4'] },
      { key: '5xx', label: '5xx Server Error', color: STATUS_COLORS['5'] },
      { key: 'error', label: 'Network Error', color: STATUS_COLORS['err'] },
    ];
    let html = '<div class="at-dropdown status-dd" style="position:fixed">';
    statuses.forEach(s => {
      const active = this.filter.statuses.has(s.key) ? ' active' : '';
      html += `<div class="at-dropdown-item${active}" data-status="${s.key}"><span style="color:${s.color};font-weight:700">●</span> ${s.label}</div>`;
    });
    if (this.filter.statuses.size > 0) {
      html += '<div class="at-dropdown-sep"></div><div class="at-dropdown-item" data-status="clear">Clear filter</div>';
    }
    html += '</div>';
    anchor.insertAdjacentHTML('afterend', html);

    const dd = this.shadow.querySelector('.at-dropdown.status-dd') as HTMLElement;
    const rect = anchor.getBoundingClientRect();
    dd.style.top = (rect.bottom + 2) + 'px';
    dd.style.left = rect.left + 'px';

    dd.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest('.at-dropdown-item') as HTMLElement | null;
      if (!item) return;
      const status = item.dataset.status;
      if (status === 'clear') {
        this.filter.statuses.clear();
      } else {
        if (this.filter.statuses.has(status!)) this.filter.statuses.delete(status!);
        else this.filter.statuses.add(status!);
      }
      dd.remove();
      this.shadow.querySelectorAll('.at-filter-btn[data-filter="status"]').forEach(b => b.classList.toggle('active', this.filter.statuses.size > 0));
      this.renderRequestList();
    });
  }

  private toggleSettings() {
    const sp = this.shadow.querySelector('#at-settings') as HTMLElement;
    if (sp.classList.contains('show')) {
      sp.classList.remove('show');
      return;
    }
    sp.innerHTML = this.buildSettingsPanel();
    sp.classList.add('show');
    this.attachSettingsEvents(sp);
  }

  private buildSettingsPanel(): string {
    const s = this.settings;
    return `<h3>Settings</h3>
      <div class="at-toggle-row"><span class="at-toggle-label">Dark mode</span><button class="at-toggle${s.darkMode ? ' on' : ''}" data-setting="darkMode"></button></div>
      <div class="at-toggle-row"><span class="at-toggle-label">Show sensitive data</span><button class="at-toggle${s.showSensitiveData ? ' on' : ''}" data-setting="showSensitiveData"></button></div>
      ${s.showSensitiveData ? '<div class="at-warn-banner">⚠ Showing sensitive data: authorization headers, tokens, passwords will be visible.</div>' : ''}
      <div class="at-toggle-row"><span class="at-toggle-label">Capture non-API requests</span><button class="at-toggle${s.captureNonApi ? ' on' : ''}" data-setting="captureNonApi"></button></div>
      <div class="at-toggle-row"><span class="at-toggle-label">Pretty-print JSON</span><button class="at-toggle${this.prettyJson ? ' on' : ''}" data-setting="prettyJson"></button></div>
      <div style="margin-top:12px;display:flex;gap:6px">
        <button class="at-filter-btn" data-action="export" style="flex:1">Export JSON</button>
        <button class="at-filter-btn" data-action="close-settings" style="flex:1">Close</button>
      </div>`;
  }

  private attachSettingsEvents(sp: HTMLElement) {
    sp.addEventListener('click', (e) => {
      const toggle = (e.target as HTMLElement).closest('.at-toggle') as HTMLElement | null;
      if (toggle) {
        const key = toggle.dataset.setting;
        if (!key) return;
        if (key === 'prettyJson') {
          this.prettyJson = !this.prettyJson;
          toggle.classList.toggle('on', this.prettyJson);
          if (this.selectedRequest) this.renderDetail();
          return;
        }
        const val = !(this.settings as any)[key];
        (this.settings as any)[key] = val;
        toggle.classList.toggle('on', val);
        this.onSettingsChange({ [key]: val });
        if (key === 'darkMode' || key === 'showSensitiveData') {
          // Re-render settings to show/hide warning
          sp.innerHTML = this.buildSettingsPanel();
          this.attachSettingsEvents(sp);
          // Update styles
          this.updateThemeStyles();
          if (this.selectedRequest) this.renderDetail();
        }
        return;
      }
      const btn = (e.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
      if (!btn) return;
      if (btn.dataset.action === 'export') this.onExport();
      if (btn.dataset.action === 'close-settings') sp.classList.remove('show');
    });
  }

  private updateThemeStyles() {
    const style = this.shadow.querySelector('style') as HTMLStyleElement;
    if (style) {
      style.textContent = this.buildStyles().replace('<style>', '').replace('</style>', '');
    }
  }

  updateRequests(requests: CapturedRequest[]) {
    this.requests = requests;
    if (!this.isOpen) {
      const count = this.shadow.querySelector('.at-count');
      if (count) count.textContent = `API TRACE ${requests.length}`;
    } else {
      this.renderRequestList();
      const hc = this.shadow.querySelector('.at-header-count');
      if (hc) hc.textContent = `${requests.length} request${requests.length !== 1 ? 's' : ''}`;
    }
  }

  updateNavigations(navigations: NavigationEntry[]) {
    this.navigations = navigations;
    if (this.isOpen) this.renderRequestList();
  }

  updateSettings(settings: ExtensionSettings) {
    this.settings = settings;
  }

  setRecording(isRecording: boolean) {
    this.isRecording = isRecording;
    if (this.isOpen) {
      const dot = this.shadow.querySelector('.at-header-dot');
      if (dot) dot.classList.toggle('paused', !isRecording);
    }
  }

  private renderRequestList() {
    const listEl = this.shadow.querySelector('#at-request-list');
    if (!listEl) return;
    const filtered = this.requests.filter(r => matchesFilter(r, this.filter));

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="at-empty"><div class="at-empty-icon">📡</div><div class="at-empty-text">${this.requests.length === 0 ? 'No requests captured yet' : 'No requests match the current filter'}</div></div>`;
      return;
    }

    let html = '';
    let lastNavId: string | null = null;
    const navByTime = new Map<number, NavigationEntry>();

    this.navigations.forEach(n => {
      navByTime.set(n.timestamp, n);
    });

    // Group by navigation
    let currentNav: NavigationEntry | null = null;
    for (const req of filtered) {
      // Find the latest navigation before this request
      let navForReq: NavigationEntry | null = null;
      for (let i = this.navigations.length - 1; i >= 0; i--) {
        if (this.navigations[i].timestamp <= req.timestamp) {
          navForReq = this.navigations[i];
          break;
        }
      }

      if (navForReq && navForReq.id !== lastNavId) {
        lastNavId = navForReq.id;
        const purl = parseUrl(navForReq.url);
        html += `<div class="at-nav-marker"><span class="at-time">${formatTime(navForReq.timestamp)}</span> <span>NAV → ${purl.pathname}</span></div>`;
      } else if (!navForReq && lastNavId !== '__none__') {
        lastNavId = '__none__';
        html += `<div class="at-nav-marker"><span class="at-time">${formatTime(filtered[0].timestamp)}</span> <span>Requests</span></div>`;
      }

      const methodColor = METHOD_COLORS[req.method] || '#999';
      const statusCat = req.error ? 'err' : (req.responseStatus ? String(req.responseStatus)[0] : '0');
      const statusColor = STATUS_COLORS[statusCat] || '#999';
      const selected = this.selectedRequest?.id === req.id ? ' selected' : '';
      const errorClass = req.error ? ' error-row' : '';
      const replayBadge = req.isReplay ? '<span class="at-replay-badge">REPLAY</span>' : '';

      html += `<div class="at-req-row${selected}${errorClass}" data-req-id="${req.id}">
        <span class="at-method" style="color:${methodColor}">${req.method}</span>
        <span class="at-url">${this.escapeHtml(parseUrl(req.url).pathname)}${replayBadge}</span>
        <span class="at-status" style="color:${statusColor}">${req.error ? 'ERR' : (req.responseStatus ?? '...')}</span>
        <span class="at-duration">${formatDuration(req.duration)}</span>
        <span class="at-time-col">${formatTime(req.timestamp)}</span>
      </div>`;
    }

    listEl.innerHTML = html;

    listEl.querySelectorAll('.at-req-row').forEach(row => {
      row.addEventListener('click', () => {
        const id = (row as HTMLElement).dataset.reqId;
        const req = this.requests.find(r => r.id === id);
        if (req) this.showDetail(req);
      });
    });
  }

  private showDetail(req: CapturedRequest) {
    this.selectedRequest = req;
    this.activeTab = 'overview';
    const listEl = this.shadow.querySelector('#at-request-list') as HTMLElement;
    const detailEl = this.shadow.querySelector('#at-request-detail') as HTMLElement;
    if (listEl) listEl.style.display = 'none';
    if (detailEl) {
      detailEl.style.display = 'flex';
      this.renderDetail();
    }
  }

  private showList() {
    this.selectedRequest = null;
    const listEl = this.shadow.querySelector('#at-request-list') as HTMLElement;
    const detailEl = this.shadow.querySelector('#at-request-detail') as HTMLElement;
    if (listEl) listEl.style.display = '';
    if (detailEl) detailEl.style.display = 'none';
    this.renderRequestList();
  }

  private renderDetail() {
    const detailEl = this.shadow.querySelector('#at-request-detail');
    if (!detailEl || !this.selectedRequest) return;
    const req = this.selectedRequest;
    const purl = parseUrl(req.url);
    const isDestructive = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);

    let html = `<div class="at-detail-header">
      <button class="at-detail-back" data-action="back">← Back</button>
      <span class="at-method" style="color:${METHOD_COLORS[req.method] || '#999'};font-weight:700">${req.method}</span>
      <span class="at-detail-title">${this.escapeHtml(purl.pathname)}</span>
      <div class="at-detail-actions">
        <button data-action="copy-url">Copy URL</button>
        <button data-action="copy-curl">Copy cURL</button>
        <button data-action="replay">Replay</button>
        <button data-action="delete-req">Delete</button>
      </div>
    </div>`;

    const tabs: { key: DetailTab; label: string }[] = [
      { key: 'overview', label: 'Overview' },
      { key: 'headers', label: 'Headers' },
      { key: 'request', label: 'Request' },
      { key: 'response', label: 'Response' },
      { key: 'query', label: 'Query' },
      { key: 'timing', label: 'Timing' },
    ];

    html += '<div class="at-tabs">';
    tabs.forEach(t => {
      html += `<div class="at-tab${this.activeTab === t.key ? ' active' : ''}" data-tab="${t.key}">${t.label}</div>`;
    });
    html += '</div>';

    html += '<div class="at-tab-content">';
    html += this.renderTabContent(req);
    html += '</div>';

    detailEl.innerHTML = html;

    // Events
    detailEl.querySelector('[data-action="back"]')?.addEventListener('click', () => this.showList());
    detailEl.querySelector('[data-action="copy-url"]')?.addEventListener('click', () => {
      navigator.clipboard.writeText(req.url).catch(() => {});
    });
    detailEl.querySelector('[data-action="copy-curl"]')?.addEventListener('click', () => {
      const curl = generateCurl(req, this.settings.showSensitiveData);
      navigator.clipboard.writeText(curl).catch(() => {});
    });
    detailEl.querySelector('[data-action="replay"]')?.addEventListener('click', () => {
      if (isDestructive) {
        this.showConfirm(`Replay this ${req.method} request?\n\nAuthentication state may affect the result.`, () => this.onReplay(req));
      } else {
        this.onReplay(req);
      }
    });
    detailEl.querySelector('[data-action="delete-req"]')?.addEventListener('click', () => {
      this.onDeleteRequest(req.id);
      this.showList();
    });

    detailEl.querySelectorAll('.at-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        this.activeTab = (tab as HTMLElement).dataset.tab as DetailTab;
        this.renderDetail();
      });
    });

    // Pretty/raw toggle for JSON
    const toggleBtn = detailEl.querySelector('[data-action="toggle-pretty"]');
    toggleBtn?.addEventListener('click', () => {
      this.prettyJson = !this.prettyJson;
      this.renderDetail();
    });
  }

  private renderTabContent(req: CapturedRequest): string {
    switch (this.activeTab) {
      case 'overview': return this.renderOverview(req);
      case 'headers': return this.renderHeaders(req);
      case 'request': return this.renderRequestBody(req);
      case 'response': return this.renderResponseBody(req);
      case 'query': return this.renderQuery(req);
      case 'timing': return this.renderTiming(req);
      default: return '';
    }
  }

  private renderOverview(req: CapturedRequest): string {
    const purl = parseUrl(req.url);
    const statusCat = req.error ? 'err' : (req.responseStatus ? String(req.responseStatus)[0] : '0');
    const statusColor = STATUS_COLORS[statusCat] || '#999';
    let html = '';
    const rows: [string, string][] = [
      ['Status', req.error ? `<span style="color:${STATUS_COLORS.err}">${this.escapeHtml(req.error)}</span>` : `<span style="color:${statusColor}">${req.responseStatus} ${req.responseStatusText || ''}</span>`],
      ['URL', this.escapeHtml(req.url)],
      ['Method', `<span style="color:${METHOD_COLORS[req.method] || '#999'};font-weight:700">${req.method}</span>`],
      ['Protocol', req.protocol || '—'],
      ['Type', req.requestType.toUpperCase() + (req.isReplay ? ' (Replay)' : '')],
      ['Page', this.escapeHtml(parseUrl(req.pageUrl).pathname)],
      ['Duration', formatDuration(req.duration)],
      ['Request Size', formatBytes(req.requestSize)],
      ['Response Size', formatBytes(req.responseSize)],
      ['Time', formatTime(req.timestamp)],
    ];
    rows.forEach(([k, v]) => {
      html += `<div class="at-kv"><span class="at-kv-key">${k}</span><span class="at-kv-val">${v}</span></div>`;
    });
    return html;
  }

  private renderHeaders(req: CapturedRequest): string {
    let html = '<div style="font-weight:700;margin-bottom:6px;font-size:11px;color:var(--text-muted)">Request Headers</div>';
    const reqH = redactHeaders(req.requestHeaders, this.settings.showSensitiveData);
    if (Object.keys(reqH).length === 0) {
      html += '<div style="color:var(--text-muted);font-size:11px;padding:4px 0">No headers captured</div>';
    }
    for (const [k, v] of Object.entries(reqH)) {
      html += `<div class="at-kv"><span class="at-kv-key">${this.escapeHtml(k)}</span><span class="at-kv-val">${this.escapeHtml(v)}</span></div>`;
    }
    html += '<div style="font-weight:700;margin:10px 0 6px;font-size:11px;color:var(--text-muted)">Response Headers</div>';
    const respH = redactHeaders(req.responseHeaders, this.settings.showSensitiveData);
    if (Object.keys(respH).length === 0) {
      html += '<div style="color:var(--text-muted);font-size:11px;padding:4px 0">No headers captured</div>';
    }
    for (const [k, v] of Object.entries(respH)) {
      html += `<div class="at-kv"><span class="at-kv-key">${this.escapeHtml(k)}</span><span class="at-kv-val">${this.escapeHtml(v)}</span></div>`;
    }
    html += `<div style="margin-top:8px"><button class="at-filter-btn" data-action="copy-headers">Copy All Headers</button></div>`;
    return html;
  }

  private renderRequestBody(req: CapturedRequest): string {
    if (!req.requestBody) {
      if (req.requestBodyType) return '<div class="at-empty"><div class="at-empty-text">Empty request body</div></div>';
      return '<div class="at-empty"><div class="at-empty-text">No request body</div></div>';
    }
    if (req.requestBody.startsWith('[Binary') || req.requestBody.startsWith('[FormData') || req.requestBody.startsWith('[Unsupported') || req.requestBody.startsWith('[ReadableStream') || req.requestBody.startsWith('[TypedArray')) {
      return `<div class="at-binary-notice">${this.escapeHtml(req.requestBody)}</div>`;
    }
    const isJson = req.requestBodyType.includes('json');
    if (isJson) {
      const { parsed, error } = tryParseJson(req.requestBody);
      const body = this.prettyJson ? (error ? req.requestBody : JSON.stringify(parsed, null, 2)) : req.requestBody;
      return `<div style="margin-bottom:6px;display:flex;gap:6px;align-items:center"><button class="at-filter-btn" data-action="toggle-pretty">${this.prettyJson ? 'Raw' : 'Pretty'}</button><button class="at-filter-btn" data-action="copy-req-body">Copy</button></div><div class="at-code">${this.escapeHtml(body)}</div>`;
    }
    return `<div style="margin-bottom:6px"><button class="at-filter-btn" data-action="copy-req-body">Copy</button></div><div class="at-code">${this.escapeHtml(req.requestBody)}</div>`;
  }

  private renderResponseBody(req: CapturedRequest): string {
    if (req.isBinary || !req.responseBody) {
      if (req.isBinary) {
        const ct = req.responseHeaders['content-type'] || req.responseHeaders['Content-Type'] || 'unknown';
        return `<div class="at-binary-notice">[Binary response]<br>Content-Type: ${this.escapeHtml(ct)}<br>Size: ${formatBytes(req.responseSize)}</div>`;
      }
      if (req.responseStatus === 204) return '<div class="at-empty"><div class="at-empty-text">No Content (204)</div></div>';
      if (req.responseStatus === null) return '<div class="at-empty"><div class="at-empty-text">Response not yet received</div></div>';
      return '<div class="at-empty"><div class="at-empty-text">Empty response body</div></div>';
    }
    const isJson = req.responseBodyType.includes('json');
    if (isJson) {
      const { parsed, error } = tryParseJson(req.responseBody);
      const body = this.prettyJson ? (error ? req.responseBody : JSON.stringify(parsed, null, 2)) : req.responseBody;
      return `<div style="margin-bottom:6px;display:flex;gap:6px;align-items:center">${error ? '<span style="color:var(--warning);font-size:10px">⚠ Malformed JSON</span>' : ''}<button class="at-filter-btn" data-action="toggle-pretty">${this.prettyJson ? 'Raw' : 'Pretty'}</button><button class="at-filter-btn" data-action="copy-resp-body">Copy</button></div><div class="at-code">${this.escapeHtml(body)}</div>`;
    }
    return `<div style="margin-bottom:6px"><button class="at-filter-btn" data-action="copy-resp-body">Copy</button></div><div class="at-code">${this.escapeHtml(req.responseBody)}</div>`;
  }

  private renderQuery(req: CapturedRequest): string {
    const q = req.queryParameters;
    if (Object.keys(q).length === 0) return '<div class="at-empty"><div class="at-empty-text">No query parameters</div></div>';
    let html = '';
    for (const [k, v] of Object.entries(q)) {
      html += `<div class="at-kv"><span class="at-kv-key">${this.escapeHtml(k)}</span><span class="at-kv-val">${this.escapeHtml(v)}</span></div>`;
    }
    return html;
  }

  private renderTiming(req: CapturedRequest): string {
    const rows: [string, string][] = [
      ['Total Duration', formatDuration(req.duration)],
      ['Start Time', formatTime(req.timestamp)],
    ];
    let html = '';
    rows.forEach(([k, v]) => {
      html += `<div class="at-kv"><span class="at-kv-key">${k}</span><span class="at-kv-val">${v}</span></div>`;
    });
    html += '<div style="color:var(--text-muted);font-size:10px;margin-top:12px">Detailed timing breakdown (DNS, TCP, TLS) requires Resource Timing API correlation and is not available in this capture mode.</div>';
    return html;
  }

  private showConfirm(message: string, onConfirm: () => void) {
    const detailEl = this.shadow.querySelector('#at-request-detail') as HTMLElement;
    if (!detailEl) return;
    const overlay = document.createElement('div');
    overlay.className = 'at-confirm-overlay';
    overlay.innerHTML = `<div class="at-confirm-box"><p>${this.escapeHtml(message)}</p><div class="at-btn-row"><button class="at-btn-cancel">Cancel</button><button class="at-btn-danger">Confirm</button></div></div>`;
    detailEl.style.position = 'relative';
    detailEl.appendChild(overlay);
    overlay.querySelector('.at-btn-cancel')?.addEventListener('click', () => overlay.remove());
    overlay.querySelector('.at-btn-danger')?.addEventListener('click', () => { overlay.remove(); onConfirm(); });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  }

  showError(message: string) {
    if (!this.isOpen) this.openPanel();
    const listEl = this.shadow.querySelector('#at-request-list');
    if (listEl) {
      listEl.innerHTML = `<div class="at-empty"><div class="at-empty-icon">⚠</div><div class="at-empty-text">${this.escapeHtml(message)}</div></div>`;
    }
  }

  showExportData(data: string) {
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `api-trace-export-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private escapeHtml(str: string): string {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  destroy() {
    this.host.remove();
  }

  get isOpenState(): boolean { return this.isOpen; }
}