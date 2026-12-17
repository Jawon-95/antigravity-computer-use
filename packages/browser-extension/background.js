// Antigravity Computer Use — Full Claude-Parity MV3 Service Worker
// Features matched 1:1 with Claude Browser Extension (1.0.112):
// - On-demand CDP domains + 20s idle auto-detach (idle-20s) + protected-page guard
// - Windows 16x16 proactive screencast keep-alive + flipMute auto-mute around focus emulation
// - Token-budget binary-search screenshot scaling (28px/token, 1568 cap) + dynamic scale [0.1..1] + frame-locked coordinates
// - Compositor clip.scale + adaptive JPEG quality stepping (0.75 -> 0.10, 1.398MB cap) + sensitive input #808080 masking
// - ASCII keyDown/keyUp typing + replMode javascript_tool + cursor-glide-wait & post-glide ref recompute
// - beforeunload force policy + minimized-window DOM scroll fallback + Shadow DOM DataTransfer file_upload
// - Real GIF89a encoding & download/drop export + browser_batch pending coordinate scope & error auto-screenshot

import { encodeGif } from './lib/gif-encoder.js';

const DEFAULT_CONFIG = {
  bridgeUrl: 'ws://127.0.0.1:18792',
  visualIndicator: true,
  autoTabGroup: true,
};

// Exact Claude screenshot token-budget & JPEG quality constants
const TOKEN_RESIZE = { pxPerToken: 28, maxTargetTokens: 1568, maxTargetPx: 1568 };
const MAX_BASE64_CHARS = 1398100;
const INITIAL_JPEG_QUALITY = 0.75;
const JPEG_QUALITY_STEP = 0.05;
const MIN_JPEG_QUALITY = 0.10;
const IDLE_DETACH_MS = 20000;

let config = { ...DEFAULT_CONFIG };
let ws = null;
let wsState = 'disconnected';
let reconnectDelayMs = 1000;
let reconnectTimer = null;
let wsPingTimer = null;
let lastWsPongAt = 0;
let emergencyStopped = false;
let stopEpoch = 0;
const activeControllers = new Set();
let activeToolCallCount = 0;
let isMacPlatform = false;

chrome.runtime.getPlatformInfo?.((info) => {
  isMacPlatform = info?.os === 'mac';
});

let agentGroupId = null;
let agentTabId = null;
const agentTabIds = new Set();

async function persistAgentSession() {
  try {
    await chrome.storage.session?.set({
      agyAgentGroupId: agentGroupId,
      agyAgentTabId: agentTabId,
      agyAgentTabIds: [...agentTabIds],
    });
  } catch {}
}

async function restoreAgentSession() {
  try {
    const saved = await chrome.storage.session?.get(['agyAgentGroupId', 'agyAgentTabId', 'agyAgentTabIds']);
    if (saved) {
      if (typeof saved.agyAgentGroupId === 'number') agentGroupId = saved.agyAgentGroupId;
      if (typeof saved.agyAgentTabId === 'number') agentTabId = saved.agyAgentTabId;
      if (Array.isArray(saved.agyAgentTabIds)) {
        for (const id of saved.agyAgentTabIds) if (typeof id === 'number') agentTabIds.add(id);
      }
    }
  } catch {}
  // Also rediscover existing orange Antigravity tab group if SW restarted without session entry
  try {
    const groups = await chrome.tabGroups.query({});
    const existing = groups.find((g) => g.color === 'orange' && (g.title === 'Antigravity' || g.title === '✦ Antigravity'));
    if (existing) {
      agentGroupId = existing.id;
      const groupedTabs = await chrome.tabs.query({ groupId: existing.id });
      for (const t of groupedTabs) if (t.id) agentTabIds.add(t.id);
      if (agentTabId === null && groupedTabs.length > 0 && groupedTabs[0].id) {
        agentTabId = groupedTabs[0].id;
      }
      await persistAgentSession();
    }
  } catch {}
}

const sessionReady = restoreAgentSession();

// Per-group GIF recorder (max 50 frames, matching Claude mL)
const recorder = {
  recording: false,
  frames: [],
  maxFrames: 50,
};

// Active batch pending coordinate scope (locks coordinate frame during batch, commits on finish)
let activeBatchPendingShots = null; // Map<tabId, lastShot> when inside browser_batch

// Windows background 16x16 screencast keep-alive refcounts
const bgScreencastTabs = new Map(); // tabId -> { calls: number, stopTimer: number|null }
let screencastPauseDepth = 0;

// Focus emulation & flipMute tracking (exact Claude j_ pattern)
const focusEmulatedTabs = new Set();
const flipMutePending = new Set();
const mutedByUsTabs = new Set();
const flipMuteTimers = new Map();

const tabState = new Map();

function getTabState(tabId) {
  let st = tabState.get(tabId);
  if (!st) {
    st = {
      attached: false,
      attachPromise: null,
      activeOps: 0,
      consoleEnabled: false,
      networkEnabled: false,
      domEnabled: false,
      idleDetachTimer: null,
      detachOnceDialogCloses: false,
      beforeunloadPolicy: null, // 'accept' | 'dismiss' | null
      beforeunloadOutcome: null,
      consoleLogs: [],
      networkRequests: [],
      networkById: new Map(),
      downloads: [],
      downloadsByGuid: new Map(),
      dialog: null,
      dialogWaiters: new Set(),
      lastShot: null,
      indicatorActive: false,
      indicatorIdleTimer: null,
    };
    tabState.set(tabId, st);
  }
  return st;
}

function getProtectedScheme(url) {
  if (!url) return null;
  const m = /^(chrome|edge|devtools|chrome-extension|chrome-untrusted|view-source|about):/i.exec(url);
  if (!m) return null;
  // Allow about:blank when tab is freshly created; block chrome://, edge://, devtools://, chrome-extension://
  if (url.toLowerCase() === 'about:blank') return null;
  return `${m[1].toLowerCase()}:`;
}

function extractHost(url) {
  try {
    return new URL(url || '').hostname.replace(/\.$/, '').replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

// ----------------- Token-Budget Binary-Search Resizer (exact Claude Ld) -----------------

function calcVisionTokens(w, h, pxPerToken = TOKEN_RESIZE.pxPerToken) {
  return (Math.floor((w - 1) / pxPerToken) + 1) * (Math.floor((h - 1) / pxPerToken) + 1);
}

function computeTokenBudgetDims(srcW, srcH, opts = TOKEN_RESIZE) {
  const { pxPerToken, maxTargetPx, maxTargetTokens } = opts;
  if (srcW <= maxTargetPx && srcH <= maxTargetPx && calcVisionTokens(srcW, srcH, pxPerToken) <= maxTargetTokens) {
    return [srcW, srcH];
  }
  if (srcH > srcW) {
    const [rw, rh] = computeTokenBudgetDims(srcH, srcW, opts);
    return [rh, rw];
  }
  const aspect = srcW / Math.max(1, srcH);
  let hi = srcW;
  let lo = 1;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const mh = Math.max(1, Math.round(mid / aspect));
    if (mid <= maxTargetPx && calcVisionTokens(mid, mh, pxPerToken) <= maxTargetTokens) lo = mid;
    else hi = mid;
  }
  return [lo, Math.max(1, Math.round(lo / aspect))];
}

// ----------------- Focus Emulation & FlipMute (anti-autoplay mute) -----------------

async function isForegroundTab(tab) {
  if (!tab?.active) return false;
  try {
    const win = await chrome.windows.get(tab.windowId);
    return !!win?.focused && win.state !== 'minimized';
  } catch {
    return false;
  }
}

function isMutedByUs(tab) {
  const mi = tab?.mutedInfo;
  return !!mi?.muted && mi.reason === 'extension' && mi.extensionId === chrome.runtime.id;
}

async function liftFlipMute(tab) {
  if (!tab?.id) return;
  mutedByUsTabs.delete(tab.id);
  if (isMutedByUs(tab)) {
    await chrome.tabs.update(tab.id, { muted: false }).catch(() => {});
  }
}

async function unmuteAfterFocusEmulation(tabId) {
  if (!mutedByUsTabs.has(tabId)) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.audible && !(await isForegroundTab(tab))) return;
    await liftFlipMute(tab);
  } catch {
    mutedByUsTabs.delete(tabId);
  }
}

function clearFlipMute(tabId) {
  flipMutePending.delete(tabId);
  const t = flipMuteTimers.get(tabId);
  if (t) { clearTimeout(t); flipMuteTimers.delete(tabId); }
}

async function muteForFocusEmulation(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.audible || tab.mutedInfo?.muted || (await isForegroundTab(tab))) return;
    if (!focusEmulatedTabs.has(tabId) || !flipMutePending.has(tabId)) return;
    await chrome.tabs.update(tabId, { muted: true });
    mutedByUsTabs.add(tabId);
    if (!focusEmulatedTabs.has(tabId) || !flipMutePending.has(tabId)) {
      await liftFlipMute(await chrome.tabs.get(tabId));
      return;
    }
    clearTimeout(flipMuteTimers.get(tabId));
    flipMuteTimers.set(tabId, setTimeout(() => {
      flipMuteTimers.delete(tabId);
      chrome.tabs.get(tabId).then((t) => { if (!t.audible) liftFlipMute(t); }).catch(() => {});
    }, 5000));
  } catch {}
}

function ensureFocusEmulation(tabId) {
  if (focusEmulatedTabs.has(tabId)) return;
  focusEmulatedTabs.add(tabId);
  flipMutePending.add(tabId);
  muteForFocusEmulation(tabId);
  cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {
    focusEmulatedTabs.delete(tabId);
    clearFlipMute(tabId);
    unmuteAfterFocusEmulation(tabId);
  });
}

async function endFocusEmulation(tabId) {
  clearFlipMute(tabId);
  if (!focusEmulatedTabs.delete(tabId)) return;
  await Promise.race([
    cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {}),
    sleep(1500),
  ]);
  if (!focusEmulatedTabs.has(tabId)) await unmuteAfterFocusEmulation(tabId);
}

// ----------------- Windows Background 16x16 Screencast Keep-Alive (exact Claude KW/ZW/YW/QW) -----------------

function startTinyScreencast(tabId) {
  cdp(tabId, 'Page.startScreencast', {
    format: 'jpeg',
    quality: 1,
    maxWidth: 16,
    maxHeight: 16,
    everyNthFrame: 30,
  }).catch(() => {});
}

function stopTinyScreencast(tabId) {
  cdp(tabId, 'Page.stopScreencast', {}).catch(() => {});
}

async function shouldUseBgScreencast(tabId) {
  if (isMacPlatform || !focusEmulatedTabs.has(tabId)) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    return win.state !== 'minimized' && !(tab.active && win.focused);
  } catch {
    return false;
  }
}

async function withWindowsBgScreencast(tabId, fn) {
  const useSc = await shouldUseBgScreencast(tabId);
  let release = null;
  if (useSc) {
    const entry = bgScreencastTabs.get(tabId) || { calls: 0, stopTimer: null };
    bgScreencastTabs.set(tabId, entry);
    if (entry.stopTimer) { clearTimeout(entry.stopTimer); entry.stopTimer = null; }
    entry.calls++;
    if (screencastPauseDepth === 0) startTinyScreencast(tabId);
    release = () => {
      entry.calls = Math.max(0, entry.calls - 1);
      if (entry.calls === 0) {
        entry.stopTimer = setTimeout(() => {
          bgScreencastTabs.delete(tabId);
          stopTinyScreencast(tabId);
        }, 1000);
      }
    };
  }
  try {
    return await fn();
  } finally {
    if (release) release();
  }
}

async function withScreencastPaused(fn) {
  screencastPauseDepth++;
  for (const tid of bgScreencastTabs.keys()) stopTinyScreencast(tid);
  try {
    return await fn();
  } finally {
    screencastPauseDepth = Math.max(0, screencastPauseDepth - 1);
    if (screencastPauseDepth === 0) {
      for (const [tid, entry] of bgScreencastTabs.entries()) {
        if (entry.calls > 0) startTinyScreencast(tid);
      }
    }
  }
}

// ----------------- Dialog Racing & Idle Auto-Detach -----------------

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

function normalizeNavUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (/^(https?|file|about|data|chrome|edge|chrome-extension):/i.test(url)) return url;
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$|\?|#)/i.test(url)) return `http://${url}`;
  return `https://${url}`;
}

function getOpenDialogError(tabId) {
  const st = tabState.get(tabId);
  if (st?.dialog) {
    return {
      tabId,
      dialogOpen: st.dialog,
      hint: 'A JavaScript alert/confirm/prompt dialog is currently open and blocking this page. Call handle_dialog first to accept or dismiss it.',
    };
  }
  return null;
}

function beginTabOp(tabId) {
  const st = getTabState(tabId);
  st.activeOps = (st.activeOps || 0) + 1;
  cancelIdleDetach(tabId);
}

function endTabOp(tabId) {
  const st = tabState.get(tabId);
  if (!st) return;
  st.activeOps = Math.max(0, (st.activeOps || 0) - 1);
  if (st.activeOps === 0 && st.attached) {
    scheduleIdleDetach(tabId);
  }
}

function scheduleIdleDetach(tabId) {
  const st = tabState.get(tabId);
  if (!st || !st.attached) return;
  if (st.activeOps > 0) return;
  if (st.idleDetachTimer) clearTimeout(st.idleDetachTimer);
  st.idleDetachTimer = setTimeout(async () => {
    st.idleDetachTimer = null;
    if (!st.attached || st.activeOps > 0) return;
    if (st.dialog) {
      st.detachOnceDialogCloses = true;
      return;
    }
    await detachDebugger(tabId);
  }, IDLE_DETACH_MS);
}

function cancelIdleDetach(tabId) {
  const st = tabState.get(tabId);
  if (st?.idleDetachTimer) {
    clearTimeout(st.idleDetachTimer);
    st.idleDetachTimer = null;
  }
  if (st) st.detachOnceDialogCloses = false;
}

async function detachDebugger(tabId) {
  const st = tabState.get(tabId);
  if (!st || !st.attached) return false;
  cancelIdleDetach(tabId);
  if (bgScreencastTabs.has(tabId)) {
    const e = bgScreencastTabs.get(tabId);
    if (e?.stopTimer) clearTimeout(e.stopTimer);
    bgScreencastTabs.delete(tabId);
    stopTinyScreencast(tabId);
  }
  await endFocusEmulation(tabId);
  st.attached = false;
  st.activeOps = 0;
  st.consoleEnabled = false;
  st.networkEnabled = false;
  st.domEnabled = false;
  st.dialog = null;
  st.dialogWaiters.clear();
  st.beforeunloadPolicy = null;
  st.indicatorActive = false;
  if (st.indicatorIdleTimer) { clearTimeout(st.indicatorIdleTimer); st.indicatorIdleTimer = null; }
  chrome.tabs.sendMessage(tabId, { type: 'AGY_HIDE_INDICATOR' }).catch(() => {});
  await chrome.debugger.detach({ tabId }).catch(() => {});
  return true;
}

// ----------------- Config, Icon & WebSocket Bridge -----------------

async function loadConfig() {
  try {
    const saved = await chrome.storage.local.get(['bridgeUrl', 'visualIndicator', 'autoTabGroup']);
    config = {
      bridgeUrl: saved.bridgeUrl || DEFAULT_CONFIG.bridgeUrl,
      visualIndicator: saved.visualIndicator !== undefined ? !!saved.visualIndicator : DEFAULT_CONFIG.visualIndicator,
      autoTabGroup: saved.autoTabGroup !== undefined ? !!saved.autoTabGroup : DEFAULT_CONFIG.autoTabGroup,
    };
  } catch {}
  return config;
}

const configReady = loadConfig();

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
    if (wsState === 'disconnected') ctx.globalAlpha = 0.5;
    ctx.drawImage(bmp, 0, 0, size, size);
    ctx.globalAlpha = 1.0;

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
  for (const fn of waiters) { try { fn(result); } catch {} }
}

function isValidBridgeUrl(url) {
  try {
    const u = new URL(String(url || '').trim());
    return u.protocol === 'ws:' || u.protocol === 'wss:';
  } catch { return false; }
}

async function connectBridge({ force = false } = {}) {
  if (!force && ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  await loadConfig();
  if (!force && ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (ws) {
    const old = ws;
    ws = null;
    old.onopen = old.onmessage = old.onerror = old.onclose = null;
    try { old.close(); } catch {}
  }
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
    if (ws !== socket) {
      try { socket.close(); } catch {}
      return;
    }
    wsState = 'connected';
    reconnectDelayMs = 1000;
    lastWsPongAt = Date.now();
    if (wsPingTimer) clearInterval(wsPingTimer);
    wsPingTimer = setInterval(() => {
      if (ws !== socket || socket.readyState !== WebSocket.OPEN) {
        clearInterval(wsPingTimer);
        wsPingTimer = null;
        return;
      }
      if (Date.now() - lastWsPongAt > 45000) {
        try { socket.close(); } catch {}
        return;
      }
      sendWs({ type: 'heartbeat', ts: Date.now() });
    }, 18000);
    updateBadge();
    resolveConnectWaiters({ ok: true, wsState, latencyMs: Math.max(1, Date.now() - startedAt) });
    await sessionReady.catch(() => {});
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
    if (ws !== socket) {
      try { socket.close(); } catch {}
      return;
    }
    lastWsPongAt = Date.now();
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'ping') { sendWs({ type: 'pong', ts: Date.now() }); return; }
    if (msg.type === 'pong') { return; }
    if (msg.type === 'tool_call') {
      const { id, tool, params } = msg;
      const controller = new AbortController();
      const myEpoch = stopEpoch;
      activeControllers.add(controller);
      activeToolCallCount += 1;
      emergencyStopped = false;
      try {
        await sessionReady.catch(() => {});
        await setGroupWorkingState(true);
        const result = await handleToolCall(tool, params || {}, { signal: controller.signal, epoch: myEpoch });
        sendWs({ type: 'tool_result', id, ok: true, result });
      } catch (err) {
        sendWs({ type: 'tool_result', id, ok: false, error: err?.message || String(err) });
      } finally {
        activeControllers.delete(controller);
        activeToolCallCount = Math.max(0, activeToolCallCount - 1);
        if (activeToolCallCount === 0) {
          await setGroupWorkingState(false);
        }
      }
    }
  };

  socket.onerror = () => {};
  socket.onclose = () => {
    if (ws !== socket) return;
    if (wsPingTimer) { clearInterval(wsPingTimer); wsPingTimer = null; }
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
    const done = (res) => { if (!settled) { settled = true; clearTimeout(timer); resolve(res); } };
    const timer = setTimeout(() => {
      wsConnectWaiters = wsConnectWaiters.filter((fn) => fn !== done);
      done({ ok: wsState === 'connected', wsState, error: wsState === 'connected' ? undefined : 'Connection timed out' });
    }, timeoutMs);
    wsConnectWaiters.push(done);
    reconnectDelayMs = 500;
    connectBridge({ force: true });
  });
}

chrome.alarms.create('agy-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'agy-keepalive') {
    if (!ws || ws.readyState !== WebSocket.OPEN) connectBridge();
    else sendWs({ type: 'heartbeat', ts: Date.now() });
  }
});

// Cleanup leftover focus emulation / mute / own stale debugger targets on service worker restart
function resetStaleStateOnStartup() {
  const myId = chrome.runtime.id;
  chrome.debugger.getTargets?.((targets) => {
    if (chrome.runtime.lastError || !targets) return;
    for (const t of targets) {
      if (t.attached && typeof t.tabId === 'number' && t.extensionId === myId) {
        cdp(t.tabId, 'Page.stopScreencast', {}).catch(() => {});
        cdp(t.tabId, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
        chrome.tabs.sendMessage(t.tabId, { type: 'AGY_HIDE_INDICATOR' }).catch(() => {});
        chrome.debugger.detach({ tabId: t.tabId }).catch(() => {});
      }
    }
  });
  chrome.tabs.query({ muted: true }).then((tabs) => {
    for (const t of tabs) {
      if (t.id && !focusEmulatedTabs.has(t.id) && isMutedByUs(t)) {
        mutedByUsTabs.add(t.id);
        unmuteAfterFocusEmulation(t.id);
      }
    }
  }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => { resetStaleStateOnStartup(); configReady.then(() => connectBridge()); });
chrome.runtime.onStartup.addListener(() => { resetStaleStateOnStartup(); configReady.then(() => connectBridge()); });
resetStaleStateOnStartup();
configReady.then(() => connectBridge());

chrome.tabs.onActivated.addListener(({ tabId }) => {
  unmuteAfterFocusEmulation(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading') {
    const st = tabState.get(tabId);
    if (st) {
      st.dialog = null;
      st.dialogWaiters.clear();
      st.lastShot = null;
    }
    clearFlipMute(tabId);
    unmuteAfterFocusEmulation(tabId);
  } else if (info.audible === false && (!focusEmulatedTabs.has(tabId) || !flipMutePending.has(tabId))) {
    unmuteAfterFocusEmulation(tabId);
  }
});

chrome.tabs.onCreated.addListener(async (tab) => {
  if (!config.autoTabGroup || !tab.id) return;
  if (tab.openerTabId && agentTabIds.has(tab.openerTabId) && agentGroupId !== null) {
    try {
      await chrome.tabs.group({ tabIds: [tab.id], groupId: agentGroupId });
      await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
      agentTabIds.add(tab.id);
      persistAgentSession();
    } catch {}
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  cancelIdleDetach(tabId);
  clearFlipMute(tabId);
  mutedByUsTabs.delete(tabId);
  focusEmulatedTabs.delete(tabId);
  bgScreencastTabs.delete(tabId);
  tabState.delete(tabId);
  agentTabIds.delete(tabId);
  if (agentTabId === tabId) {
    const next = agentTabIds.values().next();
    agentTabId = next.done ? null : next.value;
  }
  persistAgentSession();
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
    const existing = st.networkById.get(params.requestId);
    if (existing) {
      // Redirect reuses requestId: update entry instead of leaking an orphan
      existing.url = params.request?.url || existing.url;
      existing.method = params.request?.method || existing.method;
      existing.redirected = true;
      existing.ts = Date.now();
    } else {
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
    if (st.downloads.length > 50) {
      const removed = st.downloads.shift();
      if (removed?.guid) st.downloadsByGuid.delete(removed.guid);
    }
  } else if (method === 'Page.downloadProgress') {
    const dl = st.downloadsByGuid.get(params.guid);
    if (dl) {
      dl.state = params.state;
      dl.receivedBytes = params.receivedBytes;
      dl.totalBytes = params.totalBytes;
    }
  } else if (method === 'Page.javascriptDialogOpening') {
    if (params.type === 'beforeunload' && st.beforeunloadPolicy) {
      const accept = st.beforeunloadPolicy === 'accept';
      st.beforeunloadOutcome = { action: accept ? 'accepted' : 'dismissed', url: params.url || '', ts: Date.now() };
      st.beforeunloadPolicy = null;
      cdp(tabId, 'Page.handleJavaScriptDialog', { accept }).catch(() => {});
      return;
    }
    st.dialog = { type: params.type, message: params.message, defaultPrompt: params.defaultPrompt, url: params.url };
    for (const fn of [...st.dialogWaiters]) { try { fn(st.dialog); } catch {} }
    st.dialogWaiters.clear();
  } else if (method === 'Page.javascriptDialogClosed') {
    st.dialog = null;
    if (st.detachOnceDialogCloses) {
      st.detachOnceDialogCloses = false;
      detachDebugger(tabId).catch(() => {});
    }
  }
});

chrome.debugger.onDetach.addListener((source) => {
  const tid = source.tabId;
  if (!tid) return;
  const st = tabState.get(tid);
  if (st) {
    st.attached = false;
    st.activeOps = 0;
    st.consoleEnabled = false;
    st.networkEnabled = false;
    st.domEnabled = false;
    st.dialog = null;
    st.dialogWaiters.clear();
    st.beforeunloadPolicy = null;
    st.indicatorActive = false;
    if (st.indicatorIdleTimer) { clearTimeout(st.indicatorIdleTimer); st.indicatorIdleTimer = null; }
    cancelIdleDetach(tid);
    chrome.tabs.sendMessage(tid, { type: 'AGY_HIDE_INDICATOR' }).catch(() => {});
  }
  clearFlipMute(tid);
  if (focusEmulatedTabs.delete(tid)) unmuteAfterFocusEmulation(tid);
  bgScreencastTabs.delete(tid);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'STATIC_INDICATOR_HEARTBEAT') {
    const tid = sender?.tab?.id;
    const st = tid ? tabState.get(tid) : null;
    const alive = wsState === 'connected' && !emergencyStopped && Boolean(st?.indicatorActive);
    sendResponse({ success: alive });
    return;
  }
  if (msg.type === 'EMERGENCY_STOP') {
    emergencyStopped = true;
    stopEpoch += 1;
    // Notify bridge BEFORE aborting local controllers so emergency_stop always precedes any late tool_result frames!
    sendWs({ type: 'emergency_stop', ts: Date.now() });
    for (const ctrl of [...activeControllers]) {
      try { ctrl.abort(new Error('Aborted by user Emergency Stop')); } catch {}
    }
    activeControllers.clear();
    detachAllDebuggers()
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (msg.type === 'GET_STATUS') {
    Promise.all([configReady, sessionReady]).then(() => {
      const attachedTabs = [];
      for (const [tid, st] of tabState.entries()) if (st.attached) attachedTabs.push(tid);
      sendResponse({
        wsState, config, attachedTabs,
        agentTabCount: agentTabIds.size, agentGroupId, agentTabId, emergencyStopped,
        version: chrome.runtime.getManifest().version,
      });
    });
    return true;
  }
  if (msg.type === 'UPDATE_CONFIG') {
    configReady.then(() => {
      const incoming = msg.config || {};
      const nextUrl = incoming.bridgeUrl !== undefined ? String(incoming.bridgeUrl).trim() : config.bridgeUrl;
      if (!isValidBridgeUrl(nextUrl)) {
        sendResponse({ ok: false, error: 'URL must start with ws:// or wss://' });
        return;
      }
      const next = { ...config, ...incoming, bridgeUrl: nextUrl };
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
      }).catch((err) => sendResponse({ ok: false, error: err?.message || 'Failed to save config' }));
    });
    return true;
  }
  if (msg.type === 'RECONNECT') {
    reconnectAndWait(3000).then((conn) => sendResponse(conn));
    return true;
  }
});

// ----------------- Tab Group & Debugger Lifecycle (On-Demand + 20s Idle Auto-Detach) -----------------

async function setGroupWorkingState(working) {
  if (agentGroupId === null) return;
  try {
    await chrome.tabGroups.update(agentGroupId, {
      title: working ? '✦ Antigravity' : 'Antigravity',
      color: 'orange',
    });
  } catch {
    agentGroupId = null;
    persistAgentSession();
  }
}

async function ensureAgentTabGroupAndTab({ url = 'about:blank', active = false } = {}) {
  let targetWindowId = undefined;
  if (agentGroupId !== null) {
    try {
      const grp = await chrome.tabGroups.get(agentGroupId);
      targetWindowId = grp.windowId;
    } catch {
      agentGroupId = null;
    }
  }
  const normalizedUrl = url === 'about:blank' ? 'about:blank' : normalizeNavUrl(url);
  const createOpts = { url: normalizedUrl, active };
  if (typeof targetWindowId === 'number') createOpts.windowId = targetWindowId;
  const tab = await chrome.tabs.create(createOpts);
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
        await chrome.tabGroups.update(agentGroupId, { title: 'Antigravity', color: 'orange', collapsed: false });
      } catch {}
    }
    await persistAgentSession();
  }
  return tab;
}

async function resolveTabId(tabId) {
  await sessionReady.catch(() => {});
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
        await persistAgentSession();
        return agentTabId;
      }
    } catch { agentGroupId = null; }
  }
  const created = await ensureAgentTabGroupAndTab({ url: 'about:blank', active: false });
  return created.id;
}

// Claude-parity: on-demand domains (console / network / dom enabled ONLY when requested!), protected page check, DevTools conflict detection, 20s idle detach!
async function ensureDebugger(tabId, { needConsole = false, needNetwork = false, needDom = false, signal = null } = {}) {
  checkStopped(signal);
  const st = getTabState(tabId);
  cancelIdleDetach(tabId);

  const tab = await chrome.tabs.get(tabId);
  const protectedScheme = getProtectedScheme(tab.url);
  if (protectedScheme) {
    throw new Error(`chrome_protected_page: Cannot attach debugger to ${protectedScheme}// pages. Navigate to a regular web page (http:// or https://) first.`);
  }

  if (!st.attached) {
    if (!st.attachPromise) {
      st.attachPromise = (async () => {
        await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
        try {
          await chrome.debugger.attach({ tabId }, '1.3');
        } catch (err) {
          const msg = String(err?.message || err);
          if (msg.includes('Another debugger is already attached')) {
            const targets = await new Promise((resolve) => chrome.debugger.getTargets((t) => resolve(t || [])));
            const ownTarget = targets.find((t) => t.tabId === tabId && t.attached && t.extensionId === chrome.runtime.id);
            if (!ownTarget) {
              throw new Error('Another debugger (e.g. Chrome/Edge DevTools) is attached to this tab. Close DevTools on this tab or use an Antigravity background tab.');
            }
          } else {
            throw err;
          }
        }
        st.attached = true;
        await cdp(tabId, 'Page.enable').catch(() => {});
        ensureFocusEmulation(tabId);
      })().finally(() => { st.attachPromise = null; });
    }
    await st.attachPromise;
  } else {
    ensureFocusEmulation(tabId);
  }

  checkStopped(signal);
  // Lazily enable optional CDP domains only when needed
  const enables = [];
  if (needConsole && !st.consoleEnabled) {
    st.consoleEnabled = true;
    // Clear existing logs on re-enable to avoid Chromium replaying duplicate buffered console entries
    st.consoleLogs = [];
    enables.push(cdp(tabId, 'Runtime.enable').catch(() => { st.consoleEnabled = false; }));
  }
  if (needNetwork && !st.networkEnabled) {
    st.networkEnabled = true;
    enables.push(cdp(tabId, 'Network.enable', { maxPostDataSize: 65536 }).catch(() => { st.networkEnabled = false; }));
  }
  if (needDom && !st.domEnabled) {
    st.domEnabled = true;
    enables.push(cdp(tabId, 'DOM.enable').catch(() => { st.domEnabled = false; }));
  }
  if (enables.length) await Promise.all(enables);

  if (st.activeOps === 0) scheduleIdleDetach(tabId);
  return st;
}

async function detachAllDebuggers() {
  let detachedCount = 0;
  const hiddenTabs = new Set();
  for (const [tid, st] of tabState.entries()) {
    st.indicatorActive = false;
    if (st.attached) {
      await detachDebugger(tid);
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
        window.__agyBridge && window.__agyBridgeVersion === '3.0' &&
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

async function sendIndicator(tabId, payload, signal = null) {
  const isHide = payload.type === 'AGY_HIDE_INDICATOR';
  if (!isHide && (signal?.aborted || emergencyStopped)) return null;
  const st = getTabState(tabId);
  // If a JS alert/confirm/prompt is open, the renderer main thread is frozen and sendMessage will hang indefinitely!
  if (st.dialog) return null;
  if (payload.type === 'AGY_SHOW_INDICATOR' || payload.type === 'AGY_MOVE_CURSOR') {
    st.indicatorActive = true;
    if (st.indicatorIdleTimer) clearTimeout(st.indicatorIdleTimer);
    st.indicatorIdleTimer = setTimeout(() => {
      st.indicatorIdleTimer = null;
      if (st.indicatorActive) {
        st.indicatorActive = false;
        chrome.tabs.sendMessage(tabId, { type: 'AGY_HIDE_INDICATOR' }).catch(() => {});
      }
    }, IDLE_DETACH_MS);
  } else if (isHide) {
    st.indicatorActive = false;
    if (st.indicatorIdleTimer) { clearTimeout(st.indicatorIdleTimer); st.indicatorIdleTimer = null; }
  }
  const msg = { ...payload, enabled: config.visualIndicator };
  const msgTimeoutMs = payload.waitForGlide ? 2500 : 1000;
  const sendWithTimeout = () => Promise.race([
    chrome.tabs.sendMessage(tabId, msg),
    new Promise((resolve) => setTimeout(() => resolve(null), msgTimeoutMs)),
  ]);
  try {
    return await sendWithTimeout();
  } catch (err) {
    if (!isHide && !st.dialog && /Receiving end does not exist/i.test(String(err?.message || err))) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId, allFrames: false },
          files: ['content/visual-indicator.js'],
        });
        if (signal?.aborted || emergencyStopped || st.dialog) return null;
        return await sendWithTimeout();
      } catch {
        return null;
      }
    }
    return null;
  }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function checkStopped(signal = null) {
  if (signal?.aborted || emergencyStopped) {
    throw new Error('Aborted by user Emergency Stop');
  }
}

function abortableSleep(ms, signal = null) {
  if (ms <= 0) {
    checkStopped(signal);
    return Promise.resolve();
  }
  checkStopped(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted by user Emergency Stop'));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (emergencyStopped) reject(new Error('Aborted by user Emergency Stop'));
      else resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

// ----------------- Key Mapping for CDP (Claude ASCII keyDown/keyUp parity) -----------------

const KEY_DEFS = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', vk: 32, text: ' ' },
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
  '-': { key: '-', code: 'Minus', vk: 189, text: '-' },
  '_': { key: '_', code: 'Minus', vk: 189, text: '_' },
  '=': { key: '=', code: 'Equal', vk: 187, text: '=' },
  '+': { key: '+', code: 'Equal', vk: 187, text: '+' },
  '[': { key: '[', code: 'BracketLeft', vk: 219, text: '[' },
  '{': { key: '{', code: 'BracketLeft', vk: 219, text: '{' },
  ']': { key: ']', code: 'BracketRight', vk: 221, text: ']' },
  '}': { key: '}', code: 'BracketRight', vk: 221, text: '}' },
  '\\': { key: '\\', code: 'Backslash', vk: 220, text: '\\' },
  '|': { key: '|', code: 'Backslash', vk: 220, text: '|' },
  ';': { key: ';', code: 'Semicolon', vk: 186, text: ';' },
  ':': { key: ':', code: 'Semicolon', vk: 186, text: ':' },
  "'": { key: "'", code: 'Quote', vk: 222, text: "'" },
  '"': { key: '"', code: 'Quote', vk: 222, text: '"' },
  ',': { key: ',', code: 'Comma', vk: 188, text: ',' },
  '<': { key: '<', code: 'Comma', vk: 188, text: '<' },
  '.': { key: '.', code: 'Period', vk: 190, text: '.' },
  '>': { key: '>', code: 'Period', vk: 190, text: '>' },
  '/': { key: '/', code: 'Slash', vk: 191, text: '/' },
  '?': { key: '?', code: 'Slash', vk: 191, text: '?' },
  '`': { key: '`', code: 'Backquote', vk: 192, text: '`' },
  '~': { key: '~', code: 'Backquote', vk: 192, text: '~' },
  '!': { key: '!', code: 'Digit1', vk: 49, text: '!' },
  '@': { key: '@', code: 'Digit2', vk: 50, text: '@' },
  '#': { key: '#', code: 'Digit3', vk: 51, text: '#' },
  '$': { key: '$', code: 'Digit4', vk: 52, text: '$' },
  '%': { key: '%', code: 'Digit5', vk: 53, text: '%' },
  '^': { key: '^', code: 'Digit6', vk: 54, text: '^' },
  '&': { key: '&', code: 'Digit7', vk: 55, text: '&' },
  '*': { key: '*', code: 'Digit8', vk: 56, text: '*' },
  '(': { key: '(', code: 'Digit9', vk: 57, text: '(' },
  ')': { key: ')', code: 'Digit0', vk: 48, text: ')' },
  f1: { key: 'F1', code: 'F1', vk: 112 }, f2: { key: 'F2', code: 'F2', vk: 113 },
  f3: { key: 'F3', code: 'F3', vk: 114 }, f4: { key: 'F4', code: 'F4', vk: 115 },
  f5: { key: 'F5', code: 'F5', vk: 116 }, f6: { key: 'F6', code: 'F6', vk: 117 },
  f7: { key: 'F7', code: 'F7', vk: 118 }, f8: { key: 'F8', code: 'F8', vk: 119 },
  f9: { key: 'F9', code: 'F9', vk: 120 }, f10: { key: 'F10', code: 'F10', vk: 121 },
  f11: { key: 'F11', code: 'F11', vk: 122 }, f12: { key: 'F12', code: 'F12', vk: 123 },
  shift: { key: 'Shift', code: 'ShiftLeft', vk: 16 },
  control: { key: 'Control', code: 'ControlLeft', vk: 17 },
  ctrl: { key: 'Control', code: 'ControlLeft', vk: 17 },
  alt: { key: 'Alt', code: 'AltLeft', vk: 18 },
  option: { key: 'Alt', code: 'AltLeft', vk: 18 },
  meta: { key: 'Meta', code: 'MetaLeft', vk: 91 },
  cmd: { key: 'Meta', code: 'MetaLeft', vk: 91 },
  command: { key: 'Meta', code: 'MetaLeft', vk: 91 },
  super: { key: 'Meta', code: 'MetaLeft', vk: 91 },
  win: { key: 'Meta', code: 'MetaLeft', vk: 91 },
};

const MOD_BITS = {
  alt: 1, option: 1, ctrl: 2, control: 2,
  meta: 4, cmd: 4, command: 4, super: 4, win: 4, shift: 8,
};

const MAC_EDIT_COMMANDS = {
  a: 'selectAll',
  c: 'copy',
  v: 'paste',
  x: 'cut',
  z: 'undo',
  y: 'redo',
};

function requiresShiftChar(ch) {
  return '~!@#$%^&*()_+{}|:"<>?'.includes(ch) || (ch >= 'A' && ch <= 'Z');
}

function getAsciiKeyDef(ch) {
  if (Object.prototype.hasOwnProperty.call(KEY_DEFS, ch)) return KEY_DEFS[ch];
  if (ch.length === 1) {
    const upper = ch.toUpperCase();
    if (upper >= 'A' && upper <= 'Z') return { key: ch, code: `Key${upper}`, vk: upper.charCodeAt(0), text: ch };
    if (ch >= '0' && ch <= '9') return { key: ch, code: `Digit${ch}`, vk: ch.charCodeAt(0), text: ch };
  }
  return null;
}

function parseKeyCombo(combo) {
  const s = String(combo ?? '');
  if (s === ' ') return { ...KEY_DEFS[' '], modifiers: 0 };
  if (s === '+') return { ...KEY_DEFS['+'], modifiers: 8 };
  const parts = s.endsWith('++')
    ? [...s.slice(0, -2).split('+').map((p) => p.trim()).filter(Boolean), '+']
    : s.split('+').map((p) => p.trim()).filter(Boolean);
  let modifiers = 0, mainToken = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const low = p.toLowerCase();
    if (MOD_BITS[low] && i < parts.length - 1) modifiers |= MOD_BITS[low];
    else mainToken = p;
  }
  const hasNonShiftMod = (modifiers & (1 | 2 | 4)) !== 0;
  const lowMain = mainToken.toLowerCase();
  let def = KEY_DEFS[lowMain] ? { ...KEY_DEFS[lowMain], modifiers } : null;
  if (!def) {
    const ascii = getAsciiKeyDef(mainToken);
    if (ascii) {
      let keyVal = ascii.key;
      let textVal = ascii.text;
      if (modifiers === 8 && keyVal.length === 1 && keyVal >= 'a' && keyVal <= 'z') {
        keyVal = keyVal.toUpperCase();
        textVal = keyVal;
      }
      def = { ...ascii, key: keyVal, text: hasNonShiftMod ? undefined : textVal, modifiers };
    } else {
      def = { key: mainToken, code: mainToken, vk: 0, modifiers };
    }
  } else if (hasNonShiftMod) {
    delete def.text;
  }
  if (isMacPlatform && (modifiers & 4) && !(modifiers & (1 | 2)) && MAC_EDIT_COMMANDS[lowMain]) {
    def.commands = [(modifiers & 8) && lowMain === 'z' ? 'redo' : MAC_EDIT_COMMANDS[lowMain]];
  }
  return def;
}

function modifiersToMask(mods) {
  if (!mods) return 0;
  const arr = Array.isArray(mods) ? mods : String(mods).split('+');
  let mask = 0;
  for (const m of arr) { const bit = MOD_BITS[String(m).trim().toLowerCase()]; if (bit) mask |= bit; }
  return mask;
}

// ----------------- Screenshot Pipeline (Token Budget + scale + clip.scale + Adaptive JPEG + Sensitive Mask) -----------------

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

async function encodeAdaptiveJpeg(canvas, initialQuality = INITIAL_JPEG_QUALITY) {
  let q = Math.max(MIN_JPEG_QUALITY, Math.min(1, initialQuality));
  let blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
  let b64 = await blobToBase64(blob);
  while (b64.length > MAX_BASE64_CHARS && q > MIN_JPEG_QUALITY) {
    q = Math.max(MIN_JPEG_QUALITY, Number((q - JPEG_QUALITY_STEP).toFixed(2)));
    blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
    b64 = await blobToBase64(blob);
  }
  return { b64, blob, quality: q };
}

async function captureCdpWithBackgroundWake(tabId, cdpParams, signal = null) {
  let answered = false;
  let nudgePromise = null;
  const nudgeTimer = setTimeout(() => {
    if (answered || signal?.aborted) return;
    nudgePromise = (async () => {
      try {
        await cdp(tabId, 'Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 16, maxHeight: 16, everyNthFrame: 1 });
        if (answered || signal?.aborted) return;
        await cdp(tabId, 'Runtime.evaluate', { expression: 'void document.documentElement.offsetHeight' });
        await sleep(140);
      } catch {} finally {
        if (!answered) {
          await cdp(tabId, 'Page.stopScreencast').catch(() => {});
        }
      }
    })();
  }, 900);
  try {
    const res = await Promise.race([
      cdpRaceDialog(tabId, 'Page.captureScreenshot', cdpParams),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Page.captureScreenshot timed out after 15s')), 15000)),
    ]);
    answered = true;
    return res;
  } finally {
    answered = true;
    clearTimeout(nudgeTimer);
    if (nudgePromise) await nudgePromise.catch(() => {});
  }
}

async function captureAndScale(tabId, { scale, maxWidth, maxHeight, format = 'jpeg', quality, updateContext = true, signal = null } = {}) {
  checkStopped(signal);
  const dlgErr = getOpenDialogError(tabId);
  if (dlgErr) return dlgErr;

  beginTabOp(tabId);
  try {
    const st = await ensureDebugger(tabId, { signal });
    await ensureContentScripts(tabId).catch(() => {});

    const effScale = (typeof scale === 'number' && scale >= 0.1 && scale <= 1) ? scale : 1;
    const captureFormat = format === 'png' ? 'png' : 'jpeg';
    const initQuality = typeof quality === 'number'
      ? Math.max(0.1, Math.min(1, quality > 1 ? quality / 100 : quality))
      : INITIAL_JPEG_QUALITY;

    const hideRes = await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT' }, signal);
    if (!hideRes?.hidden) await abortableSleep(20, signal);

    let shotData, metrics, sensitiveRects = [];
    try {
      const probeRes = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => ({
          w: window.innerWidth || 1280,
          h: window.innerHeight || 720,
          dpr: window.devicePixelRatio || 1,
          scrollX: window.scrollX || 0,
          scrollY: window.scrollY || 0,
          sensitiveRects: window.__agyBridge ? window.__agyBridge.getSensitiveRects() : [],
        }),
      }).catch(() => null);
      metrics = probeRes?.[0]?.result || { w: 1280, h: 720, dpr: 1, scrollX: 0, scrollY: 0, sensitiveRects: [] };
      sensitiveRects = Array.isArray(metrics.sensitiveRects) ? metrics.sensitiveRects : [];

      const vpW = Math.max(1, metrics.w);
      const vpH = Math.max(1, metrics.h);
      const dpr = metrics.dpr || 1;
      const physW = Math.round(vpW * dpr);
      const physH = Math.round(vpH * dpr);

      let [frameW, frameH] = computeTokenBudgetDims(physW, physH, TOKEN_RESIZE);
      if (typeof maxWidth === 'number' && maxWidth > 0 && frameW > maxWidth) {
        const r = maxWidth / frameW;
        frameW = Math.max(1, Math.round(frameW * r));
        frameH = Math.max(1, Math.round(frameH * r));
      }
      if (typeof maxHeight === 'number' && maxHeight > 0 && frameH > maxHeight) {
        const r = maxHeight / frameH;
        frameW = Math.max(1, Math.round(frameW * r));
        frameH = Math.max(1, Math.round(frameH * r));
      }

      const outW = Math.max(1, Math.round(frameW * effScale));
      const outH = Math.max(1, Math.round(frameH * effScale));

      // Only use clip.scale fast path when DPR === 1 so zoom fidelity & HiDPI coords stay exact
      const useClipFastPath = dpr === 1 && sensitiveRects.length === 0 && captureFormat === 'jpeg' && effScale === 1 && Math.abs(outW - vpW) <= 2;
      const cdpParams = {
        format: captureFormat,
        ...(captureFormat === 'jpeg' ? { quality: Math.round(initQuality * 100) } : {}),
        captureBeyondViewport: false,
        fromSurface: true,
      };
      if (useClipFastPath) {
        cdpParams.clip = { x: metrics.scrollX, y: metrics.scrollY, width: vpW, height: vpH, scale: 1 };
      }

      const shotRes = await withScreencastPaused(() => captureCdpWithBackgroundWake(tabId, cdpParams, signal));
      if (shotRes?.__dialogOpen) {
        return { tabId, dialogOpen: shotRes.__dialogOpen, hint: 'A JS dialog opened during screenshot. Call handle_dialog first.' };
      }
      shotData = shotRes.data;

      const outMime = captureFormat === 'png' ? 'image/png' : 'image/jpeg';
      const rawBlob = base64ToBlob(shotData, outMime);
      const bitmap = await createImageBitmap(rawBlob);
      const rawW = bitmap.width;
      const rawH = bitmap.height;

      // Security fix (C5): mask sensitive inputs at FULL resolution before storing fullBlob for zoom/upload_image!
      let safeFullBlob = rawBlob;
      if (sensitiveRects.length > 0) {
        const fullCanvas = new OffscreenCanvas(rawW, rawH);
        const fctx = fullCanvas.getContext('2d');
        fctx.drawImage(bitmap, 0, 0, rawW, rawH);
        fctx.fillStyle = '#808080';
        for (const r of sensitiveRects) {
          fctx.fillRect(r.x * rawW, r.y * rawH, r.width * rawW, r.height * rawH);
        }
        safeFullBlob = await fullCanvas.convertToBlob({ type: outMime, quality: captureFormat === 'jpeg' ? 0.92 : undefined });
      }

      let finalB64 = shotData;
      let finalW = rawW;
      let finalH = rawH;

      const needsCanvas = sensitiveRects.length > 0
        || Math.abs(rawW - outW) > 2
        || Math.abs(rawH - outH) > 2
        || (captureFormat === 'jpeg' && shotData.length > MAX_BASE64_CHARS);

      if (needsCanvas) {
        const canvas = new OffscreenCanvas(outW, outH);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, outW, outH);
        if (sensitiveRects.length > 0) {
          ctx.fillStyle = '#808080';
          for (const r of sensitiveRects) {
            ctx.fillRect(r.x * outW, r.y * outH, r.width * outW, r.height * outH);
          }
        }
        if (captureFormat === 'png') {
          const outBlob = await canvas.convertToBlob({ type: 'image/png' });
          finalB64 = await blobToBase64(outBlob);
        } else {
          const enc = await encodeAdaptiveJpeg(canvas, initQuality);
          finalB64 = enc.b64;
        }
        finalW = outW;
        finalH = outH;
      }
      bitmap.close();

      const curTabForMeta = await chrome.tabs.get(tabId).catch(() => null);
      const shotMeta = {
        fullBlob: safeFullBlob,
        fullW: rawW,
        fullH: rawH,
        frameW,
        frameH,
        imgW: finalW,
        imgH: finalH,
        vpW,
        vpH,
        scrollX: metrics.scrollX || 0,
        scrollY: metrics.scrollY || 0,
        url: curTabForMeta?.url || '',
        scale: effScale,
        scaleToVpX: vpW / frameW,
        scaleToVpY: vpH / frameH,
        scaleToFullX: rawW / frameW,
        scaleToFullY: rawH / frameH,
        mimeType: outMime,
      };

      if (updateContext) {
        if (activeBatchPendingShots && st.lastShot) {
          activeBatchPendingShots.set(tabId, shotMeta);
        } else {
          st.lastShot = shotMeta;
        }
      }

      if (recorder.recording) {
        recorder.frames.push({
          ts: Date.now(), action: { type: 'screenshot', description: 'Screenshot' },
          tabId, mimeType: outMime, imageBase64: finalB64, vpW, vpH,
        });
        if (recorder.frames.length > recorder.maxFrames) recorder.frames.shift();
      }

      return {
        tabId,
        imageBase64: finalB64,
        mimeType: outMime,
        imageWidth: finalW,
        imageHeight: finalH,
        frameWidth: frameW,
        frameHeight: frameH,
        scale: effScale,
        viewportWidth: vpW,
        viewportHeight: vpH,
        sensitiveMaskedCount: sensitiveRects.length || undefined,
        scaleToViewportX: shotMeta.scaleToVpX,
        scaleToViewportY: shotMeta.scaleToVpY,
      };
    } finally {
      await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' }, signal);
    }
  } finally {
    endTabOp(tabId);
  }
}

async function zoomRegion(tabId, region, { scale = 1, maxWidth = 1280, format = 'png', quality = 92 } = {}) {
  const st = getTabState(tabId);
  const ls = st.lastShot || activeBatchPendingShots?.get(tabId);
  if (!ls) throw new Error('No screenshot cached for this tab. Take a screenshot first.');
  if (!Array.isArray(region) || region.length !== 4 || !region.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new Error('region must be 4 finite numbers [x0, y0, x1, y1]');
  }
  const x0 = Math.max(0, Math.min(ls.fullW - 1, Math.floor(region[0] * ls.scaleToFullX)));
  const y0 = Math.max(0, Math.min(ls.fullH - 1, Math.floor(region[1] * ls.scaleToFullY)));
  const x1 = Math.max(x0 + 1, Math.min(ls.fullW, Math.ceil(region[2] * ls.scaleToFullX)));
  const y1 = Math.max(y0 + 1, Math.min(ls.fullH, Math.ceil(region[3] * ls.scaleToFullY)));
  const cw = x1 - x0, ch = y1 - y0;

  const bitmap = await createImageBitmap(ls.fullBlob);
  let [outW, outH] = computeTokenBudgetDims(cw, ch, TOKEN_RESIZE);
  if (maxWidth > 0 && Math.max(outW, outH) > maxWidth) {
    const r = maxWidth / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * r));
    outH = Math.max(1, Math.round(outH * r));
  }
  const effScale = (typeof scale === 'number' && scale >= 0.1 && scale <= 1) ? scale : 1;
  outW = Math.max(1, Math.round(outW * effScale));
  outH = Math.max(1, Math.round(outH * effScale));

  const canvas = new OffscreenCanvas(outW, outH);
  canvas.getContext('2d').drawImage(bitmap, x0, y0, cw, ch, 0, 0, outW, outH);
  bitmap.close();

  const outMime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const normQ = typeof quality === 'number' ? Math.max(0.2, Math.min(1, quality > 1 ? quality / 100 : quality)) : 0.92;
  const outBlob = await canvas.convertToBlob({
    type: outMime,
    quality: format === 'jpeg' ? normQ : undefined,
  });

  return {
    tabId, imageBase64: await blobToBase64(outBlob), mimeType: outMime,
    cropWidth: outW, cropHeight: outH, region,
    coordinateFrame: { width: ls.frameW, height: ls.frameH },
  };
}

function recordActionFrame(tabId, actionObj) {
  if (!recorder.recording) return;
  const st = tabState.get(tabId);
  const prev = recorder.frames[recorder.frames.length - 1];
  if (prev && prev.imageBase64) {
    recorder.frames.push({
      ts: Date.now(), action: actionObj, tabId,
      mimeType: prev.mimeType, imageBase64: prev.imageBase64,
      vpW: st?.lastShot?.vpW || prev.vpW || 1280,
      vpH: st?.lastShot?.vpH || prev.vpH || 720,
    });
    if (recorder.frames.length > recorder.maxFrames) recorder.frames.shift();
  }
}

async function renderGifExport(options = {}) {
  const showClicks = options.showClickIndicators !== false;
  const showDrags = options.showDragPaths !== false;
  const showLabels = options.showActionLabels !== false;
  const showProgress = options.showProgressBar !== false;
  const showWatermark = options.showWatermark !== false;

  const width = 640;
  const firstBmp = await createImageBitmap(base64ToBlob(recorder.frames[0].imageBase64, recorder.frames[0].mimeType || 'image/jpeg'));
  const height = Math.max(1, Math.round((firstBmp.height / Math.max(1, firstBmp.width)) * width));
  firstBmp.close();

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const encodedFrames = [];

  for (let i = 0; i < recorder.frames.length; i++) {
    const f = recorder.frames[i];
    const bmp = await createImageBitmap(base64ToBlob(f.imageBase64, f.mimeType || 'image/jpeg'));
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bmp, 0, 0, width, height);
    bmp.close();

    const sx = width / Math.max(1, f.vpW || width);
    const sy = height / Math.max(1, f.vpH || height);
    const act = f.action || {};

    if (showClicks && act.coordinate && String(act.type || '').includes('click')) {
      const cx = act.coordinate[0] * sx;
      const cy = act.coordinate[1] * sy;
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(198, 97, 63, 0.35)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#C6613F';
      ctx.stroke();
    }
    if (showDrags && act.type === 'left_click_drag' && act.start_coordinate && act.coordinate) {
      const x1 = act.start_coordinate[0] * sx, y1 = act.start_coordinate[1] * sy;
      const x2 = act.coordinate[0] * sx, y2 = act.coordinate[1] * sy;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#EF4444';
      ctx.stroke();
    }
    if (showLabels && act.description) {
      ctx.fillStyle = 'rgba(20, 20, 19, 0.82)';
      ctx.fillRect(10, height - 34, Math.min(width - 20, act.description.length * 8 + 20), 24);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(act.description.slice(0, 50), 18, height - 18);
    }
    if (showProgress) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, height - 4, width, 4);
      ctx.fillStyle = '#C6613F';
      ctx.fillRect(0, height - 4, Math.round(((i + 1) / recorder.frames.length) * width), 4);
    }
    if (showWatermark) {
      ctx.fillStyle = 'rgba(20, 20, 19, 0.65)';
      ctx.fillRect(width - 96, 8, 88, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '11px sans-serif';
      ctx.fillText('Antigravity', width - 86, 22);
    }

    const imgData = ctx.getImageData(0, 0, width, height);
    encodedFrames.push({ rgba: imgData.data, delayCs: 75 });
  }

  return encodeGif(encodedFrames, width, height);
}

async function capturePageDiff(tabId, { settleMs = 250, filter = 'interactive', signal = null } = {}) {
  if (settleMs > 0) await abortableSleep(Math.min(10000, settleMs), signal);
  checkStopped(signal);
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
      mode: r.mode, stateId: r.stateId,
      addedCount: r.addedCount, removedCount: r.removedCount, changedCount: r.changedCount,
      diff: r.diff ?? r.tree,
    };
  } catch { return null; }
}

async function resolvePoint(tabId, params, { checkCoordStale = false } = {}) {
  if (params.ref) {
    await ensureContentScripts(tabId);
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: (ref) => window.__agyBridge ? window.__agyBridge.getElementCenter(ref, { scrollIntoView: true }) : { error: 'Content script unavailable on this page' },
      args: [params.ref],
    });
    const info = res?.[0]?.result;
    if (!info || info.error) throw new Error(info?.error || `Failed to resolve ref '${params.ref}'`);
    return {
      x: info.x,
      y: info.y,
      label: info.name || info.role || params.ref,
      disabled: info.disabled,
      covered: info.covered,
      coveredBy: info.coveredBy,
      ref: params.ref,
    };
  }
  if (Array.isArray(params.coordinate) && params.coordinate.length === 2) {
    const st = getTabState(tabId);
    const [cx, cy] = params.coordinate;
    if (typeof cx !== 'number' || typeof cy !== 'number' || !Number.isFinite(cx) || !Number.isFinite(cy)) {
      throw new Error('coordinate must contain 2 finite numbers [x, y]');
    }
    if (st.lastShot && !params.raw) {
      if (cx < 0 || cy < 0 || cx >= st.lastShot.frameW + 2 || cy >= st.lastShot.frameH + 2) {
        throw new Error(`Coordinate (${Math.round(cx)}, ${Math.round(cy)}) is outside coordinate frame (${st.lastShot.frameW}x${st.lastShot.frameH}). Coordinates always refer to the full-resolution frame.`);
      }
      if (checkCoordStale) {
        const liveMetrics = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => ({
            w: window.innerWidth || 0,
            h: window.innerHeight || 0,
            scrollX: window.scrollX || 0,
            scrollY: window.scrollY || 0,
            url: location.href,
          }),
        }).then((r) => r?.[0]?.result).catch(() => null);
        if (liveMetrics) {
          if (st.lastShot.url && liveMetrics.url && liveMetrics.url.split('#')[0] !== st.lastShot.url.split('#')[0]) {
            throw new Error(`Coordinate click aborted: page navigated since last screenshot (from ${st.lastShot.url} to ${liveMetrics.url}). Take a fresh screenshot first.`);
          }
          if (liveMetrics.w > 0 && liveMetrics.h > 0 && (Math.abs(liveMetrics.w - st.lastShot.vpW) > 24 || Math.abs(liveMetrics.h - st.lastShot.vpH) > 24)) {
            throw new Error(`Coordinate click aborted: browser viewport resized since last screenshot (${st.lastShot.vpW}x${st.lastShot.vpH} -> ${liveMetrics.w}x${liveMetrics.h}). Take a fresh screenshot first.`);
          }
          const dScrollX = Math.round(liveMetrics.scrollX - (st.lastShot.scrollX || 0));
          const dScrollY = Math.round(liveMetrics.scrollY - (st.lastShot.scrollY || 0));
          if (Math.abs(dScrollX) > 40 || Math.abs(dScrollY) > 40) {
            throw new Error(`Coordinate click aborted: page scrolled by (${dScrollX}, ${dScrollY})px since last screenshot; coordinate [${Math.round(cx)}, ${Math.round(cy)}] is stale. Take a fresh screenshot or click by ref.`);
          }
        }
      }
    }
    const sx = st.lastShot && !params.raw ? st.lastShot.scaleToVpX : 1;
    const sy = st.lastShot && !params.raw ? st.lastShot.scaleToVpY : 1;
    return { x: Math.round(cx * sx), y: Math.round(cy * sy), label: '' };
  }
  return null;
}

// ----------------- Tool Dispatcher -----------------

const TOP_LEVEL_BROWSER_TOOLS = new Set([
  'tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'navigate', 'resize_window',
  'read_page', 'find', 'form_input', 'get_page_text', 'browser_computer', 'computer',
  'javascript_tool', 'read_console_messages', 'read_network_requests', 'handle_dialog',
  'file_upload', 'upload_image', 'gif_creator', 'read_downloads', 'browser_batch',
]);

async function handleToolCall(tool, params, ctx = {}) {
  const signal = ctx.signal || null;
  checkStopped(signal);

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
      await sessionReady.catch(() => {});
      let tabId = (typeof params.tabId === 'number' && params.tabId > 0) ? params.tabId : agentTabId;
      if (!tabId) {
        throw new Error('No tabId specified and no active Antigravity agent tab exists to close.');
      }
      await chrome.tabs.get(tabId);
      await detachDebugger(tabId);
      await chrome.tabs.remove(tabId);
      tabState.delete(tabId);
      agentTabIds.delete(tabId);
      if (agentTabId === tabId) {
        const next = agentTabIds.values().next();
        agentTabId = next.done ? null : next.value;
      }
      await persistAgentSession();
      return { closed: true, tabId };
    }

    case 'navigate': {
      const tabId = await resolveTabId(params.tabId);
      const url = String(params.url || '').trim();
      if (!url) throw new Error('url is required');

      const st = getTabState(tabId);
      const prevTab = await chrome.tabs.get(tabId).catch(() => null);
      // Claude-parity: attach debugger if force policy requested so beforeunload dialogs are reliably intercepted
      if (params.force !== undefined && !st.attached && !getProtectedScheme(prevTab?.url)) {
        await ensureDebugger(tabId, { signal }).catch(() => {});
      }
      if (st.attached) {
        st.beforeunloadPolicy = params.force ? 'accept' : 'dismiss';
        st.beforeunloadOutcome = null;
      }

      let isHashOnly = false;
      const normalized = (url === 'back' || url === 'forward' || url === 'reload') ? url : normalizeNavUrl(url);
      if (prevTab?.url && normalized !== 'back' && normalized !== 'forward' && normalized !== 'reload') {
        const stripHash = (u) => u.split('#')[0];
        if (stripHash(prevTab.url) === stripHash(normalized) && normalized.includes('#')) isHashOnly = true;
      }

      st.lastShot = null;
      st.dialog = null;

      if (isHashOnly) {
        await chrome.tabs.update(tabId, { url: normalized });
        await abortableSleep(160, signal);
      } else {
        // Register listeners BEFORE triggering navigation so fast/cached loads, bfcache, or errors never miss and hang 15s!
        const navWait = new Promise((resolve, reject) => {
          let done = false;
          let seenLoading = false;
          const cleanup = () => {
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(onUpd);
            chrome.tabs.onRemoved.removeListener(onRem);
            chrome.webNavigation?.onErrorOccurred?.removeListener(onErr);
            chrome.webNavigation?.onHistoryStateUpdated?.removeListener(onHist);
            if (signal) signal.removeEventListener('abort', onAbort);
          };
          const finish = () => { if (done) return; done = true; cleanup(); resolve(); };
          const fail = (err) => { if (done) return; done = true; cleanup(); reject(err); };
          const onAbort = () => fail(new Error('Aborted by user Emergency Stop'));
          const onRem = (id) => { if (id === tabId) fail(new Error('Tab was closed during navigation')); };
          const onUpd = (id, info) => {
            if (id !== tabId) return;
            if (info.status === 'loading') seenLoading = true;
            if (info.status === 'complete') finish();
          };
          const onErr = (details) => {
            if (details.tabId === tabId && details.frameId === 0) finish();
          };
          const onHist = (details) => {
            if (details.tabId === tabId && details.frameId === 0) finish();
          };
          chrome.tabs.onUpdated.addListener(onUpd);
          chrome.tabs.onRemoved.addListener(onRem);
          chrome.webNavigation?.onErrorOccurred?.addListener(onErr);
          chrome.webNavigation?.onHistoryStateUpdated?.addListener(onHist);
          if (signal) signal.addEventListener('abort', onAbort, { once: true });
          const timer = setTimeout(() => {
            if (!seenLoading) finish();
            else finish();
          }, params.timeoutMs || 15000);
        });

        try {
          if (url === 'back') await chrome.tabs.goBack(tabId);
          else if (url === 'forward') await chrome.tabs.goForward(tabId);
          else if (url === 'reload') await chrome.tabs.reload(tabId);
          else await chrome.tabs.update(tabId, { url: normalized });
        } catch (err) {
          navWait.catch(() => {});
          throw err;
        }

        await navWait;
        await abortableSleep(120, signal);
      }

      if (st.beforeunloadOutcome?.action === 'dismissed') {
        st.beforeunloadOutcome = null;
        throw new Error('Navigation blocked by page "Leave site?" beforeunload dialog. Pass force: true to discard unsaved changes and navigate anyway.');
      }
      st.beforeunloadPolicy = null;

      checkStopped(signal);
      await ensureContentScripts(tabId).catch(() => {});
      await sendIndicator(tabId, { type: 'AGY_SHOW_INDICATOR', status: 'Ready' }, signal);
      const updated = await chrome.tabs.get(tabId);
      recordActionFrame(tabId, { type: 'navigate', description: `Navigated to ${updated.url || url}` });
      return { tabId, url: updated.url, title: updated.title, status: updated.status };
    }

    case 'resize_window': {
      const tabId = await resolveTabId(params.tabId);
      const w = Math.floor(Number(params.width));
      const h = Math.floor(Number(params.height));
      if (!w || !h || w <= 0 || h <= 0 || w > 7680 || h > 4320) {
        throw new Error('width and height must be positive integers within 7680x4320');
      }
      const tab = await chrome.tabs.get(tabId);
      const curWin = await chrome.windows.get(tab.windowId);
      if (curWin.state !== 'normal') {
        await chrome.windows.update(tab.windowId, { state: 'normal' });
        await sleep(60);
      }
      const win = await chrome.windows.update(tab.windowId, { width: w, height: h });
      // Invalidate cached screenshot coordinate frames for tabs in this resized window
      const winTabs = await chrome.tabs.query({ windowId: tab.windowId }).catch(() => []);
      for (const wt of winTabs) {
        const wst = wt.id ? tabState.get(wt.id) : null;
        if (wst) wst.lastShot = null;
      }
      return { windowId: win.id, width: win.width, height: win.height };
    }

    case 'read_page': {
      const tabId = await resolveTabId(params.tabId);
      const dlgErr = getOpenDialogError(tabId);
      if (dlgErr) return dlgErr;
      const allFrames = !!params.allFrames;
      await ensureContentScripts(tabId, allFrames);
      await sendIndicator(tabId, { type: 'AGY_SHOW_INDICATOR', status: 'Reading page...' }, signal);
      const res = await chrome.scripting.executeScript({
        target: { tabId, allFrames },
        func: (opts) => window.__agyBridge ? window.__agyBridge.generateTree(opts) : { error: 'Content script unavailable on this page' },
        args: [{
          filter: params.filter || 'interactive',
          mode: params.mode || (params.diff ? 'diff' : 'full'),
          find: params.find || '',
          compact: params.compact !== false,
          viewportOnly: typeof params.viewportOnly === 'boolean' ? params.viewportOnly : undefined,
          depth: params.depth ?? 15,
          maxChars: params.max_chars ?? params.maxChars ?? 50000,
          refId: params.ref_id ?? params.refId,
          includeBounds: !!params.includeBounds,
        }],
      });
      if (!allFrames) return { tabId, ...(res?.[0]?.result || { error: 'Failed to read page' }) };
      const frames = (res || []).filter((r) => r.result && r.result.tree).map((r) => ({
        frameId: r.frameId, url: r.result.url, interactiveCount: r.result.interactiveCount, tree: r.result.tree,
      }));
      return { tabId, frameCount: frames.length, main: res?.[0]?.result, frames };
    }

    case 'find': {
      const tabId = await resolveTabId(params.tabId);
      const dlgErr = getOpenDialogError(tabId);
      if (dlgErr) return dlgErr;
      await ensureContentScripts(tabId);
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: (opts) => window.__agyBridge ? window.__agyBridge.findElements(opts) : { error: 'Content script unavailable on this page' },
        args: [{ query: params.query || '', role: params.role || '', maxResults: params.maxResults || 20 }],
      });
      return { tabId, ...(res?.[0]?.result || { error: 'Find failed' }) };
    }

    case 'form_input': {
      const tabId = await resolveTabId(params.tabId);
      const dlgErr = getOpenDialogError(tabId);
      if (dlgErr) return dlgErr;
      await ensureContentScripts(tabId);
      let out;
      if (Array.isArray(params.fields) && params.fields.length > 0) {
        const firstPt = await resolvePoint(tabId, { ref: params.fields[0].ref }).catch(() => null);
        if (firstPt) {
          await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: firstPt.x, y: firstPt.y, label: `Fill ${params.fields.length} fields`, click: true }, signal);
        }
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (fields) => window.__agyBridge ? window.__agyBridge.setFormInputs(fields) : { error: 'Content script unavailable on this page' },
          args: [params.fields],
        });
        out = res?.[0]?.result;
        if (out?.error) throw new Error(out.error);
      } else {
        if (!params.ref) throw new Error('Either ref+value or fields array is required for form_input');
        const pt = await resolvePoint(tabId, { ref: params.ref }).catch(() => null);
        if (pt) await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y, label: `Input: ${pt.label}`, click: true }, signal);
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (ref, value) => window.__agyBridge ? window.__agyBridge.setFormInput(ref, value) : { error: 'Content script unavailable on this page' },
          args: [params.ref, params.value],
        });
        out = res?.[0]?.result;
        if (out?.error) throw new Error(out.error);
      }

      checkStopped(signal);
      if (params.submit) {
        const submitRes = await handleBrowserComputer({
          tabId,
          action: 'left_click',
          ref: params.submit,
          returnDiff: false,
        }, { signal });
        out = { ...out, submitted: params.submit };
        if (submitRes?.dialogOpen) {
          return { tabId, ...out, dialogOpen: submitRes.dialogOpen, hint: submitRes.hint };
        }
      }

      const wantDiff = params.returnDiff === true || (params.submit && params.returnDiff !== false);
      if (wantDiff) {
        const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? (params.submit ? 450 : 150), signal });
        if (diffRes) out = { ...out, ...diffRes };
      }
      return { tabId, ...out };
    }

    case 'get_page_text': {
      const tabId = await resolveTabId(params.tabId);
      const dlgErr = getOpenDialogError(tabId);
      if (dlgErr) return dlgErr;
      await ensureContentScripts(tabId);
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: (opts) => window.__agyBridge ? window.__agyBridge.getPageText(opts) : { error: 'Content script unavailable on this page' },
        args: [{ maxChars: params.max_chars ?? params.maxChars ?? 50000 }],
      });
      return { tabId, ...(res?.[0]?.result || { error: 'Failed to extract text' }) };
    }

    case 'file_upload': {
      const tabId = await resolveTabId(params.tabId);
      await ensureContentScripts(tabId);

      // Claude 1.0.112 DataTransfer base64 path (penetrates Shadow DOM, zero DOM.enable needed!)
      if (Array.isArray(params.files) && params.files.length > 0) {
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (ref, selector, files) => {
            if (!window.__agyBridge) return { error: 'Content script unavailable on this page' };
            const el = window.__agyBridge.findFileInput(ref, selector);
            if (!el) return { error: 'Target file input element not found (including Shadow DOM)' };
            const dt = new DataTransfer();
            for (const f of files) {
              const rawB64 = String(f.data || '').replace(/^data:[^;]+;base64,/, '');
              const bin = atob(rawB64);
              const arr = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
              dt.items.add(new File([arr], f.name, { type: f.mimeType || 'application/octet-stream' }));
            }
            if (el.tagName === 'INPUT' && el.type === 'file') {
              el.files = dt.files;
              el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
              el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
            } else {
              el.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
              el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
              el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
            }
            return { ok: true, uploaded: true, count: files.length, names: files.map((f) => f.name) };
          },
          args: [params.ref || null, params.selector || null, params.files],
        });
        const out = res?.[0]?.result;
        if (out?.error) throw new Error(out.error);
        return { tabId, ...out };
      }

      // Local filesystem paths via CDP DOM.setFileInputFiles
      // Fix (C3): stamp temporary attribute in ISOLATED world via __agyBridge, then locate in MAIN world!
      const paths = Array.isArray(params.paths) ? params.paths : (params.path ? [params.path] : []);
      if (paths.length === 0) throw new Error('files (base64 array) or paths (local file paths) is required');

      const token = `agy_up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const tagRes = await chrome.scripting.executeScript({
        target: { tabId },
        func: (ref, selector, tok) => window.__agyBridge ? window.__agyBridge.tagFileInputForCdp(ref, selector, tok) : { found: false },
        args: [params.ref || null, params.selector || null, token],
      });
      if (!tagRes?.[0]?.result?.found) {
        throw new Error('Target <input type="file"> element not found (including Shadow DOM)');
      }

      beginTabOp(tabId);
      try {
        await ensureDebugger(tabId, { needDom: true, signal });
        const findInMainExpr = `(() => {
          const sel = '[data-agy-upload-token=${JSON.stringify(token)}]';
          const direct = document.querySelector(sel);
          if (direct) return direct;
          const stack = [document.body];
          let n = 0;
          while (stack.length && n++ < 15000) {
            const el = stack.pop();
            if (!el || el.nodeType !== 1) continue;
            if (el.shadowRoot) {
              const hit = el.shadowRoot.querySelector(sel);
              if (hit) return hit;
              for (const c of el.shadowRoot.children) stack.push(c);
            }
            for (const c of el.children) stack.push(c);
          }
          return null;
        })()`;
        const evalRes = await cdp(tabId, 'Runtime.evaluate', { expression: findInMainExpr });
        const objectId = evalRes?.result?.objectId;
        if (!objectId) throw new Error('Target file input element not reachable in MAIN world');

        // Pass objectId directly to DOM.setFileInputFiles (works even inside Shadow DOM without DOM.getDocument!)
        await cdp(tabId, 'DOM.setFileInputFiles', { objectId, files: paths });
        return { tabId, uploaded: true, files: paths };
      } finally {
        await chrome.scripting.executeScript({
          target: { tabId },
          func: (tok) => window.__agyBridge?.clearFileInputTag(tok),
          args: [token],
        }).catch(() => {});
        endTabOp(tabId);
      }
    }

    case 'upload_image': {
      const tabId = await resolveTabId(params.tabId);
      await ensureContentScripts(tabId);
      const st = getTabState(tabId);
      let base64 = params.imageBase64;
      let mimeType = params.mimeType || 'image/jpeg';
      if (!base64) {
        const ls = st.lastShot || activeBatchPendingShots?.get(tabId);
        if (!ls) throw new Error('No screenshot available to upload. Take a screenshot or pass imageBase64.');
        base64 = await blobToBase64(ls.fullBlob);
        mimeType = ls.mimeType || 'image/jpeg';
      } else {
        base64 = String(base64).replace(/^data:[^;]+;base64,/, '');
      }
      const filename = params.filename || (mimeType === 'image/png' ? 'image.png' : 'image.jpg');
      let dropPt = null;
      if (Array.isArray(params.coordinate) && params.coordinate.length === 2) {
        dropPt = await resolvePoint(tabId, { coordinate: params.coordinate });
      }
      if (dropPt) {
        await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT', at: { x: dropPt.x, y: dropPt.y } }, signal);
      }
      try {
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (ref, selector, pt, b64, mime, fname) => {
            if (!window.__agyBridge && !pt) return { error: 'Content script unavailable on this page' };
            const el = pt
              ? document.elementFromPoint(pt.x, pt.y)
              : window.__agyBridge.findFileInput(ref, selector);
            if (!el) return { error: 'Target input/drop element not found' };
            const bin = atob(b64);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            const file = new File([arr], fname, { type: mime });
            const dt = new DataTransfer();
            dt.items.add(file);
            if (el.tagName === 'INPUT' && el.type === 'file') {
              el.files = dt.files;
              el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
              el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
            } else {
              el.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
              el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
              el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
            }
            return { ok: true, filename: fname, bytes: arr.length };
          },
          args: [params.ref || null, params.selector || null, dropPt, base64, mimeType, filename],
        });
        const out = res?.[0]?.result;
        if (out?.error) throw new Error(out.error);
        return { tabId, ...out };
      } finally {
        if (dropPt) await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' }, signal);
      }
    }

    case 'gif_creator': {
      const action = params.action || 'status';
      if (action === 'start_recording') { recorder.recording = true; recorder.frames = []; return { recording: true, frames: 0 }; }
      if (action === 'stop_recording') { recorder.recording = false; return { recording: false, frameCount: recorder.frames.length }; }
      if (action === 'clear') { recorder.recording = false; recorder.frames = []; return { cleared: true }; }
      if (action === 'export') {
        if (recorder.frames.length === 0) throw new Error('No frames recorded. Call start_recording and perform actions first.');
        const gifBytes = await renderGifExport(params.options || {});
        let binary = '';
        for (let i = 0; i < gifBytes.length; i += 0x8000) {
          binary += String.fromCharCode(...gifBytes.subarray(i, i + 0x8000));
        }
        const gifBase64 = btoa(binary);
        const rawName = String(params.filename || `recording-${Date.now()}.gif`);
        const safeName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.\.+/g, '_').trim() || `recording-${Date.now()}.gif`;
        const filename = safeName.toLowerCase().endsWith('.gif') ? safeName : `${safeName}.gif`;

        if (params.download) {
          const downloadId = await chrome.downloads.download({
            url: `data:image/gif;base64,${gifBase64}`,
            filename,
            saveAs: false,
          });
          return { exported: true, downloaded: true, downloadId, filename, bytes: gifBytes.length, frameCount: recorder.frames.length };
        }
        if (Array.isArray(params.coordinate) && params.coordinate.length === 2) {
          const tabId = await resolveTabId(params.tabId);
          return handleToolCall('upload_image', {
            tabId, coordinate: params.coordinate, imageBase64: gifBase64, mimeType: 'image/gif', filename,
          }, ctx);
        }
        return { exported: true, filename, mimeType: 'image/gif', bytes: gifBytes.length, frameCount: recorder.frames.length, gifBase64 };
      }
      return { recording: recorder.recording, frameCount: recorder.frames.length };
    }

    case 'read_downloads': {
      // Fix (C4): use chrome.downloads.search (works reliably without needing Browser.setDownloadBehavior or active debugger!)
      const limit = Math.max(1, Math.min(100, Number(params.limit || 50)));
      const items = await chrome.downloads.search({ orderBy: ['-startTime'], limit }).catch(() => []);
      const downloads = items.map((d) => ({
        id: d.id,
        url: d.finalUrl || d.url,
        filename: d.filename,
        mime: d.mime,
        state: d.state,
        bytesReceived: d.bytesReceived,
        totalBytes: d.totalBytes,
        startTime: d.startTime,
        endTime: d.endTime,
        error: d.error || undefined,
      }));
      return { count: downloads.length, downloads };
    }

    case 'javascript_tool': {
      const tabId = await resolveTabId(params.tabId);
      const dlgErr = getOpenDialogError(tabId);
      if (dlgErr) return dlgErr;
      const code = params.text || params.code || params.expression;
      if (!code) throw new Error('text/code is required');

      // Claude-parity: strict expected_origin drift guard before executing script
      if (params.expected_origin) {
        const tabNow = await chrome.tabs.get(tabId).catch(() => null);
        const curOrigin = (() => { try { return new URL(tabNow?.url || '').origin; } catch { return ''; } })();
        if (curOrigin !== params.expected_origin) {
          throw new Error(`Origin changed before javascript_tool (expected ${params.expected_origin}, got ${curOrigin || 'unknown'})`);
        }
      }

      beginTabOp(tabId);
      try {
        await ensureDebugger(tabId, { signal });
        const evalOpts = {
          expression: code,
          awaitPromise: true,
          returnByValue: true,
          replMode: true,
          timeout: params.timeoutMs || 30000,
        };
        const isUnserializableErr = (msg) => /circular|could not be serialized|Object reference chain is too long|couldn't be returned by value/i.test(String(msg || ''));
        let evalRes;
        try {
          evalRes = await cdpRaceDialog(tabId, 'Runtime.evaluate', evalOpts);
        } catch (cdpErr) {
          if (isUnserializableErr(cdpErr?.message || cdpErr)) {
            evalRes = await cdpRaceDialog(tabId, 'Runtime.evaluate', { ...evalOpts, returnByValue: false });
          } else {
            throw cdpErr;
          }
        }
        if (evalRes?.__dialogOpen) {
          return { tabId, dialogOpen: evalRes.__dialogOpen, hint: 'A JS dialog opened during script execution. Call handle_dialog first.' };
        }

        const exDesc = evalRes?.exceptionDetails?.exception?.description || evalRes?.exceptionDetails?.text || '';
        if (evalRes?.exceptionDetails && exDesc.includes('Illegal return statement')) {
          const wrappedOpts = {
            expression: `(async () => { ${code} })()`,
            awaitPromise: true,
            returnByValue: true,
            timeout: params.timeoutMs || 30000,
          };
          try {
            evalRes = await cdpRaceDialog(tabId, 'Runtime.evaluate', wrappedOpts);
          } catch (cdpErr) {
            if (isUnserializableErr(cdpErr?.message || cdpErr)) {
              evalRes = await cdpRaceDialog(tabId, 'Runtime.evaluate', { ...wrappedOpts, returnByValue: false });
            } else {
              throw cdpErr;
            }
          }
          if (evalRes?.__dialogOpen) {
            return { tabId, dialogOpen: evalRes.__dialogOpen, hint: 'A JS dialog opened during script execution. Call handle_dialog first.' };
          }
        }

        const exText2 = evalRes?.exceptionDetails?.exception?.description || evalRes?.exceptionDetails?.text || '';
        if (evalRes?.exceptionDetails && isUnserializableErr(exText2)) {
          evalRes = await cdpRaceDialog(tabId, 'Runtime.evaluate', { ...evalOpts, returnByValue: false });
        }

        if (evalRes.exceptionDetails) {
          throw new Error(evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || 'JS execution error');
        }
        const r = evalRes.result || {};
        const out = { tabId, type: r.type };
        if (r.value !== undefined) {
          out.value = r.value;
        } else if (r.unserializableValue !== undefined) {
          out.value = r.unserializableValue;
        } else if (r.description !== undefined) {
          if (r.type === 'number' || r.type === 'bigint' || r.type === 'symbol') {
            out.value = r.description;
          }
          out.description = r.description;
        }
        if (r.subtype) out.subtype = r.subtype;
        if (r.className) out.className = r.className;
        return out;
      } finally {
        endTabOp(tabId);
      }
    }

    case 'read_console_messages': {
      const tabId = await resolveTabId(params.tabId);
      const st = await ensureDebugger(tabId, { needConsole: true, signal });
      let logs = st.consoleLogs;
      if (params.onlyErrors) logs = logs.filter((l) => l.type === 'error' || l.type === 'exception');
      if (params.pattern) {
        try {
          const re = new RegExp(params.pattern, 'i');
          logs = logs.filter((l) => re.test(l.text || ''));
        } catch {
          const pat = String(params.pattern).toLowerCase();
          logs = logs.filter((l) => (l.text || '').toLowerCase().includes(pat));
        }
      }
      const out = logs.slice(-(params.limit || 100));
      if (params.clear) st.consoleLogs = [];
      return { tabId, count: out.length, messages: out };
    }

    case 'read_network_requests': {
      const tabId = await resolveTabId(params.tabId);
      const prevEnabled = !!tabState.get(tabId)?.networkEnabled;
      const st = await ensureDebugger(tabId, { needNetwork: true, signal });
      let reqs = st.networkRequests;
      if (params.urlPattern) { const pat = String(params.urlPattern).toLowerCase(); reqs = reqs.filter((r) => (r.url || '').toLowerCase().includes(pat)); }
      const out = reqs.slice(-(params.limit || 100));
      if (params.clear) { st.networkRequests = []; st.networkById.clear(); }
      const resp = { tabId, count: out.length, requests: out };
      if (!prevEnabled && out.length === 0) {
        resp.hint = 'Network capture just started on this tab; reload or trigger requests to capture new traffic.';
      }
      return resp;
    }

    case 'handle_dialog': {
      const tabId = await resolveTabId(params.tabId);
      const st = await ensureDebugger(tabId, { signal });
      if (params.action === 'status') return { tabId, dialog: st.dialog };
      const accept = params.accept !== false;
      await cdp(tabId, 'Page.handleJavaScriptDialog', { accept, promptText: params.promptText });
      st.dialog = null;
      scheduleIdleDetach(tabId);
      return { tabId, handled: true, accept };
    }

    case 'computer':
    case 'browser_computer': {
      return handleBrowserComputer(params, ctx);
    }

    case 'browser_batch': {
      const steps = params.actions || params.steps || params.calls || [];
      if (!Array.isArray(steps) || steps.length === 0) throw new Error('actions/steps must be a non-empty array');
      if (steps.some((s) => s && typeof s === 'object' && (s.name || s.tool || s.cmd) === 'browser_batch')) {
        throw new Error('browser_batch cannot be nested');
      }

      const stopOnError = params.stopOnError !== false;
      const delayMs = params.delayMs ?? 20;
      const defaultTabId = params.tabId;
      const checkHost = params.crossHostGuard !== false;
      const results = [];

      const initialHostByTab = new Map();
      const lastUrlByTab = new Map();
      const prevPending = activeBatchPendingShots;
      const batchPending = new Map();
      activeBatchPendingShots = batchPending;

      try {
        for (let i = 0; i < steps.length; i++) {
          checkStopped(signal);
          let toolName = null;
          let effTabId = defaultTabId || agentTabId;
          try {
            const step = steps[i];
            if (!step || typeof step !== 'object') {
              throw new Error(`Batch step #${i} must be an object`);
            }
            const explicitTool = step.name || step.tool || step.cmd;
            if (explicitTool) {
              toolName = explicitTool;
            } else if (step.action) {
              toolName = TOP_LEVEL_BROWSER_TOOLS.has(step.action) ? step.action : 'computer';
            }
            if (!toolName || typeof toolName !== 'string') {
              throw new Error(`Batch step #${i} is missing name/tool/action`);
            }
            const rawPayload = step.input || step.args || step.params || step;
            const input = { ...rawPayload };
            delete input.name; delete input.tool; delete input.cmd; delete input.input; delete input.args; delete input.params;
            // Preserve step.action when calling browser_computer with explicit input/args
            if ((toolName === 'computer' || toolName === 'browser_computer') && input.action === undefined && step.action) {
              input.action = step.action;
            }
            if (defaultTabId !== undefined && input.tabId === undefined) input.tabId = defaultTabId;
            effTabId = input.tabId || agentTabId;

            if (effTabId && toolName !== 'navigate' && !toolName.startsWith('tabs_')) {
              const curTab = await chrome.tabs.get(effTabId).catch(() => null);
              if (!curTab) {
                throw new Error(`Agent tab ${effTabId} was closed by the user before actions[${i}] (${toolName}).`);
              }
              const curUrl = curTab.url || '';
              const curHost = extractHost(curUrl);
              if (checkHost) {
                if (!initialHostByTab.has(effTabId)) {
                  initialHostByTab.set(effTabId, curHost);
                } else if (curHost && initialHostByTab.get(effTabId) && curHost !== initialHostByTab.get(effTabId)) {
                  results.push({
                    index: i, tool: toolName, ok: false,
                    error: `Stopped before actions[${i}] (${toolName}): tab navigated unexpectedly from ${initialHostByTab.get(effTabId)} to ${curHost}.`,
                  });
                  break;
                }
              }
              // Same-host document navigation guard for stale ref/coordinate clicks
              const prevUrl = lastUrlByTab.get(effTabId);
              const usesStaleTarget = (toolName === 'computer' || toolName === 'browser_computer')
                && (input.ref || Array.isArray(input.coordinate))
                && !['screenshot', 'wait', 'zoom'].includes(input.action);
              if (params.stopOnNavigation !== false && prevUrl && curUrl && curUrl.split('#')[0] !== prevUrl.split('#')[0] && usesStaleTarget) {
                results.push({
                  index: i, tool: toolName, ok: false,
                  error: `Stopped before actions[${i}] (${toolName}): page navigated from ${prevUrl} to ${curUrl}; coordinates/refs from the previous page are stale.`,
                });
                break;
              }
              if (!prevUrl && curUrl) lastUrlByTab.set(effTabId, curUrl);
            }

            const res = await handleToolCall(toolName, input, ctx);
            results.push({ index: i, tool: toolName, ok: true, result: res });
            if (res?.tabId) {
              effTabId = res.tabId;
              if (toolName === 'navigate' && res.url) {
                initialHostByTab.set(res.tabId, extractHost(res.url));
                lastUrlByTab.set(res.tabId, res.url);
              }
            }
            // Stop immediately if a JS alert/confirm/prompt opened so subsequent steps don't pile up on a frozen modal!
            if (res?.dialogOpen) {
              return { count: results.length, total: steps.length, stoppedForDialog: true, dialogOpen: res.dialogOpen, steps: results };
            }
          } catch (err) {
            const errMsg = err?.message || String(err);
            const aborted = signal?.aborted || emergencyStopped || /Aborted by user Emergency Stop|was closed by the user|protected page/i.test(errMsg);
            const errEntry = { index: i, tool: toolName || 'unknown', ok: false, error: errMsg };
            // NEVER re-attach debugger or capture diagnostic screenshot when user clicked Stop or tab closed/protected!
            if (!aborted && stopOnError && params.screenshotOnError !== false && effTabId) {
              const diagTab = await chrome.tabs.get(effTabId).catch(() => null);
              if (diagTab && !getProtectedScheme(diagTab.url)) {
                const diagShot = await captureAndScale(effTabId, { scale: 0.75, updateContext: false, signal }).catch(() => null);
                if (diagShot?.imageBase64) errEntry.diagnosticScreenshot = diagShot;
              }
            }
            results.push(errEntry);
            if (aborted || stopOnError) break;
          }
          if (i < steps.length - 1 && delayMs > 0) await abortableSleep(delayMs, signal);
        }
      } finally {
        activeBatchPendingShots = prevPending;
        for (const [tid, shotMeta] of batchPending.entries()) {
          const st = tabState.get(tid);
          if (st) st.lastShot = shotMeta;
        }
      }

      return { count: results.length, total: steps.length, steps: results };
    }

    default:
      throw new Error(`Unknown browser tool: ${tool}`);
  }
}

async function handleBrowserComputer(params, ctx = {}) {
  const signal = ctx.signal || null;
  checkStopped(signal);
  const tabId = await resolveTabId(params.tabId);
  const action = params.action;
  if (!action) throw new Error('action is required for browser computer tool');

  // Actions that do NOT require attaching the debugger (avoid unnecessary attach / 20s idle detach conflicts)
  if (action === 'wait') {
    const ms = Math.max(0, Math.min(30000, Math.round((params.duration ?? 1) * 1000)));
    await abortableSleep(ms, signal);
    return { tabId, waitedMs: ms };
  }
  if (action === 'scroll_to') {
    if (!params.ref) throw new Error('ref is required for scroll_to');
    const dlgErr = getOpenDialogError(tabId);
    if (dlgErr) return dlgErr;
    const pt = await resolvePoint(tabId, { ref: params.ref });
    await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y, label: `Scrolled to ${pt.label}` }, signal);
    const out = { tabId, scrolledTo: params.ref, center: [pt.x, pt.y] };
    if (params.returnDiff) {
      const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 200, signal });
      if (diffRes) Object.assign(out, diffRes);
    }
    return out;
  }
  if (action === 'zoom') {
    return zoomRegion(tabId, params.region, {
      scale: params.scale ?? 1,
      maxWidth: params.maxWidth ?? 1280,
      format: params.format || 'png',
      quality: params.quality ?? 92,
    });
  }
  if (action === 'screenshot') {
    return captureAndScale(tabId, {
      scale: params.scale,
      maxWidth: params.maxWidth,
      maxHeight: params.maxHeight,
      format: params.format || 'jpeg',
      quality: params.quality,
      signal,
    });
  }

  const dlgErr = getOpenDialogError(tabId);
  if (dlgErr) return dlgErr;

  beginTabOp(tabId);
  try {
    await ensureDebugger(tabId, { signal });

    if (action === 'hover' || action === 'mouse_move') {
      return await withWindowsBgScreencast(tabId, async () => {
        const pt = await resolvePoint(tabId, params);
        if (!pt) throw new Error('coordinate or ref is required');
        const modifiers = modifiersToMask(params.modifiers);
        await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y, label: pt.label ? `Hover: ${pt.label}` : '' }, signal);
        await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none', buttons: 0, modifiers });
        const out = { tabId, moved: true, x: pt.x, y: pt.y };
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 200, signal });
          if (diffRes) Object.assign(out, diffRes);
        }
        return out;
      });
    }
    if (['left_click', 'double_click', 'triple_click', 'right_click', 'middle_click'].includes(action)) {
      return await withWindowsBgScreencast(tabId, async () => {
        let pt = await resolvePoint(tabId, params, { checkCoordStale: true });
        if (!pt) throw new Error('coordinate or ref is required for click');
        if (pt.disabled) {
          throw new Error(`Click aborted: element '${pt.ref}' (${pt.label}) is disabled.`);
        }
        const button = action === 'right_click' ? 'right' : action === 'middle_click' ? 'middle' : 'left';
        const buttonsMask = button === 'left' ? 1 : button === 'right' ? 2 : 4;
        const clickCount = action === 'triple_click' ? 3 : action === 'double_click' ? 2 : 1;
        const modifiers = modifiersToMask(params.modifiers);

        await sendIndicator(tabId, {
          type: 'AGY_MOVE_CURSOR', x: pt.x, y: pt.y,
          label: pt.label ? `Click: ${pt.label}` : action, click: true, waitForGlide: true,
        }, signal);
        checkStopped(signal);
        // Claude pointAfterWait: re-verify ref exists, is visible, and is enabled after cursor glide!
        if (pt.ref) {
          const refreshed = await resolvePoint(tabId, { ref: pt.ref });
          if (refreshed.disabled) {
            throw new Error(`Click aborted after glide: element '${pt.ref}' (${refreshed.label}) became disabled.`);
          }
          pt = refreshed;
        }

        // Watch for new tabs opened by this click (target="_blank" / window.open) — Claude YL `opened` parity
        let openedTab = null;
        const onCreatedTab = (newTab) => {
          if (newTab && newTab.id !== tabId && (newTab.openerTabId === tabId || !openedTab)) {
            openedTab = { tabId: newTab.id, url: newTab.pendingUrl || newTab.url || '', title: newTab.title || '' };
          }
        };
        chrome.tabs.onCreated.addListener(onCreatedTab);

        await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT', at: { x: pt.x, y: pt.y } }, signal);
        await cdp(tabId, 'Network.setBypassServiceWorker', { bypass: true }).catch(() => {});
        let dialogOpen = null;
        try {
          checkStopped(signal);
          await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none', buttons: 0, modifiers });
          for (let c = 1; c <= clickCount; c++) {
            checkStopped(signal);
            const r1 = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', {
              type: 'mousePressed', x: pt.x, y: pt.y, button, buttons: buttonsMask, clickCount: c, modifiers, force: 0.5,
            });
            if (r1?.__dialogOpen) { dialogOpen = r1.__dialogOpen; break; }
            const r2 = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', {
              type: 'mouseReleased', x: pt.x, y: pt.y, button, buttons: 0, clickCount: c, modifiers,
            });
            if (r2?.__dialogOpen) { dialogOpen = r2.__dialogOpen; break; }
          }
          if (!dialogOpen && !openedTab) {
            await abortableSleep(60, signal).catch(() => {});
          }
        } finally {
          chrome.tabs.onCreated.removeListener(onCreatedTab);
          if (dialogOpen) {
            cdp(tabId, 'Network.setBypassServiceWorker', { bypass: false }).catch(() => {});
          } else {
            await cdp(tabId, 'Network.setBypassServiceWorker', { bypass: false }).catch(() => {});
            await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' }, signal);
          }
        }

        recordActionFrame(tabId, { type: action, coordinate: [pt.x, pt.y], description: pt.label ? `Clicked ${pt.label}` : 'Clicked' });
        const clickOut = {
          tabId,
          clicked: true,
          action,
          x: pt.x,
          y: pt.y,
          hitOutcome: pt.covered ? 'covered' : 'control',
        };
        if (pt.covered) {
          clickOut.coveredWarning = true;
          if (pt.coveredBy) clickOut.coveredBy = pt.coveredBy;
        }
        if (openedTab) {
          clickOut.pageOutcome = 'opened';
          clickOut.openedTab = openedTab;
        }
        if (dialogOpen) {
          clickOut.dialogOpen = dialogOpen;
          clickOut.hint = 'A JS dialog opened. Call handle_dialog to accept or dismiss.';
          return clickOut;
        }
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250, signal });
          if (diffRes) Object.assign(clickOut, diffRes);
        }
        return clickOut;
      });
    }
    if (action === 'left_mouse_down' || action === 'left_mouse_up') {
      return await withWindowsBgScreencast(tabId, async () => {
        const pt = await resolvePoint(tabId, params);
        if (!pt) throw new Error('coordinate or ref is required');
        const modifiers = modifiersToMask(params.modifiers);
        await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT', at: { x: pt.x, y: pt.y } }, signal);
        let dialogOpen = null;
        try {
          const r = await cdpRaceDialog(tabId, 'Input.dispatchMouseEvent', {
            type: action === 'left_mouse_down' ? 'mousePressed' : 'mouseReleased',
            x: pt.x, y: pt.y, button: 'left', buttons: action === 'left_mouse_down' ? 1 : 0, clickCount: 1, modifiers,
          });
          if (r?.__dialogOpen) dialogOpen = r.__dialogOpen;
        } finally {
          await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' }, signal);
        }
        const out = { tabId, ok: true, action, x: pt.x, y: pt.y };
        if (dialogOpen) { out.dialogOpen = dialogOpen; return out; }
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 200, signal });
          if (diffRes) Object.assign(out, diffRes);
        }
        return out;
      });
    }
    if (action === 'left_click_drag') {
      return await withWindowsBgScreencast(tabId, async () => {
        const p1 = await resolvePoint(tabId, { coordinate: params.start_coordinate, raw: params.raw });
        const p2 = await resolvePoint(tabId, { coordinate: params.coordinate, ref: params.ref, raw: params.raw });
        if (!p1 || !p2) throw new Error('start_coordinate and coordinate are required for drag');
        const modifiers = modifiersToMask(params.modifiers);

        await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT', at: { x: p1.x, y: p1.y } }, signal);
        let pressed = false;
        let lastX = p1.x;
        let lastY = p1.y;
        try {
          await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p1.x, y: p1.y, button: 'none', buttons: 0, modifiers });
          await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: p1.x, y: p1.y, button: 'left', buttons: 1, clickCount: 1, modifiers, force: 0.5 });
          pressed = true;
          const steps = 12;
          for (let i = 1; i <= steps; i++) {
            checkStopped(signal);
            lastX = Math.round(p1.x + ((p2.x - p1.x) * i) / steps);
            lastY = Math.round(p1.y + ((p2.y - p1.y) * i) / steps);
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: lastX, y: lastY, button: 'left', buttons: 1, modifiers, force: 0.5 });
            await abortableSleep(12, signal);
          }
        } finally {
          if (pressed) {
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: lastX, y: lastY, button: 'left', buttons: 0, clickCount: 1, modifiers }).catch(() => {});
          }
          await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' }, signal);
        }
        await sendIndicator(tabId, { type: 'AGY_MOVE_CURSOR', x: p2.x, y: p2.y, label: 'Dragged' }, signal);
        recordActionFrame(tabId, { type: 'left_click_drag', start_coordinate: [p1.x, p1.y], coordinate: [p2.x, p2.y], description: 'Dragged' });
        const dragOut = { tabId, dragged: true, from: [p1.x, p1.y], to: [p2.x, p2.y] };
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250, signal });
          if (diffRes) Object.assign(dragOut, diffRes);
        }
        return dragOut;
      });
    }
    if (action === 'scroll') {
      return await withWindowsBgScreencast(tabId, async () => {
        const pt = (await resolvePoint(tabId, params)) || { x: 400, y: 300 };
        const dir = String(params.scroll_direction || params.direction || 'down').toLowerCase();
        const rawAmount = params.scroll_amount ?? params.amount ?? 3;
        const amount = Number.isFinite(Number(rawAmount)) ? Number(rawAmount) : 3;
        const modifiers = modifiersToMask(params.modifiers);
        const px = amount * 100;
        const deltaX = dir === 'right' ? px : dir === 'left' ? -px : 0;
        const deltaY = dir === 'down' ? px : dir === 'up' ? -px : 0;

        await sendIndicator(tabId, { type: 'AGY_HIDE_FOR_SCREENSHOT', at: { x: pt.x, y: pt.y } }, signal);
        try {
          const tab = await chrome.tabs.get(tabId);
          const win = await chrome.windows.get(tab.windowId).catch(() => null);
          if (win?.state === 'minimized') {
            await ensureContentScripts(tabId);
            await chrome.scripting.executeScript({
              target: { tabId },
              func: (x, y, dx, dy) => window.__agyBridge?.domScrollAt(x, y, dx, dy),
              args: [pt.x, pt.y, deltaX, deltaY],
            });
          } else {
            await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: pt.x, y: pt.y, deltaX, deltaY, modifiers });
          }
        } finally {
          await sendIndicator(tabId, { type: 'AGY_SHOW_AFTER_SCREENSHOT' }, signal);
        }
        recordActionFrame(tabId, { type: 'scroll', coordinate: [pt.x, pt.y], description: `Scrolled ${dir}` });
        const scrollOut = { tabId, scrolled: true, direction: dir, deltaX, deltaY };
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250, signal });
          if (diffRes) Object.assign(scrollOut, diffRes);
        }
        return scrollOut;
      });
    }
    if (action === 'type') {
      return await withWindowsBgScreencast(tabId, async () => {
        const rawText = String(params.text ?? '');
        const text = rawText.replace(/\r\n/g, '\n');
        await sendIndicator(tabId, { type: 'AGY_SHOW_INDICATOR', status: `Typing (${text.length} chars)...` }, signal);
        const startTab = await chrome.tabs.get(tabId).catch(() => null);
        const startOrigin = (() => { try { return new URL(startTab?.url || '').origin; } catch { return ''; } })();
        const expectedOrigin = params.expected_origin || startOrigin;
        if (params.expected_origin && startOrigin !== params.expected_origin) {
          throw new Error(`Origin mismatch before type (expected ${params.expected_origin}, got ${startOrigin || 'unknown'})`);
        }

        const chars = [...text];
        let dialogOpen = null;
        for (let ci = 0; ci < chars.length; ci++) {
          const ch = chars[ci];
          checkStopped(signal);
          if (expectedOrigin && (ch === '\n' || ch === '\r' || (ci > 0 && ci % 40 === 0))) {
            const tNow = await chrome.tabs.get(tabId).catch(() => null);
            const curOrigin = (() => { try { return new URL(tNow?.url || '').origin; } catch { return ''; } })();
            if (curOrigin !== expectedOrigin) {
              throw new Error(`Origin changed mid-type (expected ${expectedOrigin}, got ${curOrigin || 'unknown'})`);
            }
          }
          if (ch === '\r' || ch === '\n') {
            const r1 = await cdpRaceDialog(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
            if (r1?.__dialogOpen) { dialogOpen = r1.__dialogOpen; break; }
            const r2 = await cdpRaceDialog(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
            if (r2?.__dialogOpen) { dialogOpen = r2.__dialogOpen; break; }
          } else if (ch === '\t') {
            await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
            await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
          } else {
            const kd = getAsciiKeyDef(ch);
            if (kd) {
              const mods = requiresShiftChar(ch) ? 8 : 0;
              await cdp(tabId, 'Input.dispatchKeyEvent', {
                type: 'keyDown', key: kd.key, code: kd.code, windowsVirtualKeyCode: kd.vk,
                modifiers: mods, text: kd.text ?? ch, unmodifiedText: kd.text ?? ch,
              });
              await cdp(tabId, 'Input.dispatchKeyEvent', {
                type: 'keyUp', key: kd.key, code: kd.code, windowsVirtualKeyCode: kd.vk, modifiers: mods,
              });
            } else {
              await cdp(tabId, 'Input.insertText', { text: ch });
            }
          }
        }
        recordActionFrame(tabId, { type: 'type', text, description: `Typed: "${text.slice(0, 30)}"` });
        const typeOut = { tabId, typed: text.length };
        if (dialogOpen) {
          typeOut.dialogOpen = dialogOpen;
          typeOut.hint = 'A JS dialog opened during type. Call handle_dialog first.';
          return typeOut;
        }
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 200, signal });
          if (diffRes) Object.assign(typeOut, diffRes);
        }
        return typeOut;
      });
    }
    if (action === 'key' || action === 'hold_key') {
      return await withWindowsBgScreencast(tabId, async () => {
        const comboStr = String(params.text ?? params.key ?? '');
        if (!comboStr) throw new Error('text/key is required');
        const tokens = comboStr === ' '
          ? [' ']
          : comboStr.trim().split(/\s+/).filter(Boolean);
        const repeat = Math.max(1, Math.min(50, Number(params.repeat || 1)));
        const holdMs = action === 'hold_key' ? Math.max(50, Math.min(10000, Math.round((params.duration ?? 0.5) * 1000))) : 0;

        let dialogOpen = null;
        for (let r = 0; r < repeat && !dialogOpen; r++) {
          for (const tok of tokens) {
            checkStopped(signal);
            const kd = parseKeyCombo(tok);
            const downPayload = {
              type: kd.text ? 'keyDown' : 'rawKeyDown',
              key: kd.key, code: kd.code, windowsVirtualKeyCode: kd.vk, modifiers: kd.modifiers,
              ...(kd.text ? { text: kd.text, unmodifiedText: kd.text } : {}),
              ...(kd.commands ? { commands: kd.commands } : {}),
            };
            const r1 = await cdpRaceDialog(tabId, 'Input.dispatchKeyEvent', downPayload);
            if (r1?.__dialogOpen) { dialogOpen = r1.__dialogOpen; break; }
            try {
              if (holdMs > 0) await abortableSleep(holdMs, signal);
            } finally {
              const r2 = await cdpRaceDialog(tabId, 'Input.dispatchKeyEvent', {
                type: 'keyUp', key: kd.key, code: kd.code, windowsVirtualKeyCode: kd.vk, modifiers: kd.modifiers,
              }).catch(() => null);
              if (r2?.__dialogOpen) dialogOpen = r2.__dialogOpen;
            }
          }
        }
        recordActionFrame(tabId, { type: action, text: comboStr, description: `Pressed key: ${comboStr}` });
        const keyOut = { tabId, pressed: comboStr, repeat };
        if (dialogOpen) {
          keyOut.dialogOpen = dialogOpen;
          keyOut.hint = 'A JS dialog opened after key press. Call handle_dialog first.';
          return keyOut;
        }
        if (params.returnDiff) {
          const diffRes = await capturePageDiff(tabId, { settleMs: params.settleMs ?? 250, signal });
          if (diffRes) Object.assign(keyOut, diffRes);
        }
        return keyOut;
      });
    }

    throw new Error(`Unsupported browser computer action: ${action}`);
  } finally {
    endTabOp(tabId);
  }
}
