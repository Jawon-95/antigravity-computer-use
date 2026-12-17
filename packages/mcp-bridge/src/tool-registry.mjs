// Antigravity Computer Use — Gemini-Optimized MCP Tool Definitions (Desktop + App-Scoped + Login-Free Browser)

export const DESKTOP_TOOLS = [
  {
    name: 'screenshot',
    description: 'Capture the active desktop display using Claude token-budget scaling (28px/token, 1568 cap) and adaptive JPEG compression. Pass scale (e.g. 0.5 for ~1/4 tokens) when checking coarse state; coordinates always remain locked to the full reference frame.',
    inputSchema: {
      type: 'object',
      properties: {
        displayIndex: { type: 'number', description: 'Optional display index (from list_displays).' },
        scale: { type: 'number', description: 'Optional scale factor 0.1-1.0 (e.g. 0.5 cuts vision tokens by ~75% while keeping coordinates in the full reference frame).' },
        maxWidth: { type: 'number', description: 'Optional max output width in px (overrides token-budget default).' },
        maxHeight: { type: 'number', description: 'Optional max output height in px (overrides token-budget default).' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default jpeg with adaptive quality).' },
        quality: { type: 'number', description: 'Initial JPEG quality 10-100 (default 75, auto-steps down if >1.398MB).' }
      }
    }
  },
  {
    name: 'zoom',
    description: 'Live-crop and zoom into region [x0, y0, x1, y1] of the active desktop display at full native resolution. Click coordinates always remain in the full-screen reference coordinate frame.',
    inputSchema: {
      type: 'object',
      properties: {
        region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[x0, y0, x1, y1] in the last screenshot coordinate space.' },
        scale: { type: 'number', description: 'Optional scale factor 0.1-1.0.' },
        maxWidth: { type: 'number' },
        format: { type: 'string', enum: ['png', 'jpeg'] }
      },
      required: ['region']
    }
  },
  {
    name: 'left_click',
    description: 'Left-click at [x, y] in the active screenshot coordinate frame with Fitts-Law cursor motion. Pass verifyPixels: true to guard against sudden screen popups.',
    inputSchema: {
      type: 'object',
      properties: {
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        modifiers: { type: 'array', items: { type: 'string' }, description: 'Optional modifier keys e.g. ["ctrl", "shift"].' },
        verifyPixels: { type: 'boolean', description: 'Verify target pixels did not drastically change since last screenshot.' }
      },
      required: ['coordinate']
    }
  },
  {
    name: 'double_click',
    description: 'Double-click at [x, y] in the active screenshot coordinate frame.',
    inputSchema: {
      type: 'object',
      properties: { coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
      required: ['coordinate']
    }
  },
  {
    name: 'triple_click',
    description: 'Triple-click at [x, y] in the active screenshot coordinate frame.',
    inputSchema: {
      type: 'object',
      properties: { coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
      required: ['coordinate']
    }
  },
  {
    name: 'right_click',
    description: 'Right-click at [x, y] in the active screenshot coordinate frame.',
    inputSchema: {
      type: 'object',
      properties: { coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
      required: ['coordinate']
    }
  },
  {
    name: 'middle_click',
    description: 'Middle-click at [x, y] in the active screenshot coordinate frame.',
    inputSchema: {
      type: 'object',
      properties: { coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
      required: ['coordinate']
    }
  },
  {
    name: 'mouse_move',
    description: 'Smoothly move mouse cursor to [x, y].',
    inputSchema: {
      type: 'object',
      properties: {
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        durationMs: { type: 'number' }
      },
      required: ['coordinate']
    }
  },
  {
    name: 'left_click_drag',
    description: 'Drag with left mouse button from start_coordinate [x0, y0] to coordinate [x1, y1].',
    inputSchema: {
      type: 'object',
      properties: {
        start_coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        durationMs: { type: 'number' }
      },
      required: ['start_coordinate', 'coordinate']
    }
  },
  {
    name: 'left_mouse_down',
    description: 'Press and hold left mouse button at optional coordinate [x, y].',
    inputSchema: {
      type: 'object',
      properties: { coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } }
    }
  },
  {
    name: 'left_mouse_up',
    description: 'Release left mouse button at optional coordinate [x, y].',
    inputSchema: {
      type: 'object',
      properties: { coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } }
    }
  },
  {
    name: 'type',
    description: 'Type Unicode text (supports ASCII, Chinese/CJK, emoji, newlines) via Win32 KEYEVENTF_UNICODE.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        delayMs: { type: 'number', description: 'Optional per-char delay in ms.' }
      },
      required: ['text']
    }
  },
  {
    name: 'key',
    description: 'Press a key or key combination (e.g. "Return", "Escape", "ctrl+c", "alt+tab", "win+r").',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Key or combo string.' },
        repeat: { type: 'number', description: 'Repeat count (default 1).' }
      },
      required: ['text']
    }
  },
  {
    name: 'hold_key',
    description: 'Hold a key down for duration seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        duration: { type: 'number', description: 'Seconds to hold (default 0.5).' }
      },
      required: ['text']
    }
  },
  {
    name: 'scroll',
    description: 'Scroll mouse wheel up/down/left/right at optional coordinate [x, y].',
    inputSchema: {
      type: 'object',
      properties: {
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'number', description: 'Scroll ticks (default 3).' }
      },
      required: ['direction']
    }
  },
  {
    name: 'wait',
    description: 'Wait up to duration seconds. With smart: true (default when duration >= 0.8s), polls a 64x40 luma thumbnail and returns early once the screen changes and settles (saving latency).',
    inputSchema: {
      type: 'object',
      properties: {
        duration: { type: 'number', description: 'Max seconds to wait (default 1).' },
        smart: { type: 'boolean', description: 'Smart early-exit once screen updates and stabilizes (default true for waits >= 0.8s).' }
      }
    }
  },
  {
    name: 'cursor_position',
    description: 'Get current cursor position in both screenshot frame and physical pixels.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'list_displays',
    description: 'List all connected monitors with bounds and active display index.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'switch_display',
    description: 'Switch the active display for desktop screenshots and clicks.',
    inputSchema: {
      type: 'object',
      properties: { displayIndex: { type: 'number' } },
      required: ['displayIndex']
    }
  },
  {
    name: 'read_clipboard',
    description: 'Read current text from the system clipboard.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'write_clipboard',
    description: 'Write text to the system clipboard.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text']
    }
  },
  {
    name: 'list_apps',
    description: 'List both running GUI applications and installed Windows applications (AUMIDs + Registry App Paths).',
    inputSchema: {
      type: 'object',
      properties: {
        includeInstalled: { type: 'boolean', description: 'Include installed apps/AUMIDs (default true).' }
      }
    }
  },
  {
    name: 'open_application',
    description: 'Launch a desktop application, executable, URI, or Windows AUMID. Defaults to quiet: true (LockSetForegroundWindow) to avoid stealing user focus.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'Executable name, full path, URI, or Windows AUMID.' },
        args: { type: 'string' },
        quiet: { type: 'boolean', description: 'Default true: avoid stealing focus when launching.' }
      },
      required: ['app']
    }
  },
  {
    name: 'computer_batch',
    description: 'Execute a sequence of desktop actions in ONE round-trip (locks the coordinate frame until the batch completes so mid-batch screenshots do not shift subsequent coordinates). Accepts actions or steps.',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          description: 'Claude-compatible action list (each item has action and parameters).',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string' },
              input: { type: 'object' }
            }
          }
        },
        steps: {
          type: 'array',
          description: 'Alias for actions.',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string' },
              input: { type: 'object' }
            }
          }
        },
        stopOnError: { type: 'boolean' },
        delayMs: { type: 'number' }
      }
    }
  },
  // App-Scoped Mode
  {
    name: 'app_list_windows',
    description: 'List visible desktop windows (hwnd, pid, processName, title, framework, elevated, bounds) for app-scoped control.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Optional substring filter on title or process name.' } }
    }
  },
  {
    name: 'app_focus',
    description: 'Focus a specific UI element inside a window (element_index/element_name) without stealing foreground, OR bring a target window (hwnd) to the foreground.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        element_index: { type: 'number', description: 'Optional UIA element index to focus via SetFocus().' },
        element_name: { type: 'string', description: 'Optional UIA element name to focus via SetFocus().' },
        bringToFront: { type: 'boolean', description: 'Whether to raise the window to foreground (default true if no element specified, false if focusing an element).' },
        include: { type: 'string', enum: ['tree', 'image', 'both'] }
      },
      required: ['hwnd']
    }
  },
  {
    name: 'app_screenshot',
    description: 'Capture a single window cleanly via DPI-matched PrintWindow + owned popup compositing + Chromium occlusion wake + silent DWMWA_CLOAK restore. Supports include: "both", "image", or "tree" (zero-image token-saving mode) and scale (0.1-1.0).',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        include: { type: 'string', enum: ['both', 'image', 'tree'], description: 'Use "tree" for zero-image token-saving UIA inspection.' },
        scale: { type: 'number', description: 'Optional scale factor 0.1-1.0 (e.g. 0.5 cuts image tokens by ~75% while keeping coordinates in full reference frame).' },
        maxWidth: { type: 'number' },
        maxHeight: { type: 'number' },
        format: { type: 'string', enum: ['jpeg', 'png'] },
        quality: { type: 'number' }
      },
      required: ['hwnd']
    }
  },
  {
    name: 'app_zoom',
    description: 'Zoom into region [x0, y0, x1, y1] of the last app_screenshot at full resolution.',
    inputSchema: {
      type: 'object',
      properties: {
        region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
        scale: { type: 'number' },
        maxWidth: { type: 'number' },
        format: { type: 'string', enum: ['png', 'jpeg'] }
      },
      required: ['region']
    }
  },
  {
    name: 'app_ax_find',
    description: 'Search Windows UI Automation (UIA) elements inside a window (uses fast cached tree first; primes Chromium/Electron accessibility via oleacc). Returns element_index, role, name, and window-relative box [x, y, w, h].',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        query: { type: 'string' },
        title_contains: { type: 'string', description: 'Alias for query substring filter.' },
        role: { type: 'string' },
        maxResults: { type: 'number' },
        interactiveOnly: { type: 'boolean' },
        refresh: { type: 'boolean', description: 'Force fresh UIA walk instead of reading cached tree.' }
      }
    }
  },
  {
    name: 'app_read_element',
    description: 'Read detailed UIA properties (ValuePattern, TextPattern visible text up to maxChars, RangeValuePattern, ExpandCollapsePattern, ToggleState, enabled, focused) of an element by element_index or element_name.',
    inputSchema: {
      type: 'object',
      properties: {
        element_index: { type: 'number' },
        element_name: { type: 'string' },
        hwnd: { type: 'number' },
        maxChars: { type: 'number', description: 'Max text characters to return (default 4000).' }
      }
    }
  },
  {
    name: 'app_focused_control',
    description: 'Inspect the currently focused UI Automation control across the desktop (role, name, value, pid).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'app_click',
    description: 'Click inside a target window by element_index, element_name, OR window-relative coordinate [x, y]. Defaults to background-first (UIA patterns / Win32 PostMessage without stealing focus) with smart foreground fallback.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        element_index: { type: 'number' },
        element_name: { type: 'string' },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        count: { type: 'number' },
        background: { type: 'boolean', description: 'Default true: try background UIA pattern/PostMessage before focusing window.' },
        include: { type: 'string', enum: ['tree', 'image', 'both'] }
      }
    }
  },
  {
    name: 'app_type',
    description: 'Type text into a window or element_index/element_name (auto-locates editable input boxes when omitted; uses background UIA ValuePattern first before foreground SendInput fallback).',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        element_index: { type: 'number' },
        element_name: { type: 'string' },
        target: { type: 'string', enum: ['focused', 'auto'] },
        text: { type: 'string' },
        replace: { type: 'boolean' },
        background: { type: 'boolean', description: 'Default true: try background UIA ValuePattern first.' },
        include: { type: 'string', enum: ['tree', 'image', 'both'] }
      },
      required: ['text']
    }
  },
  {
    name: 'app_key',
    description: 'Send a key or combo to a target window (tries background WM_KEYDOWN/WM_KEYUP first for simple keys when background: true, falling back to foreground SendInput with typing-pause guard).',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        text: { type: 'string', description: 'Key or combo string (e.g. "Return", "ctrl+s").' },
        combo: { type: 'string', description: 'Alias for text.' },
        repeat: { type: 'number' },
        background: { type: 'boolean', description: 'Default true: try quiet Win32 key messages first.' },
        include: { type: 'string', enum: ['tree', 'image', 'both'] }
      }
    }
  },
  {
    name: 'app_scroll',
    description: 'Scroll inside a target window (defaults to background WM_MOUSEWHEEL without stealing focus).',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        element_index: { type: 'number', description: 'Optional UIA element_index to scroll via ScrollPattern (Rung 1).' },
        element_name: { type: 'string', description: 'Optional UIA element_name to scroll via ScrollPattern (Rung 1).' },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'number' },
        background: { type: 'boolean' },
        include: { type: 'string', enum: ['tree', 'image', 'both'] }
      },
      required: ['direction']
    }
  },
  {
    name: 'app_drag',
    description: 'Drag inside a target window from start_coordinate to coordinate/to_coordinate, or along a multi-point path [[x0,y0],[x1,y1],...].',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        start_coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        to_coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        path: {
          type: 'array',
          description: 'Optional multi-point drag path [[x0,y0], [x1,y1], ...].',
          items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }
        },
        durationMs: { type: 'number', description: 'Optional drag duration in milliseconds (default 280).' },
        include: { type: 'string', enum: ['tree', 'image', 'both'] }
      }
    }
  },
  {
    name: 'overlay_control',
    description: 'Control the Claude-style terracotta screen-edge glow, Stop bar, Fitts-Law virtual cursor, and WH_KEYBOARD_LL/WH_MOUSE_LL user collision watch.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['show', 'hide', 'enable', 'disable', 'status'] },
        label: { type: 'string' },
        collisionWatch: { type: 'boolean', description: 'Auto-pause when user manually moves the mouse or presses Escape.' }
      },
      required: ['action']
    }
  },
  {
    name: 'app_menu',
    description: 'List or silently invoke a desktop application menu path via dual-route Win32 HMENU (WM_COMMAND, zero focus steal) + UIAutomation fallback (e.g. "File > Save" or mode: "list").',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        mode: { type: 'string', enum: ['invoke', 'list'], description: 'invoke (default) or list all menu items.' },
        path: { type: 'string', description: 'Menu path separated by ">" or "/" (required when mode is invoke).' }
      }
    }
  },
  {
    name: 'app_batch',
    description: 'Execute a sequence of app-scoped actions on a target hwnd in ONE round-trip (supports both full names like app_click and Claude short names like click/type/key/scroll/screenshot, plus target inheritance). Accepts actions or steps.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        actions: { type: 'array', items: { type: 'object' }, description: 'Claude-compatible action list.' },
        steps: { type: 'array', items: { type: 'object' }, description: 'Alias for actions.' },
        stopOnError: { type: 'boolean' },
        delayMs: { type: 'number' }
      }
    }
  },
  {
    name: 'app_release',
    description: 'Release control of an app window (clears app focus/cache, re-minimizes if it was silently restored via DWMWA_CLOAK, and hides active glow).',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        reminimize: { type: 'boolean', description: 'Re-minimize window if it was minimized before capture.' }
      }
    }
  },
  {
    name: 'app_bring_to_current_space',
    description: 'Bring a minimized or background app window cleanly onto the current desktop space.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' }
      },
      required: ['hwnd']
    }
  },
  {
    name: 'session_guard_state',
    description: 'Inspect hardware input guard state (physical Esc abort flag, active user typing/mouse collision, screen lock status, and Rung-1 skip cache status).',
    inputSchema: {
      type: 'object',
      properties: {
        resetEsc: { type: 'boolean', description: 'Optionally clear the physical Escape abort flag.' }
      }
    }
  }
];

export const BROWSER_TOOLS = [
  {
    name: 'list_connected_browsers',
    description: 'List all connected login-free Antigravity Computer Use browser extension instances (Chrome/Edge/Brave).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'select_browser',
    description: 'Select which connected browser instance to target by browserId.',
    inputSchema: {
      type: 'object',
      properties: { browserId: { type: 'string' } },
      required: ['browserId']
    }
  },
  {
    name: 'tabs_context_mcp',
    description: 'Get open tabs and the isolated orange Antigravity Tab Group state. Pass createIfEmpty: true to automatically create the isolated Antigravity Tab Group and background tab.',
    inputSchema: {
      type: 'object',
      properties: {
        createIfEmpty: { type: 'boolean', description: 'Create Antigravity Tab Group and background tab if empty.' },
        url: { type: 'string' },
        active: { type: 'boolean', description: 'Default false so user active tab is never stolen.' }
      }
    }
  },
  {
    name: 'tabs_create_mcp',
    description: 'Create a new tab in the Agent tab group.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        active: { type: 'boolean' }
      }
    }
  },
  {
    name: 'tabs_close_mcp',
    description: 'Close a browser tab by tabId.',
    inputSchema: {
      type: 'object',
      properties: { tabId: { type: 'number' } },
      required: ['tabId']
    }
  },
  {
    name: 'navigate',
    description: 'Navigate a tab to a URL, or "back", "forward", "reload". Supports force: true to automatically accept beforeunload dialogs.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        url: { type: 'string' },
        force: { type: 'boolean', description: 'If true, auto-accepts beforeunload prompt; otherwise dismisses and reports it.' },
        timeoutMs: { type: 'number' }
      },
      required: ['url']
    }
  },
  {
    name: 'resize_window',
    description: 'Resize the browser window containing tabId.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' }
      },
      required: ['width', 'height']
    }
  },
  {
    name: 'read_page',
    description: 'Read a compact pruned semantic accessibility tree with ref_N IDs (supports Shadow DOM, allFrames iframes, incremental diff mode for token savings, and substring find filter).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        filter: { type: 'string', enum: ['interactive', 'all'] },
        mode: { type: 'string', enum: ['full', 'diff', 'auto'], description: 'full (default), diff (only added/removed/changed lines since last snapshot), or auto (full on first read of URL, diff thereafter).' },
        find: { type: 'string', description: 'Optional case-insensitive substring filter returning only matching lines (+parent context) to save tokens on large pages.' },
        compact: { type: 'boolean', description: 'Default true: prune duplicate nested generic wrappers and empty divs.' },
        viewportOnly: { type: 'boolean', description: 'Default true for interactive full/diff reads (omits off-screen elements to save 60-85% tokens on long pages; set false to inspect entire document).' },
        depth: { type: 'number' },
        ref_id: { type: 'string', description: 'Optional subtree root ref_N.' },
        max_chars: { type: 'number' },
        includeBounds: { type: 'boolean' },
        allFrames: { type: 'boolean', description: 'Also read accessible trees from cross-origin iframes.' }
      }
    }
  },
  {
    name: 'find',
    description: 'Find interactive/named elements on the page by query or role, returning ref_N and center coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        query: { type: 'string' },
        role: { type: 'string' },
        maxResults: { type: 'number' }
      },
      required: ['query']
    }
  },
  {
    name: 'form_input',
    description: 'Set one or many form inputs/selects/checkboxes/textareas/contenteditables in ONE call (React/Vue compatible). Pass either {ref, value} OR {fields: [{ref, value}], submit?, returnDiff?, settleMs?}.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        ref: { type: 'string', description: 'Single target ref_N (use fields array to fill multiple fields in one call).' },
        value: { type: 'string', description: 'Value to set (for checkboxes/radios pass "true" or "false").' },
        fields: {
          type: 'array',
          description: 'Batch fill multiple fields in ONE call.',
          items: {
            type: 'object',
            properties: {
              ref: { type: 'string' },
              value: { type: 'string' }
            },
            required: ['ref', 'value']
          }
        },
        submit: { type: 'string', description: 'Optional submit button ref_N to click via CDP immediately after filling.' },
        returnDiff: { type: 'boolean', description: 'Return compact incremental page diff after filling/submitting (default true when submit is set).' },
        settleMs: { type: 'number', description: 'Wait ms before capturing diff (default 450 when submit is set, else 150).' }
      }
    }
  },
  {
    name: 'get_page_text',
    description: 'Extract clean article/main text content from the page.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        maxChars: { type: 'number' }
      }
    }
  },
  {
    name: 'browser_computer',
    description: 'Control the browser tab via CDP (with 20s idle auto-detach, Windows 16x16 background screencast keep-alive, token-budget scaling, sensitive input #808080 masking, and Web Animations cursor glide): screenshot, zoom, left_click, double_click, triple_click, right_click, middle_click, hover, mouse_move, left_click_drag, type, key, hold_key, scroll, scroll_to, wait. Accepts coordinate [x, y] or ref ("ref_N"). Pass scale (e.g. 0.5) on screenshot to save ~75% vision tokens while keeping coordinates in the full reference frame.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        action: {
          type: 'string',
          enum: [
            'screenshot', 'zoom', 'left_click', 'double_click', 'triple_click',
            'right_click', 'middle_click', 'hover', 'mouse_move', 'left_click_drag',
            'left_mouse_down', 'left_mouse_up', 'type', 'key', 'hold_key',
            'scroll', 'scroll_to', 'wait'
          ]
        },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        start_coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        ref: { type: 'string' },
        text: { type: 'string' },
        modifiers: { type: 'array', items: { type: 'string' } },
        scroll_direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        scroll_amount: { type: 'number' },
        region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
        scale: { type: 'number', description: 'Optional screenshot scale 0.1-1.0 (e.g. 0.5 cuts vision tokens by ~75% while keeping coordinates locked to full reference frame).' },
        maxWidth: { type: 'number' },
        maxHeight: { type: 'number' },
        format: { type: 'string', enum: ['jpeg', 'png'] },
        quality: { type: 'number' },
        duration: { type: 'number' },
        repeat: { type: 'number' },
        expected_origin: { type: 'string', description: 'Optional origin guard for type/click actions (aborts if tab navigated to another origin).' },
        returnDiff: { type: 'boolean', description: 'Return compact incremental page diff right after the action (saves a follow-up read_page call and tokens).' },
        settleMs: { type: 'number', description: 'Wait ms before capturing diff (default 250).' }
      },
      required: ['action']
    }
  },
  {
    name: 'javascript_tool',
    description: 'Execute JavaScript in a browser tab via CDP Runtime.evaluate with replMode: true (bare expressions and top-level await return automatically; explicit return statements also supported, 30s timeout).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        text: { type: 'string', description: 'JavaScript code (supports bare expressions, top-level await, and return).' },
        expected_origin: { type: 'string', description: 'Optional origin guard (rejects if current page origin does not match).' },
        timeoutMs: { type: 'number', description: 'Optional execution timeout in ms (default 30000).' }
      },
      required: ['text']
    }
  },
  {
    name: 'read_console_messages',
    description: 'Read captured browser console messages and uncaught exceptions for a tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        onlyErrors: { type: 'boolean' },
        pattern: { type: 'string' },
        limit: { type: 'number' },
        clear: { type: 'boolean' }
      }
    }
  },
  {
    name: 'read_network_requests',
    description: 'Read captured HTTP/XHR/Fetch network requests for a tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        urlPattern: { type: 'string' },
        limit: { type: 'number' },
        clear: { type: 'boolean' }
      }
    }
  },
  {
    name: 'handle_dialog',
    description: 'Inspect or accept/dismiss an open JavaScript alert/confirm/prompt dialog.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        action: { type: 'string', enum: ['handle', 'status'] },
        accept: { type: 'boolean' },
        promptText: { type: 'string' }
      }
    }
  },
  {
    name: 'file_upload',
    description: 'Upload file(s) to an <input type="file"> element (supports both local file paths via CDP DOM.setFileInputFiles and base64 files via Shadow-DOM-penetrating DataTransfer).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        ref: { type: 'string' },
        selector: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' }, description: 'Local file paths to attach via CDP DOM.setFileInputFiles.' },
        files: {
          type: 'array',
          description: 'Base64-encoded files to inject via DataTransfer.',
          items: {
            type: 'object',
            properties: {
              data: { type: 'string' },
              name: { type: 'string' },
              mimeType: { type: 'string' }
            },
            required: ['data', 'name']
          }
        }
      }
    }
  },
  {
    name: 'upload_image',
    description: 'Inject the last captured screenshot (or provided base64 image) into a file input, ref, selector, or drag-and-drop coordinate via DataTransfer.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        ref: { type: 'string' },
        selector: { type: 'string' },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Optional viewport coordinate for drag-and-drop upload targets.' },
        imageBase64: { type: 'string' },
        mimeType: { type: 'string' },
        filename: { type: 'string' }
      }
    }
  },
  {
    name: 'gif_creator',
    description: 'Record browser actions and export a real animated GIF89a with optional click indicators, drag paths, action labels, and progress bar ("start_recording", "stop_recording", "export", "clear", "status").',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        action: { type: 'string', enum: ['start_recording', 'stop_recording', 'export', 'clear', 'status'] },
        download: { type: 'boolean', description: 'When exporting, trigger browser download of the animated GIF.' },
        filename: { type: 'string', description: 'Output GIF filename (default antigravity-recording.gif).' },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Optional drop-zone coordinate to drag-drop the exported GIF onto.' },
        options: {
          type: 'object',
          properties: {
            showClickIndicators: { type: 'boolean' },
            showDragPaths: { type: 'boolean' },
            showActionLabels: { type: 'boolean' },
            showProgressBar: { type: 'boolean' },
            showWatermark: { type: 'boolean' }
          }
        }
      },
      required: ['action']
    }
  },
  {
    name: 'read_downloads',
    description: 'Read browser file downloads started or completed in a tab.',
    inputSchema: {
      type: 'object',
      properties: { tabId: { type: 'number' } }
    }
  },
  {
    name: 'browser_batch',
    description: 'Execute a sequence of browser tool calls in ONE single round-trip with pending coordinate-frame locking, cross-host navigation guard, and automatic diagnostic screenshot on failure. Accepts actions or steps.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        actions: {
          type: 'array',
          description: 'Claude-compatible action list (supports name/tool/action and input/args).',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              action: { type: 'string' },
              input: { type: 'object' }
            }
          }
        },
        steps: {
          type: 'array',
          description: 'Alias for actions.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              action: { type: 'string' },
              input: { type: 'object' }
            }
          }
        },
        stopOnError: { type: 'boolean' },
        delayMs: { type: 'number' },
        crossHostGuard: { type: 'boolean', description: 'Default true: abort remaining steps if navigation crosses origins.' },
        screenshotOnError: { type: 'boolean', description: 'Default true: attach diagnostic screenshot on non-abort failure.' }
      }
    }
  }
];

export const ALL_TOOLS = [...DESKTOP_TOOLS, ...BROWSER_TOOLS];
export const DESKTOP_TOOL_NAMES = new Set(DESKTOP_TOOLS.map((t) => t.name));
export const BROWSER_TOOL_NAMES = new Set(BROWSER_TOOLS.map((t) => t.name));

// Convert raw tool result into MCP Content[] (promoting screenshots & exported GIFs to native MCP image blocks)
export function formatMcpToolResult(result) {
  const content = [];
  if (result && typeof result === 'object' && typeof result.imageBase64 === 'string') {
    const { imageBase64, mimeType, ...meta } = result;
    content.push({
      type: 'image',
      data: imageBase64,
      mimeType: mimeType || 'image/jpeg',
    });
    content.push({
      type: 'text',
      text: JSON.stringify(meta),
    });
    return { content };
  }
  if (result && typeof result === 'object' && typeof result.gifBase64 === 'string') {
    const { gifBase64, mimeType, ...meta } = result;
    content.push({
      type: 'image',
      data: gifBase64,
      mimeType: mimeType || 'image/gif',
    });
    content.push({
      type: 'text',
      text: JSON.stringify({ ...meta, _gifAttached: true }),
    });
    return { content };
  }

  // Handle batch results that contain screenshots (or failure diagnosticScreenshot / GIF) inside steps
  if (result && Array.isArray(result.steps)) {
    const cleanSteps = [];
    for (const s of result.steps) {
      let cleaned = s;
      if (s.result && typeof s.result.imageBase64 === 'string') {
        const { imageBase64, mimeType, ...meta } = s.result;
        content.push({
          type: 'image',
          data: imageBase64,
          mimeType: mimeType || 'image/jpeg',
        });
        cleaned = { ...cleaned, result: { ...meta, _imageAttached: true } };
      } else if (s.result && typeof s.result.gifBase64 === 'string') {
        const { gifBase64, mimeType, ...meta } = s.result;
        content.push({
          type: 'image',
          data: gifBase64,
          mimeType: mimeType || 'image/gif',
        });
        cleaned = { ...cleaned, result: { ...meta, _gifAttached: true } };
      }
      if (s.diagnosticScreenshot && typeof s.diagnosticScreenshot.imageBase64 === 'string') {
        const { imageBase64, mimeType, ...meta } = s.diagnosticScreenshot;
        content.push({
          type: 'image',
          data: imageBase64,
          mimeType: mimeType || 'image/jpeg',
        });
        cleaned = { ...cleaned, diagnosticScreenshot: { ...meta, _imageAttached: true } };
      }
      cleanSteps.push(cleaned);
    }
    content.unshift({
      type: 'text',
      text: JSON.stringify({ ...result, steps: cleanSteps }),
    });
    return { content };
  }

  content.push({
    type: 'text',
    text: typeof result === 'string' ? result : JSON.stringify(result),
  });
  return { content };
}
