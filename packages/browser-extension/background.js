// Antigravity Computer Use — Login-Free MV3 Service Worker
// Blue/Aurora "Antigravity" Tab Group, non-interfering background-tab execution,
// fast CDP input & non-hanging background screenshots, cross-frame read_page, download tracking,
// Aurora visual indicator, file_upload, upload_image & gif_creator.

const DEFAULT_CONFIG = {
  bridgeUrl: 'ws://127.0.0.1:18792',
  visualIndicator: true,
  autoTabGroup: true,
};

let config = { ...DEFAULT_CONFIG };
let ws = null;
let wsState = 'disconnected';
let reconnectDelayMs = 1000;
let reconnectTimer = null;
let emergencyStopped = false;

let agentGroupId = null;
let agentTabId = null;
const agentTabIds = new Set();

const recorder = {
  recording: false,
  frames: [],
  maxFrames: 60,
};

const tabState = new Map();

function getTabState(tabId) {
  let st = tabState.get(tabId);
  if (!st) {
    st = {
      attached: false,
      consoleLogs: [],
      networkRequests: [],
      networkById: new Map(),
      downloads: [],
      downloadsByGuid: new Map(),
      dialog: null,
      dialogWaiters: new Set(),
      lastShot: null,
    };
    tabState.set(tabId, st);
  }
  return st;
}

function cdpRaceDialog(tabId, method, params = {}) {
  const st = getTabState(tabId);
  if (st.dialog) return Promise.resolve({ __dialogOpen: st.dialog });
  return new Promise((resolve, reject) => {
    let settled = false;
    const onDialog = (dlg) => {
      if (settled) return;
      settled = true;
      st.dialogWaiters.delete(onDialog);
      resolve({ __dialogOpen: dlg });
    };
    st.dialogWaiters.add(onDialog);
    cdp(tabId, method, params).then(
      (res) => {
        if (settled) return;
        settled = true;
        st.dialogWaiters.delete(onDialog);
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        st.dialogWaiters.delete(onDialog);
        reject(err);
      }
    );
  });
}

async function loadConfig() {
  try {
    const saved = await chrome.storage.local.get(['bridgeUrl', 'visualIndicator', 'autoTabGroup']);
    config = {
      bridgeUrl: saved.bridgeUrl || DEFAULT_CONFIG.bridgeUrl,
      visualIndicator: saved.visualIndicator !== undefined ? !!saved.visualIndicator : DEFAULT_CONFIG.visualIndicator,
      autoTabGroup: saved.autoTabGroup !== undefined ? !!saved.autoTabGroup : DEFAULT_CONFIG.autoTabGroup,
    };
  } catch {}
}

let cachedIconBitmap = null;

async function getBaseIconBitmap() {
  if (cachedIconBitmap) return cachedIconBitmap;
  try {
    const res = await fetch(chrome.runtime.getURL('icons/icon-48.png'));
    const blob = await res.blob();
    cachedIconBitmap = await createImageBitmap(blob);
    return cachedIconBitmap;
  } catch {
    return null;
  }
}

async function updateBadge() {
  // Never draw blocky text badges over the Antigravity logo!
  chrome.action.setBadgeText({ text: '' }).catch(() => {});
  const statusLabel = wsState === 'connected'
    ? 'Antigravity Computer Use — Connected'
    : wsState === 'connecting'
      ? 'Antigravity Computer Use — Connecting...'
      : 'Antigravity Computer Use — Disconnected';
  chrome.action.setTitle({ title: statusLabel }).catch(() => {});

  const bmp = await getBaseIconBitmap();
  if (!bmp) return;

  try {
    const size = 32;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);

    if (wsState === 'disconnected') {
      ctx.globalAlpha = 0.5;
    }
    ctx.drawImage(bmp, 0, 0, size, size);
    ctx.globalAlpha = 1.0;

    // Subtle 4.5px status dot at bottom-right corner (non-intrusive, <5% area)
    const dotR = 4.5;
    const cx = size - dotR - 1;
    const cy = size - dotR - 1;
    ctx.beginPath();
    ctx.arc(cx, cy, dotR + 1.4, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0e1a';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
    ctx.fillStyle = wsState === 'connected' ? '#22c55e' : wsState === 'connecting' ? '#38bdf8' : '#64748b';
    ctx.fill();

    const imageData = ctx.getImageData(0, 0, size, size);
    await chrome.action.setIcon({ imageData: { 32: imageData } });
  } catch {}
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectBridge();
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(5000, Math.round(reconnectDelayMs * 1.5));
}

function sendWs(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

let wsConnectWaiters = [];

function resolveConnectWaiters(result) {
  if (wsConnectWaiters.length === 0) return;
  const waiters = wsConnectWaiters;
  wsConnectWaiters = [];
  for (const fn of waiters) {
    try { fn(result); } catch {}
  }
}

function isValidBridgeUrl(url) {
  try {
    const u = new URL(String(url || '').trim());
    return u.protocol === 'ws:' || u.protocol === 'wss:';
  } catch {
    return false;
  }
}

async function connectBridge({ force = false } = {}) {
  if (!force && ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (force && ws) {
    const old = ws;
    ws = null;
    old.onopen = null;
    old.onmessage = null;
    old.onerror = null;
    old.onclose = null;
    try { old.close(); } catch {}
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  await loadConfig();
  if (!isValidBridgeUrl(config.bridgeUrl)) {
    wsState = 'disconnected';
    updateBadge();
    resolveConnectWaiters({ ok: false, wsState, error: 'Invalid WebSocket URL (must start with ws:// or wss://)' });
    return;
  }
  wsState = 'connecting';
  updateBadge();
  const startedAt = Date.now();

  let socket;
  try {
    socket = new WebSocket(config.bridgeUrl);
    ws = socket;
  } catch (err) {
    ws = null;
    wsState = 'disconnected';
    updateBadge();
    resolveConnectWaiters({ ok: false, wsState, error: err?.message || 'Failed to open WebSocket' });
    scheduleReconnect();
    return;
  }

  socket.onopen = async () => {
    if (ws !== socket) return;
    wsState = 'connected';
    reconnectDelayMs = 1000;
    updateBadge();
    resolveConnectWaiters({ ok: true, wsState, latencyMs: Math.max(1, Date.now() - startedAt) });
    const tabs = await chrome.tabs.query({}).catch(() => []);
    const active = tabs.find((t) => t.active);
    sendWs({
      type: 'hello',
      extensionVersion: chrome.runtime.getManifest().version,
      userAgent: navigator.userAgent,
      tabsCount: tabs.length,
      activeTabId: active ? active.id : null,
      agentGroupId,
      agentTabId,
    });
  };

  socket.onmessage = async (event) => {
    if (ws !== socket) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'ping') { sendWs({ type: 'pong', ts: Date.now() }); return; }
    if (msg.type === 'tool_call') {
      const { id, tool, params } = msg;
      try {
        emergencyStopped = false;
        await setGroupWorkingState(true);
        const result = await handleToolCall(tool, params || {});
        await setGroupWorkingState(false);
        sendWs({ type: 'tool_result', id, ok: true, result });
      } catch (err) {
        await setGroupWorkingState(false);
        sendWs({ type: 'tool_result', id, ok: false, error: err?.message || String(err) });
      }
    }
  };

  socket.onerror = () => {
    if (ws !== socket) return;
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    wsState = 'disconnected';
    updateBadge();
    resolveConnectWaiters({ ok: false, wsState, error: 'Bridge unreachable (is Antigravity MCP running?)' });
    scheduleReconnect();
  };
}

function reconnectAndWait(timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      wsConnectWaiters = wsConnectWaiters.filter((fn) => fn !== done);
      done({ ok: wsState === 'connected', wsState, error: wsState === 'connected' ? undefined : 'Connection timed out' });
    }, timeoutMs);
    wsConnectWaiters.push(done);
    reconnectDelayMs = 500;
    connectBridge({ force: true });
  });
}

chrome.alarms.create('agy-keepalive', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'agy-keepalive') {
    if (!ws || ws.readyState !== WebSocket.OPEN) connectBridge();
    else sendWs({ type: 'heartbeat', ts: Date.now() });
  }
});

chrome.runtime.onInstalled.addListener(() => loadConfig().then(connectBridge));
chrome.runtime.onStartup.addListener(() => loadConfig().then(connectBridge));
loadConfig().then(connectBridge);

chrome.tabs.onCreated.addListener(async (tab) => {
  if (!config.autoTabGroup || !tab.id) return;
  if (tab.openerTabId && agentTabIds.has(tab.openerTabId) && agentGroupId !== null) {
    try {
      await chrome.tabs.group({ tabIds: [tab.id], groupId: agentGroupId });
      await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
      agentTabIds.add(tab.id);
    } catch {}
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabState.delete(tabId);
  agentTabIds.delete(tabId);
  if (agentTabId === tabId) {
    const next = agentTabIds.values().next();
    agentTabId = next.done ? null : next.value;
  }
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId;
  if (!tabId) return;
  const st = getTabState(tabId);

  if (method === 'Runtime.consoleAPICalled') {
    const text = (params.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
    st.consoleLogs.push({ type: params.type || 'log', text, ts: Date.now() });
    if (st.consoleLogs.length > 200) st.consoleLogs.shift();
  } else if (method === 'Runtime.exceptionThrown') {
    const ex = params.exceptionDetails || {};
    st.consoleLogs.push({
      type: 'exception',
      text: ex.exception?.description || ex.text || 'Uncaught exception',
      url: ex.url, line: ex.lineNumber, ts: Date.now(),
    });
    if (st.consoleLogs.length > 200) st.consoleLogs.shift();
  } else if (method === 'Network.requestWillBeSent') {
    const entry = {
      requestId: params.requestId, url: params.request?.url, method: params.request?.method,
      resourceType: params.type, status: null, failed: false, ts: Date.now(),
    };
    st.networkById.set(params.requestId, entry);
    st.networkRequests.push(entry);
    if (st.networkRequests.length > 200) {
      const removed = st.networkRequests.shift();
      if (removed) st.networkById.delete(removed.requestId);
    }
  } else if (method === 'Network.responseReceived') {
    const entry = st.networkById.get(params.requestId);
    if (entry) {
      entry.status = params.response?.status;
      entry.statusText = params.response?.statusText;
      entry.mimeType = params.response?.mimeType;
    }
  } else if (method === 'Network.loadingFailed') {
    const entry = st.networkById.get(params.requestId);
    if (entry) { entry.failed = true; entry.errorText = params.errorText; }
  } else if (method === 'Page.downloadWillBegin') {
    const dl = {
      guid: params.guid, url: params.url, suggestedFilename: params.suggestedFilename,
      state: 'inProgress', receivedBytes: 0, totalBytes: 0, ts: Date.now(),
    };
    st.downloadsByGuid.set(params.guid, dl);
    st.downloads.push(dl);
    if (st.downloads.length > 50) st.downloads.shift();
  } else if (method === 'Page.downloadProgress') {
    const dl = st.downloadsByGuid.get(params.guid);
    if (dl) {
      dl.state = params.state;
      dl.receivedBytes = params.receivedBytes;
      dl.totalBytes = params.totalBytes;
    }
  } else if (method === 'Page.javascriptDialogOpening') {
    st.dialog = { type: params.type, message: params.message, defaultPrompt: params.defaultPrompt, url: params.url };
    for (const fn of [...st.dialogWaiters]) {
      try { fn(st.dialog); } catch {}
    }
    st.dialogWaiters.clear();
  } else if (method === 'Page.javascriptDialogClosed') {
    st.dialog = null;
  }
});

chrome.debugger.onDetach.addListener((source) => {
  const st = tabState.get(source.tabId);
  if (st) st.attached = false;
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'EMERGENCY_STOP') {
    emergencyStopped = true;
    sendWs({ type: 'emergency_stop', ts: Date.now() });
    detachAllDebuggers()
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type === 'GET_STATUS') {
    const attachedTabs = [];
    for (const [tid, st] of tabState.entries()) if (st.attached) attachedTabs.push(tid);
    sendResponse({
      wsState,
      config,
      attachedTabs,
      agentTabCount: agentTabIds.size,
      agentGroupId,
      agentTabId,
      emergencyStopped,
      version: chrome.runtime.getManifest().version,
    });
    return;
  }
  if (msg.type === 'UPDATE_CONFIG') {
    const incoming = msg.config || {};
    const nextUrl = incoming.bridgeUrl !== undefined ? String(incoming.bridgeUrl).trim() : config.bridgeUrl;
    if (!isValidBridgeUrl(nextUrl)) {
      sendResponse({ ok: false, error: 'URL must start with ws:// or wss://' });
      return;
    }
    const next = {
      ...config,
      ...incoming,
      bridgeUrl: nextUrl,
    };
    const urlChanged = next.bridgeUrl !== config.bridgeUrl;
    const shouldReconnect = msg.reconnect === true || urlChanged;
    config = next;
    chrome.storage.local.set(config).then(async () => {
      chrome.tabs.query({}).then((tabs) => {
        for (const t of tabs) {
          if (t.id) chrome.tabs.sendMessage(t.id, { type: 'AGY_SET_ENABLED', enabled: config.visualIndicator }).catch(() => {});
        }
      }).catch(() => {});
      if (shouldReconnect) {
        const conn = await reconnectAndWait(3000);
        sendResponse({ ok: conn.ok, config, wsState: conn.wsState, latencyMs: conn.latencyMs, error: conn.error });
      } else {
        sendResponse({ ok: true, config, wsState });
      }
    }).catch((err) => {
      sendResponse({ ok: false, error: err?.message || 'Failed to save config' });
    });
    return true;
  }
  if (msg.type === 'RECONNECT') {
    reconnectAndWait(3000).then((conn) => sendResponse(conn));
    return true;
  }
});

// ----------------- Antigravity Blue Tab Group & Non-Interfering Tab Lifecycle -----------------

async function setGroupWorkingState(working) {
  if (agentGroupId === null) return;
  try {
    await chrome.tabGroups.update(agentGroupId, {
      title: working ? '✦ Antigravity' : 'Antigravity',
      color: 'blue',
    });
  } catch {
    agentGroupId = null;
  }
}

async function ensureAgentTabGroupAndTab({ url = 'about:blank', active = false } = {}) {
  if (agentGroupId !== null) {
    try { await chrome.tabGroups.get(agentGroupId); } catch { agentGroupId = null; }
  }

  const tab = await chrome.tabs.create({ url, active });
  if (tab.id) {
    await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
    agentTabIds.add(tab.id);
    agentTabId = tab.id;

    if (config.autoTabGroup) {
      try {
        if (agentGroupId !== null) {
          try { await chrome.tabs.group({ tabIds: [tab.id], groupId: agentGroupId }); }
          catch { agentGroupId = await chrome.tabs.group({ tabIds: [tab.id] }); }
        } else {
          agentGroupId = await chrome.tabs.group({ tabIds: [tab.id] });
        }
        await chrome.tabGroups.update(agentGroupId, {
          title: 'Antigravity',
          color: 'blue',
          collapsed: false,
        });
      } catch {}
    }
  }
  return tab;
}

async function resolveTabId(tabId) {
  if (typeof tabId === 'number' && tabId > 0) {
    await chrome.tabs.get(tabId);
    return tabId;
  }
  if (agentTabId !== null) {
    try { await chrome.tabs.get(agentTabId); return agentTabId; } catch { agentTabId = null; }
  }
  if (agentGroupId !== null) {
    try {
      const grouped = await chrome.tabs.query({ groupId: agentGroupId });
      if (grouped.length > 0 && grouped[0].id) {
        agentTabId = grouped[0].id;
        return agentTabId;
      }
    } catch { agentGroupId = null; }
  }
  const created = await ensureAgentTabGroupAndTab({ url: 'about:blank', active: false });
  return created.id;
}

async function ensureDebugger(tabId) {
  const st = getTabState(tabId);
  if (st.attached) return st;
  await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (err) {
    if (!String(err?.message || err).includes('Another debugger is already attached')) throw err;
  }
  st.attached = true;
  await Promise.all([
    cdp(tabId, 'Page.enable').catch(() => {}),
    cdp(tabId, 'Runtime.enable').catch(() => {}),
    cdp(tabId, 'Network.enable').catch(() => {}),
    cdp(tabId, 'DOM.enable').catch(() => {}),
    cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}),
  ]);
  return st;
}

async function detachAllDebuggers() {
  let detachedCount = 0;
  const hiddenTabs = new Set();
  for (const [tid, st] of tabState.entries()) {
    if (st.attached) {
      await chrome.debugger.detach({ tabId: tid }).catch(() => {});
      st.attached = false;
      detachedCount++;
    }
    hiddenTabs.add(tid);
    chrome.tabs.sendMessage(tid, { type: 'AGY_HIDE_INDICATOR' }).catch(() => {});
  }
  for (const tid of agentTabIds) {
    if (!hiddenTabs.has(tid)) {
      chrome.tabs.sendMessage(tid, { type: 'AGY_HIDE_INDICATOR' }).catch(() => {});
    }
  }
  await setGroupWorkingState(false);
  return { detachedCount };
}

async function cdp(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function ensureContentScripts(tabId, allFrames = false) {
  const extId = chrome.runtime.id;
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: (expectedExtId) => Boolean(
        window.__agyBridge && window.__agyBridgeVersion === '2.0' &&
        window.__agyVisualIndicator && window.__agyVisualIndicatorExtId === expectedExtId
      ),
      args: [extId],
    });
    if (!allFrames && res && res[0] && res[0].result) return;
  } catch {}
  await chrome.scripting.executeScript({
    target: { tabId, allFrames },
    files: ['content/accessibility-tree.js'],
  }).catch(() => {});
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    files: ['content/visual-indicator.js'],
  }).catch(() => {});
}

async function sendIndicator(tabId, payload) {
  try { return await chrome.tabs.sendMessage(tabId, { ...payload, enabled: config.visualIndicator }); }
  catch { return null; }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function checkStopped() { if (emergencyStopped) throw new Error('Aborted by user Emergency Stop'); }

// ----------------- Key Mapping for CDP -----------------

const KEY_DEFS = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  del: { key: 'Delete', code: 'Delete', vk: 46 },
  insert: { key: 'Insert', code: 'Insert', vk: 45 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  page_up: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  page_down: { key: 'PageDown', code: 'PageDown', vk: 34 },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  f1: { key: 'F1', code: 'F1', vk: 112 }, f2: { key: 'F2', code: 'F2', vk: 113 },
  f3: { key: 'F3', code: 'F3', vk: 114 }, f4: { key: 'F4', code: 'F4', vk: 115 },
  f5: { key: 'F5', code: 'F5', vk: 116 }, f6: { key: 'F6', code: 'F6', vk: 117 },
  f7: { key: 'F7', code: 'F7', vk: 118 }, f8: { key: 'F8', code: 'F8', vk: 119 },
  f9: { key: 'F9', code: 'F9', vk: 120 }, f10: { key: 'F10', code: 'F10', vk: 121 },
  f11: { key: 'F11', code: 'F11', vk: 122 }, f12: { key: 'F12', code: 'F12', vk: 123 },
};

const MOD_BITS = {
  alt: 1, option: 1, ctrl: 2, control: 2,
  meta: 4, cmd: 4, command: 4, super: 4, win: 4, shift: 8,
};

function parseKeyCombo(combo) {
  const parts = String(combo || '').split('+').map((p) => p.trim()).filter(Boolean);
  let modifiers = 0, mainToken = '';
  for (const p of parts) {
    const low = p.toLowerCase();
    if (MOD_BITS[low] && parts.length > 1) modifiers |= MOD_BITS[low];
    else mainToken = p;
  }
  const lowMain = mainToken.toLowerCase();
  if (KEY_DEFS[lowMain]) return { ...KEY_DEFS[lowMain], modifiers };
  if (mainToken.length === 1) {
    const ch = mainToken, upper = ch.toUpperCase();
    const isLetter = upper >= 'A' && upper <= 'Z', isDigit = ch >= '0' && ch <= '9';
    return {
      key: ch, code: isLetter ? `Key${upper}` : isDigit ? `Digit${ch}` : '',
      vk: upper.charCodeAt(0), text: modifiers === 0 || modifiers === 8 ? ch : undefined, modifiers,
    };
  }
  return { key: mainToken, code: mainToken, vk: 0, modifiers };
}

function modifiersToMask(mods) {
  if (!mods) return 0;
  const arr = Array.isArray(mods) ? mods : String(mods).split('+');
  let mask = 0;
  for (const m of arr) { const bit = MOD_BITS[String(m).trim().toLowerCase()]; if (bit) mask |= bit; }
  return mask;
}

// ----------------- Fast Non-Hanging Background Screenshot & Zoom -----------------

function base64ToBlob(base64, mimeType) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

async function blobToBase64(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

async function captureCdpWithBackgroundWake(tabId, cdpParams) {
  let answered = false;
  const nudgeTimer = setTimeout(async () => {
    if (answered) return;
    try {
      await cdp(tabId, 'Page.startScreencast', { format: 'jpeg', quality: 30, everyNthFrame: 1 });
      await cdp(tabId, 'Runtime.evaluate', { expression: 'void document.documentElement.offsetHeight' });
      await sleep(180);
      await cdp(tabId, 'Page.stopScreencast');
    } catch {}
  }, 1100);
  try {
    const res = await cdp(tabId, 'Page.captureScreenshot', cdpParams);
    answered = true;
    return res;
  } finally {
    clearTimeout(nudgeTimer);
  }
}

async function captureAndScale(tabId, { maxWidth = 1280, maxHeight = 800, format = 'jpeg', quality = 85 } = {}) {
  const st = await ensureDebugger(tabId);
  await ensureContentScripts(tabId).catch(() => {});

  const hideRes = await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT' });
  if (!hideRes?.hidden) await sleep(16);

  let shotData, metrics;
  const captureFormat = format === 'png' ? 'png' : 'jpeg';
  try {
    const [shotRes, vpRes] = await Promise.all([
      captureCdpWithBackgroundWake(tabId, {
        format: captureFormat,
        quality: captureFormat === 'jpeg' ? quality : undefined,
        captureBeyondViewport: false,
        fromSurface: true,
      }),
      cdp(tabId, 'Runtime.evaluate', {
        expression: 'JSON.stringify({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 })',
        returnByValue: true,
      }),
    ]);
    shotData = shotRes.data;
    metrics = JSON.parse(vpRes?.result?.value || '{"w":1280,"h":720,"dpr":1}');
  } finally {
    await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' });
  }

  const outMime = captureFormat === 'png' ? 'image/png' : 'image/jpeg';
  const fullBlob = base64ToBlob(shotData, outMime);
  const bitmap = await createImageBitmap(fullBlob);
  const fullW = bitmap.width, fullH = bitmap.height;
  const vpW = metrics.w || fullW, vpH = metrics.h || fullH;

  let ratio = 1;
  if (maxWidth > 0 && fullW > maxWidth) ratio = Math.min(ratio, maxWidth / fullW);
  if (maxHeight > 0 && fullH > maxHeight) ratio = Math.min(ratio, maxHeight / fullH);

  let imgW = fullW, imgH = fullH, imageBase64 = shotData;
  if (ratio < 1) {
    imgW = Math.max(1, Math.round(fullW * ratio));
    imgH = Math.max(1, Math.round(fullH * ratio));
    const canvas = new OffscreenCanvas(imgW, imgH);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, imgW, imgH);
    const outBlob = await canvas.convertToBlob({
      type: outMime,
      quality: captureFormat === 'png' ? undefined : Math.max(0.2, Math.min(1, quality / 100)),
    });
    imageBase64 = await blobToBase64(outBlob);
  }
  bitmap.close();

  st.lastShot = {
    fullBlob, fullW, fullH, imgW, imgH, vpW, vpH,
    scaleToVpX: vpW / imgW, scaleToVpY: vpH / imgH,
    scaleToFullX: fullW / imgW, scaleToFullY: fullH / imgH,
    mimeType: outMime,
  };

  if (recorder.recording) {
    recorder.frames.push({ ts: Date.now(), action: 'screenshot', tabId, mimeType: outMime, imageBase64 });
    if (recorder.frames.length > recorder.maxFrames) recorder.frames.shift();
  }

  return {
    tabId, imageBase64, mimeType: outMime,
    imageWidth: imgW, imageHeight: imgH, viewportWidth: vpW, viewportHeight: vpH,
    scaleToViewportX: st.lastShot.scaleToVpX, scaleToViewportY: st.lastShot.scaleToVpY,
  };
}

async function zoomRegion(tabId, region, { maxWidth = 1280, format = 'png', quality = 92 } = {}) {
  const st = getTabState(tabId);
  if (!st.lastShot) throw new Error('No screenshot cached for this tab. Take a screenshot first.');
  if (!Array.isArray(region) || region.length !== 4) throw new Error('region must be [x0, y0, x1, y1]');

  const ls = st.lastShot;
  const x0 = Math.max(0, Math.min(ls.fullW - 1, Math.floor(region[0] * ls.scaleToFullX)));
  const y0 = Math.max(0, Math.min(ls.fullH - 1, Math.floor(region[1] * ls.scaleToFullY)));
  const x1 = Math.max(x0 + 1, Math.min(ls.fullW, Math.ceil(region[2] * ls.scaleToFullX)));
  const y1 = Math.max(y0 + 1, Math.min(ls.fullH, Math.ceil(region[3] * ls.scaleToFullY)));
  const cw = x1 - x0, ch = y1 - y0;

  const bitmap = await createImageBitmap(ls.fullBlob);
  let outW = cw, outH = ch;
  if (maxWidth > 0 && Math.max(cw, ch) > maxWidth) {
    const r = maxWidth / Math.max(cw, ch);
    outW = Math.max(1, Math.round(cw * r));
    outH = Math.max(1, Math.round(ch * r));
  }
  const canvas = new OffscreenCanvas(outW, outH);
  canvas.getContext('2d').drawImage(bitmap, x0, y0, cw, ch, 0, 0, outW, outH);
  bitmap.close();

  const outMime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const outBlob = await canvas.convertToBlob({
    type: outMime,
    quality: format === 'jpeg' ? Math.max(0.2, Math.min(1, quality / 100)) : undefined,
  });

  return {
    tabId, imageBase64: await blobToBase64(outBlob), mimeType: outMime,
    cropWidth: outW, cropHeight: outH, region,
    coordinateFrame: { width: ls.imgW, height: ls.imgH },
  };
}

async function capturePageDiff(tabId, { settleMs = 250, filter = 'interactive' } = {}) {
  if (settleMs > 0) await sleep(Math.min(10000, settleMs));
  try {
    await ensureContentScripts(tabId, false);
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: (opts) => (window.__agyBridge ? window.__agyBridge.generateTree(opts) : null),
      args: [{ mode: 'diff', filter, compact: true }],
    });
    const r = res?.[0]?.result;
    if (!r || r.error) return null;
    return {
      mode: r.mode,
      stateId: r.stateId,
      addedCount: r.addedCount,
      removedCount: r.removedCount,
      changedCount: r.changedCount,
      diff: r.diff ?? r.tree,
    };
  } catch {
    return null;
  }
}

async function resolvePoint(tabId, params) {
  if (params.ref) {
    await ensureContentScripts(tabId);
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: (ref) => window.__agyBridge.getElementCenter(ref, { scrollIntoView: true }),
      args: [params.ref],
    });
    const info = res?.[0]?.result;
    if (!info || info.error) throw new Error(info?.error || `Failed to resolve ref '${params.ref}'`);
    return { x: info.x, y: info.y, label: info.name || info.role || params.ref, covered: info.covered };
  }
  if (Array.isArray(params.coordinate) && params.coordinate.length === 2) {
    const st = getTabState(tabId);
    const sx = st.lastShot && !params.raw ? st.lastShot.scaleToVpX : 1;
    const sy = st.lastShot && !params.raw ? st.lastShot.scaleToVpY : 1;
    return { x: Math.round(params.coordinate[0] * sx), y: Math.round(params.coordinate[1] * sy), label: '' };
  }
  return null;
}

// ----------------- Tool Dispatcher -----------------

async function handleToolCall(tool, params) {
  checkStopped();

  switch (tool) {
    case 'tabs_context_mcp': {
      if (params.createIfEmpty) {
        let hasGroupTabs = false;
        if (agentGroupId !== null) {
          try { hasGroupTabs = (await chrome.tabs.query({ groupId: agentGroupId })).length > 0; }
          catch { agentGroupId = null; }
        }
        if (!hasGroupTabs) {
          await ensureAgentTabGroupAndTab({ url: params.url || 'about:blank', active: !!params.active });
        }
      }

      const tabs = await chrome.tabs.query({});
      let groups = [];
      try { groups = await chrome.tabGroups.query({}); } catch {}

      const agentTabs = tabs
        .filter((t) => agentGroupId !== null && t.groupId === agentGroupId)
        .map((t) => ({ tabId: t.id, title: t.title || '', url: t.url || t.pendingUrl || '', active: t.active, attached: !!tabState.get(t.id)?.attached }));

      return {
        agentGroupId, agentTabId, agentTabs,
        groups: groups.map((g) => ({ id: g.id, title: g.title, color: g.color, collapsed: g.collapsed })),
        tabs: tabs.map((t) => ({
          tabId: t.id, windowId: t.windowId, title: t.title || '', url: t.url || t.pendingUrl || '',
          active: t.active, groupId: t.groupId, inAgentGroup: agentGroupId !== null && t.groupId === agentGroupId,
          attached: !!tabState.get(t.id)?.attached,
        })),
      };
    }

    case 'tabs_create_mcp': {
      const tab = await ensureAgentTabGroupAndTab({
        url: params.url || 'about:blank',
        active: params.active === true,
      });
      return { tabId: tab.id, windowId: tab.windowId, url: tab.pendingUrl || tab.url, groupId: agentGroupId, active: tab.active };
    }

    case 'tabs_close_mcp': {
      const tabId = await resolveTabId(params.tabId);
      const st = tabState.get(tabId);
      if (st?.attached) await chrome.debugger.detach({ tabId }).catch(() => {});
      await chrome.tabs.remove(tabId);
      tabState.delete(tabId);
      agentTabIds.delete(tabId);
      return { closed: true, tabId };
    }

    case 'navigate': {
      const tabId = await resolveTabId(params.tabId);
      const url = String(params.url || '').trim();
      if (!url) throw new Error('url is required');

      const prevTab = await chrome.tabs.get(tabId).catch(() => null);
      let isHashOnly = false;

      if (url === 'back') await chrome.tabs.goBack(tabId);
      else if (url === 'forward') await chrome.tabs.goForward(tabId);
      else if (url === 'reload') await chrome.tabs.reload(tabId);
      else {
        const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) ? url : `https://${url}`;
        if (prevTab?.url) {
          const stripHash = (u) => u.split('#')[0];
          if (stripHash(prevTab.url) === stripHash(normalized) && normalized.includes('#')) {
            isHashOnly = true;
          }
        }
        await chrome.tabs.update(tabId, { url: normalized });
      }

      if (isHashOnly) {
        await sleep(160);
      } else {
        await new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            chrome.tabs.onUpdated.removeListener(onUpd);
            resolve();
          };
          const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
          chrome.tabs.onUpdated.addListener(onUpd);
          setTimeout(finish, params.timeoutMs || 15000);
        });
        await sleep(120);
      }
      await ensureContentScripts(tabId).catch(() => {});
      await sendIndicator(tabId, { type: 'AGY_SHOW_INDICATOR', status: 'Ready' });
      const updated = await chrome.tabs.get(tabId);
      return { tabId, url: updated.url, title: updated.title, status: updated.status };
    }

    case 'resize_window': {
      const tabId = await resolveTabId(params.tabId);
      const tab = await chrome.tabs.get(tabId);
      const win = await chrome.windows.update(tab.windowId, {
        width: Number(params.width), height: Number(params.height), state: 'normal',
      });
      return { windowId: win.id, width: win.width, height: win.height };
    }

    case 'read_page': {
      const tabId = await resolveTabId(params.tabId);
      const allFrames = !!params.allFrames;
      await ensureContentScripts(tabId, allFrames);
      await sendIndicator(tabId, { type: 'AGY_SHOW_INDICATOR', status: 'Reading page...' });
      const res = await chrome.scripting.executeScript({
        target: { tabId, allFrames },
        func: (opts) => window.__agyBridge ? window.__agyBridge.generateTree(opts) : null,
        args: [{
          filter: params.filter || 'interactive',
          mode: params.mode || (params.diff ? 'diff' : 'full'),
          find: params.find || '',
          compact: params.compact !== false,
          viewportOnly: typeof params.viewportOnly === 'boolean' ? params.viewportOnly : undefined,
          depth: params.depth ?? 18,
          maxChars: params.max_chars ?? params.maxChars ?? 45000,
          refId: params.ref_id ?? params.refId,
          includeBounds: !!params.includeBounds,
        }],
      });
      if (!allFrames) {
        return { tabId, ...(res?.[0]?.result || { error: 'Failed to read page' }) };
      }
      const frames = (res || []).filter((r) => r.result && r.result.tree).map((r) => ({
        frameId: r.frameId,
        url: r.result.url,
        interactiveCount: r.result.interactiveCount,
        tree: r.result.tree,
      }));
      return { tabId, frameCount: frames.length, main: res?.[0]?.result, frames };
    }

    case 'find': {
      const tabId = await resolveTabId(params.tabId);
      await ensureContentScripts(tabId);
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: (opts) => window.__agyBridge.findElements(opts),
        args: [{ query: params.query || '', role: params.role || '', maxResults: params.maxResults || 20 }],
      });
      return { tabId, ...(res?.[0]?.result || { error: 'Find failed' }) };
    }

    case 'form_input': {
      const tabId = await resolveTabId(params.tabId);
      await ensureContentScripts(tabId);
      let out;
      if (Array.isArray(params.fields) && params.fields.length > 0) {
        const firstPt = await resolvePoint(tabId, { ref: params.fields[0].ref }).catch(() => null);
        if (firstPt) {
          await sendIndicator(tabId, {
            type: 'AGY_MOVE_CURSOR', x: firstPt.x, y: firstPt.y,
            label: `Fill ${params.fields.length} fields`, click: true,
          });
        }
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (fields) => window.__agyBridge.setFormInputs(fields),
          args: [params.fields],
        });
        out = res?.[0]?.result;
        if (out?.error) throw new Error(out.error);
      } else {
        if (!params.ref) throw new Error('Either ref+value or fields array is required for form_input');
        const pt = await resolvePoint(tabId, { ref: params.ref }).catch(() => null);
        if (pt) await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y, label: `Input: ${pt.label}`, click: true });
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (ref, value) => window.__agyBridge.setFormInput(ref, value),
          args: [params.ref, params.value],
        });
        out = res?.[0]?.result;
        if (out?.error) throw new Error(out.error);
      }

      if (params.submit) {
        await ensureDebugger(tabId);
        const submitPt = await resolvePoint(tabId, { ref: params.submit });
        await sendIndicator(tabId, {
          type: 'AGY_MOVE_CURSOR', x: submitPt.x, y: submitPt.y,
          label: `Submit: ${submitPt.label}`, click: true,
        });
        await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: submitPt.x, y: submitPt.y });
        const pr1 = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: submitPt.x, y: submitPt.y, button: 'left', clickCount: 1 });
        let dialogOpen = pr1?.__dialogOpen || null;
        if (!dialogOpen) {
          const pr2 = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: submitPt.x, y: submitPt.y, button: 'left', clickCount: 1 });
          dialogOpen = pr2?.__dialogOpen || null;
        }
        out = { ...out, submitted: params.submit };
        if (dialogOpen) {
          return { tabId, ...out, dialogOpen, hint: 'A JS dialog opened. Call handle_dialog to accept or dismiss.' };
        }
      }

      const wantDiff = params.returnDiff === true || (params.submit && params.returnDiff !== false);
      if (wantDiff) {
        const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? (params.submit ? 450 : 150) });
        if (diffRes) out = { ...out, ...diffRes };
      }
      return { tabId, ...out };
    }

    case 'get_page_text': {
      const tabId = await resolveTabId(params.tabId);
      await ensureContentScripts(tabId);
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: (opts) => window.__agyBridge.getPageText(opts),
        args: [{ maxChars: params.maxChars || 30000 }],
      });
      return { tabId, ...(res?.[0]?.result || { error: 'Failed to extract text' }) };
    }

    case 'file_upload': {
      const tabId = await resolveTabId(params.tabId);
      await ensureDebugger(tabId);
      await ensureContentScripts(tabId);
      const paths = Array.isArray(params.paths) ? params.paths : (params.path ? [params.path] : []);
      if (paths.length === 0) throw new Error('paths (array of local file paths) is required');

      const expr = params.ref
        ? `window.__agyBridge.resolveRef(${JSON.stringify(params.ref)})`
        : `document.querySelector(${JSON.stringify(params.selector || 'input[type="file"]')})`;
      const evalRes = await cdp(tabId, 'Runtime.evaluate', { expression: expr });
      const objectId = evalRes?.result?.objectId;
      if (!objectId) throw new Error('Target file input element not found');

      const { nodeId } = await cdp(tabId, 'DOM.requestNode', { objectId });
      await cdp(tabId, 'DOM.setFileInputFiles', { nodeId, files: paths });
      return { tabId, uploaded: true, files: paths };
    }

    case 'upload_image': {
      const tabId = await resolveTabId(params.tabId);
      await ensureContentScripts(tabId);
      const st = getTabState(tabId);
      let base64 = params.imageBase64;
      let mimeType = params.mimeType || 'image/jpeg';
      if (!base64) {
        if (!st.lastShot) throw new Error('No screenshot available to upload. Take a screenshot or pass imageBase64.');
        base64 = await blobToBase64(st.lastShot.fullBlob);
        mimeType = st.lastShot.mimeType || 'image/jpeg';
      }
      const filename = params.filename || (mimeType === 'image/png' ? 'screenshot.png' : 'screenshot.jpg');
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: (ref, selector, b64, mime, fname) => {
          const el = ref ? window.__agyBridge.resolveRef(ref) : document.querySelector(selector || 'input[type="file"]');
          if (!el) return { error: 'Target input/drop element not found' };
          const bin = atob(b64);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          const file = new File([arr], fname, { type: mime });
          const dt = new DataTransfer();
          dt.items.add(file);
          if (el.tagName === 'INPUT' && el.type === 'file') {
            el.files = dt.files;
            el.dispatchEvent(new Event('change', { bubbles: true }));
          } else {
            el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
          }
          return { ok: true, filename: fname, bytes: arr.length };
        },
        args: [params.ref || null, params.selector || null, base64, mimeType, filename],
      });
      const out = res?.[0]?.result;
      if (out?.error) throw new Error(out.error);
      return { tabId, ...out };
    }

    case 'gif_creator': {
      const action = params.action || 'status';
      if (action === 'start_recording') { recorder.recording = true; recorder.frames = []; return { recording: true, frames: 0 }; }
      if (action === 'stop_recording') { recorder.recording = false; return { recording: false, frameCount: recorder.frames.length }; }
      if (action === 'clear') { recorder.recording = false; recorder.frames = []; return { cleared: true }; }
      if (action === 'export') return { recording: recorder.recording, frameCount: recorder.frames.length, frames: recorder.frames };
      return { recording: recorder.recording, frameCount: recorder.frames.length };
    }

    case 'read_downloads': {
      const tabId = await resolveTabId(params.tabId);
      const st = await ensureDebugger(tabId);
      return { tabId, count: st.downloads.length, downloads: st.downloads };
    }

    case 'javascript_tool': {
      const tabId = await resolveTabId(params.tabId);
      await ensureDebugger(tabId);
      const code = params.text || params.code || params.expression;
      if (!code) throw new Error('text/code is required');
      const wrapped = `(async () => { ${code} })()`;
      const evalRes = await cdp(tabId, 'Runtime.evaluate', {
        expression: params.rawExpression ? code : wrapped,
        awaitPromise: true,
        returnByValue: true,
      });
      if (evalRes.exceptionDetails) {
        throw new Error(evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || 'JS execution error');
      }
      return { tabId, value: evalRes.result?.value, type: evalRes.result?.type };
    }

    case 'read_console_messages': {
      const tabId = await resolveTabId(params.tabId);
      const st = await ensureDebugger(tabId);
      let logs = st.consoleLogs;
      if (params.onlyErrors) logs = logs.filter((l) => l.type === 'error' || l.type === 'exception');
      if (params.pattern) { const re = new RegExp(params.pattern, 'i'); logs = logs.filter((l) => re.test(l.text || '')); }
      const out = logs.slice(-(params.limit || 100));
      if (params.clear) st.consoleLogs = [];
      return { tabId, count: out.length, messages: out };
    }

    case 'read_network_requests': {
      const tabId = await resolveTabId(params.tabId);
      const st = await ensureDebugger(tabId);
      let reqs = st.networkRequests;
      if (params.urlPattern) { const pat = String(params.urlPattern).toLowerCase(); reqs = reqs.filter((r) => (r.url || '').toLowerCase().includes(pat)); }
      const out = reqs.slice(-(params.limit || 100));
      if (params.clear) { st.networkRequests = []; st.networkById.clear(); }
      return { tabId, count: out.length, requests: out };
    }

    case 'handle_dialog': {
      const tabId = await resolveTabId(params.tabId);
      const st = await ensureDebugger(tabId);
      if (params.action === 'status') return { tabId, dialog: st.dialog };
      const accept = params.accept !== false;
      await cdp(tabId, 'Page.handleJavaScriptDialog', { accept, promptText: params.promptText });
      st.dialog = null;
      return { tabId, handled: true, accept };
    }

    case 'computer':
    case 'browser_computer': {
      return handleBrowserComputer(params);
    }

    case 'browser_batch': {
      const steps = params.steps || params.calls || [];
      if (!Array.isArray(steps) || steps.length === 0) throw new Error('steps must be a non-empty array');
      const stopOnError = params.stopOnError !== false;
      const delayMs = params.delayMs ?? 30;
      const defaultTabId = params.tabId;
      const results = [];

      for (let i = 0; i < steps.length; i++) {
        checkStopped();
        const step = steps[i];
        const toolName = step.name || step.tool || (step.action ? 'computer' : null);
        const input = { ...(step.input || step.params || step) };
        delete input.name; delete input.tool; delete input.input; delete input.params;
        if (defaultTabId !== undefined && input.tabId === undefined) input.tabId = defaultTabId;

        try {
          const res = await handleToolCall(toolName, input);
          results.push({ index: i, tool: toolName, ok: true, result: res });
        } catch (err) {
          results.push({ index: i, tool: toolName, ok: false, error: err?.message || String(err) });
          if (stopOnError) break;
        }
        if (i < steps.length - 1 && delayMs > 0) await sleep(delayMs);
      }
      return { count: results.length, total: steps.length, steps: results };
    }

    default:
      throw new Error(`Unknown browser tool: ${tool}`);
  }
}

async function handleBrowserComputer(params) {
  const tabId = await resolveTabId(params.tabId);
  const action = params.action;
  if (!action) throw new Error('action is required for browser computer tool');
  await ensureDebugger(tabId);

  if (action === 'screenshot') {
    return captureAndScale(tabId, {
      maxWidth: params.maxWidth ?? 1280, maxHeight: params.maxHeight ?? 800,
      format: params.format || 'jpeg', quality: params.quality ?? 85,
    });
  }
  if (action === 'zoom') {
    return zoomRegion(tabId, params.region, {
      maxWidth: params.maxWidth ?? 1280, format: params.format || 'png', quality: params.quality ?? 92,
    });
  }
  if (action === 'wait') {
    const ms = Math.max(0, Math.min(30000, Math.round((params.duration ?? 1) * 1000)));
    const end = Date.now() + ms;
    while (Date.now() < end) { checkStopped(); await sleep(Math.min(100, end - Date.now())); }
    return { tabId, waitedMs: ms };
  }
  if (action === 'scroll_to') {
    if (!params.ref) throw new Error('ref is required for scroll_to');
    const pt = await resolvePoint(tabId, { ref: params.ref });
    await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y, label: `Scrolled to ${pt.label}` });
    return { tabId, scrolledTo: params.ref, center: [pt.x, pt.y] };
  }
  if (action === 'hover' || action === 'mouse_move') {
    const pt = await resolvePoint(tabId, params);
    if (!pt) throw new Error('coordinate or ref is required');
    await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y, label: pt.label ? `Hover: ${pt.label}` : '' });
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
    return { tabId, moved: true, x: pt.x, y: pt.y };
  }
  if (['left_click', 'double_click', 'triple_click', 'right_click', 'middle_click'].includes(action)) {
    const pt = await resolvePoint(tabId, params);
    if (!pt) throw new Error('coordinate or ref is required for click');
    const button = action === 'right_click' ? 'right' : action === 'middle_click' ? 'middle' : 'left';
    const clickCount = action === 'triple_click' ? 3 : action === 'double_click' ? 2 : 1;
    const modifiers = modifiersToMask(params.modifiers);

    await sendIndicator(tabId, {
      type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y,
      label: pt.label ? `Click: ${pt.label}` : action, click: true,
    });
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, modifiers });
    let dialogOpen = null;
    for (let c = 1; c <= clickCount; c++) {
      const r1 = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button, clickCount: c, modifiers });
      if (r1?.__dialogOpen) { dialogOpen = r1.__dialogOpen; break; }
      const r2 = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button, clickCount: c, modifiers });
      if (r2?.__dialogOpen) { dialogOpen = r2.__dialogOpen; break; }
    }
    const clickOut = { tabId, clicked: true, action, x: pt.x, y: pt.y };
    if (pt.covered) clickOut.coveredWarning = true;
    if (dialogOpen) {
      clickOut.dialogOpen = dialogOpen;
      clickOut.hint = 'A JS dialog opened. Call handle_dialog to accept or dismiss.';
      return clickOut;
    }
    if (params.returnDiff) {
      const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250 });
      if (diffRes) Object.assign(clickOut, diffRes);
    }
    return clickOut;
  }
  if (action === 'left_mouse_down' || action === 'left_mouse_up') {
    const pt = await resolvePoint(tabId, params);
    if (!pt) throw new Error('coordinate or ref is required');
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: action === 'left_mouse_down' ? 'mousePressed' : 'mouseReleased',
      x: pt.x, y: pt.y, button: 'left', clickCount: 1,
    });
    return { tabId, ok: true, action, x: pt.x, y: pt.y };
  }
  if (action === 'left_click_drag') {
    const p1 = await resolvePoint(tabId, { coordinate: params.start_coordinate, raw: params.raw });
    const p2 = await resolvePoint(tabId, { coordinate: params.coordinate, ref: params.ref, raw: params.raw });
    if (!p1 || !p2) throw new Error('start_coordinate and coordinate are required for drag');

    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p1.x, y: p1.y });
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: p1.x, y: p1.y, button: 'left', clickCount: 1 });
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      const cx = Math.round(p1.x + ((p2.x - p1.x) * i) / steps);
      const cy = Math.round(p1.y + ((p2.y - p1.y) * i) / steps);
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy, buttons: 1 });
      await sleep(12);
    }
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: p2.x, y: p2.y, button: 'left', clickCount: 1 });
    await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: p2.x, y: p2.y, label: 'Dragged' });
    return { tabId, dragged: true, from: [p1.x, p1.y], to: [p2.x, p2.y] };
  }
  if (action === 'scroll') {
    const pt = (await resolvePoint(tabId, params)) || { x: 400, y: 300 };
    const dir = String(params.scroll_direction || params.direction || 'down').toLowerCase();
    const amount = Number(params.scroll_amount || params.amount || 3);
    const px = amount * 120;
    const deltaX = dir === 'right' ? px : dir === 'left' ? -px : 0;
    const deltaY = dir === 'down' ? px : dir === 'up' ? -px : 0;
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: pt.x, y: pt.y, deltaX, deltaY });
    const scrollOut = { tabId, scrolled: true, direction: dir, deltaX, deltaY };
    if (params.returnDiff) {
      const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250 });
      if (diffRes) Object.assign(scrollOut, diffRes);
    }
    return scrollOut;
  }
  if (action === 'type') {
    const text = String(params.text ?? '');
    await sendIndicator(tabId, { type: 'AGY_SHOW_INDICATOR', status: `Typing (${text.length} chars)...` });
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) await cdp(tabId, 'Input.insertText', { text: lines[i] });
      if (i < lines.length - 1) {
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'char', text: '\r' });
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      }
    }
    const typeOut = { tabId, typed: text.length };
    if (params.returnDiff) {
      const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 200 });
      if (diffRes) Object.assign(typeOut, diffRes);
    }
    return typeOut;
  }
  if (action === 'key' || action === 'hold_key') {
    const comboStr = String(params.text || params.key || '');
    const tokens = comboStr.includes(' ') && !comboStr.includes('+') ? comboStr.split(/\s+/) : [comboStr];
    const repeat = Math.max(1, Number(params.repeat || 1));
    const holdMs = action === 'hold_key' ? Math.max(50, Math.min(10000, Math.round((params.duration ?? 0.5) * 1000))) : 0;

    for (let r = 0; r < repeat; r++) {
      for (const tok of tokens) {
        const kd = parseKeyCombo(tok);
        await cdp(tabId, 'Input.dispatchKeyEvent', {
          type: 'rawKeyDown', key: kd.key, code: kd.code, windowsVirtualKeyCode: kd.vk, modifiers: kd.modifiers,
        });
        if (kd.text) await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'char', text: kd.text, modifiers: kd.modifiers });
        if (holdMs > 0) await sleep(holdMs);
        await cdp(tabId, 'Input.dispatchKeyEvent', {
          type: 'keyUp', key: kd.key, code: kd.code, windowsVirtualKeyCode: kd.vk, modifiers: kd.modifiers,
        });
      }
    }
    const keyOut = { tabId, pressed: comboStr, repeat };
    if (params.returnDiff) {
      const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250 });
      if (diffRes) Object.assign(keyOut, diffRes);
    }
    return keyOut;
  }

  throw new Error(`Unsupported browser computer action: ${action}`);
}
