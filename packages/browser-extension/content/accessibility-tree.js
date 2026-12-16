(() => {
  const BRIDGE_VERSION = '2.0';
  if (window.__agyBridge && window.__agyBridgeVersion === BRIDGE_VERSION) return;

  const elementMap = new Map(); // ref -> WeakRef<Element>
  const reverseMap = new WeakMap(); // Element -> ref
  let refCounter = 0;
  let snapshotSeq = 0;
  let lastSnapshot = null; // { url, filter, viewportOnly, stateId, entries: Map<string, string>, order: string[] }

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

  function cleanText(s, maxLen = 110) {
    if (!s) return '';
    let str = String(s);
    if (str.length > maxLen * 4) str = str.slice(0, maxLen * 4);
    const cleaned = str.replace(/[\s\u0000-\u001f\u0085]+/g, ' ').trim();
    return cleaned.length > maxLen ? cleaned.slice(0, maxLen) + '...' : cleaned;
  }

  // Fast text extractor walking TEXT_NODEs directly (zero el.innerText forced layout reflows!)
  function extractFastText(el, maxLen = 110) {
    const tag = el.tagName.toLowerCase();
    if (TEXT_SKIP_TAGS.has(tag)) return '';
    let out = '';
    const stack = [el];
    let visited = 0;
    while (stack.length > 0 && out.length < maxLen * 2 && visited < 220) {
      const node = stack.pop();
      visited += 1;
      if (node.nodeType === Node.TEXT_NODE) {
        const val = node.nodeValue;
        if (val && val.trim()) out += (out ? ' ' : '') + val.trim();
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node !== el) {
          const nt = node.tagName.toLowerCase();
          if (TEXT_SKIP_TAGS.has(nt) || IGNORED_TAGS.has(nt)) continue;
          if (node.id === 'agy-visual-overlay-host') continue;
          if (node.getAttribute('aria-hidden') === 'true') continue;
          if (nt === 'img') {
            const alt = node.getAttribute('alt');
            if (alt && alt.trim()) out += (out ? ' ' : '') + alt.trim();
            continue;
          }
        }
        const cn = node.childNodes;
        for (let i = Math.min(cn.length, 48) - 1; i >= 0; i--) {
          stack.push(cn[i]);
        }
      }
    }
    return cleanText(out, maxLen);
  }

  function isSensitiveField(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'password' || type === 'hidden') return true;
    }
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac && SENSITIVE_AUTOCOMPLETE.some((t) => ac.includes(t))) return true;
    if (tag === 'input' || tag === 'textarea') {
      try {
        const st = window.getComputedStyle(el);
        const wts = st.webkitTextSecurity;
        if (wts && wts !== 'none') return true;
        if ((st.fontFamily || '').toLowerCase().includes('text-security')) return true;
      } catch {}
    }
    return false;
  }

  // Distinguish subtree-hiding CSS from display:contents / 0x0 wrapper containers!
  // Crucial fix: GitHub/React wrap <main> inside <div style="display:contents"> (rect 0x0);
  // returning false for the subtree would drop the entire page body!
  function getVisibilityInfo(el) {
    if (!(el instanceof Element)) return { subtreeHidden: true, selfVisible: false, rect: null };
    if (el.hidden || el.hasAttribute('inert')) return { subtreeHidden: true, selfVisible: false, rect: null };
    const style = window.getComputedStyle(el);
    if (!style) return { subtreeHidden: true, selfVisible: false, rect: null };
    if (style.display === 'none') return { subtreeHidden: true, selfVisible: false, rect: null };

    // display: contents has a 0x0 bounding rect, yet all its children are fully visible!
    if (style.display === 'contents') {
      return { subtreeHidden: false, selfVisible: false, rect: null };
    }

    const visHidden = style.visibility === 'hidden' || style.visibility === 'collapse';
    const zeroOpacity = parseFloat(style.opacity) === 0 && el.tagName !== 'INPUT';
    const rect = el.getBoundingClientRect();
    const zeroSize = rect.width < 1 && rect.height < 1;

    if (zeroSize) {
      const clips = style.overflow === 'hidden' || style.overflow === 'clip'
        || (style.overflowX === 'hidden' && style.overflowY === 'hidden');
      return { subtreeHidden: clips, selfVisible: false, rect };
    }
    if (visHidden || zeroOpacity) {
      // Children can technically override visibility:visible, so only mark self invisible
      return { subtreeHidden: false, selfVisible: false, rect };
    }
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
    if (INTERACTIVE_ROLES.has(role)) return true;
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
          if (el.children.length === 1 && extractFastText(el.children[0], 60) === ownText) {
            return false;
          }
          return true;
        }
        const ownText = extractFastText(el, 110);
        if (el.children.length === 1) {
          const child = el.children[0];
          const childText = extractFastText(child, 110);
          if (ownText && childText === ownText) {
            const childRole = getImplicitRole(child);
            if (isNativelyInteractive(child, childRole)) return false;
            try {
              if (window.getComputedStyle(child).cursor === 'pointer') return false;
            } catch {}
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
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return cleanText(ariaLabel);

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const root = el.getRootNode();
      const parts = labelledBy.split(/\s+/).slice(0, 3).map((id) => {
        const refEl = root && typeof root.getElementById === 'function' ? root.getElementById(id) : document.getElementById(id);
        return refEl ? extractFastText(refEl, 110) : '';
      }).filter(Boolean);
      if (parts.length) return cleanText(parts.join(' '));
    }

    const tag = el.tagName.toLowerCase();
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && el.id) {
      try {
        const root = el.getRootNode();
        const lbl = (root && typeof root.querySelector === 'function' ? root : document)
          .querySelector(`label[for="${CSS.escape(el.id)}"]`);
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

    // Container landmarks (main, dialog, nav, form...) should NOT concatenate all descendant page text!
    const effRole = role || getImplicitRole(el);
    if (CONTAINER_LABEL_ONLY_ROLES.has(effRole)) return '';

    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') {
        return cleanText(el.value);
      }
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
    if (isSensitiveField(el)) {
      const hasVal = Boolean(el.value);
      return hasVal ? '[value redacted]' : '';
    }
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
    if (document.activeElement === el) states.push('focused');
    if (role === 'link') {
      const href = el.getAttribute('href');
      if (href && !href.startsWith('javascript:')) {
        states.push(`href="${cleanText(href, 60)}"`);
      }
    }
    return states;
  }

  function getDirectChildren(node) {
    const out = [];
    if (node.shadowRoot) {
      for (const c of node.shadowRoot.children) out.push(c);
    }
    for (const c of node.children || []) out.push(c);
    if (node.tagName === 'IFRAME') {
      try {
        if (node.contentDocument && node.contentDocument.body) {
          out.push(node.contentDocument.body);
        }
      } catch {}
    }
    return out;
  }

  function generateTree(options = {}) {
    const filter = options.filter || 'interactive'; // 'interactive' | 'all'
    const modeRequested = String(options.mode || (options.diff ? 'diff' : 'full')).toLowerCase(); // 'full' | 'diff' | 'auto'
    const findQuery = String(options.find || '').trim().toLowerCase();
    const compact = options.compact !== false;
    // Default viewportOnly: true on interactive full/diff reads (massive token savings on long pages like GitHub!)
    // Automatically disabled for find queries, refId subtrees, or when explicitly set to false.
    const viewportOnly = typeof options.viewportOnly === 'boolean'
      ? options.viewportOnly
      : (filter === 'interactive' && !findQuery && !options.refId);
    const maxDepth = typeof options.depth === 'number' ? options.depth : 18;
    const maxChars = typeof options.maxChars === 'number' ? options.maxChars : 45000;
    const includeBounds = !!options.includeBounds;
    const rootEl = options.refId ? resolveRef(options.refId) : document.body;

    if (!rootEl) {
      return {
        error: options.refId ? `Element ${options.refId} not found or detached` : 'Document body not ready',
        tree: '',
        viewport: { width: window.innerWidth, height: window.innerHeight }
      };
    }

    const rawEntries = []; // { key, line, trimmed, depth, parentIdx }
    const deadlineMs = Date.now() + 2500;
    const MAX_VISITED = 10000;
    let visitedNodes = 0;
    let budgetHit = false;
    let truncated = false;
    let interactiveCount = 0;
    let offscreenSkipped = 0;

    function visit(el, depth, ancestorInteractive, ancestorRole, ancestorName, parentIdx) {
      if (budgetHit || depth > maxDepth) return;
      if (!(el instanceof Element)) return;
      visitedNodes += 1;
      if (visitedNodes > MAX_VISITED || (visitedNodes % 400 === 0 && Date.now() > deadlineMs)) {
        budgetHit = true;
        return;
      }

      const tag = el.tagName.toLowerCase();
      if (IGNORED_TAGS.has(tag)) return;
      if (el.id === 'agy-visual-overlay-host') return;
      if (el.getAttribute('aria-hidden') === 'true') return;

      const vis = getVisibilityInfo(el);
      if (vis.subtreeHidden) return;

      let nextDepth = depth;
      let nextAncestorInteractive = ancestorInteractive;
      let nextAncestorRole = ancestorRole;
      let nextAncestorName = ancestorName;
      let nextParentIdx = parentIdx;

      if (vis.selfVisible) {
        const role = getImplicitRole(el);
        const interactive = isInteractive(el, role, ancestorInteractive, ancestorRole, ancestorName);
        const structural = STRUCTURAL_ROLES.has(role);

        let emit = false;
        if (interactive) emit = true;
        else if (filter === 'all' && (structural || (el.children.length === 0 && extractFastText(el, 40).length > 0))) {
          emit = true;
        } else if (role === 'heading' || role === 'dialog' || role === 'alertdialog' || role === 'alert' || role === 'status' || role === 'main' || role === 'navigation') {
          emit = true;
        }

        if (emit) {
          const isAlwaysShowRole = role === 'alert' || role === 'alertdialog' || role === 'dialog' || role === 'status';
          const inVp = !viewportOnly || isAlwaysShowRole || isRectInViewport(vis.rect);
          if (!inVp) {
            if (interactive) offscreenSkipped += 1;
          } else {
            const name = getAccessibleName(el);
            const value = getElementValue(el, role);
            const states = getStates(el, role);

            let skipRedundant = false;
            if (compact && role === 'generic') {
              if (!name && !value && states.length === 0) {
                skipRedundant = true;
              } else if (ancestorInteractive && name && name === ancestorName && !value && states.length === 0) {
                skipRedundant = true;
              }
            }

            const meaningful = !skipRedundant && (interactive || name || value || role === 'dialog' || role === 'alertdialog' || role === 'alert' || role === 'main' || role === 'navigation');
            if (meaningful) {
              const ref = interactive || filter === 'all' ? getOrAssignRef(el) : null;
              if (interactive) interactiveCount += 1;

              // 1-space indent (Claude optimization: saves ~12% tokens on deep trees)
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

              // Emit <select> options inline so the agent knows valid choices on the first read
              if (tag === 'select' && !isSensitiveField(el) && el.options && el.options.length <= 25) {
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
                return; // options already emitted
              }
            }
          }
        }
      }

      const children = getDirectChildren(el);
      for (const child of children) {
        if (budgetHit) break;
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
      lastSnapshot = {
        url: location.href,
        filter,
        viewportOnly,
        stateId,
        entries: currentMap,
        order: currentOrder,
      };
    }

    const viewport = {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      scrollHeight: document.documentElement.scrollHeight
    };

    // 1. Substring find mode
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
        url: location.href,
        title: document.title,
        mode: 'find',
        find: options.find,
        stateId,
        viewport,
        interactiveCount,
        matchCount,
        lineCount: outLines.length,
        truncated: truncated || budgetHit,
        tree: outLines.join('\n') || '(no matches)'
      };
    }

    // 2. Incremental diff mode
    const canDiff = prevSnapshot && prevSnapshot.url === location.href && prevSnapshot.filter === filter && !options.refId;
    const useDiff = (modeRequested === 'diff' || modeRequested === 'auto') && canDiff;
    if (useDiff) {
      const added = [];
      const removed = [];
      const changed = [];

      for (const k of currentOrder) {
        const curLine = currentMap.get(k);
        if (!prevSnapshot.entries.has(k)) {
          added.push(`+ ${curLine}`);
        } else if (prevSnapshot.entries.get(k).trim() !== curLine.trim()) {
          changed.push(`~ ${curLine}`);
        }
      }
      for (const k of prevSnapshot.order) {
        if (!currentMap.has(k)) {
          removed.push(`- ${prevSnapshot.entries.get(k)}`);
        }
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
        url: location.href,
        title: document.title,
        mode: 'diff',
        stateId,
        previousStateId: prevSnapshot.stateId,
        previousCount: prevSnapshot.order.length,
        currentCount: currentOrder.length,
        addedCount: added.length,
        removedCount: removed.length,
        changedCount: changed.length,
        interactiveCount,
        lineCount: capped.length,
        truncated: truncated || budgetHit,
        diff: diffText,
        tree: diffText
      };
    }

    // 3. Full semantic snapshot
    const outLines = [];
    let chars = 0;
    for (const entry of rawEntries) {
      if (chars + entry.line.length + 1 > maxChars) { truncated = true; break; }
      outLines.push(entry.line);
      chars += entry.line.length + 1;
    }
    if (offscreenSkipped > 0 && !truncated) {
      outLines.push(`[${offscreenSkipped} off-screen interactive elements omitted; scroll or pass viewportOnly: false / find:"..."]`);
    }

    return {
      url: location.href,
      title: document.title,
      mode: 'full',
      fallbackFromDiff: modeRequested === 'diff' ? true : undefined,
      stateId,
      viewport,
      interactiveCount,
      offscreenSkipped: offscreenSkipped || undefined,
      lineCount: outLines.length,
      truncated: truncated || budgetHit,
      tree: outLines.join('\n')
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
    let visited = 0;

    function walk(root) {
      const stack = [root];
      while (stack.length > 0 && visited < 12000) {
        const el = stack.pop();
        if (!(el instanceof Element)) continue;
        visited += 1;
        const tag = el.tagName.toLowerCase();
        if (IGNORED_TAGS.has(tag) || el.id === 'agy-visual-overlay-host') continue;
        const vis = getVisibilityInfo(el);
        if (vis.subtreeHidden) continue;

        if (vis.selfVisible) {
          const role = getImplicitRole(el);
          const interactive = isInteractive(el, role);
          const name = getAccessibleName(el);
          const val = getElementValue(el, role);
          const id = el.id || '';
          const attrName = el.getAttribute('name') || '';
          const placeholder = el.getAttribute('placeholder') || '';

          const passRole = !roleFilter || role.includes(roleFilter);
          if (passRole) {
            let score = 0;
            if (!query) {
              if (interactive) score = 10;
            } else {
              const hay = `${name} ${val} ${placeholder} ${id} ${attrName} ${role}`.toLowerCase();
              if (name.toLowerCase() === query) score = 100;
              else if (name.toLowerCase().startsWith(query)) score = 80;
              else if (name.toLowerCase().includes(query)) score = 60;
              else if (hay.includes(query)) score = 40;
              else {
                const tokens = query.split(/\s+/).filter(Boolean);
                if (tokens.length > 1 && tokens.every((t) => hay.includes(t))) score = 50;
              }
            }

            if (score > 0) {
              if (interactive) score += 15;
              const rect = vis.rect || el.getBoundingClientRect();
              const ref = getOrAssignRef(el);
              matches.push({
                score,
                ref,
                role,
                tag,
                name,
                value: val || undefined,
                interactive,
                inViewport: isRectInViewport(rect),
                center: [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)],
                bounds: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)]
              });
            }
          }
        }

        const children = getDirectChildren(el);
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push(children[i]);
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

    let rect = el.getBoundingClientRect();
    const outOfView = rect.top < 0 || rect.bottom > window.innerHeight || rect.left < 0 || rect.right > window.innerWidth;
    if (scrollIntoView && outOfView) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      rect = el.getBoundingClientRect();
    }

    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);

    // Check if an overlay/modal is covering the target center
    let covered = false;
    try {
      const hit = document.elementFromPoint(x, y);
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && hit.id !== 'agy-visual-overlay-host') {
        covered = true;
      }
    } catch {}

    return {
      ref,
      tag: el.tagName.toLowerCase(),
      role: getImplicitRole(el),
      name: getAccessibleName(el),
      x,
      y,
      covered: covered || undefined,
      bounds: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    };
  }

  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function setFormInput(ref, value) {
    let el = resolveRef(ref);
    if (!el) return { error: `Element '${ref}' not found or detached.` };
    if (el.tagName.toLowerCase() === 'label' && el.control) {
      el = el.control;
    }

    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    if (typeof el.focus === 'function') el.focus();

    const tag = el.tagName.toLowerCase();
    const role = getImplicitRole(el);

    // Support ARIA checkboxes / switches / radios (NaiveUI / ElementPlus / AntDesign / RadixUI)
    if (tag !== 'input' && (role === 'checkbox' || role === 'switch' || role === 'radio')) {
      const targetChecked = typeof value === 'boolean' ? value : String(value).toLowerCase() === 'true' || value === '1';
      const curChecked = el.getAttribute('aria-checked') === 'true';
      if (curChecked !== targetChecked) el.click();
      return { ok: true, ref, checked: el.getAttribute('aria-checked') === 'true' };
    }

    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        const targetChecked = typeof value === 'boolean' ? value : String(value).toLowerCase() === 'true' || value === '1';
        if (el.checked !== targetChecked) {
          el.click();
          if (el.checked !== targetChecked) {
            el.checked = targetChecked;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        return { ok: true, ref, checked: el.checked };
      }
      setNativeValue(el, String(value ?? ''));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(value ?? '') }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, value: isSensitiveField(el) ? '[value redacted]' : el.value };
    }

    if (tag === 'textarea') {
      setNativeValue(el, String(value ?? ''));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(value ?? '') }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, value: isSensitiveField(el) ? '[value redacted]' : el.value };
    }

    if (tag === 'select') {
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
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, value: el.value };
    }

    if (el.isContentEditable) {
      el.textContent = String(value ?? '');
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(value ?? '') }));
      return { ok: true, ref, text: el.textContent };
    }

    return { error: `Element '${ref}' (<${tag}> role="${role}") is not a form input, ARIA toggle, or contenteditable element.` };
  }

  function setFormInputs(fields) {
    if (!Array.isArray(fields) || fields.length === 0) {
      return { error: 'fields must be a non-empty array of { ref, value }' };
    }
    const filled = [];
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (!f || !f.ref) {
        return { error: `fields[${i}] is missing ref`, filled };
      }
      const res = setFormInput(f.ref, f.value);
      if (res && res.error) {
        return { error: `Failed at fields[${i}] (${f.ref}): ${res.error}`, filled };
      }
      filled.push(res);
    }
    return { ok: true, count: filled.length, filled };
  }

  function getPageText(options = {}) {
    const maxChars = typeof options.maxChars === 'number' ? options.maxChars : 30000;
    const root = document.querySelector('article, main, [role="main"]') || document.body;
    const raw = (root ? root.innerText : '') || '';
    const text = raw.replace(/\n{3,}/g, '\n\n').trim();
    return {
      url: location.href,
      title: document.title,
      length: text.length,
      truncated: text.length > maxChars,
      text: text.slice(0, maxChars)
    };
  }

  window.__agyBridge = {
    generateTree,
    resetSnapshot,
    findElements,
    getElementCenter,
    setFormInput,
    setFormInputs,
    getPageText,
    resolveRef
  };
  window.__agyBridgeVersion = BRIDGE_VERSION;
})();
