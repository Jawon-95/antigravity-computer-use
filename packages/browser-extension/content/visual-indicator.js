(() => {
  const EXT_ID = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) ? chrome.runtime.id : 'local';
  if (window.__agyVisualIndicator && window.__agyVisualIndicatorExtId === EXT_ID) return;

  // Clean up any stale host left over from an extension reload
  const oldHost = document.getElementById('agy-visual-overlay-host');
  if (oldHost) oldHost.remove();

  let host = null;
  let shadow = null;
  let rootEl = null;
  let cursorLayerEl = null;
  let cursorEl = null;
  let arrowWrapEl = null;
  let arrowSvgEl = null;
  let labelEl = null;
  let ringEl = null;
  let statusTextEl = null;

  let enabled = true;
  let active = false;
  let curX = -100;
  let curY = -100;
  let animFrame = null;
  let labelFadeTimer = null;
  let restTimer = null;

  // Fitts's Law + Quintic Smootherstep + Natural Arc + Micro-Overshoot + Velocity Lean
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
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function ensureMounted() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'agy-visual-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:none;';
    shadow = host.attachShadow({ mode: 'open' });

    // Pixel-accurate Claude virtual cursor spec (18x18 -> 22x22, #C6613F fill, #fff 1.5px round stroke,
    // tip anchored at (-3,-2) with origin (3,2), teardrop 3px 10px 10px 10px pill, 34px ring, resting scale 0.8)
    shadow.innerHTML = `
      <style>
        :host { all: initial !important; }
        .agy-root {
          position: fixed;
          inset: 0;
          pointer-events: none;
          direction: ltr;
          user-select: none;
        }
        /* Pause CSS animations while hidden for screenshot to prevent 2-frame CDP capture stall */
        .agy-root[data-captured="1"] {
          opacity: 0 !important;
          transition: none !important;
        }
        .agy-root[data-captured="1"] .agy-border,
        .agy-root[data-captured="1"] .agy-dot {
          animation-play-state: paused !important;
        }
        .agy-border {
          position: fixed;
          inset: 0;
          pointer-events: none;
          box-sizing: border-box;
          border: 3px solid rgba(99, 102, 241, 0.88);
          box-shadow:
            inset 0 0 22px rgba(99, 102, 241, 0.65),
            inset 0 0 44px rgba(56, 189, 248, 0.30);
          animation: agyBorderPulse 2.4s ease-in-out infinite;
        }
        @keyframes agyBorderPulse {
          0%, 100% { opacity: 0.65; }
          50% { opacity: 1; }
        }

        /* Pixel-matched Claude Virtual Cursor Layer */
        .agy-cursor-layer {
          position: fixed;
          top: 0;
          left: 0;
          direction: ltr;
          user-select: none;
          pointer-events: none;
          z-index: 2147483647;
          opacity: 0;
          transition: opacity 200ms ease-out;
        }
        .agy-cursor-layer[data-on="1"] {
          opacity: 1;
          transition-duration: 120ms;
        }
        .agy-cursor-layer > div,
        .agy-cursor > div {
          position: absolute;
          top: 0;
          left: 0;
          box-sizing: border-box;
        }
        .agy-cursor {
          will-change: transform;
          transform: translate3d(-100px, -100px, 0);
        }
        .agy-cursor-arrow {
          top: -2px !important;
          left: -3px !important;
          transform-origin: 3px 2px;
          filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.28));
          transition: transform 200ms ease-out, fill-opacity 200ms ease-out;
        }
        .agy-cursor[data-rest="1"] > .agy-cursor-arrow {
          transform: scale(0.8);
          fill-opacity: 0.55;
        }
        .agy-cursor-arrow svg {
          display: block;
          transform-origin: 3px 2px;
          transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .agy-cursor-arrow svg.clicking {
          transform: scale(0.86);
        }

        /* Exact Claude Teardrop Action Label Pill (CSS content so Ctrl+F never matches it) */
        .agy-cursor-label {
          height: 22px;
          max-width: 240px;
          padding: 3px 8px;
          overflow: hidden;
          color: #fff;
          background: rgb(198, 97, 63);
          border-radius: 3px 10px 10px 10px;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
          font: 500 12px/16px system-ui, sans-serif;
          white-space: nowrap;
          text-overflow: ellipsis;
          transition: opacity 200ms linear;
        }
        .agy-cursor-label::before {
          content: attr(data-words);
        }
        .agy-cursor-label:not([data-words]),
        .agy-cursor-label[data-words=""] {
          display: none;
        }
        .agy-cursor-label[data-spent="1"] {
          opacity: 0;
        }

        /* Exact Claude 34px Expanding Click Ring */
        @keyframes agyCursorRing {
          from { opacity: 0.95; transform: scale(0.22); }
          to { opacity: 0; transform: scale(1); }
        }
        .agy-cursor-ring > div {
          position: absolute;
          top: -17px;
          left: -17px;
          width: 34px;
          height: 34px;
          border: 3px solid rgb(198, 97, 63);
          border-radius: 50%;
          background: rgba(198, 97, 63, 0.3);
          animation: agyCursorRing 650ms ease-out forwards;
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
          box-shadow: 0 8px 28px rgba(15, 23, 42, 0.42);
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
        <div class="agy-cursor-layer" aria-hidden="true">
          <div class="agy-cursor-ring"></div>
          <div class="agy-cursor">
            <div class="agy-cursor-arrow">
              <svg width="22" height="22" viewBox="0 0 18 18" fill="none">
                <path d="M2.2 1.6 L15.4 7.9 L9.5 9.8 L7.2 15.8 Z" fill="rgb(198, 97, 63)" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/>
              </svg>
            </div>
            <div class="agy-cursor-label"></div>
          </div>
        </div>
        <div class="agy-stop-bar">
          <span class="agy-dot"></span>
          <span class="agy-status">Antigravity active</span>
          <button class="agy-stop-btn" type="button">Stop</button>
        </div>
      </div>
    `;

    rootEl = shadow.querySelector('.agy-root');
    cursorLayerEl = shadow.querySelector('.agy-cursor-layer');
    cursorEl = shadow.querySelector('.agy-cursor');
    arrowWrapEl = shadow.querySelector('.agy-cursor-arrow');
    arrowSvgEl = shadow.querySelector('.agy-cursor-arrow svg');
    labelEl = shadow.querySelector('.agy-cursor-label');
    ringEl = shadow.querySelector('.agy-cursor-ring');
    statusTextEl = shadow.querySelector('.agy-status');

    shadow.querySelector('.agy-stop-btn').addEventListener('click', () => {
      try { chrome.runtime.sendMessage({ type: 'EMERGENCY_STOP' }); } catch {}
      hide();
    });

    (document.documentElement || document.body).appendChild(host);
  }

  function positionLabel(x, y, text) {
    if (!labelEl) return;
    if (!text) {
      labelEl.removeAttribute('data-words');
      return;
    }
    labelEl.setAttribute('data-words', text);
    labelEl.removeAttribute('data-spent');

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const lw = Math.min(240, labelEl.offsetWidth || (text.length * 7 + 16));
    const lh = 22;
    const nearBottom = y + 16 + lh > vh - 8;
    const flipLeft = x + (nearBottom ? 24 : 13) + lw > vw - 8;
    const tx = nearBottom ? (flipLeft ? -6 - lw : 24) : (flipLeft ? 8 - lw : 13);
    const ty = nearBottom ? Math.min(2, vh - 8 - lh - y) : (flipLeft ? 18 : 16);
    const clampedX = clamp(tx, 8 - x, vw - 8 - lw - x);

    labelEl.style.transform = `translate(${clampedX}px, ${ty}px)`;
    labelEl.style.borderRadius = flipLeft ? '10px 3px 10px 10px' : '3px 10px 10px 10px';
  }

  function scheduleIdleState() {
    clearTimeout(labelFadeTimer);
    clearTimeout(restTimer);
    labelFadeTimer = setTimeout(() => {
      if (labelEl) labelEl.setAttribute('data-spent', '1');
    }, 1000);
    restTimer = setTimeout(() => {
      if (cursorEl) cursorEl.setAttribute('data-rest', '1');
    }, 1400);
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
    clearTimeout(labelFadeTimer);
    clearTimeout(restTimer);
    if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
    if (cursorLayerEl) cursorLayerEl.removeAttribute('data-on');
    if (host) host.style.display = 'none';
  }

  function setTempHidden(hidden) {
    if (!host || !rootEl) return;
    if (hidden) {
      rootEl.setAttribute('data-captured', '1');
    } else {
      rootEl.removeAttribute('data-captured');
      if (active && enabled) host.style.display = 'block';
    }
  }

  function moveCursor(targetX, targetY, label = '', durationMs = -1, click = false) {
    if (!enabled) return;
    show(label || 'Antigravity active');
    if (cursorLayerEl) cursorLayerEl.setAttribute('data-on', '1');
    if (cursorEl) cursorEl.removeAttribute('data-rest');
    clearTimeout(labelFadeTimer);
    clearTimeout(restTimer);

    if (animFrame) cancelAnimationFrame(animFrame);

    // Background tab fast path: zero rAF throttling!
    if (document.hidden || durationMs === 0) {
      curX = targetX;
      curY = targetY;
      if (cursorEl) cursorEl.style.transform = `translate3d(${curX}px, ${curY}px, 0)`;
      if (arrowSvgEl) arrowSvgEl.style.transform = '';
      positionLabel(curX, curY, label);
      if (click && !document.hidden) triggerClickVisual(targetX, targetY);
      scheduleIdleState();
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
    const leanMax = clamp(dx * 0.03, -MOTION.leanDeg, MOTION.leanDeg);
    const t0 = performance.now();

    positionLabel(targetX, targetY, label);

    function step(now) {
      const p = Math.min(1, (now - t0) / effectiveMs);
      const s = smootherstep(p);
      const arc = Math.sin(p * Math.PI) * arcAmp;
      const over = p > 0.65 && p < 1 ? Math.sin(((p - 0.65) / 0.35) * Math.PI) * overshootAmp : 0;

      curX = p >= 1 ? targetX : startX + dx * s + perpX * arc + ux * over;
      curY = p >= 1 ? targetY : startY + dy * s + perpY * arc + uy * over;

      if (cursorEl) {
        cursorEl.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
      }
      if (arrowSvgEl) {
        const lean = p >= 1 ? 0 : leanMax * Math.sin(p * Math.PI);
        arrowSvgEl.style.transform = Math.abs(lean) > 0.1 ? `rotate(${lean.toFixed(1)}deg)` : '';
      }
      if (p < 1) {
        animFrame = requestAnimationFrame(step);
      } else {
        animFrame = null;
        if (click) triggerClickVisual(targetX, targetY);
        scheduleIdleState();
      }
    }
    animFrame = requestAnimationFrame(step);
  }

  function triggerClickVisual(x, y) {
    if (!enabled || !ringEl) return;
    if (arrowSvgEl) {
      arrowSvgEl.classList.add('clicking');
      setTimeout(() => arrowSvgEl && arrowSvgEl.classList.remove('clicking'), 120);
    }
    ringEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    const r = document.createElement('div');
    ringEl.replaceChildren(r);
    setTimeout(() => r.remove(), 650);
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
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
  }

  window.__agyVisualIndicator = { show, hide, moveCursor, triggerClickVisual };
  window.__agyVisualIndicatorExtId = EXT_ID;
})();
