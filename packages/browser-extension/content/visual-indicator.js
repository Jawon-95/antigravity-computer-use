(() => {
  if (window.__ocuVisualIndicator) return;

  let host = null;
  let shadow = null;
  let borderEl = null;
  let cursorEl = null;
  let arrowEl = null;
  let labelEl = null;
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
        .ocu-root[data-captured="1"] {
          opacity: 0 !important;
          visibility: hidden !important;
          transition: none !important;
        }
        .ocu-border {
          position: fixed;
          inset: 0;
          pointer-events: none;
          box-sizing: border-box;
          border: 3px solid rgba(217, 119, 87, 0.88);
          box-shadow:
            inset 0 0 22px rgba(217, 119, 87, 0.72),
            inset 0 0 44px rgba(217, 119, 87, 0.34);
          animation: ocuGlowPulse 2.4s ease-in-out infinite;
        }
        @keyframes ocuGlowPulse {
          0%, 100% {
            border-color: rgba(217, 119, 87, 0.85);
            box-shadow: inset 0 0 20px rgba(217, 119, 87, 0.65), inset 0 0 42px rgba(217, 119, 87, 0.28);
          }
          50% {
            border-color: rgba(245, 158, 11, 0.95);
            box-shadow: inset 0 0 28px rgba(245, 158, 11, 0.78), inset 0 0 54px rgba(217, 119, 87, 0.40);
          }
        }
        .ocu-cursor {
          position: fixed;
          left: 0;
          top: 0;
          width: 26px;
          height: 26px;
          transform: translate3d(-100px, -100px, 0);
          pointer-events: none;
          will-change: transform;
        }
        .ocu-arrow {
          width: 24px;
          height: 24px;
          transform-origin: 4px 2px;
          transition: transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
          filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.42));
        }
        .ocu-arrow.clicking {
          transform: scale(0.82);
        }
        .ocu-label {
          position: absolute;
          left: 20px;
          top: 18px;
          background: rgba(18, 18, 22, 0.92);
          color: #fff;
          font: 600 11px/1.3 system-ui, -apple-system, sans-serif;
          padding: 3px 9px;
          border-radius: 999px;
          white-space: nowrap;
          box-shadow: 0 2px 10px rgba(0,0,0,0.32);
          border: 1px solid rgba(217, 119, 87, 0.45);
          display: none;
        }
        .ocu-ripple {
          position: fixed;
          width: 34px;
          height: 34px;
          margin-left: -17px;
          margin-top: -17px;
          border-radius: 50%;
          border: 2.5px solid #d97757;
          background: rgba(217, 119, 87, 0.24);
          pointer-events: none;
          animation: ocuRipple 0.48s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes ocuRipple {
          0% { transform: scale(0.3); opacity: 0.98; }
          100% { transform: scale(1.85); opacity: 0; }
        }
        .ocu-stop-bar {
          position: fixed;
          bottom: 16px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 10px;
          background: rgba(18, 18, 22, 0.92);
          backdrop-filter: blur(8px);
          color: #f8fafc;
          padding: 6px 8px 6px 14px;
          border-radius: 999px;
          font: 500 12px/1 system-ui, -apple-system, sans-serif;
          box-shadow: 0 8px 26px rgba(0, 0, 0, 0.38);
          border: 1px solid rgba(217, 119, 87, 0.35);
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
      <div class="ocu-root">
        <div class="ocu-border"></div>
        <div class="ocu-cursor">
          <svg class="ocu-arrow" viewBox="0 0 24 24" fill="none">
            <path d="M4 2L20 11.5L12.5 13.5L9.5 21L4 2Z" fill="#D97757" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
          </svg>
          <div class="ocu-label"></div>
        </div>
        <div class="ocu-stop-bar">
          <span class="ocu-dot"></span>
          <span class="ocu-status">Agent active</span>
          <button class="ocu-stop-btn" type="button">Stop</button>
        </div>
      </div>
    `;

    borderEl = shadow.querySelector('.ocu-root');
    cursorEl = shadow.querySelector('.ocu-cursor');
    arrowEl = shadow.querySelector('.ocu-arrow');
    labelEl = shadow.querySelector('.ocu-label');
    statusTextEl = shadow.querySelector('.ocu-status');

    shadow.querySelector('.ocu-stop-btn').addEventListener('click', () => {
      try { chrome.runtime.sendMessage({ type: 'EMERGENCY_STOP' }); } catch {}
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
    if (!host || !borderEl) return;
    if (hidden) {
      borderEl.setAttribute('data-captured', '1');
      host.style.display = 'none';
    } else {
      borderEl.removeAttribute('data-captured');
      if (active && enabled) host.style.display = 'block';
    }
  }

  function moveCursor(targetX, targetY, label = '', durationMs = 150, click = false) {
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

    // When tab is in background (document.hidden), snap immediately without stalling on throttled rAF!
    if (document.hidden || durationMs <= 0) {
      curX = targetX;
      curY = targetY;
      if (cursorEl) cursorEl.style.transform = `translate3d(${curX}px, ${curY}px, 0)`;
      if (click && !document.hidden) triggerClickVisual(targetX, targetY);
      return;
    }

    const startX = curX < 0 ? targetX : curX;
    const startY = curY < 0 ? targetY : curY;
    const dx = targetX - startX;
    const dy = targetY - startY;
    const dist = Math.hypot(dx, dy);
    // Natural quadratic Bezier control point with subtle arc + directional lean
    const ctrlX = (startX + targetX) / 2 - dy * 0.08;
    const ctrlY = (startY + targetY) / 2 + dx * 0.08;
    const leanDeg = Math.max(-14, Math.min(14, dx * 0.04));
    const effectiveMs = dist < 8 ? 30 : Math.min(260, Math.max(85, durationMs));
    const t0 = performance.now();

    function step(now) {
      const p = Math.min(1, (now - t0) / effectiveMs);
      const ease = 1 - Math.pow(1 - p, 3);
      const inv = 1 - ease;
      curX = inv * inv * startX + 2 * inv * ease * ctrlX + ease * ease * targetX;
      curY = inv * inv * startY + 2 * inv * ease * ctrlY + ease * ease * targetY;
      if (cursorEl) {
        const curLean = leanDeg * Math.sin(p * Math.PI);
        cursorEl.style.transform = `translate3d(${curX}px, ${curY}px, 0) rotate(${curLean.toFixed(1)}deg)`;
      }
      if (p < 1) {
        animFrame = requestAnimationFrame(step);
      } else {
        animFrame = null;
        if (click) triggerClickVisual(targetX, targetY);
      }
    }
    animFrame = requestAnimationFrame(step);
  }

  function triggerClickVisual(x, y) {
    if (!enabled || !shadow) return;
    if (arrowEl) {
      arrowEl.classList.add('clicking');
      setTimeout(() => arrowEl && arrowEl.classList.remove('clicking'), 130);
    }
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
        sendResponse({ ok: true, hidden: document.hidden });
        break;
      case 'OCU_HIDE_INDICATOR':
        hide();
        sendResponse({ ok: true });
        break;
      case 'OCU_HIDE_FOR_SCREENSHOT':
        setTempHidden(true);
        sendResponse({ ok: true, hidden: document.hidden });
        break;
      case 'OCU_SHOW_AFTER_SCREENSHOT':
        setTempHidden(false);
        sendResponse({ ok: true });
        break;
      case 'OCU_MOVE_CURSOR':
        enabled = msg.enabled !== false;
        moveCursor(msg.x, msg.y, msg.label || '', msg.durationMs ?? 140, !!msg.click);
        sendResponse({ ok: true, hidden: document.hidden });
        break;
      case 'OCU_SET_ENABLED':
        enabled = !!msg.enabled;
        if (!enabled && host) host.style.display = 'none';
        else if (enabled && active && host) host.style.display = 'block';
        sendResponse({ ok: true });
        break;
    }
  });

  window.__ocuVisualIndicator = { show, hide, moveCursor, triggerClickVisual };
})();
