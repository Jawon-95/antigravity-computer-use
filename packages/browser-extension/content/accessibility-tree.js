(() => {
  if (window.__agyBridge) return;

  const elementMap = new Map(); // ref -> WeakRef<Element>
  const reverseMap = new WeakMap(); // Element -> ref
  let refCounter = 0;
  let snapshotSeq = 0;
  let lastSnapshot = null; // { url, filter, stateId, entries: Map<string, string>, order: string[] }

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

  function getOrAssignRef(el) {
    let ref = reverseMap.get(el);
    if (!ref) {
      refCounter += 1;
      ref = `ref_${refCounter}`;
      reverseMap.set(el, ref);
      elementMap.set(ref, new WeakRef(el));
    }
    return ref;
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

  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return false;
    }
    if (parseFloat(style.opacity) === 0 && el.tagName !== 'INPUT') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 && rect.height < 1) return false;
    return true;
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
        // Avoid duplicating inner <span> inside <button>/<a> that merely inherits cursor:pointer
        if (ancestorInteractive && ancestorRole !== 'row' && ancestorRole !== 'listitem' && ancestorRole !== 'gridcell') {
          return false;
        }
        // Inside table rows/list items, keep distinct clickable leaf controls (e.g. Baota's <span>编辑</span>/<span>删除</span>)
        if (ancestorInteractive) {
          const ownText = cleanText(el.innerText || el.textContent || '', 60);
          if (!ownText || ownText === ancestorName || ownText.length > 40) return false;
          // Skip wrapper if a single child carries the exact same text
          if (el.children.length === 1 && cleanText(el.children[0].innerText || el.children[0].textContent || '', 60) === ownText) {
            return false;
          }
          return true;
        }
        // Outside interactive ancestors, skip redundant wrapper divs whose single child has identical text
        const ownText = cleanText(el.innerText || el.textContent || '', 120);
        if (el.children.length === 1) {
          const child = el.children[0];
          const childText = cleanText(child.innerText || child.textContent || '', 120);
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

  function cleanText(s, maxLen = 120) {
    if (!s) return '';
    const cleaned = String(s).replace(/\s+/g, ' ').trim();
    return cleaned.length > maxLen ? cleaned.slice(0, maxLen) + '...' : cleaned;
  }

  function getAccessibleName(el) {
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return cleanText(ariaLabel);

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy.split(/\s+/).map((id) => {
        const refEl = document.getElementById(id);
        return refEl ? refEl.innerText || refEl.textContent : '';
      }).filter(Boolean);
      if (parts.length) return cleanText(parts.join(' '));
    }

    const tag = el.tagName.toLowerCase();
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) {
        const t = cleanText(lbl.innerText || lbl.textContent);
        if (t) return t;
      }
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel !== el && (tag === 'input' || tag === 'select' || tag === 'textarea')) {
      const t = cleanText(parentLabel.innerText || parentLabel.textContent);
      if (t) return t;
    }

    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return cleanText(placeholder);

    const title = el.getAttribute('title');
    if (title && title.trim()) return cleanText(title);

    const alt = el.getAttribute('alt');
    if (alt && alt.trim()) return cleanText(alt);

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
        .map((c) => cleanText(c.innerText || c.textContent || '', 60))
        .filter(Boolean);
      if (cells.length) return cleanText(cells.join(' | '), 180);
    }

    const txt = el.innerText || el.textContent || '';
    return cleanText(txt);
  }

  function getElementValue(el, role) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'password') return el.value ? '***' : '';
      if (type === 'checkbox' || type === 'radio') return '';
      return cleanText(el.value, 80);
    }
    if (tag === 'textarea') return cleanText(el.value, 80);
    if (tag === 'select') {
      const opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
      return cleanText(opt ? opt.text : el.value, 80);
    }
    if (el.isContentEditable) return cleanText(el.innerText, 80);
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
    const maxDepth = typeof options.depth === 'number' ? options.depth : 15;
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
    let truncated = false;
    let interactiveCount = 0;

    function visit(el, depth, ancestorInteractive, ancestorRole, ancestorName, parentIdx) {
      if (depth > maxDepth) return;
      if (!(el instanceof Element)) return;
      const tag = el.tagName.toLowerCase();
      if (IGNORED_TAGS.has(tag)) return;
      if (el.id === 'agy-visual-overlay-host') return;
      if (el.getAttribute('aria-hidden') === 'true') return;
      if (!isVisible(el)) return;

      const role = getImplicitRole(el);
      const interactive = isInteractive(el, role, ancestorInteractive, ancestorRole, ancestorName);
      const structural = STRUCTURAL_ROLES.has(role);

      let emit = false;
      if (interactive) emit = true;
      else if (filter === 'all' && (structural || (el.children.length === 0 && (el.innerText || '').trim().length > 0))) {
        emit = true;
      } else if (role === 'heading' || role === 'dialog' || role === 'alert' || role === 'alertdialog' || role === 'status' || role === 'main' || role === 'navigation') {
        emit = true;
      }

      let nextDepth = depth;
      let nextAncestorInteractive = ancestorInteractive || interactive;
      let nextAncestorRole = interactive ? role : ancestorRole;
      let nextAncestorName = ancestorName;
      let nextParentIdx = parentIdx;

      if (emit) {
        const name = getAccessibleName(el);
        const value = getElementValue(el, role);
        const states = getStates(el, role);

        // Compact pruning: drop empty unnamed generic divs and redundant same-name nested generic wrappers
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

          const indent = '  '.repeat(Math.min(depth, 10));
          let line = `${indent}${role}`;
          if (name) line += ` "${name.replace(/"/g, '\\"')}"`;
          if (ref) line += ` [${ref}]`;
          if (value && value !== name) line += ` value="${value.replace(/"/g, '\\"')}"`;
          if (states.length) line += ` (${states.join(', ')})`;
          if (includeBounds) {
            const r = el.getBoundingClientRect();
            line += ` @(${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)})`;
          }

          const trimmed = line.trim();
          const key = ref || `t:${trimmed}`;
          nextParentIdx = rawEntries.length;
          rawEntries.push({ key, line, trimmed, depth, parentIdx });
          nextDepth = depth + 1;
          if (name) nextAncestorName = name;
        }
      }

      const children = getDirectChildren(el);
      for (const child of children) {
        visit(child, nextDepth, nextAncestorInteractive, nextAncestorRole, nextAncestorName, nextParentIdx);
      }
    }

    visit(rootEl, 0, false, '', '', -1);

    // Build snapshot map for diffing (skip caching when scoped to refId or find filter)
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

    // 1. Substring find mode (token-cheap search within full semantic tree)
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
        truncated,
        tree: outLines.join('\n') || '(no matches)'
      };
    }

    // 2. Incremental diff mode (returns only added / removed / changed lines)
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
        truncated,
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

    return {
      url: location.href,
      title: document.title,
      mode: 'full',
      fallbackFromDiff: modeRequested === 'diff' ? true : undefined,
      stateId,
      viewport,
      interactiveCount,
      lineCount: outLines.length,
      truncated,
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

    function walk(root) {
      const stack = [root];
      while (stack.length > 0) {
        const el = stack.pop();
        if (!(el instanceof Element)) continue;
        const tag = el.tagName.toLowerCase();
        if (IGNORED_TAGS.has(tag) || el.id === 'agy-visual-overlay-host') continue;
        if (!isVisible(el)) continue;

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
            const rect = el.getBoundingClientRect();
            const ref = getOrAssignRef(el);
            matches.push({
              score,
              ref,
              role,
              tag,
              name,
              value: val || undefined,
              interactive,
              center: [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)],
              bounds: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)]
            });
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
    const outOfView = rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth;
    if (scrollIntoView && outOfView) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      rect = el.getBoundingClientRect();
    }

    return {
      ref,
      tag: el.tagName.toLowerCase(),
      role: getImplicitRole(el),
      name: getAccessibleName(el),
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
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
    el.focus();

    const tag = el.tagName.toLowerCase();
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
      return { ok: true, ref, value: el.value };
    }

    if (tag === 'textarea') {
      setNativeValue(el, String(value ?? ''));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(value ?? '') }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, value: el.value };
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

    return { error: `Element '${ref}' (<${tag}>) is not a form input or contenteditable element.` };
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
})();
