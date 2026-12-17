(() => {
  const BRIDGE_VERSION = '3.0';
  if (window.__agyBridge && window.__agyBridgeVersion === BRIDGE_VERSION) return;

  const elementMap = new Map(); // ref -> WeakRef<Element>
  const reverseMap = new WeakMap(); // Element -> ref
  const formInputBusy = new WeakSet();
  let refCounter = 0;
  let snapshotSeq = 0;
  let lastSnapshot = null;

  const INTERACTIVE_TAGS = new Set([
    'a', 'button', 'input', 'textarea', 'select', 'option', 'summary', 'details'
  ]);

  const INTERACTIVE_ROLES = new Set([
    'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
    'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem',
    'menuitemcheckbox', 'menuitemradio', 'treeitem', 'gridcell', 'row'
  ]);

  const STRUCTURAL_ROLES = new Set([
    'main', 'navigation', 'banner', 'contentinfo', 'complementary', 'form',
    'region', 'dialog', 'alertdialog', 'alert', 'status', 'heading', 'list',
    'listitem', 'table', 'row', 'cell', 'columnheader', 'rowheader', 'article',
    'section', 'toolbar', 'menu', 'menubar', 'tablist', 'tabpanel', 'tree', 'img'
  ]);

  const IGNORED_TAGS = new Set([
    'script', 'style', 'noscript', 'template', 'meta', 'link', 'head', 'title', 'svg', 'path'
  ]);

  const TEXT_SKIP_TAGS = new Set([
    'script', 'style', 'template', 'noscript', 'textarea', 'select', 'option', 'input'
  ]);

  const CONTAINER_TAGS = new Set(['tr', 'li', 'article', 'dialog', 'fieldset', 'form', 'aside', 'section']);
  const CONTAINER_ROLES = new Set(['row', 'listitem', 'article', 'dialog', 'alertdialog']);

  const SENSITIVE_AUTOCOMPLETE = [
    'current-password', 'new-password', 'one-time-code',
    'cc-number', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year'
  ];

  function getOrAssignRef(el) {
    let ref = reverseMap.get(el);
    if (ref) {
      const wr = elementMap.get(ref);
      if (wr && wr.deref() === el) return ref;
    }
    refCounter += 1;
    ref = `ref_${refCounter}`;
    reverseMap.set(el, ref);
    elementMap.set(ref, new WeakRef(el));
    if (getRootScope(el) !== document) {
      el[Symbol.for('agy.shadowRef')] = true;
    }
    return ref;
  }

  function pruneDeadRefs() {
    for (const [ref, wr] of elementMap.entries()) {
      if (!wr.deref()) elementMap.delete(ref);
    }
  }

  function resolveRef(ref) {
    const wr = elementMap.get(ref);
    if (!wr) return null;
    const el = wr.deref();
    if (!el || !el.isConnected) {
      elementMap.delete(ref);
      return null;
    }
    return el;
  }

  function getRootScope(el) {
    try {
      const r = HTMLElement.prototype.getRootNode.call(el);
      return r instanceof ShadowRoot ? r : document;
    } catch {
      return document;
    }
  }

  function getShadowHost(el) {
    const r = getRootScope(el);
    return r === document ? null : r.host;
  }

  function cleanText(s, maxLen = 110) {
    if (!s) return '';
    let str = String(s);
    if (str.length > maxLen * 4) str = str.slice(0, maxLen * 4);
    const cleaned = str.replace(/[\s\u0000-\u001f\u0085]+/g, ' ').trim();
    return cleaned.length > maxLen ? cleaned.slice(0, maxLen) + '...' : cleaned;
  }

  function isElementNode(el) {
    return !!(el && el.nodeType === 1);
  }

  function getStyle(el) {
    try {
      const win = el.ownerDocument?.defaultView || window;
      return win.getComputedStyle(el);
    } catch {
      return null;
    }
  }

  function getViewportRect(el) {
    const r = el.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    try {
      let win = el.ownerDocument?.defaultView;
      let guard = 0;
      while (win && win !== window && guard++ < 8) {
        const fe = win.frameElement;
        if (!fe) break;
        const fr = fe.getBoundingClientRect();
        dx += fr.left;
        dy += fr.top;
        win = fe.ownerDocument?.defaultView;
      }
    } catch {}
    if (dx === 0 && dy === 0) return r;
    return {
      left: r.left + dx,
      top: r.top + dy,
      right: r.right + dx,
      bottom: r.bottom + dy,
      width: r.width,
      height: r.height,
    };
  }

  function isSlotWithAssigned(el) {
    return !!(isElementNode(el) && el.tagName === 'SLOT' && typeof el.assignedNodes === 'function' && el.assignedNodes().length > 0);
  }

  // Fast text extractor with <slot> & shadowRoot flattening (zero forced layout reflow!)
  function extractFastText(el, maxLen = 110, skipInteractive = false) {
    const tag = el.tagName.toLowerCase();
    if (TEXT_SKIP_TAGS.has(tag)) return '';
    let out = '';
    const stack = [el];
    let visited = 0;
    while (stack.length > 0 && out.length < maxLen * 2 && visited < 260) {
      const node = stack.pop();
      visited += 1;
      if (node.nodeType === 3) {
        const val = node.nodeValue;
        if (val && val.trim()) out += (out ? ' ' : '') + val.trim();
      } else if (node.nodeType === 1) {
        if (node !== el) {
          const nt = node.tagName.toLowerCase();
          if (TEXT_SKIP_TAGS.has(nt) || IGNORED_TAGS.has(nt)) continue;
          if (node.id === 'agy-visual-overlay-host') continue;
          if (node.getAttribute('aria-hidden') === 'true') continue;
          if (skipInteractive && isNativelyInteractive(node, getImplicitRole(node))) continue;
          const al = node.getAttribute('aria-label');
          if (al && al.trim()) {
            out += (out ? ' ' : '') + al.trim();
            continue;
          }
          if (nt === 'img') {
            const alt = node.getAttribute('alt');
            if (alt && alt.trim()) out += (out ? ' ' : '') + alt.trim();
            continue;
          }
        }
        const cn = (node.tagName === 'SLOT' && typeof node.assignedNodes === 'function')
          ? node.assignedNodes({ flatten: true })
          : node.childNodes;
        for (let i = Math.min(cn.length, 50) - 1; i >= 0; i--) {
          stack.push(cn[i]);
        }
        if (node.shadowRoot && node.shadowRoot.childNodes) {
          const sr = node.shadowRoot.childNodes;
          for (let i = Math.min(sr.length, 50) - 1; i >= 0; i--) {
            stack.push(sr[i]);
          }
        }
      }
    }
    return cleanText(out, maxLen);
  }

  function isSensitiveField(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || el.type || 'text').toLowerCase();
      if (type === 'password' || type === 'hidden') return true;
    }
    const host = getShadowHost(el);
    const ac = ((el.getAttribute('autocomplete') || '') + ' ' + (host?.getAttribute('autocomplete') || '')).toLowerCase();
    if (ac && SENSITIVE_AUTOCOMPLETE.some((t) => ac.includes(t))) return true;
    if (tag === 'input' || tag === 'textarea') {
      try {
        const st = getStyle(el);
        const wts = st?.webkitTextSecurity;
        if (wts && wts !== 'none') return true;
        if ((st?.fontFamily || '').toLowerCase().includes('text-security')) return true;
      } catch {}
    }
    return false;
  }

  // Claude-parity: collect normalized [0..1] viewport rects of visible sensitive inputs for screenshot gray-box masking
  function getSensitiveRects() {
    const rects = [];
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    let visited = 0;

    function scan(root) {
      if (!root || visited > 8000) return;
      const stack = [root];
      while (stack.length && visited < 8000) {
        const el = stack.pop();
        if (!isElementNode(el)) continue;
        visited++;
        if (el.id === 'agy-visual-overlay-host') continue;
        const tag = el.tagName.toLowerCase();
        if (IGNORED_TAGS.has(tag)) continue;

        if ((tag === 'input' || tag === 'textarea') && isSensitiveField(el)) {
          const type = (el.getAttribute('type') || '').toLowerCase();
          if (type !== 'hidden') {
            const vis = getVisibilityInfo(el);
            if (vis.selfVisible && vis.rect && isRectInViewport(vis.rect)) {
              const r = vis.rect;
              const x = Math.max(0, r.left) / vw;
              const y = Math.max(0, r.top) / vh;
              const right = Math.min(vw, r.right) / vw;
              const bottom = Math.min(vh, r.bottom) / vh;
              if (right > x && bottom > y) {
                rects.push({ x, y, width: right - x, height: bottom - y });
              }
            }
          }
        }
        const children = getDirectChildren(el);
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      }
    }

    if (document.body) scan(document.body);
    return rects;
  }

  function getVisibilityInfo(el) {
    if (!isElementNode(el)) return { subtreeHidden: true, selfVisible: false, rect: null };
    if (el.hidden || el.hasAttribute('inert')) return { subtreeHidden: true, selfVisible: false, rect: null };
    const style = getStyle(el);
    if (!style || style.display === 'none') return { subtreeHidden: true, selfVisible: false, rect: null };
    if (style.display === 'contents') {
      // Interactive controls styled with display:contents still have clickable child boxes
      const role = getImplicitRole(el);
      if (isNativelyInteractive(el, role)) {
        const firstChild = el.firstElementChild;
        if (firstChild) {
          const cr = getViewportRect(firstChild);
          if (cr.width >= 1 || cr.height >= 1) {
            return { subtreeHidden: false, selfVisible: true, rect: cr };
          }
        }
      }
      return { subtreeHidden: false, selfVisible: false, rect: null };
    }

    const rect = getViewportRect(el);
    const zeroSize = rect.width < 1 && rect.height < 1;
    if (zeroSize) {
      const clips = style.overflow === 'hidden' || style.overflow === 'clip'
        || (style.overflowX === 'hidden' && style.overflowY === 'hidden');
      return { subtreeHidden: clips, selfVisible: false, rect };
    }

    // Prefer native Element.checkVisibility when available (matches Claude 1.0.112)
    if (typeof el.checkVisibility === 'function') {
      try {
        const isInput = el.tagName === 'INPUT';
        const ok = el.checkVisibility({
          checkOpacity: !isInput,
          checkVisibilityCSS: true,
          opacityProperty: !isInput,
          visibilityProperty: true,
        });
        return { subtreeHidden: false, selfVisible: ok, rect };
      } catch {}
    }

    const visHidden = style.visibility === 'hidden' || style.visibility === 'collapse';
    const zeroOpacity = parseFloat(style.opacity) === 0 && el.tagName !== 'INPUT';
    if (visHidden || zeroOpacity) return { subtreeHidden: false, selfVisible: false, rect };
    return { subtreeHidden: false, selfVisible: true, rect };
  }

  function isRectInViewport(rect) {
    if (!rect) return true;
    return rect.top < window.innerHeight && rect.bottom > 0 && rect.left < window.innerWidth && rect.right > 0;
  }

  function getImplicitRole(el) {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.trim().toLowerCase().split(/\s+/)[0];

    const tag = el.tagName.toLowerCase();
    switch (tag) {
      case 'a': return el.hasAttribute('href') ? 'link' : 'generic';
      case 'button': return 'button';
      case 'textarea': return 'textbox';
      case 'select': return el.multiple ? 'listbox' : 'combobox';
      case 'option': return 'option';
      case 'summary': return 'button';
      case 'img': return 'img';
      case 'nav': return 'navigation';
      case 'main': return 'main';
      case 'header': return 'banner';
      case 'footer': return 'contentinfo';
      case 'aside': return 'complementary';
      case 'article': return 'article';
      case 'form': return 'form';
      case 'dialog': return 'dialog';
      case 'ul':
      case 'ol': return 'list';
      case 'li': return 'listitem';
      case 'table': return 'table';
      case 'tr': return 'row';
      case 'th': return 'columnheader';
      case 'td': return 'cell';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return 'heading';
      case 'input': {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image') return 'button';
        if (type === 'file') return 'file-input';
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'range') return 'slider';
        if (type === 'number') return 'spinbutton';
        if (type === 'search') return 'searchbox';
        if (type === 'hidden') return 'none';
        return 'textbox';
      }
      default:
        if (el.isContentEditable) return 'textbox';
        return 'generic';
    }
  }

  function isNativelyInteractive(el, role) {
    const tag = el.tagName.toLowerCase();
    if (INTERACTIVE_TAGS.has(tag)) {
      if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;
      if (tag === 'a' && !el.hasAttribute('href') && !el.onclick && el.tabIndex < 0) return false;
      return true;
    }
    if (INTERACTIVE_ROLES.has(role) || role === 'file-input') return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute('onclick')) return true;
    const tabIndex = el.getAttribute('tabindex');
    if (tabIndex !== null && parseInt(tabIndex, 10) >= 0) return true;
    return false;
  }

  function isInteractive(el, role, ancestorInteractive = false, ancestorRole = '', ancestorName = '') {
    if (isNativelyInteractive(el, role)) return true;
    try {
      const cursor = window.getComputedStyle(el).cursor;
      if (cursor === 'pointer' && el.children.length <= 3) {
        if (ancestorInteractive && ancestorRole !== 'row' && ancestorRole !== 'listitem' && ancestorRole !== 'gridcell') {
          return false;
        }
        if (ancestorInteractive) {
          const ownText = extractFastText(el, 60);
          if (!ownText || ownText === ancestorName || ownText.length > 40) return false;
          if (el.children.length === 1 && extractFastText(el.children[0], 60) === ownText) return false;
          return true;
        }
        const ownText = extractFastText(el, 110);
        if (el.children.length === 1) {
          const child = el.children[0];
          const childText = extractFastText(child, 110);
          if (ownText && childText === ownText) {
            const childRole = getImplicitRole(child);
            if (isNativelyInteractive(child, childRole)) return false;
            try { if (window.getComputedStyle(child).cursor === 'pointer') return false; } catch {}
          }
        }
        return true;
      }
    } catch {}
    return false;
  }

  const CONTAINER_LABEL_ONLY_ROLES = new Set([
    'main', 'navigation', 'banner', 'contentinfo', 'complementary', 'form',
    'region', 'dialog', 'alertdialog', 'article', 'section', 'list', 'table', 'toolbar', 'menu', 'menubar', 'tablist', 'tabpanel', 'tree'
  ]);

  function getAccessibleName(el, role) {
    if (isSlotWithAssigned(el)) return '';
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return cleanText(ariaLabel);

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const root = getRootScope(el);
      const parts = labelledBy.split(/\s+/).slice(0, 3).map((id) => {
        const refEl = root && typeof root.getElementById === 'function' ? root.getElementById(id) : document.getElementById(id);
        return refEl ? extractFastText(refEl, 110) : '';
      }).filter(Boolean);
      if (parts.length) return cleanText(parts.join(' '));
    }

    const tag = el.tagName.toLowerCase();
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && el.id) {
      try {
        const root = getRootScope(el);
        const lbl = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) {
          const t = extractFastText(lbl, 110);
          if (t) return t;
        }
      } catch {}
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel !== el && (tag === 'input' || tag === 'select' || tag === 'textarea')) {
      const t = extractFastText(parentLabel, 110);
      if (t) return t;
    }

    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return cleanText(placeholder);

    const title = el.getAttribute('title');
    if (title && title.trim()) return cleanText(title);

    const alt = el.getAttribute('alt');
    if (alt && alt.trim()) return cleanText(alt);

    // Shadow DOM host fallback (matching Claude's Z(): single control inside web component inherits host aria-label/label)
    const host = getShadowHost(el);
    if (host) {
      const hostLbl = (host.getAttribute('aria-label') || host.getAttribute('label') || '').trim();
      if (hostLbl) {
        const root = getRootScope(el);
        if (root.querySelectorAll('a,button,input,select,textarea').length <= 1) {
          return cleanText(hostLbl);
        }
      }
    }

    const effRole = role || getImplicitRole(el);
    if (CONTAINER_LABEL_ONLY_ROLES.has(effRole)) return '';

    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') return cleanText(el.value);
      return cleanText(el.getAttribute('name') || '');
    }

    if (tag === 'tr') {
      const cells = Array.from(el.children)
        .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
        .map((c) => extractFastText(c, 60))
        .filter(Boolean);
      if (cells.length) return cleanText(cells.join(' | '), 180);
    }

    return extractFastText(el, 110);
  }

  function getElementValue(el, role) {
    if (isSensitiveField(el)) return el.value ? '[value redacted]' : '';
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') return '';
      return cleanText(el.value, 80);
    }
    if (tag === 'textarea') return cleanText(el.value, 80);
    if (tag === 'select') {
      const opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
      return cleanText(opt ? opt.text : el.value, 80);
    }
    if (el.isContentEditable) return cleanText(el.textContent || '', 80);
    if (role === 'slider' || role === 'spinbutton') {
      return cleanText(el.getAttribute('aria-valuenow') || el.value || '', 40);
    }
    return '';
  }

  function getStates(el, role) {
    const states = [];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') states.push('disabled');
    if (el.readOnly || el.getAttribute('aria-readonly') === 'true') states.push('readonly');
    if (el.required || el.getAttribute('aria-required') === 'true') states.push('required');
    if (el.checked || el.getAttribute('aria-checked') === 'true') states.push('checked');
    if (el.getAttribute('aria-selected') === 'true') states.push('selected');
    const expanded = el.getAttribute('aria-expanded');
    if (expanded === 'true') states.push('expanded');
    else if (expanded === 'false') states.push('collapsed');
    const activeRoot = getRootScope(el);
    if ((activeRoot && activeRoot.activeElement === el) || document.activeElement === el) states.push('focused');
    if (role === 'link') {
      const href = el.getAttribute('href');
      if (href && !href.startsWith('javascript:')) states.push(`href="${cleanText(href, 60)}"`);
    }
    return states;
  }

  // Claude-parity: expand <slot> assignedElements, shadowRoot children, light DOM children, and same-origin iframe bodies
  function getDirectChildren(node) {
    if (isSlotWithAssigned(node)) {
      return Array.from(node.assignedElements());
    }
    const out = [];
    if (node.shadowRoot) {
      for (const c of node.shadowRoot.children) out.push(c);
    }
    for (const c of node.children || []) out.push(c);
    if (node.tagName === 'IFRAME') {
      try {
        if (node.contentDocument && node.contentDocument.body) out.push(node.contentDocument.body);
      } catch {}
    }
    return out;
  }

  // Enclosing semantic container text for find() scoring (matching Claude's ue())
  function getContainerContext(el) {
    let cur = el;
    let chosen = null;
    for (let i = 0; i < 6; i++) {
      const p = cur.parentElement;
      if (!p || p === document.body) break;
      const pTag = p.tagName.toLowerCase();
      const pRole = (p.getAttribute('role') || '').toLowerCase();
      if (CONTAINER_TAGS.has(pTag) || CONTAINER_ROLES.has(pRole)) {
        chosen = p;
        break;
      }
      if (!chosen && p.children.length <= 12) chosen = p;
      cur = p;
    }
    return chosen ? extractFastText(chosen, 140, true) : '';
  }

  function generateTree(options = {}) {
    const filter = options.filter || 'interactive';
    const modeRequested = String(options.mode || (options.diff ? 'diff' : 'full')).toLowerCase();
    const findQuery = String(options.find || '').trim().toLowerCase();
    const compact = options.compact !== false;
    const viewportOnly = typeof options.viewportOnly === 'boolean'
      ? options.viewportOnly
      : (filter === 'interactive' && !findQuery && !options.refId);
    const maxDepth = typeof options.depth === 'number' ? options.depth : 15;
    const maxChars = typeof options.maxChars === 'number' ? options.maxChars : 50000;
    const includeBounds = !!options.includeBounds;
    const rootEl = options.refId ? resolveRef(options.refId) : document.body;

    if (!rootEl) {
      return {
        error: options.refId
          ? `Element with ref_id '${options.refId}' not found or detached. Use read_page without ref_id to get the current page state.`
          : 'Document body not ready',
        tree: '',
        viewport: { width: window.innerWidth, height: window.innerHeight }
      };
    }

    const rawEntries = [];
    const fileInputRefs = [];
    const seenSlotted = new Set();
    const deadlineMs = Date.now() + 2500;
    const MAX_VISITED = 10000;
    let visitedNodes = 0;
    let budgetHit = false;
    let truncated = false;
    let interactiveCount = 0;
    let offscreenSkipped = 0;

    function visit(el, depth, ancestorInteractive, ancestorRole, ancestorName, parentIdx) {
      if (budgetHit || depth > maxDepth) return;
      if (!isElementNode(el)) return;
      visitedNodes += 1;
      if (visitedNodes > MAX_VISITED || (visitedNodes % 400 === 0 && Date.now() > deadlineMs)) {
        budgetHit = true;
        return;
      }

      const tag = el.tagName.toLowerCase();
      if (IGNORED_TAGS.has(tag)) return;
      if (el.id === 'agy-visual-overlay-host') return;
      const isFileInput = tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'file';
      if (filter !== 'all' && !isFileInput && el.getAttribute('aria-hidden') === 'true') return;

      const vis = getVisibilityInfo(el);
      if (vis.subtreeHidden && filter !== 'all' && !isFileInput) return;

      let nextDepth = depth;
      let nextAncestorInteractive = ancestorInteractive;
      let nextAncestorRole = ancestorRole;
      let nextAncestorName = ancestorName;
      let nextParentIdx = parentIdx;

      if (vis.selfVisible || isFileInput) {
        const role = getImplicitRole(el);
        const interactive = isInteractive(el, role, ancestorInteractive, ancestorRole, ancestorName);
        const structural = STRUCTURAL_ROLES.has(role);

        let emit = false;
        if (interactive) emit = true;
        else if (filter === 'all' && (structural || (el.children.length === 0 && extractFastText(el, 40).length > 0))) emit = true;
        else if (role === 'heading' || role === 'dialog' || role === 'alertdialog' || role === 'alert' || role === 'status' || role === 'main' || role === 'navigation') emit = true;

        if (emit) {
          const isAlwaysShowRole = role === 'alert' || role === 'alertdialog' || role === 'dialog' || role === 'status' || role === 'file-input';
          const inVp = !viewportOnly || isAlwaysShowRole || isRectInViewport(vis.rect);
          if (!inVp) {
            if (interactive) offscreenSkipped += 1;
          } else {
            const name = getAccessibleName(el, role);
            const value = getElementValue(el, role);
            const states = getStates(el, role);

            let skipRedundant = false;
            if (compact && role === 'generic') {
              if (!name && !value && states.length === 0) skipRedundant = true;
              else if (ancestorInteractive && name && name === ancestorName && !value && states.length === 0) skipRedundant = true;
            }

            const meaningful = !skipRedundant && (interactive || name || value || role === 'dialog' || role === 'alertdialog' || role === 'alert' || role === 'main' || role === 'navigation');
            if (meaningful) {
              const ref = interactive || filter === 'all' ? getOrAssignRef(el) : null;
              if (interactive) interactiveCount += 1;
              if (role === 'file-input' && ref) fileInputRefs.push(ref);

              const indent = ' '.repeat(Math.min(depth, 12));
              let line = `${indent}${role}`;
              if (name) line += ` "${name.replace(/"/g, '\\"')}"`;
              if (ref) line += ` [${ref}]`;
              if (value && value !== name) line += ` value="${value.replace(/"/g, '\\"')}"`;
              if (states.length) line += ` (${states.join(', ')})`;
              if (includeBounds && vis.rect) {
                line += ` @(${Math.round(vis.rect.left)},${Math.round(vis.rect.top)} ${Math.round(vis.rect.width)}x${Math.round(vis.rect.height)})`;
              }

              const trimmed = line.trim();
              const key = ref || `t:${trimmed}`;
              nextParentIdx = rawEntries.length;
              rawEntries.push({ key, line, trimmed, depth, parentIdx });
              nextDepth = depth + 1;
              if (interactive) {
                nextAncestorInteractive = true;
                nextAncestorRole = role;
              }
              if (name) nextAncestorName = name;

              if (tag === 'select' && !isSensitiveField(el) && el.options && el.options.length <= 40) {
                const optIndent = ' '.repeat(Math.min(nextDepth, 12));
                for (let oi = 0; oi < el.options.length; oi++) {
                  const opt = el.options[oi];
                  const oText = cleanText(opt.textContent || opt.value || '', 80);
                  if (!oText) continue;
                  let oLine = `${optIndent}option "${oText.replace(/"/g, '\\"')}"`;
                  if (opt.selected) oLine += ' (selected)';
                  if (opt.value && opt.value !== oText) oLine += ` value="${cleanText(opt.value, 40).replace(/"/g, '\\"')}"`;
                  rawEntries.push({ key: `opt:${ref}:${oi}`, line: oLine, trimmed: oLine.trim(), depth: nextDepth, parentIdx: nextParentIdx });
                }
                return;
              }
            }
          }
        }
      }

      const isSlotted = isSlotWithAssigned(el);
      const children = getDirectChildren(el);
      for (const child of children) {
        if (budgetHit) break;
        if (seenSlotted.has(child)) continue;
        if (isSlotted) seenSlotted.add(child);
        visit(child, nextDepth, nextAncestorInteractive, nextAncestorRole, nextAncestorName, nextParentIdx);
      }
    }

    visit(rootEl, 0, false, '', '', -1);
    pruneDeadRefs();

    const canCache = !options.refId && !findQuery;
    const prevSnapshot = lastSnapshot;
    const currentMap = new Map();
    const currentOrder = [];
    for (const entry of rawEntries) {
      let k = entry.key;
      if (currentMap.has(k)) {
        let suffix = 2;
        while (currentMap.has(`${k}#${suffix}`)) suffix += 1;
        k = `${k}#${suffix}`;
      }
      currentMap.set(k, entry.line);
      currentOrder.push(k);
    }

    snapshotSeq += 1;
    const stateId = snapshotSeq;
    if (canCache) {
      lastSnapshot = { url: location.href, filter, viewportOnly, stateId, entries: currentMap, order: currentOrder };
    }

    const viewport = {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      scrollHeight: document.documentElement.scrollHeight
    };

    if (findQuery) {
      const included = new Set();
      let matchCount = 0;
      for (let i = 0; i < rawEntries.length; i++) {
        if (rawEntries[i].trimmed.toLowerCase().includes(findQuery)) {
          matchCount += 1;
          if (rawEntries[i].parentIdx >= 0) included.add(rawEntries[i].parentIdx);
          included.add(i);
        }
      }
      const outLines = [];
      let chars = 0;
      for (const idx of [...included].sort((a, b) => a - b)) {
        const l = rawEntries[idx].line;
        if (chars + l.length + 1 > maxChars) { truncated = true; break; }
        outLines.push(l);
        chars += l.length + 1;
      }
      return {
        url: location.href, title: document.title, mode: 'find', find: options.find, stateId, viewport,
        interactiveCount, matchCount, lineCount: outLines.length, truncated: truncated || budgetHit,
        tree: outLines.join('\n') || '(no matches)'
      };
    }

    const canDiff = prevSnapshot
      && prevSnapshot.url === location.href
      && prevSnapshot.filter === filter
      && prevSnapshot.viewportOnly === viewportOnly
      && !options.refId;
    const useDiff = (modeRequested === 'diff' || modeRequested === 'auto') && canDiff;
    if (useDiff) {
      const added = [], removed = [], changed = [];
      for (const k of currentOrder) {
        const curLine = currentMap.get(k);
        if (!prevSnapshot.entries.has(k)) added.push(`+ ${curLine}`);
        else if (prevSnapshot.entries.get(k).trim() !== curLine.trim()) changed.push(`~ ${curLine}`);
      }
      for (const k of prevSnapshot.order) {
        if (!currentMap.has(k)) removed.push(`- ${prevSnapshot.entries.get(k)}`);
      }
      const diffLines = [...removed, ...added, ...changed];
      const capped = [];
      let chars = 0;
      for (const l of diffLines) {
        if (chars + l.length + 1 > maxChars) { truncated = true; break; }
        capped.push(l);
        chars += l.length + 1;
      }
      const diffText = capped.length ? capped.join('\n') : '(no changes)';
      return {
        url: location.href, title: document.title, mode: 'diff', stateId,
        previousStateId: prevSnapshot.stateId, previousCount: prevSnapshot.order.length, currentCount: currentOrder.length,
        addedCount: added.length, removedCount: removed.length, changedCount: changed.length,
        interactiveCount, lineCount: capped.length, truncated: truncated || budgetHit,
        diff: diffText, tree: diffText
      };
    }

    // Full semantic snapshot with Claude-style clean line-boundary truncation notice
    const fullText = rawEntries.map((e) => e.line).join('\n');
    let finalText = fullText;
    if (fullText.length > maxChars) {
      truncated = true;
      let cut = fullText.lastIndexOf('\n', maxChars);
      if (cut <= 0) cut = maxChars;
      const hint = options.refId
        ? 'use a smaller depth or focus on a more specific child element'
        : 'use ref_id or a smaller depth to focus';
      finalText = `${fullText.slice(0, cut)}\n[output truncated at ${maxChars} of ${fullText.length} characters. Pass a larger max_chars (default 50000) to see more, or ${hint}.]`;
    } else if (offscreenSkipped > 0) {
      finalText += `\n[${offscreenSkipped} off-screen interactive elements omitted; scroll or pass viewportOnly: false / find:"..."]`;
    }

    return {
      url: location.href, title: document.title, mode: 'full',
      fallbackFromDiff: modeRequested === 'diff' ? true : undefined,
      stateId, viewport, interactiveCount,
      offscreenSkipped: offscreenSkipped || undefined,
      fileInputRefs: fileInputRefs.length ? fileInputRefs : undefined,
      lineCount: rawEntries.length, truncated: truncated || budgetHit,
      tree: finalText
    };
  }

  function resetSnapshot() {
    lastSnapshot = null;
  }

  function findElements(options = {}) {
    const query = String(options.query || '').trim().toLowerCase();
    const roleFilter = String(options.role || '').trim().toLowerCase();
    const maxResults = Math.max(1, Math.min(50, options.maxResults || 20));
    const matches = [];
    const seenSlotted = new Set();
    let visited = 0;

    function walk(root) {
      const stack = [root];
      while (stack.length > 0 && visited < 12000) {
        const el = stack.pop();
        if (!isElementNode(el)) continue;
        visited += 1;
        const tag = el.tagName.toLowerCase();
        if (IGNORED_TAGS.has(tag) || el.id === 'agy-visual-overlay-host') continue;
        const isFile = tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'file';
        if (!isFile && el.getAttribute('aria-hidden') === 'true') continue;
        const vis = getVisibilityInfo(el);
        if (vis.subtreeHidden && !isFile) continue;

        if (vis.selfVisible || isFile) {
          const role = getImplicitRole(el);
          const interactive = isInteractive(el, role);
          const name = getAccessibleName(el, role);
          const val = getElementValue(el, role);
          const idAttrs = ['id', 'name', 'data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy']
            .map((k) => el.getAttribute(k) || '').filter(Boolean).join(' ');
          const placeholder = el.getAttribute('placeholder') || '';
          const container = interactive ? getContainerContext(el) : '';

          const passRole = !roleFilter || role.includes(roleFilter);
          if (passRole) {
            let score = 0;
            if (!query) {
              if (interactive) score = 10;
            } else {
              const hay = `${name} ${val} ${placeholder} ${idAttrs} ${role} ${container}`.toLowerCase();
              if (name.toLowerCase() === query) score = 100;
              else if (name.toLowerCase().startsWith(query)) score = 80;
              else if (name.toLowerCase().includes(query)) score = 60;
              else if (`${placeholder} ${idAttrs}`.toLowerCase().includes(query)) score = 52;
              else if (hay.includes(query)) score = 40;
              else {
                const tokens = query.split(/\s+/).filter(Boolean);
                if (tokens.length > 1 && tokens.every((t) => hay.includes(t))) score = 48;
              }
            }

            if (score > 0) {
              if (interactive) score += 15;
              // Prefer actual form controls over <label> when both match identically
              if (tag === 'label' && el.control) score -= 12;
              const rect = vis.rect || getViewportRect(el);
              const ref = getOrAssignRef(el);
              matches.push({
                score, ref, role, tag, name,
                value: val || undefined,
                container: container ? container.slice(0, 80) : undefined,
                interactive,
                inViewport: isRectInViewport(rect),
                center: [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)],
                bounds: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)]
              });
            }
          }
        }

        const isSlotted = isSlotWithAssigned(el);
        const children = getDirectChildren(el);
        for (let i = children.length - 1; i >= 0; i--) {
          const ch = children[i];
          if (seenSlotted.has(ch)) continue;
          if (isSlotted) seenSlotted.add(ch);
          stack.push(ch);
        }
      }
    }

    if (document.body) walk(document.body);
    matches.sort((a, b) => b.score - a.score);
    return {
      query,
      totalMatches: matches.length,
      matches: matches.slice(0, maxResults).map(({ score, ...rest }) => rest)
    };
  }

  function getElementCenter(ref, { scrollIntoView = true } = {}) {
    const el = resolveRef(ref);
    if (!el) return { error: `Element '${ref}' not found or detached. Call read_page or find again.` };

    let rect = getViewportRect(el);
    if (rect.width < 1 || rect.height < 1) {
      return { error: `Element '${ref}' is currently hidden or has zero size (${Math.round(rect.width)}x${Math.round(rect.height)}). Call read_page again.` };
    }
    const outOfView = rect.top < 0 || rect.bottom > window.innerHeight || rect.left < 0 || rect.right > window.innerWidth;
    if (scrollIntoView && outOfView) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      rect = getViewportRect(el);
    }

    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const disabled = Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true');

    let covered = false;
    let coveredBy = undefined;
    try {
      const localRect = el.getBoundingClientRect();
      const lx = Math.round(localRect.left + localRect.width / 2);
      const ly = Math.round(localRect.top + localRect.height / 2);
      const root = getRootScope(el);
      const hit = (typeof root.elementFromPoint === 'function' ? root : (el.ownerDocument || document)).elementFromPoint(lx, ly);
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && hit.id !== 'agy-visual-overlay-host') {
        covered = true;
        coveredBy = {
          tag: hit.tagName ? hit.tagName.toLowerCase() : '',
          role: getImplicitRole(hit),
          id: hit.id || undefined,
          text: collapseText(hit.innerText || hit.textContent || hit.getAttribute?.('aria-label') || '').slice(0, 80) || undefined,
        };
      }
    } catch {}

    return {
      ref,
      tag: el.tagName.toLowerCase(),
      role: getImplicitRole(el),
      name: getAccessibleName(el),
      x, y,
      disabled: disabled || undefined,
      covered: covered || undefined,
      coveredBy,
      bounds: {
        left: Math.round(rect.left), top: Math.round(rect.top),
        width: Math.round(rect.width), height: Math.round(rect.height)
      }
    };
  }

  function setNativeValue(el, value) {
    const win = el.ownerDocument?.defaultView || window;
    const tag = el.tagName.toLowerCase();
    const proto = tag === 'textarea'
      ? win.HTMLTextAreaElement?.prototype
      : tag === 'select'
        ? win.HTMLSelectElement?.prototype
        : win.HTMLInputElement?.prototype;
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (desc && typeof desc.set === 'function') desc.set.call(el, value);
    else el.value = value;
  }

  function setNativeChecked(el, checked) {
    const win = el.ownerDocument?.defaultView || window;
    const proto = win.HTMLInputElement?.prototype;
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'checked') : null;
    if (desc && typeof desc.set === 'function') desc.set.call(el, !!checked);
    else el.checked = !!checked;
  }

  // Claude-parity: WeakSet lock + composed:true events + 750ms async verification for checkboxes/radios/switches
  async function clickAndVerifyToggle(el, label, checkDone) {
    if (!checkDone() && (el.disabled || el.getAttribute('aria-disabled') === 'true')) {
      return { error: `The ${label} is disabled, so it can't be changed.` };
    }
    if (formInputBusy.has(el)) {
      return { error: `Another form_input call is still changing this ${label}.` };
    }
    let leaving = false;
    let wake = () => {};
    const onLeave = (ev) => { if (ev.isTrusted) { leaving = true; wake(); } };
    addEventListener('beforeunload', onLeave);
    addEventListener('pagehide', onLeave);
    formInputBusy.add(el);
    try {
      if (typeof el.focus === 'function') el.focus();
      if (!checkDone()) el.click();
      const deadline = performance.now() + 750;
      while (!checkDone() && !leaving && el.isConnected && performance.now() < deadline) {
        await new Promise((r) => { wake = r; setTimeout(r, 50); });
      }
    } finally {
      formInputBusy.delete(el);
      removeEventListener('beforeunload', onLeave);
      removeEventListener('pagehide', onLeave);
    }
    return null;
  }

  async function setFormInput(ref, value) {
    let el = resolveRef(ref);
    if (!el) return { error: `Element '${ref}' not found or detached.` };
    if (el.tagName.toLowerCase() === 'label' && el.control) el = el.control;

    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    if (typeof el.focus === 'function') el.focus();

    const tag = el.tagName.toLowerCase();
    const role = getImplicitRole(el);

    if (tag !== 'input' && (role === 'checkbox' || role === 'switch' || role === 'radio')) {
      const targetChecked = typeof value === 'boolean' ? value : String(value).toLowerCase() === 'true' || value === '1';
      const err = await clickAndVerifyToggle(el, role, () => (el.getAttribute('aria-checked') === 'true') === targetChecked);
      if (err) return err;
      return { ok: true, ref, checked: el.getAttribute('aria-checked') === 'true' };
    }

    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'file') {
        return { error: `Element '${ref}' is <input type="file">. Use the file_upload tool instead of form_input.` };
      }
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
        return { error: `Input '${ref}' is disabled and cannot be edited.` };
      }
      if (type === 'checkbox' || type === 'radio') {
        const targetChecked = typeof value === 'boolean' ? value : String(value).toLowerCase() === 'true' || value === '1';
        if (type === 'radio' && !targetChecked && el.checked) {
          return { error: `Cannot directly uncheck radio button '${ref}'; select another radio option in the group instead.` };
        }
        const err = await clickAndVerifyToggle(el, type, () => el.checked === targetChecked);
        if (err) return err;
        if (el.checked !== targetChecked) {
          setNativeChecked(el, targetChecked);
          el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        }
        return { ok: true, ref, checked: el.checked };
      }
      if (el.readOnly) {
        return { error: `Input '${ref}' is readonly and cannot be edited.` };
      }
      setNativeValue(el, String(value ?? ''));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: String(value ?? '') }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, ref, value: isSensitiveField(el) ? '[value redacted]' : el.value };
    }

    if (tag === 'textarea') {
      if (el.disabled || el.readOnly) {
        return { error: `Textarea '${ref}' is ${el.disabled ? 'disabled' : 'readonly'} and cannot be edited.` };
      }
      setNativeValue(el, String(value ?? ''));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: String(value ?? '') }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, ref, value: isSensitiveField(el) ? '[value redacted]' : el.value };
    }

    if (tag === 'select') {
      if (el.disabled) {
        return { error: `Select '${ref}' is disabled and cannot be changed.` };
      }
      if (el.multiple && Array.isArray(value)) {
        const wanted = new Set(value.map((v) => String(v).trim().toLowerCase()));
        let matchedCount = 0;
        for (const opt of el.options) {
          const hit = wanted.has(opt.value.toLowerCase()) || wanted.has(opt.text.trim().toLowerCase());
          opt.selected = hit;
          if (hit) matchedCount += 1;
        }
        if (matchedCount === 0 && wanted.size > 0) {
          return { error: `None of the requested options matched select '${ref}'`, availableOptions: [...el.options].map((o) => ({ value: o.value, text: o.text.trim() })) };
        }
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return { ok: true, ref, values: [...el.selectedOptions].map((o) => o.value) };
      }
      const strVal = String(value ?? '');
      let matched = false;
      for (const opt of el.options) {
        if (opt.value === strVal || opt.text.trim() === strVal || opt.text.trim().toLowerCase() === strVal.toLowerCase()) {
          setNativeValue(el, opt.value);
          matched = true;
          break;
        }
      }
      if (!matched) {
        return { error: `Option '${strVal}' not found in select`, availableOptions: [...el.options].map((o) => ({ value: o.value, text: o.text.trim() })) };
      }
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return { ok: true, ref, value: el.value };
    }

    if (el.isContentEditable) {
      const strVal = String(value ?? '');
      const doc = el.ownerDocument || document;
      const win = doc.defaultView || window;
      try {
        el.focus();
        const sel = win.getSelection?.();
        if (sel) {
          const range = doc.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        const ok = typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, strVal);
        if (!ok && el.textContent !== strVal) {
          el.textContent = strVal;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: strVal }));
        }
      } catch {
        el.textContent = strVal;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: strVal }));
      }
      return { ok: true, ref, text: el.textContent };
    }

    return { error: `Element '${ref}' (<${tag}> role="${role}") is not a form input, ARIA toggle, or contenteditable element.` };
  }

  async function setFormInputs(fields) {
    if (!Array.isArray(fields) || fields.length === 0) {
      return { error: 'fields must be a non-empty array of { ref, value }' };
    }
    const filled = [];
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (!f || !f.ref) return { error: `fields[${i}] is missing ref`, filled };
      const res = await setFormInput(f.ref, f.value);
      if (res && res.error) return { error: `Failed at fields[${i}] (${f.ref}): ${res.error}`, filled };
      filled.push(res);
    }
    return { ok: true, count: filled.length, filled };
  }

  // Claude-parity: deep Shadow DOM search for file input when uploading via base64 DataTransfer
  function findFileInput(ref, selector) {
    if (ref) {
      const el = resolveRef(ref);
      if (el) {
        if (el.tagName === 'INPUT' && el.type === 'file') return el;
        const inner = el.querySelector?.('input[type="file"]') || el.shadowRoot?.querySelector('input[type="file"]');
        if (inner) return inner;
        return el; // drop target
      }
    }
    const sel = selector || 'input[type="file"]';
    const direct = document.querySelector(sel);
    if (direct) return direct;
    // Traverse shadow roots
    const stack = [document.body];
    let visited = 0;
    while (stack.length && visited < 15000) {
      const node = stack.pop();
      if (!isElementNode(node)) continue;
      visited++;
      if (node.shadowRoot) {
        const hit = node.shadowRoot.querySelector(sel);
        if (hit) return hit;
        for (const c of node.shadowRoot.children) stack.push(c);
      }
      for (const c of node.children) stack.push(c);
    }
    return null;
  }

  function tagFileInputForCdp(ref, selector, token) {
    const el = findFileInput(ref, selector);
    if (!el || el.tagName !== 'INPUT' || (el.getAttribute('type') || '').toLowerCase() !== 'file') {
      return { found: false };
    }
    el.setAttribute('data-agy-upload-token', String(token));
    return { found: true };
  }

  function clearFileInputTag(token) {
    const attr = `data-agy-upload-token`;
    const sel = `[${attr}="${String(token)}"]`;
    const direct = document.querySelector(sel);
    if (direct) { direct.removeAttribute(attr); return; }
    const stack = [document.body];
    let visited = 0;
    while (stack.length && visited < 15000) {
      const node = stack.pop();
      if (!isElementNode(node)) continue;
      visited++;
      if (node.shadowRoot) {
        const hit = node.shadowRoot.querySelector(sel);
        if (hit) { hit.removeAttribute(attr); return; }
        for (const c of node.shadowRoot.children) stack.push(c);
      }
      for (const c of node.children) stack.push(c);
    }
  }

  // Claude-parity get_page_text: prioritized article/main selectors + largest meaningful innerText pick + body fallback
  function getPageText(options = {}) {
    const maxChars = typeof options.maxChars === 'number' ? options.maxChars : 50000;
    const selectors = [
      'article', 'main', '[class*="articleBody"]', '[class*="article-body"]',
      '[class*="post-content"]', '[class*="entry-content"]', '[class*="content-body"]',
      '[role="main"]', '.content', '#content'
    ];
    let root = null;
    let overallBest = null;
    let overallBestLen = 0;
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length > 0) {
        let best = nodes[0], bestLen = 0;
        nodes.forEach((n) => {
          const l = n.innerText?.trim().length || 0;
          if (l > bestLen) { bestLen = l; best = n; }
        });
        if (bestLen > overallBestLen) {
          overallBestLen = bestLen;
          overallBest = best;
        }
        if (bestLen >= 200) {
          root = best;
          break;
        }
      }
    }
    if (!root) root = overallBest || document.body;
    const norm = (el) => ((el?.innerText) || '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    let text = norm(root);
    if (text.length < 10 && root !== document.body && document.body) {
      root = document.body;
      text = norm(root);
    }
    let truncated = false;
    let outText = text;
    if (text.length > maxChars) {
      truncated = true;
      let cut = text.lastIndexOf('\n', maxChars);
      if (cut <= 0) cut = maxChars;
      outText = `${text.slice(0, cut)}\n\n[output truncated at ${maxChars} of ${text.length} characters. Pass a larger max_chars (default 50000) to see more, or use read_page with a ref_id to focus on a smaller section.]`;
    }
    return {
      url: location.href,
      title: document.title,
      source: root ? root.tagName.toLowerCase() : 'none',
      length: text.length,
      truncated,
      text: outText
    };
  }

  // Minimized-window DOM scroll fallback (pierces Shadow DOM & crosses shadow host boundaries)
  function domScrollAt(x, y, deltaX, deltaY) {
    let el = document.elementFromPoint(x, y);
    let guard = 0;
    while (el && el.shadowRoot && typeof el.shadowRoot.elementFromPoint === 'function' && guard++ < 8) {
      const deeper = el.shadowRoot.elementFromPoint(x, y);
      if (!deeper || deeper === el) break;
      el = deeper;
    }
    while (el && el !== document.body && el !== document.documentElement) {
      const st = getStyle(el);
      if (st) {
        const canY = deltaY !== 0 && /auto|scroll/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 1;
        const canX = deltaX !== 0 && /auto|scroll/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 1;
        if (canY || canX) {
          el.scrollBy(deltaX, deltaY);
          return { ok: true, target: el.tagName.toLowerCase() };
        }
      }
      el = el.parentElement || (el.getRootNode?.()?.host ?? null);
    }
    window.scrollBy(deltaX, deltaY);
    return { ok: true, target: 'window' };
  }

  window.__agyBridge = {
    generateTree,
    resetSnapshot,
    findElements,
    getElementCenter,
    getSensitiveRects,
    setFormInput,
    setFormInputs,
    findFileInput,
    tagFileInputForCdp,
    clearFileInputTag,
    getPageText,
    domScrollAt,
    resolveRef
  };
  window.__agyBridgeVersion = BRIDGE_VERSION;
})();
