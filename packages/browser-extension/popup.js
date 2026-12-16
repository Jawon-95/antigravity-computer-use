const statusBadge = document.getElementById('statusBadge');
const bridgeUrlInput = document.getElementById('bridgeUrl');
const visualToggle = document.getElementById('visualToggle');
const groupToggle = document.getElementById('groupToggle');
const saveBtn = document.getElementById('saveBtn');
const stopBtn = document.getElementById('stopBtn');
const metaInfo = document.getElementById('metaInfo');

function refreshStatus() {
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, (res) => {
    if (!res) return;
    statusBadge.textContent = res.wsState === 'connected' ? 'Connected' : res.wsState === 'connecting' ? 'Connecting...' : 'Disconnected';
    statusBadge.className = `badge ${res.wsState || ''}`;
    if (document.activeElement !== bridgeUrlInput) {
      bridgeUrlInput.value = res.config?.bridgeUrl || 'ws://127.0.0.1:18792';
    }
    visualToggle.checked = res.config?.visualIndicator !== false;
    groupToggle.checked = res.config?.autoTabGroup !== false;
    metaInfo.textContent = `Attached tabs: ${(res.attachedTabs || []).length} · Zero-login local mode`;
  });
}

saveBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({
    type: 'UPDATE_CONFIG',
    config: {
      bridgeUrl: bridgeUrlInput.value.trim() || 'ws://127.0.0.1:18792',
      visualIndicator: visualToggle.checked,
      autoTabGroup: groupToggle.checked,
    },
  }, () => {
    chrome.runtime.sendMessage({ type: 'RECONNECT' }, () => setTimeout(refreshStatus, 250));
  });
});

stopBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'EMERGENCY_STOP' }, () => setTimeout(refreshStatus, 150));
});

refreshStatus();
setInterval(refreshStatus, 1500);
