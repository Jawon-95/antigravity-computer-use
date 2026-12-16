// Antigravity Computer Use — Gemini-Optimized MCP Tool Definitions (Desktop + App-Scoped + Login-Free Browser)

export const DESKTOP_TOOLS = [
  {
    name: 'screenshot',
    description: 'Capture the active desktop display. Returns a downsampled image plus exact coordinate frame metadata. Subsequent screen clicks use this screenshot coordinate space; never rescale coordinates yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        displayIndex: { type: 'number', description: 'Optional display index (from list_displays).' },
        maxWidth: { type: 'number', description: 'Max output width in px (default 1280).' },
        maxHeight: { type: 'number', description: 'Max output height in px (default 800).' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default jpeg).' },
        quality: { type: 'number', description: 'JPEG quality 20-100 (default 85).' }
      }
    }
  },
  {
    name: 'zoom',
    description: 'Zoom into a region [x0, y0, x1, y1] of the most recent full-screen screenshot at full native resolution. Click coordinates always remain in the full-screen screenshot coordinate frame.',
    inputSchema: {
      type: 'object',
      properties: {
        region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[x0, y0, x1, y1] in the last screenshot coordinate space.' },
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
    description: 'Wait for duration seconds.',
    inputSchema: {
      type: 'object',
      properties: { duration: { type: 'number', description: 'Seconds to wait (default 1).' } }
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
    description: 'List running GUI applications with main windows.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'open_application',
    description: 'Launch a desktop application, executable, or URI.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'Executable name, full path, or URI.' },
        args: { type: 'string' }
      },
      required: ['app']
    }
  },
  {
    name: 'computer_batch',
    description: 'Execute a sequence of desktop actions in ONE round-trip (e.g. click -> type -> key -> wait -> screenshot).',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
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
      },
      required: ['steps']
    }
  },
  // App-Scoped Mode
  {
    name: 'app_list_windows',
    description: 'List visible desktop windows (hwnd, pid, processName, title, bounds) for app-scoped control.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Optional substring filter on title or process name.' } }
    }
  },
  {
    name: 'app_focus',
    description: 'Restore and bring a target window (hwnd) to the foreground.',
    inputSchema: {
      type: 'object',
      properties: { hwnd: { type: 'number' } },
      required: ['hwnd']
    }
  },
  {
    name: 'app_screenshot',
    description: 'Capture a single window cleanly via PrintWindow and establish its window-scoped coordinate frame. Supports include: "both" (default), "image", or "tree".',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        include: { type: 'string', enum: ['both', 'image', 'tree'] },
        maxWidth: { type: 'number' },
        maxHeight: { type: 'number' },
        format: { type: 'string', enum: ['jpeg', 'png'] }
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
        region: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 }
      },
      required: ['region']
    }
  },
  {
    name: 'app_ax_find',
    description: 'Search Windows UI Automation (UIA) elements inside a window, returning element_index, role, name, and window-relative box [x, y, w, h].',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        query: { type: 'string' },
        role: { type: 'string' },
        maxResults: { type: 'number' },
        interactiveOnly: { type: 'boolean' }
      }
    }
  },
  {
    name: 'app_read_element',
    description: 'Read detailed UIA properties (value, toggleState, enabled, focused) of an element_index from app_ax_find.',
    inputSchema: {
      type: 'object',
      properties: { element_index: { type: 'number' } },
      required: ['element_index']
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
    description: 'Send a key or combo to a target window.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        text: { type: 'string' },
        repeat: { type: 'number' }
      },
      required: ['text']
    }
  },
  {
    name: 'app_scroll',
    description: 'Scroll inside a target window (defaults to background WM_MOUSEWHEEL without stealing focus).',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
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
    description: 'Drag inside a target window from start_coordinate to coordinate.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        start_coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        coordinate: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }
      },
      required: ['start_coordinate', 'coordinate']
    }
  },
  {
    name: 'overlay_control',
    description: 'Control the Antigravity cosmic aurora screen-edge glow, virtual cursor, and user mouse collision watch.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['show', 'hide', 'enable', 'disable', 'status'] },
        label: { type: 'string' },
        collisionWatch: { type: 'boolean', description: 'Auto-pause when user manually moves the mouse.' }
      },
      required: ['action']
    }
  },
  {
    name: 'app_menu',
    description: 'Invoke a desktop application menu path via UIAutomation (e.g. "File > Save" or "Edit > Copy").',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        path: { type: 'string', description: 'Menu path separated by ">" or "/".' }
      },
      required: ['path']
    }
  },
  {
    name: 'app_batch',
    description: 'Execute a sequence of app-scoped actions on a target hwnd in ONE round-trip.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        steps: { type: 'array', items: { type: 'object' } },
        stopOnError: { type: 'boolean' },
        delayMs: { type: 'number' }
      },
      required: ['steps']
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
    description: 'Get open tabs and the blue Antigravity Tab Group state. Pass createIfEmpty: true to automatically create the isolated Antigravity Tab Group and background tab.',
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
    description: 'Navigate a tab to a URL, or "back", "forward", "reload".',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        url: { type: 'string' },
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
    description: 'Control the browser tab via CDP: screenshot, zoom, left_click, double_click, triple_click, right_click, middle_click, hover, mouse_move, left_click_drag, type, key, hold_key, scroll, scroll_to, wait. Accepts coordinate [x, y] or ref ("ref_N"). Pass returnDiff: true on click/type/key/scroll to get the compact incremental page diff directly in the same call.',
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
        duration: { type: 'number' },
        repeat: { type: 'number' },
        returnDiff: { type: 'boolean', description: 'Return compact incremental page diff right after the action (saves a follow-up read_page call and tokens).' },
        settleMs: { type: 'number', description: 'Wait ms before capturing diff (default 250).' }
      },
      required: ['action']
    }
  },
  {
    name: 'javascript_tool',
    description: 'Execute JavaScript in the context of a browser tab via CDP Runtime.evaluate and return the result.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        text: { type: 'string', description: 'JavaScript code (supports await and return).' }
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
    description: 'Upload local file(s) to an <input type="file"> element via CDP DOM.setFileInputFiles (by ref_N or CSS selector).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        ref: { type: 'string' },
        selector: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } }
      },
      required: ['paths']
    }
  },
  {
    name: 'upload_image',
    description: 'Inject the last captured screenshot (or provided base64 image) into a file input or drop zone via DataTransfer.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        ref: { type: 'string' },
        selector: { type: 'string' },
        imageBase64: { type: 'string' },
        mimeType: { type: 'string' },
        filename: { type: 'string' }
      }
    }
  },
  {
    name: 'gif_creator',
    description: 'Record browser screenshots during automation sessions ("start_recording", "stop_recording", "export", "clear", "status").',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start_recording', 'stop_recording', 'export', 'clear', 'status'] }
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
    description: 'Execute a sequence of browser tool calls in ONE single round-trip.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              input: { type: 'object' }
            }
          }
        },
        stopOnError: { type: 'boolean' },
        delayMs: { type: 'number' }
      },
      required: ['steps']
    }
  }
];

export const ALL_TOOLS = [...DESKTOP_TOOLS, ...BROWSER_TOOLS];
export const DESKTOP_TOOL_NAMES = new Set(DESKTOP_TOOLS.map((t) => t.name));
export const BROWSER_TOOL_NAMES = new Set(BROWSER_TOOLS.map((t) => t.name));

// Convert raw tool result into MCP Content[] (promoting screenshots to native MCP image blocks)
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

  // Handle batch results that contain screenshots inside steps
  if (result && Array.isArray(result.steps)) {
    const cleanSteps = [];
    for (const s of result.steps) {
      if (s.result && typeof s.result.imageBase64 === 'string') {
        const { imageBase64, mimeType, ...meta } = s.result;
        content.push({
          type: 'image',
          data: imageBase64,
          mimeType: mimeType || 'image/jpeg',
        });
        cleanSteps.push({ ...s, result: { ...meta, _imageAttached: true } });
      } else {
        cleanSteps.push(s);
      }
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
