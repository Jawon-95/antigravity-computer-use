import { DesktopEngine } from '../packages/desktop-mcp/src/desktop-engine.mjs';

const engine = new DesktopEngine();
const tStart = Date.now();
await engine.start();
console.log(`Started helper in ${Date.now() - tStart}ms`);

async function bench(label, fn) {
  const t0 = Date.now();
  const res = await fn();
  console.log(`[${Date.now() - t0}ms] ${label}`);
  return res;
}

const displays = await bench('list_displays', () => engine.call('list_displays'));
console.log('  displays:', JSON.stringify(displays));

const shot = await bench('screenshot (1280x800 jpeg)', () => engine.call('screenshot', { maxWidth: 1280, maxHeight: 800, format: 'jpeg', quality: 85 }));
console.log(`  image: ${shot.imageWidth}x${shot.imageHeight} (physical ${shot.physicalWidth}x${shot.physicalHeight}, scale ${shot.scaleX.toFixed(3)}x${shot.scaleY.toFixed(3)}), b64=${shot.imageBase64.length} chars`);

const shot2 = await bench('screenshot #2 (warm)', () => engine.call('screenshot', { maxWidth: 1280, maxHeight: 800, format: 'jpeg', quality: 85 }));
console.log(`  warm b64=${shot2.imageBase64.length} chars`);

const zoom = await bench('zoom [100, 100, 400, 300]', () => engine.call('zoom', { region: [100, 100, 400, 300] }));
console.log(`  zoom crop: ${zoom.cropWidth}x${zoom.cropHeight}, b64=${zoom.imageBase64.length} chars`);

const wins = await bench('app_list_windows', () => engine.call('app_list_windows'));
console.log(`  visible windows: ${wins.windows.length}`);
for (const w of wins.windows.slice(0, 6)) {
  console.log(`    hwnd=${w.hwnd} [${w.processName}] "${w.title}" (${w.bounds.width}x${w.bounds.height})`);
}

if (wins.windows.length > 0) {
  const target = wins.windows.find(w => !w.isMinimized) || wins.windows[0];
  const appShot = await bench(`app_screenshot (${target.processName})`, () => engine.call('app_screenshot', { hwnd: target.hwnd }));
  console.log(`  appShot: ${appShot.imageWidth}x${appShot.imageHeight}, b64=${appShot.imageBase64.length} chars`);

  const ax = await bench(`app_ax_find (${target.processName})`, () => engine.call('app_ax_find', { hwnd: target.hwnd, maxResults: 15 }));
  console.log(`  ax elements found: ${ax.count}`);
  for (const el of ax.elements.slice(0, 5)) {
    console.log(`    #${el.element_index} [${el.role}] "${el.name}" box=${JSON.stringify(el.box)}`);
  }
}

// Verify open_application fails fast with SEE_MASK_FLAG_NO_UI (never hangs on a modal dialog)
{
  const t0 = Date.now();
  let failedFast = false;
  try {
    await engine.call('open_application', { app: '__nonexistent_agy_test_app_99999__', quiet: true });
  } catch (err) {
    failedFast = Date.now() - t0 < 2000;
    console.log(`[${Date.now() - t0}ms] open_application(nonexistent) rejected cleanly: ${err.message}`);
  }
  if (!failedFast) {
    throw new Error('open_application(nonexistent) did not fail fast!');
  }
}

await engine.stop();
console.log('Desktop engine smoke test PASSED.');
