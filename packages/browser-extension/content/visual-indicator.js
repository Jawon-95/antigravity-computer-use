(() => {
  if (window.__agyVisualIndicator) return;

  let host = null;
  let shadow = null;
  let rootEl = null;
  let cursorEl = null;
  let arrowEl = null;
  let labelEl = null;
  let statusTextEl = null;
  let enabled = true;
  let active = false;
  let curX = -100;
  let curY = -100;
  let animFrame = null;

  // Fitts's Law + Quintic Smootherstep + Arc + Micro-Overshoot + Velocity Lean
  const MOTION = {
    baseMs: 80,
    perBitMs: 70,
    targetPx: 24,
    minMs: 130,
    maxMs: 360,
    arc: 0.095,
    arcMaxPx: 28,
    overshoot: 0.028,
    overshootMaxPx: 4,
    leanDeg: 9,
  };

  const smootherstep = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (10 - 15 * t + 6 * t * t));

  function ensureMounted() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'agy-visual-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:none;';
    shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .agy-root[data-captured="1"] {
          opacity: 0 !important;
          visibility: hidden !important;
          transition: none !important;
        }
        .agy-border {
          position: fixed;
          inset: 0;
          pointer-events: none;
          box-sizing: border-box;
          border: 3px solid rgba(99, 102, 241, 0.90);
          box-shadow:
            inset 0 0 22px rgba(99, 102, 241, 0.72),
            inset 0 0 46px rgba(56, 189, 248, 0.36);
          animation: agyAuroraPulse 2.8s ease-in-out infinite;
        }
        @keyframes agyAuroraPulse {
          0%, 100% {
            border-color: rgba(99, 102, 241, 0.90);
            box-shadow: inset 0 0 22px rgba(99, 102, 241, 0.70), inset 0 0 44px rgba(56, 189, 248, 0.34);
          }
          50% {
            border-color: rgba(56, 189, 248, 0.95);
            box-shadow: inset 0 0 28px rgba(56, 189, 248, 0.76), inset 0 0 56px rgba(139, 92, 246, 0.44);
          }
        }
        .agy-cursor {
          position: fixed;
          left: 0;
          top: 0;
          width: 26px;
          height: 26px;
          transform: translate3d(-100px, -100px, 0);
          pointer-events: none;
          will-change: transform;
        }
        .agy-arrow {
          width: 24px;
          height: 24px;
          transform-origin: 4px 2px;
          transition: transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
          filter: drop-shadow(0 2px 6px rgba(15, 23, 42, 0.48));
        }
        .agy-arrow.clicking {
          transform: scale(0.82);
        }
        .agy-label {
          position: absolute;
          left: 20px;
          top: 18px;
          background: rgba(15, 18, 32, 0.92);
          color: #f8fafc;
          font: 600 11px/1.3 system-ui, -apple-system, sans-serif;
          padding: 3px 9px;
          border-radius: 999px;
          white-space: nowrap;
          box-shadow: 0 3px 12px rgba(15, 23, 42, 0.42);
          border: 1px solid rgba(56, 189, 248, 0.55);
          display: none;
        }
        .agy-ripple {
          position: fixed;
          width: 34px;
          height: 34px;
          margin-left: -17px;
          margin-top: -17px;
          border-radius: 50%;
          border: 2.5px solid #38bdf8;
          background: rgba(99, 102, 241, 0.25);
          pointer-events: none;
          animation: agyRipple 0.48s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes agyRipple {
          0% { transform: scale(0.3); opacity: 0.98; }
          100% { transform: scale(1.9); opacity: 0; }
        }
        .agy-stop-bar {
          position: fixed;
          bottom: 16px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 10px;
          background: rgba(15, 18, 32, 0.92);
          backdrop-filter: blur(10px);
          color: #f8fafc;
          padding: 6px 8px 6px 14px;
          border-radius: 999px;
          font: 500 12px/1 system-ui, -apple-system, sans-serif;
          box-shadow: 0 8px 28px rgba(15, 23, 42, 0.48);
          border: 1px solid rgba(99, 102, 241, 0.48);
          pointer-events: auto;
        }
        .agy-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: linear-gradient(135deg, #6366f1, #38bdf8);
          box-shadow: 0 0 8px rgba(56, 189, 248, 0.85);
          animation: agyBlink 1.3s ease-in-out infinite;
        }
        @keyframes agyBlink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
        .agy-stop-btn {
          border: none;
          background: linear-gradient(135deg, #6366f1, #8b5cf6);
          color: #fff;
          font: 600 11px/1 system-ui, -apple-system, sans-serif;
          padding: 6px 12px;
          border-radius: 999px;
          cursor: pointer;
        }
        .agy-stop-btn:hover { filter: brightness(1.12); }
      </style>
      <div class="agy-root">
        <div class="agy-border"></div>
        <div class="agy-cursor">
          <svg class="agy-arrow" viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id="agyCurGrad" x1="4" y1="2" x2="20" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#6366F1"/>
                <stop offset="100%" stop-color="#38BDF8"/>
              </linearGradient>
            </defs>
            <path d="M4 2L20 11.5L12.5 13.5L9.5 21L4 2Z" fill="url(#agyCurGrad)" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
          </svg>
          <div class="agy-label"></div>
        </div>
        <div class="agy-stop-bar">
          <span class="agy-dot"></span>
          <span class="agy-status">Antigravity active</span>
          <button class="agy-stop-btn" type="button">Stop</button>
        </div>
      </div>
    `;

    rootEl = shadow.querySelector('.agy-root');
    cursorEl = shadow.querySelector('.agy-cursor');
    arrowEl = shadow.querySelector('.agy-arrow');
    labelEl = shadow.querySelector('.agy-label');
    statusTextEl = shadow.querySelector('.agy-status');

    shadow.querySelector('.agy-stop-btn').addEventListener('click', () => {
      try { chrome.runtime.sendMessage({ type: 'EMERGENCY_STOP' }); } catch {}
      hide();
    });

    (document.documentElement || document.body).appendChild(host);
  }

  function show(statusText = 'Antigravity active') {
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
    if (!host || !rootEl) return;
    if (hidden) {
      rootEl.setAttribute('data-captured', '1');
      host.style.display = 'none';
    } else {
      rootEl.removeAttribute('data-captured');
      if (active && enabled) host.style.display = 'block';
    }
  }

  function moveCursor(targetX, targetY, label = '', durationMs = -1, click = false) {
    if (!enabled) return;
    show(label || 'Antigravity active');
    if (labelEl) {
      if (label) {
        labelEl.textContent = label;
        labelEl.style.display = 'block';
      } else {
        labelEl.style.display = 'none';
      }
    }

    if (animFrame) cancelAnimationFrame(animFrame);

    // Background tab fast path: zero rAF throttling!
    if (document.hidden || durationMs === 0) {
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
    const dist = Math.max(1e-6, Math.hypot(dx, dy));

    const fittsMs = Math.max(
      MOTION.minMs,
      Math.min(MOTION.maxMs, MOTION.baseMs + MOTION.perBitMs * Math.log2(dist / MOTION.targetPx + 1))
    );
    const effectiveMs = dist < 8 ? 35 : (durationMs > 0 ? durationMs : fittsMs);
    const arcAmp = Math.min(MOTION.arcMaxPx, dist * MOTION.arc);
    const overshootAmp = Math.min(MOTION.overshootMaxPx, dist * MOTION.overshoot);
    const ux = dx / dist;
    const uy = dy / dist;
    const perpX = -uy;
    const perpY = ux;
    const leanMax = Math.max(-MOTION.leanDeg, Math.min(MOTION.leanDeg, dx * 0.03));
    const t0 = performance.now();

    function step(now) {
      const p = Math.min(1, (now - t0) / effectiveMs);
      const s = smootherstep(p);
      const arc = Math.sin(p * Math.PI) * arcAmp;
      const over = p > 0.65 && p < 1 ? Math.sin(((p - 0.65) / 0.35) * Math.PI) * overshootAmp : 0;

      curX = p >= 1 ? targetX : startX + dx * s + perpX * arc + ux * over;
      curY = p >= 1 ? targetY : startY + dy * s + perpY * arc + uy * over;

      if (cursorEl) {
        const lean = leanMax * Math.sin(p * Math.PI);
        cursorEl.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0) rotate(${lean.toFixed(1)}deg)`;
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
    r.className = 'agy-ripple';
    r.style.left = `${x}px`;
    r.style.top = `${y}px`;
    shadow.appendChild(r);
    setTimeout(() => r.remove(), 520);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'AGY_SHOW_INDICATOR':
        enabled = msg.enabled !== false;
        show(msg.status || 'Antigravity active');
        sendResponse({ ok: true, hidden: document.hidden });
        break;
      case 'AGY_HIDE_INDICATOR':
        hide();
        sendResponse({ ok: true });
        break;
      case 'AGY_HIDE_FOR_SCREENSHOT':
        setTempHidden(true);
        sendResponse({ ok: true, hidden: document.hidden });
        break;
      case 'AGY_SHOW_AFTER_SCREENSHOT':
        setTempHidden(false);
        sendResponse({ ok: true });
        break;
      case 'AGY_MOVE_CURSOR':
        enabled = msg.enabled !== false;
        moveCursor(msg.x, msg.y, msg.label || '', msg.durationMs ?? -1, !!msg.click);
        sendResponse({ ok: true, hidden: document.hidden });
        break;
      case 'AGY_SET_ENABLED':
        enabled = !!msg.enabled;
        if (!enabled && host) host.style.display = 'none';
        else if (enabled && active && host) host.style.display = 'block';
        sendResponse({ ok: true });
        break;
    }
  });

  window.__agyVisualIndicator = { show, hide, moveCursor, triggerClickVisual };
})();
