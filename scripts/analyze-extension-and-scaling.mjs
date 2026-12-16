import fs from 'node:fs';
import path from 'node:path';

const EXT_DIR = String.raw`C:\Users\Jawon\AppData\Local\Microsoft\Edge\User Data\Default\Extensions\fcoeoabgfenejglbffodgkkbkcdhcgfn\1.0.112_0`;

function scanFile(relPath) {
  const full = path.join(EXT_DIR, relPath);
  if (!fs.existsSync(full)) return '';
  return fs.readFileSync(full, 'utf8');
}

// 1. Find all CDP commands across all extension assets
const assetFiles = fs.readdirSync(path.join(EXT_DIR, 'assets')).filter(f => f.endsWith('.js'));
const cdpSet = new Set();
const toolCaseFiles = [];

for (const f of assetFiles) {
  const txt = scanFile(path.join('assets', f));
  const cdps = txt.match(/["'`]((?:Input|Page|DOM|Runtime|Accessibility|Network|Console|Emulation|Target|Log|Overlay|Fetch|Browser|Emulation)\.[a-zA-Z]+)["'`]/g);
  if (cdps) {
    for (const c of cdps) cdpSet.add(c.slice(1, -1));
  }
  if (txt.includes('read_page') && txt.includes('form_input') && txt.includes('navigate')) {
    toolCaseFiles.push({ file: f, size: txt.length });
  }
}

console.log('=== All CDP methods referenced in extension ===');
console.log([...cdpSet].sort().join('\n'));

console.log('\n=== Files containing core browser tool dispatcher ===');
console.log(toolCaseFiles);

// 2. Inspect high-level features of accessibility-tree.js (roles, attributes, ref format, depth/filtering)
const axFile = assetFiles.find(f => f.startsWith('accessibility-tree'));
if (axFile) {
  const ax = scanFile(path.join('assets', axFile));
  console.log(`\n=== Accessibility Tree (${axFile}, ${ax.length} bytes) ===`);
  const funcs = [...ax.matchAll(/function\s+([a-zA-Z0-9_$]+)\s*\(([^)]*)\)/g)].map(m => `${m[1]}(${m[2]})`);
  console.log('Functions:', funcs.slice(0, 30));
  const globals = [...ax.matchAll(/window\.(__[a-zA-Z0-9_]+)/g)].map(m => m[1]);
  console.log('Window globals:', [...new Set(globals)]);
}

// 3. Inspect visual indicator features (CSS animations, cursor, stop button, heartbeat)
const visFile = assetFiles.find(f => f.startsWith('agent-visual-indicator'));
if (visFile) {
  const vis = scanFile(path.join('assets', visFile));
  console.log(`\n=== Visual Indicator (${visFile}, ${vis.length} bytes) ===`);
  const ids = [...vis.matchAll(/["'`](claude-[a-z0-9_-]+)["'`]/gi)].map(m => m[1]);
  console.log('DOM IDs / classes:', [...new Set(ids)].slice(0, 40));
  const msgTypes = [...vis.matchAll(/["'`]([A-Z][A-Z0-9_]{4,35})["'`]/g)].map(m => m[1]);
  console.log('Message/Event constants:', [...new Set(msgTypes)].slice(0, 40));
}

// 4. Inspect cursor motion summary
const curMotion = scanFile('src/cursor-motion.iife.js');
console.log(`\n=== Cursor Motion (src/cursor-motion.iife.js, ${curMotion.length} bytes) ===`);
const curIds = [...curMotion.matchAll(/function\s+([a-zA-Z0-9_$]+)|([a-zA-Z0-9_$]+)\s*:\s*function|ease|bezier|cubic|steps|duration|ms/gi)].map(m => m[0]);
console.log('Keywords:', [...new Set(curIds)].slice(0, 30));

// 5. Inspect tool dispatcher list from the largest matching tool file
if (toolCaseFiles.length > 0) {
  for (const tf of toolCaseFiles) {
    const txt = scanFile(path.join('assets', tf.file));
    const names = [...txt.matchAll(/["'`](read_page|find|form_input|computer|navigate|resize_window|get_page_text|read_console_messages|read_network_requests|javascript_tool|tabs_context_mcp|tabs_create_mcp|tabs_close_mcp|gif_creator|upload_image|file_upload|shortcuts_list|shortcuts_execute|update_plan|browser_batch|switch_browser)["'`]/g)].map(m => m[1]);
    console.log(`\nTools in ${tf.file}:`, [...new Set(names)].sort());
    const compActions = [...txt.matchAll(/case\s*["'`](left_click|right_click|double_click|triple_click|middle_click|mouse_move|left_click_drag|left_mouse_down|left_mouse_up|screenshot|zoom|type|key|hold_key|scroll|scroll_to|wait|hover)["'`]\s*:/g)].map(m => m[1]);
    if (compActions.length) {
      console.log(`Computer actions in ${tf.file}:`, [...new Set(compActions)].sort());
    }
  }
}
