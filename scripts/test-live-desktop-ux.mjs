import assert from 'node:assert/strict';
import { DesktopEngine } from '../packages/desktop-mcp/src/desktop-engine.mjs';

const engine = new DesktopEngine();
await engine.start();

try {
  // 1. Verify overlay_control + WDA_EXCLUDEFROMCAPTURE screenshot latency
  const t0 = Date.now();
  await engine.call('overlay_control', { action: 'show', label: 'Live UX Test' });
  const shot = await engine.call('screenshot', { maxWidth: 1280, format: 'jpeg', quality: 85 });
  const shotMs = Date.now() - t0;
  assert.ok(shot.imageBase64.length > 5000);
  console.log(`[${shotMs}ms] Screen orange glow + screenshot OK (${shot.imageWidth}x${shot.imageHeight})`);

  // 2. Verify smooth virtual cursor move
  const tMove = Date.now();
  await engine.call('mouse_move', { coordinate: [640, 270], durationMs: 110 });
  console.log(`[${Date.now() - tMove}ms] Smooth virtual cursor move OK`);

  // 3. Verify app_screenshot(include: 'both') returns both image and UIA elements in ONE call
  const wins = await engine.call('app_list_windows');
  const target = wins.windows.find((w) => !w.isMinimized);
  assert.ok(target, 'Need at least one visible window');
  const tApp = Date.now();
  const appBoth = await engine.call('app_screenshot', { hwnd: target.hwnd, include: 'both' });
  assert.ok(appBoth.imageBase64.length > 1000);
  assert.ok(Array.isArray(appBoth.elements));
  console.log(`[${Date.now() - tApp}ms] app_screenshot(include='both') on [${target.processName}] returned image + ${appBoth.elementCount} UIA elements`);

  // Cleanly hide overlay after test
  await engine.call('overlay_control', { action: 'hide' });
  console.log('Live Desktop UX test PASSED!');
} finally {
  await engine.stop();
}
