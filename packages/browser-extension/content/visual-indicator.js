(() => {
  // Antigravity Computer Use — Pixel-Exact Claude 1.0.118 Visual Indicator, Physics Cursor & Background Keep-Alive
  // Visual & motion parity with Claude Extension 1.0.118 (`cic_one_cursor` / `ClaudeCursorMotion.look`):
  // - Rounded Bezier curved-arch double-stroked terracotta arrow (#d97757, whiteStroke 4.4, colorStroke 2.3, scale 1.4)
  // - Second-order damped spring cursor physics (glideCursor: swingPeriod 560ms, damping 0.5, liftPeriod 300ms + dynamic dual drop-shadow)
  // - 3-part synchronized click animation (pressCursor: 460ms arrow rebound + 560ms radial bloom + 1100ms thin expanding ring)
  // - Closed Shadow DOM isolation + Silent AudioContext background keep-alive + 5s STATIC_INDICATOR_HEARTBEAT
  // - 48px Auto-dodging Top/Bottom Page Tag (hover-reveal Move arrow, #191919 Stop button with rounded square icon, immediate DOM unmount on Stop)

  const EXT_ID = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) ? chrome.runtime.id : 'local';
  if (window.__agyVisualIndicator && window.__agyVisualIndicatorExtId === EXT_ID) return;

  const oldHost = document.getElementById('agy-visual-overlay-host');
  if (oldHost) oldHost.remove();

  // Exact Claude 1.0.118 look & physics constants
  const LOOK = {
    arrowColor: '#d97757',
    labelColor: '#ba5b3c',
    brandRgb: '198, 97, 63',
    tagBgRgb: '185, 88, 55',
    arrowPath: 'M3.17 2.68 L13.50 7.61 L10.47 8.58 Q8.83 9.11 8.21 10.72 L7.06 13.72 Z',
    arrowBox: 18,
    tip: { x: 2.2, y: 1.6 },
    whiteStroke: 4.4,
    colorStroke: 2.3,
    arrowPx: 22,
    pageScale: 1.4,
    ringPx: 34,
    ringBorderPx: 1.25,
    bloomMix: 0.6,
  };

  const MOTION = {
    baseMs: 80,
    perBitMs: 70,
    targetPx: 24,
    minMs: 140,
    maxMs: 380,
    elbow: { x: 0.6, y: 0.8 },
  };

  const GLIDE = {
    baseMs: 340,
    perBitMs: 105,
    targetPx: 24,
    minMs: 420,
    curve: { x1: 0.17, y1: 0.84, x2: 0.44, y2: 1 },
    arc: 0.06,
    arcMaxPx: 30,
    arrivedPx: 3,
    arriveByMs: 200,
    frameMs: 16,
    settleMs: 400,
    swingPeriodMs: 560,
    swingDamping: 0.5,
    dragDeg: 1.2,
    inertiaDeg: 0.05,
    feltMaxPxPerMs: 1.6,
    feltMs: 40,
    liftAtPxPerMs: 1.5,
    liftFullPx: 220,
    liftPeriodMs: 300,
  };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmtTranslate = (p) => `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;

  // Dual-layer physically-lifted drop shadow (exact Claude formula)
  function liftShadow(lift) {
    const layers = [
      { offsetY: 0.5, blur: 0.6, opacity: 0.2 },
      { offsetY: 1.5 + 4.5 * lift, blur: 2.5 + 6 * lift, opacity: 0.25 - 0.08 * lift },
    ];
    return layers
      .map((l) => `drop-shadow(0 ${l.offsetY.toFixed(2)}px ${l.blur.toFixed(2)}px rgba(0, 0, 0, ${l.opacity.toFixed(3)}))`)
      .join(' ');
  }

  // Exact cubic-bezier evaluator for GLIDE.curve
  const evalGlideCurve = (({ x1, y1, x2, y2 }) => {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    return (t) => {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      let u = t;
      for (let i = 0; i < 8; i++) {
        const err = sx(u) - t;
        if (Math.abs(err) < 1e-7) return sy(u);
        const dx = (3 * ax * u + 2 * bx) * u + cx;
        if (Math.abs(dx) < 1e-6) break;
        u -= err / dx;
      }
      let lo = 0, hi = 1;
      u = t;
      while (hi - lo > 1e-7) {
        if (sx(u) < t) lo = u;
        else hi = u;
        u = (lo + hi) / 2;
      }
      return sy(u);
    };
  })(GLIDE.curve);

  // 3-part click press keyframes (arrow spring squish + 1100ms ring + 560ms radial bloom)
  const PRESS_ARROW_FRAMES = Array.from({ length: 24 }, (_, i) => {
    const ms = 20 * i;
    const a = (ms - 100) / 360;
    const o = ms < 100 ? (ms / 100) ** 2 * (3 - ms / 50) : Math.exp(-5 * a) * Math.cos(4.6 * a);
    return { scale: i === 23 ? 1 : Number((1 - 0.13 * o).toFixed(4)) };
  });

  const animMap = new WeakMap();
  function runWebAnim(el, keyframes, opts) {
    animMap.get(el)?.cancel();
    const anim = el.animate(keyframes, opts);
    animMap.set(el, anim);
    return anim;
  }

  function placeCursorImmediate(el, pt) {
    animMap.get(el)?.cancel();
    el.style.transform = fmtTranslate(pt);
  }

  function computeGlideFrames(from, to, maxMsOverride) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    const baseDur = clamp(
      MOTION.baseMs + MOTION.perBitMs * Math.log2(Math.max(dist, 1e-6) / MOTION.targetPx + 1),
      MOTION.minMs,
      MOTION.maxMs
    );
    const arriveCap = Math.floor(
      Math.min(
        typeof maxMsOverride === 'number' && maxMsOverride >= 0 ? Math.min(baseDur, maxMsOverride) : baseDur,
        GLIDE.arriveByMs
      )
    );
    if (dist < 0.5 || !(arriveCap > 0)) return { durationMs: 0, arriveMs: 0, frames: [] };

    let c = Math.round(Math.max(GLIDE.baseMs + GLIDE.perBitMs * Math.log2(dist / GLIDE.targetPx + 1), GLIDE.minMs));
    while (c > arriveCap && (1 - evalGlideCurve(arriveCap / c)) * dist >= GLIDE.arrivedPx) c--;

    const { elbow } = MOTION;
    const arcAmp = ((dx * elbow.y - dy * elbow.x) > 0 ? -1 : 1) * Math.min(GLIDE.arc * dist, GLIDE.arcMaxPx);
    const pointAt = (u) => {
      const side = (arcAmp * Math.sin(Math.PI * u)) / dist;
      return { x: from.x + dx * u - dy * side, y: from.y + dy * u + dx * side };
    };

    const totalFrames = Math.ceil((c + GLIDE.settleMs) / GLIDE.frameMs);
    const wSwing = (2 * Math.PI) / GLIDE.swingPeriodMs;
    const wLift = (2 * Math.PI) / GLIDE.liftPeriodMs;
    const liftAmp = Math.min(1, dist / GLIDE.liftFullPx);
    const frames = [{ ...from, deg: 0, lift: 0 }];

    let arriveMs = c;
    let prev = from;
    let felt = 0;
    let deg = 0;
    let vDeg = 0;
    let lift = 0;
    let vLift = 0;

    for (let ms = 1; ms < totalFrames * GLIDE.frameMs; ms++) {
      const u = evalGlideCurve(ms / c);
      const pt = pointAt(u);
      const vx = pt.x - prev.x;
      const vy = pt.y - prev.y;
      prev = pt;
      const vDiag = (vx - vy) * Math.SQRT1_2;
      const prevFelt = felt;
      felt += (GLIDE.feltMaxPxPerMs * Math.tanh(vDiag / GLIDE.feltMaxPxPerMs) - felt) / GLIDE.feltMs;
      vDeg += wSwing * wSwing * ((GLIDE.dragDeg * felt) / GLIDE.feltMaxPxPerMs - deg) - 2 * GLIDE.swingDamping * wSwing * vDeg + GLIDE.inertiaDeg * (felt - prevFelt);
      deg += vDeg;
      vLift += wLift * wLift * (Math.min(1, Math.hypot(vx, vy) / GLIDE.liftAtPxPerMs) * liftAmp - lift) - 2 * wLift * vLift;
      lift += vLift;
      if (arriveMs === c && (1 - u) * dist < GLIDE.arrivedPx) arriveMs = ms;
      if (ms % GLIDE.frameMs === 0) frames.push({ ...pt, deg, lift: Math.max(lift, 0) });
    }
    frames.push({ ...to, deg: 0, lift: 0 });
    return { durationMs: c, arriveMs: Math.min(arriveMs, c), frames };
  }

  // State
  let host = null;
  let shadow = null;
  let rootEl = null;
  let borderEl = null;
  let tagEl = null;
  let tagWordsEl = null;
  let cursorLayerEl = null;
  let cursorEl = null;
  let cursorBodyEl = null;
  let cursorTiltG = null;
  let arrowSvgEl = null;
  let labelEl = null;
  let ringEl = null;

  let enabled = true;
  let active = false;
  let tagAt = 'top';
  let userPreferredTagAt = 'top';
  let curPt = null;
  let labelFadeTimer = null;
  let restTimer = null;
  let heartbeatTimer = null;
  let hideSafetyTimer = null;
  let glideTimer = null;
  let glideResolve = null;
  let silentAudioCtx = null;

  function startSilentAudioKeepAlive() {
    try {
      // Only create AudioContext if tab is hidden or user has interacted (avoids Chrome autoplay console warnings)
      const hasGesture = !!(navigator.userActivation && navigator.userActivation.hasBeenActive);
      if (!silentAudioCtx && !document.hidden && !hasGesture) return;
      if (!silentAudioCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        silentAudioCtx = new AudioCtx();
        const gain = silentAudioCtx.createGain();
        gain.gain.value = 0;
        gain.connect(silentAudioCtx.destination);
        const src = silentAudioCtx.createConstantSource();
        src.connect(gain);
        src.start();
      }
      if (silentAudioCtx.state === 'suspended') {
        silentAudioCtx.resume().catch(() => {});
      }
    } catch {}
  }

  function pauseSilentAudioKeepAlive() {
    try {
      if (silentAudioCtx) {
        silentAudioCtx.close().catch(() => {});
        silentAudioCtx = null;
      }
    } catch {}
  }

  function promoteHostToTopLayer() {
    if (!host || !host.isConnected) return;
    try {
      if (typeof host.showPopover === 'function') {
        host.popover = 'manual';
        if (!host.matches(':popover-open')) {
          host.showPopover();
        }
      }
    } catch {}
  }

  document.addEventListener('fullscreenchange', () => {
    if (!host || !active) return;
    const container = document.fullscreenElement || document.documentElement;
    if (container && host.parentElement !== container) {
      container.appendChild(host);
      promoteHostToTopLayer();
    }
  });

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(async () => {
      if (!active) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
        return;
      }
      try {
        const res = await chrome.runtime.sendMessage({ type: 'STATIC_INDICATOR_HEARTBEAT' });
        if (!res || res.success === false) hide();
      } catch {
        hide();
      }
    }, 5000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function ensureMounted() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'agy-visual-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block;';
    shadow = host.attachShadow({ mode: 'closed' });

    const shadowIdle = liftShadow(0);

    shadow.innerHTML = `
      <style>
        :host {
          all: initial !important;
          position: fixed !important;
          inset: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          margin: 0 !important;
          padding: 0 !important;
          border: 0 !important;
          background: transparent !important;
          overflow: visible !important;
          pointer-events: none !important;
          z-index: 2147483647 !important;
          display: block !important;
        }
        :host([data-hidden="1"]) {
          display: none !important;
        }
        .agy-root {
          position: fixed;
          inset: 0;
          pointer-events: none;
          direction: ltr;
          user-select: none;
          z-index: 2147483647;
        }
        .agy-root[data-unseen="1"] {
          opacity: 0 !important;
          transition: none !important;
        }
        .agy-root[data-unseen="1"] .agy-border-inner {
          animation-play-state: paused !important;
        }
        .agy-border {
          position: fixed;
          inset: 0;
          pointer-events: none;
          z-index: 2147483646;
        }
        .agy-border::after {
          content: "";
          position: absolute;
          inset: 0;
          box-shadow: inset 0 0 0 4px ${LOOK.labelColor};
        }
        .agy-border-inner {
          position: absolute;
          inset: 0;
          will-change: opacity;
          box-shadow:
            inset 0 0 22px rgba(${LOOK.brandRgb}, 0.8),
            inset 0 0 44px rgba(${LOOK.brandRgb}, 0.5),
            inset 0 0 66px rgba(${LOOK.brandRgb}, 0.25);
          animation: agyPulse 2s ease-in-out infinite;
        }
        @keyframes agyPulse {
          0%, 100% { opacity: 0.6; }
          50% { opacity: 1; }
        }

        /* Exact Claude 1.0.118 48px Page Tag */
        .agy-page-tag {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          display: flex;
          align-items: center;
          gap: 8px;
          box-sizing: border-box;
          width: fit-content;
          max-width: calc(100vw - 16px);
          height: 48px;
          margin: 0 auto;
          padding: 4px 8px 0 14px;
          border-radius: 0 0 14px 14px;
          direction: ltr;
          user-select: none;
          pointer-events: auto;
          white-space: nowrap;
          color: #fff;
          background: rgb(${LOOK.tagBgRgb});
          filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.22));
          font: 600 14px/20px system-ui, sans-serif;
          z-index: 2147483647;
          transition: opacity 150ms ease-out;
        }
        .agy-page-tag[data-at="bottom"] {
          top: auto;
          bottom: 0;
          padding: 0 8px 4px 14px;
          border-radius: 14px 14px 0 0;
          filter: drop-shadow(0 -2px 5px rgba(0, 0, 0, 0.22));
        }
        .agy-page-tag[inert] {
          opacity: 0 !important;
          pointer-events: none !important;
        }
        .agy-tag-mark {
          flex: none;
          display: block;
          width: 16px;
          height: 16px;
          color: #fff;
        }
        .agy-tag-words {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .agy-tag-words::before {
          content: attr(data-words);
        }
        .agy-tag-btn {
          position: relative;
          display: flex;
          flex: none;
          align-items: center;
          justify-content: center;
          gap: 4px;
          box-sizing: border-box;
          height: 28px;
          margin: 0;
          padding: 0 9px;
          border: 0;
          border-radius: 8px;
          color: #fff;
          background: rgba(0, 0, 0, 0.18);
          font: 435 14px/20px system-ui, sans-serif;
          cursor: pointer;
        }
        .agy-tag-btn:hover { background: rgba(0, 0, 0, 0.28); }
        .agy-tag-move {
          width: 24px;
          height: 24px;
          margin: 0 -2px 0 -4px;
          padding: 0;
          border-radius: 7px;
          opacity: 0;
          transition: opacity 140ms ease;
        }
        .agy-page-tag:hover .agy-tag-move,
        .agy-page-tag:focus-within .agy-tag-move {
          opacity: 1;
        }
        .agy-page-tag[data-at="bottom"] .agy-tag-move svg {
          transform: rotate(180deg);
        }
        .agy-tag-stop {
          gap: 5px;
          padding: 0 10px 0 7px;
          background: #191919;
        }
        .agy-tag-stop:hover { background: #3c3c3c; }
        .agy-tag-stop::after { content: "Stop"; }
        .agy-stop-sq {
          width: 10px;
          height: 10px;
          border-radius: 2.5px;
          background: #fff;
          flex: none;
        }

        /* Exact Claude 1.0.118 Unified Cursor Layer (data-one) */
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
        .agy-cursor-layer div {
          position: absolute;
          top: 0;
          left: 0;
          box-sizing: border-box;
        }
        .agy-cursor {
          will-change: transform;
          transform: translate(-100px, -100px);
        }
        .agy-cursor-arrow {
          top: -2px;
          left: -3px;
          transform-origin: 3px 2px;
          scale: ${LOOK.pageScale};
          filter: none;
          transition: transform 200ms ease-out;
        }
        .agy-cursor[data-rest="1"] > .agy-cursor-arrow {
          transform: scale(0.8);
        }
        .agy-cursor-body {
          transform-origin: 3px 2px;
          filter: ${shadowIdle};
        }
        .agy-cursor-body svg {
          display: block;
          overflow: visible;
          transform-origin: 3px 2px;
        }
        .agy-cursor-body g {
          transform-box: view-box;
          transform-origin: ${LOOK.tip.x}px ${LOOK.tip.y}px;
        }
        .agy-cursor-body path {
          fill-opacity: 1;
          transition: opacity 200ms ease-out;
        }
        .agy-cursor[data-rest="1"] .agy-cursor-body path:last-child {
          opacity: 0.55;
        }

        /* Exact Claude 1.0.118 Teardrop Label (#ba5b3c) */
        .agy-cursor-label {
          height: 22px;
          max-width: 240px;
          padding: 3px 8px;
          overflow: hidden;
          color: #fff;
          background: ${LOOK.labelColor};
          border-radius: 3px 10px 10px 10px;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
          font: 500 12px/16px system-ui, sans-serif;
          white-space: nowrap;
          text-overflow: ellipsis;
          transition: opacity 200ms linear;
        }
        .agy-cursor-label::before { content: attr(data-words); }
        .agy-cursor-label:not([data-words]),
        .agy-cursor-label[data-words=""] { display: none; }
        .agy-cursor-label[data-spent="1"] { opacity: 0; }

        /* Exact Claude 1.0.118 2-layer Click Ring + Soft Radial Bloom */
        .agy-cursor-ring > div {
          top: -${LOOK.ringPx}px;
          left: -${LOOK.ringPx}px;
          width: ${2 * LOOK.ringPx}px;
          height: ${2 * LOOK.ringPx}px;
          border: ${2 * LOOK.ringBorderPx}px solid ${LOOK.arrowColor};
          border-radius: 50%;
          background: none;
          opacity: 0;
        }
        .agy-cursor-ring > [data-bloom="1"] {
          border: 0;
          background: radial-gradient(closest-side, color-mix(in srgb, ${LOOK.arrowColor} ${100 * LOOK.bloomMix}%, transparent), transparent);
        }

        @media print {
          .agy-root { display: none !important; }
        }
        @media (prefers-reduced-motion: reduce) {
          .agy-border-inner { animation: none; }
          .agy-cursor-arrow, .agy-cursor-label, .agy-cursor-body path { transition: none; }
        }
      </style>
      <div class="agy-root">
        <div class="agy-border"><div class="agy-border-inner"></div></div>
        <div class="agy-page-tag" data-at="top" role="group">
          <svg class="agy-tag-mark" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round">
            <path d="M8 1.6V14.4M1.6 8H14.4M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"/>
          </svg>
          <span class="agy-tag-words" data-words="Antigravity is working here"></span>
          <button class="agy-tag-btn agy-tag-move" type="button" title="Move bar" aria-label="Move bar">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
              <path d="M8 2.625L8 13M12 9L8 13L4 9"/>
            </svg>
          </button>
          <button class="agy-tag-btn agy-tag-stop" type="button" aria-label="Stop Antigravity">
            <span class="agy-stop-sq" aria-hidden="true"></span>
          </button>
        </div>
        <div class="agy-cursor-layer" aria-hidden="true">
          <div class="agy-cursor-ring"></div>
          <div class="agy-cursor">
            <div class="agy-cursor-arrow">
              <div class="agy-cursor-body">
                <svg width="${LOOK.arrowPx}" height="${LOOK.arrowPx}" viewBox="0 0 ${LOOK.arrowBox} ${LOOK.arrowBox}" fill="none">
                  <g>
                    <path d="${LOOK.arrowPath}" fill="#fff" stroke="#fff" stroke-width="${LOOK.whiteStroke}" stroke-linejoin="round"/>
                    <path d="${LOOK.arrowPath}" fill="${LOOK.arrowColor}" stroke="${LOOK.arrowColor}" stroke-width="${LOOK.colorStroke}" stroke-linejoin="round"/>
                  </g>
                </svg>
              </div>
            </div>
            <div class="agy-cursor-label"></div>
          </div>
        </div>
      </div>
    `;

    rootEl = shadow.querySelector('.agy-root');
    borderEl = shadow.querySelector('.agy-border');
    tagEl = shadow.querySelector('.agy-page-tag');
    tagAt = userPreferredTagAt;
    if (tagEl) tagEl.dataset.at = tagAt;
    tagWordsEl = shadow.querySelector('.agy-tag-words');
    cursorLayerEl = shadow.querySelector('.agy-cursor-layer');
    cursorEl = shadow.querySelector('.agy-cursor');
    cursorBodyEl = shadow.querySelector('.agy-cursor-body');
    arrowSvgEl = shadow.querySelector('.agy-cursor-body svg');
    cursorTiltG = shadow.querySelector('.agy-cursor-body svg g');
    labelEl = shadow.querySelector('.agy-cursor-label');
    ringEl = shadow.querySelector('.agy-cursor-ring');

    // Prevent page click-through on tag controls
    tagEl.addEventListener('mousedown', (e) => e.preventDefault());
    for (const ev of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu']) {
      tagEl.addEventListener(ev, (e) => e.stopPropagation());
    }
    const moveBtn = shadow.querySelector('.agy-tag-move');
    const stopBtn = shadow.querySelector('.agy-tag-stop');
    const handleMove = (e) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopPropagation();
      userPreferredTagAt = tagAt === 'top' ? 'bottom' : 'top';
      tagAt = userPreferredTagAt;
      tagEl.dataset.at = tagAt;
    };
    const handleStop = (e) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopPropagation();
      hide();
      try { chrome.runtime.sendMessage({ type: 'EMERGENCY_STOP' }).catch?.(() => {}); } catch {}
    };
    moveBtn.addEventListener('click', handleMove);
    stopBtn.addEventListener('click', handleStop);

    const mountRoot = document.fullscreenElement || document.documentElement || document.body;
    if (mountRoot) {
      mountRoot.appendChild(host);
      promoteHostToTopLayer();
    }
  }

  function updateTagDodge(targetX, targetY) {
    if (!tagEl) return;
    const rect = tagEl.getBoundingClientRect();
    const nearX = targetX >= rect.left - 24 && targetX <= rect.right + 24;
    const vh = window.innerHeight;
    const hitsTop = nearX && targetY <= rect.height + 16;
    const hitsBottom = nearX && targetY >= vh - rect.height - 16;
    if (userPreferredTagAt === 'top') {
      tagAt = hitsTop && !hitsBottom ? 'bottom' : 'top';
    } else {
      tagAt = hitsBottom && !hitsTop ? 'top' : 'bottom';
    }
    tagEl.dataset.at = tagAt;
  }

  function setTagInertForPoint(pt) {
    if (!tagEl) return;
    if (!pt) {
      tagEl.inert = false;
      return;
    }
    const r = tagEl.getBoundingClientRect();
    tagEl.inert = pt.x >= r.left - 2 && pt.x <= r.right + 2 && pt.y >= r.top - 2 && pt.y <= r.bottom + 2;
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
    const nearBottom = y + 22 + lh > vh - 8;
    const flipLeft = x + (nearBottom ? 24 : 19) + lw > vw - 8;
    const tx = nearBottom ? (flipLeft ? -6 - lw : 24) : (flipLeft ? 1 - lw : 19);
    const ty = nearBottom ? Math.min(2, vh - 8 - lh - y) : 22;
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

  function show(statusText) {
    active = true;
    startSilentAudioKeepAlive();
    startHeartbeat();
    if (!enabled) return;
    ensureMounted();
    if (tagWordsEl && statusText) tagWordsEl.setAttribute('data-words', statusText);
    if (tagEl) tagEl.inert = false;
    if (rootEl) {
      rootEl.removeAttribute('data-unseen');
      rootEl.style.display = '';
    }
    if (host) {
      host.removeAttribute('data-hidden');
      promoteHostToTopLayer();
    }
  }

  function hide() {
    active = false;
    pauseSilentAudioKeepAlive();
    stopHeartbeat();
    clearTimeout(labelFadeTimer);
    clearTimeout(restTimer);
    clearTimeout(hideSafetyTimer);
    if (glideTimer) {
      clearTimeout(glideTimer);
      glideTimer = null;
    }
    if (glideResolve) {
      const r = glideResolve;
      glideResolve = null;
      r({ hidden: true, rang: false, aborted: true });
    }
    if (cursorLayerEl) cursorLayerEl.removeAttribute('data-on');
    if (tagEl) tagEl.inert = false;
    if (rootEl) rootEl.style.display = 'none';
    if (host) {
      host.setAttribute('data-hidden', '1');
      try { if (typeof host.hidePopover === 'function' && host.matches(':popover-open')) host.hidePopover(); } catch {}
      host.remove();
    }
    host = null;
    shadow = null;
    rootEl = null;
    borderEl = null;
    tagEl = null;
    tagWordsEl = null;
    cursorLayerEl = null;
    cursorEl = null;
    cursorBodyEl = null;
    cursorTiltG = null;
    arrowSvgEl = null;
    labelEl = null;
    ringEl = null;
  }

  function setTempHidden(hidden, clickAt) {
    clearTimeout(hideSafetyTimer);
    if (!host || !rootEl) return;
    if (hidden) {
      rootEl.setAttribute('data-unseen', '1');
      if (clickAt) setTagInertForPoint(clickAt);
      hideSafetyTimer = setTimeout(() => setTempHidden(false), 5000);
    } else {
      rootEl.removeAttribute('data-unseen');
      setTagInertForPoint(null);
      if (active && enabled) {
        rootEl.style.display = '';
        host.removeAttribute('data-hidden');
      }
    }
  }

  // Exact Claude 1.0.118 3-part click effect: arrow rebound + radial bloom + thin expanding ring
  function triggerClickRing(x, y) {
    if (!enabled || !ringEl || document.hidden) return;
    ringEl.style.transform = `translate(${x}px, ${y}px) scale(${LOOK.pageScale / 2})`;

    const bloom = document.createElement('div');
    bloom.setAttribute('data-bloom', '1');
    const ring = document.createElement('div');
    ringEl.replaceChildren(bloom, ring);

    const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      ring.animate([{ opacity: 0.95 }, { opacity: 0 }], { duration: 600 });
      setTimeout(() => { bloom.remove(); ring.remove(); }, 620);
      return;
    }

    if (arrowSvgEl) {
      arrowSvgEl.animate(PRESS_ARROW_FRAMES, { duration: 460 });
    }
    ring.animate([{ scale: 0.25 }, { scale: 1.45 }], { duration: 1100, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    ring.animate([{ opacity: 0.7 }, { opacity: 0 }], { duration: 1100, easing: 'cubic-bezier(0.5, 1, 0.89, 1)' });
    bloom.animate([{ scale: 0.35 }, { scale: 1.05 }], { duration: 560, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' });
    bloom.animate([{ opacity: 0.5 }, { opacity: 0 }], { duration: 560, easing: 'cubic-bezier(0.5, 1, 0.89, 1)' });

    setTimeout(() => { bloom.remove(); ring.remove(); }, 1120);
  }

  function moveCursor(targetX, targetY, label = '', maxMs, click = false) {
    if (!enabled) return Promise.resolve({ hidden: document.hidden, rang: false });
    show('Antigravity is working here');
    if (cursorLayerEl) cursorLayerEl.setAttribute('data-on', '1');
    if (cursorEl) cursorEl.removeAttribute('data-rest');
    clearTimeout(labelFadeTimer);
    clearTimeout(restTimer);

    const target = { x: Math.round(targetX), y: Math.round(targetY) };
    updateTagDodge(target.x, target.y);

    const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.hidden || maxMs === 0 || reducedMotion || !curPt) {
      curPt = target;
      if (cursorEl) placeCursorImmediate(cursorEl, target);
      positionLabel(target.x, target.y, label);
      if (click && !document.hidden) triggerClickRing(target.x, target.y);
      scheduleIdleState();
      return Promise.resolve({ hidden: document.hidden, rang: click && !document.hidden });
    }

    const from = curPt;
    curPt = target;
    const plan = computeGlideFrames(from, target, maxMs);
    positionLabel(target.x, target.y, label);

    if (plan.frames.length === 0) {
      placeCursorImmediate(cursorEl, target);
      if (click) triggerClickRing(target.x, target.y);
      scheduleIdleState();
      return Promise.resolve({ hidden: false, rang: !!click });
    }

    const totalMs = (plan.frames.length - 1) * GLIDE.frameMs;
    placeCursorImmediate(cursorEl, target);
    runWebAnim(cursorEl, plan.frames.map((p) => ({ transform: fmtTranslate(p) })), totalMs);
    if (cursorTiltG) {
      runWebAnim(cursorTiltG, plan.frames.map((p) => ({ transform: `rotate(${p.deg.toFixed(2)}deg)` })), totalMs);
    }
    if (cursorBodyEl) {
      runWebAnim(
        cursorBodyEl,
        plan.frames.map((p) => ({ scale: (1 + 0.06 * p.lift).toFixed(4), filter: liftShadow(p.lift) })),
        totalMs
      );
    }

    if (glideTimer) {
      clearTimeout(glideTimer);
      glideTimer = null;
    }
    if (glideResolve) {
      const prevResolve = glideResolve;
      glideResolve = null;
      prevResolve({ hidden: false, rang: false, superseded: true });
    }
    return new Promise((resolve) => {
      glideResolve = resolve;
      glideTimer = setTimeout(() => {
        glideTimer = null;
        glideResolve = null;
        if (!active) {
          resolve({ hidden: true, rang: false, aborted: true });
          return;
        }
        if (click) triggerClickRing(target.x, target.y);
        scheduleIdleState();
        resolve({ hidden: false, rang: !!click, durationMs: plan.arriveMs });
      }, plan.arriveMs);
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'AGY_SHOW_INDICATOR':
          enabled = msg.enabled !== false;
          show(msg.status || 'Antigravity is working here');
          sendResponse({ ok: true, hidden: document.hidden });
          break;
        case 'AGY_HIDE_INDICATOR':
          hide();
          sendResponse({ ok: true });
          break;
        case 'AGY_HIDE_FOR_SCREENSHOT':
          setTempHidden(true, msg.at || null);
          sendResponse({ ok: true, hidden: document.hidden });
          break;
        case 'AGY_SHOW_AFTER_SCREENSHOT':
          setTempHidden(false);
          sendResponse({ ok: true });
          break;
        case 'AGY_MOVE_CURSOR':
          enabled = msg.enabled !== false;
          if (msg.waitForGlide && !document.hidden) {
            moveCursor(msg.x, msg.y, msg.label || '', msg.durationMs, !!msg.click)
              .then((res) => sendResponse({ ok: true, ...res }));
            return true;
          }
          moveCursor(msg.x, msg.y, msg.label || '', msg.durationMs, !!msg.click);
          sendResponse({ ok: true, hidden: document.hidden });
          break;
        case 'AGY_SET_ENABLED':
          enabled = !!msg.enabled;
          if (!enabled) {
            if (rootEl) rootEl.style.display = 'none';
            if (host) host.setAttribute('data-hidden', '1');
          } else if (enabled && active) {
            ensureMounted();
            if (rootEl) rootEl.style.display = '';
            if (host) {
              host.removeAttribute('data-hidden');
              promoteHostToTopLayer();
            }
          }
          sendResponse({ ok: true });
          break;
      }
    });
  }

  function getState() {
    const paths = shadow ? shadow.querySelectorAll('.agy-cursor-body path') : [];
    const mainPath = paths.length > 0 ? paths[paths.length - 1] : null;
    const stopRect = shadow ? shadow.querySelector('.agy-tag-stop')?.getBoundingClientRect() : null;
    const moveRect = shadow ? shadow.querySelector('.agy-tag-move')?.getBoundingClientRect() : null;
    const tagRect = tagEl ? tagEl.getBoundingClientRect() : null;
    return {
      mounted: !!(host && host.isConnected),
      visible: !!(host && host.isConnected && getComputedStyle(host).display !== 'none' && rootEl && getComputedStyle(rootEl).display !== 'none'),
      closedShadow: !!host && host.shadowRoot === null,
      active,
      tagAt,
      tagRect: tagRect ? { top: Math.round(tagRect.top), bottom: Math.round(tagRect.bottom), left: Math.round(tagRect.left), right: Math.round(tagRect.right), width: Math.round(tagRect.width), height: Math.round(tagRect.height) } : null,
      stopCenter: stopRect && stopRect.width > 0 ? [Math.round(stopRect.left + stopRect.width / 2), Math.round(stopRect.top + stopRect.height / 2)] : null,
      moveCenter: moveRect && moveRect.width > 0 ? [Math.round(moveRect.left + moveRect.width / 2), Math.round(moveRect.top + moveRect.height / 2)] : null,
      pathD: mainPath ? mainPath.getAttribute('d') : null,
      fill: mainPath ? mainPath.getAttribute('fill') : null,
      doubleStroked: paths.length === 2,
      lbl: labelEl ? labelEl.getAttribute('data-words') : null,
    };
  }

  window.__agyVisualIndicator = { show, hide, moveCursor, triggerClickRing, getState };
  window.__agyVisualIndicatorExtId = EXT_ID;
})();
