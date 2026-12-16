(() => {
  if (window.__ocuVisualIndicator) return;

  let host = null;
  let shadow = null;
  let borderEl = null;
  let cursorEl = null;
  let labelEl = null;
  let stopBarEl = null;
  let statusTextEl = null;
  let enabled = true;
  let active = false;
  let curX = -100;
  let curY = -100;
  let animFrame = null;

  function ensureMounted() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'ocu-visual-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:none;';
    shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .ocu-border {
          position: fixed;
          inset: 0;
          pointer-events: none;
          box-sizing: border-box;
          border: 3px solid rgba(217, 119, 87, 0.85);
          box-shadow: inset 0 0 24px rgba(217, 119, 87, 0.28), inset 0 0 6px rgba(217, 119, 87, 0.45);
          animation: ocuPulse 2.4s ease-in-out infinite;
        }
        @keyframes ocuPulse {
          0%, 100% { border-color: rgba(217, 119, 87, 0.82); box-shadow: inset 0 0 22px rgba(217, 119, 87, 0.22); }
          50% { border-color: rgba(245, 158, 11, 0.92); box-shadow: inset 0 0 34px rgba(245, 158, 11, 0.34); }
        }
        .ocu-cursor {
          position: fixed;
          left: 0;
          top: 0;
          width: 24px;
          height: 24px;
          transform: translate3d(-100px, -100px, 0);
          pointer-events: none;
          will-change: transform;
          transition: opacity 0.15s ease;
        }
        .ocu-cursor svg {
          width: 24px;
          height: 24px;
          filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.38));
        }
        .ocu-label {
          position: absolute;
          left: 20px;
          top: 18px;
          background: rgba(20, 20, 24, 0.9);
          color: #fff;
          font: 600 11px/1.3 system-ui, -apple-system, sans-serif;
          padding: 3px 8px;
          border-radius: 999px;
          white-space: nowrap;
          box-shadow: 0 2px 8px rgba(0,0,0,0.28);
          display: none;
        }
        .ocu-ripple {
          position: fixed;
          width: 32px;
          height: 32px;
          margin-left: -16px;
          margin-top: -16px;
          border-radius: 50%;
          border: 2.5px solid #d97757;
          background: rgba(217, 119, 87, 0.2);
          pointer-events: none;
          animation: ocuRipple 0.48s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes ocuRipple {
          0% { transform: scale(0.35); opacity: 0.95; }
          100% { transform: scale(1.75); opacity: 0; }
        }
        .ocu-stop-bar {
          position: fixed;
          bottom: 16px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 10px;
          background: rgba(20, 20, 24, 0.92);
          backdrop-filter: blur(8px);
          color: #f8fafc;
          padding: 6px 8px 6px 14px;
          border-radius: 999px;
          font: 500 12px/1 system-ui, -apple-system, sans-serif;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
          border: 1px solid rgba(255, 255, 255, 0.14);
          pointer-events: auto;
        }
        .ocu-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #d97757;
          animation: ocuBlink 1.2s ease-in-out infinite;
        }
        @keyframes ocuBlink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.35; }
        }
        .ocu-stop-btn {
          border: none;
          background: #ef4444;
          color: #fff;
          font: 600 11px/1 system-ui, -apple-system, sans-serif;
          padding: 6px 12px;
          border-radius: 999px;
          cursor: pointer;
        }
        .ocu-stop-btn:hover { background: #dc2626; }
      </style>
      <div class="ocu-border"></div>
      <div class="ocu-cursor">
        <svg viewBox="0 0 24 24" fill="none">
          <path d="M4 2L20 11.5L12.5 13.5L9.5 21L4 2Z" fill="#D97757" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
        </svg>
        <div class="ocu-label"></div>
      </div>
      <div class="ocu-stop-bar">
        <span class="ocu-dot"></span>
        <span class="ocu-status">Agent active</span>
        <button class="ocu-stop-btn" type="button">Stop</button>
      </div>
    `;

    borderEl = shadow.querySelector('.ocu-border');
    cursorEl = shadow.querySelector('.ocu-cursor');
    labelEl = shadow.querySelector('.ocu-label');
    stopBarEl = shadow.querySelector('.ocu-stop-bar');
    statusTextEl = shadow.querySelector('.ocu-status');

    shadow.querySelector('.ocu-stop-btn').addEventListener('click', () => {
      try {
        chrome.runtime.sendMessage({ type: 'EMERGENCY_STOP' });
      } catch {}
      hide();
    });

    (document.documentElement || document.body).appendChild(host);
  }

  function show(statusText = 'Agent active') {
    active = true;
    if (!enabled) return;
    ensureMounted();
    if (statusTextEl && statusText) statusTextEl.textContent = statusText;
    host.style.display = 'block';
  }

  function hide() {
    active = false;
    if (host) host.style.display = 'none';
  }

  function setTempHidden(hidden) {
    if (!host) return;
    if (hidden) {
      host.style.display = 'none';
    } else if (active && enabled) {
      host.style.display = 'block';
    }
  }

  function moveCursor(targetX, targetY, label = '', durationMs = 140) {
    if (!enabled) return;
    show(label || 'Agent active');
    if (labelEl) {
      if (label) {
        labelEl.textContent = label;
        labelEl.style.display = 'block';
      } else {
        labelEl.style.display = 'none';
      }
    }

    if (animFrame) cancelAnimationFrame(animFrame);
    const startX = curX < 0 ? targetX : curX;
    const startY = curY < 0 ? targetY : curY;
    const t0 = performance.now();

    function step(now) {
      const p = durationMs <= 0 ? 1 : Math.min(1, (now - t0) / durationMs);
      const ease = 1 - Math.pow(1 - p, 3);
      curX = startX + (targetX - startX) * ease;
      curY = startY + (targetY - startY) * ease;
      if (cursorEl) {
        cursorEl.style.transform = `translate3d(${curX}px, ${curY}px, 0)`;
      }
      if (p < 1) animFrame = requestAnimationFrame(step);
      else animFrame = null;
    }
    animFrame = requestAnimationFrame(step);
  }

  function showClickRipple(x, y) {
    if (!enabled || !shadow) return;
    const r = document.createElement('div');
    r.className = 'ocu-ripple';
    r.style.left = `${x}px`;
    r.style.top = `${y}px`;
    shadow.appendChild(r);
    setTimeout(() => r.remove(), 520);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'OCU_SHOW_INDICATOR':
        enabled = msg.enabled !== false;
        show(msg.status || 'Agent active');
        sendResponse({ ok: true });
        break;
      case 'OCU_HIDE_INDICATOR':
        hide();
        sendResponse({ ok: true });
        break;
      case 'OCU_HIDE_FOR_SCREENSHOT':
        setTempHidden(true);
        sendResponse({ ok: true });
        break;
      case 'OCU_SHOW_AFTER_SCREENSHOT':
        setTempHidden(false);
        sendResponse({ ok: true });
        break;
      case 'OCU_MOVE_CURSOR':
        enabled = msg.enabled !== false;
        moveCursor(msg.x, msg.y, msg.label || '', msg.durationMs ?? 120);
        if (msg.click) showClickRipple(msg.x, msg.y);
        sendResponse({ ok: true });
        break;
      case 'OCU_SET_ENABLED':
        enabled = !!msg.enabled;
        if (!enabled && host) host.style.display = 'none';
        else if (enabled && active && host) host.style.display = 'block';
        sendResponse({ ok: true });
        break;
    }
  });

  window.__ocuVisualIndicator = { show, hide, moveCursor, showClickRipple };
})();
