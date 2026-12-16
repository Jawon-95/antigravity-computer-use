const statusBadge = document.getElementById('statusBadge');
const statusText = document.getElementById('statusText');
const versionLabel = document.getElementById('versionLabel');
const bridgeUrlInput = document.getElementById('bridgeUrl');
const visualToggle = document.getElementById('visualToggle');
const groupToggle = document.getElementById('groupToggle');
const saveBtn = document.getElementById('saveBtn');
const stopBtn = document.getElementById('stopBtn');
const footerBar = document.getElementById('footerBar');
const footerText = document.getElementById('footerText');

let urlDirty = false;
let busy = false;
let defaultFooterText = '0 attached tabs';
let feedbackTimer = null;
let saveBtnResetTimer = null;
let stopBtnResetTimer = null;

function sendBg(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        const err = chrome.runtime.lastError;
        if (err) {
          resolve({ ok: false, error: err.message || 'Extension background unavailable' });
          return;
        }
        resolve(res || { ok: false, error: 'No response from background worker' });
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err) });
    }
  });
}

function setStatus(wsState) {
  const state = wsState === 'connected' ? 'connected' : wsState === 'connecting' ? 'connecting' : 'disconnected';
  statusBadge.className = `status ${state}`;
  statusText.textContent = state === 'connected' ? 'Connected' : state === 'connecting' ? 'Connecting' : 'Disconnected';
}

function showFeedback(text, kind = 'ok', durationMs = 2800) {
  clearTimeout(feedbackTimer);
  feedbackTimer = null;
  footerBar.className = kind === 'err' ? 'footer is-err' : kind === 'info' ? 'footer is-info' : 'footer is-ok';
  footerText.textContent = text;
  if (durationMs > 0) {
    feedbackTimer = setTimeout(() => {
      feedbackTimer = null;
      footerBar.className = 'footer';
      footerText.textContent = defaultFooterText;
    }, durationMs);
  }
}

function setIdleFooter(attachedCount, groupTabCount) {
  const attachedLabel = attachedCount === 1 ? '1 attached tab' : `${attachedCount} attached tabs`;
  defaultFooterText = groupTabCount > 0 ? `${attachedLabel} · ${groupTabCount} in group` : attachedLabel;
  if (!feedbackTimer && footerBar.className === 'footer') {
    footerText.textContent = defaultFooterText;
  }
}

async function refreshStatus({ syncInputs = false } = {}) {
  const res = await sendBg({ type: 'GET_STATUS' });
  if (res.error && !res.wsState) {
    setStatus('disconnected');
    return;
  }
  setStatus(res.wsState);
  if (res.version) {
    versionLabel.textContent = `v${res.version}`;
  }
  if ((syncInputs || !urlDirty) && document.activeElement !== bridgeUrlInput) {
    bridgeUrlInput.value = res.config?.bridgeUrl || 'ws://127.0.0.1:18792';
  }
  if (syncInputs) {
    visualToggle.checked = res.config?.visualIndicator !== false;
    groupToggle.checked = res.config?.autoTabGroup !== false;
  }
  const attachedCount = Array.isArray(res.attachedTabs) ? res.attachedTabs.length : 0;
  const groupTabCount = Number(res.agentTabCount || 0);
  setIdleFooter(attachedCount, groupTabCount);
}

bridgeUrlInput.addEventListener('input', () => {
  urlDirty = true;
});

bridgeUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveBtn.click();
  }
});

async function saveToggle(key, checked, label) {
  const res = await sendBg({
    type: 'UPDATE_CONFIG',
    reconnect: false,
    config: { [key]: checked },
  });
  if (!res.ok) {
    showFeedback(res.error || 'Failed to save setting', 'err');
    await refreshStatus({ syncInputs: true });
    return;
  }
  showFeedback(`${label} ${checked ? 'enabled' : 'disabled'}`, 'ok', 2000);
}

visualToggle.addEventListener('change', () => {
  saveToggle('visualIndicator', visualToggle.checked, 'Visual indicator');
});

groupToggle.addEventListener('change', () => {
  saveToggle('autoTabGroup', groupToggle.checked, 'Background tab group');
});

saveBtn.addEventListener('click', async () => {
  if (busy) return;
  const rawUrl = bridgeUrlInput.value.trim() || 'ws://127.0.0.1:18792';
  if (!/^wss?:\/\/.+/i.test(rawUrl)) {
    showFeedback('URL must start with ws:// or wss://', 'err', 3500);
    bridgeUrlInput.focus();
    return;
  }

  busy = true;
  clearTimeout(saveBtnResetTimer);
  saveBtn.disabled = true;
  stopBtn.disabled = true;
  saveBtn.textContent = 'Connecting…';
  setStatus('connecting');
  showFeedback(`Connecting to ${rawUrl}…`, 'info', 0);

  const res = await sendBg({
    type: 'UPDATE_CONFIG',
    reconnect: true,
    config: {
      bridgeUrl: rawUrl,
      visualIndicator: visualToggle.checked,
      autoTabGroup: groupToggle.checked,
    },
  });

  busy = false;
  saveBtn.disabled = false;
  stopBtn.disabled = false;

  if (res.ok) {
    urlDirty = false;
    bridgeUrlInput.value = res.config?.bridgeUrl || rawUrl;
    setStatus('connected');
    saveBtn.textContent = 'Connected ✓';
    const ms = typeof res.latencyMs === 'number' ? ` · ${res.latencyMs} ms` : '';
    showFeedback(`Reconnected${ms}`, 'ok', 2800);
  } else {
    setStatus(res.wsState || 'disconnected');
    saveBtn.textContent = 'Retry';
    showFeedback(res.error || 'Connection failed', 'err', 4000);
  }

  saveBtnResetTimer = setTimeout(() => {
    saveBtn.textContent = 'Save & Reconnect';
  }, 1600);
  refreshStatus();
});

stopBtn.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  clearTimeout(stopBtnResetTimer);
  stopBtn.disabled = true;
  saveBtn.disabled = true;
  stopBtn.textContent = 'Stopping…';

  const res = await sendBg({ type: 'EMERGENCY_STOP' });

  busy = false;
  stopBtn.disabled = false;
  saveBtn.disabled = false;

  if (res.ok) {
    const n = Number(res.detachedCount || 0);
    stopBtn.textContent = 'Stopped ✓';
    const msg = n > 0
      ? `Stopped · detached ${n} ${n === 1 ? 'tab' : 'tabs'}`
      : 'Stopped · no active attached tabs';
    showFeedback(msg, 'ok', 2800);
  } else {
    stopBtn.textContent = 'Stop & Detach';
    showFeedback(res.error || 'Stop failed', 'err', 3500);
  }

  stopBtnResetTimer = setTimeout(() => {
    stopBtn.textContent = 'Stop & Detach';
  }, 1600);
  refreshStatus();
});

refreshStatus({ syncInputs: true });
setInterval(() => {
  if (!busy) refreshStatus({ syncInputs: false });
}, 2000);
