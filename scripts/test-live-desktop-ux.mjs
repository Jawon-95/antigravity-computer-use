import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DesktopEngine } from '../packages/desktop-mcp/src/desktop-engine.mjs';

const engine = new DesktopEngine();
await engine.start();

let notepadProc = null;
try {
  // 1. Aurora screen glow + screenshot + Fitts cursor + Stop-bar hide verification
  const t0 = Date.now();
  await engine.call('overlay_control', { action: 'show', label: 'Antigravity Aurora Test', collisionWatch: false });
  await new Promise((r) => setTimeout(r, 120));
  const shownStatus = await engine.call('overlay_control', { action: 'status' });
  assert.equal(shownStatus.glowVisible, true, 'Glow overlay should be visible after show');
  assert.equal(shownStatus.stopBarVisible, true, 'Stop bar pill should be visible after show');
  const shot = await engine.call('screenshot', { maxWidth: 1280, format: 'jpeg', quality: 85 });
  assert.ok(shot.imageBase64.length > 5000);
  console.log(`[${Date.now() - t0}ms] Aurora glow + Stop pill + full-screen screenshot OK (${shot.imageWidth}x${shot.imageHeight})`);

  const tMove = Date.now();
  const mv = await engine.call('mouse_move', { coordinate: [640, 270] });
  assert.equal(mv.moved, true);
  console.log(`[${Date.now() - tMove}ms] Fitts-Law smooth virtual cursor move OK`);

  // 2. Real Desktop App Automation: Launch Notepad -> app_screenshot(both) -> app_type (CJK + ASCII) -> app_scroll(bg) -> clipboard roundtrip
  notepadProc = spawn('notepad.exe', [], { detached: false });
  let npWin = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const list = await engine.call('app_list_windows', { query: 'Notepad' });
    npWin = list.windows.find((w) => /notepad/i.test(w.processName) || /记事本|Notepad/i.test(w.title));
    if (!npWin) {
      const listCn = await engine.call('app_list_windows', { query: '记事本' });
      npWin = listCn.windows[0];
    }
    if (npWin) break;
  }
  assert.ok(npWin, 'Notepad window should appear');
  console.log(`  Launched Notepad hwnd=${npWin.hwnd} "${npWin.title}"`);

  const tApp = Date.now();
  const appBoth = await engine.call('app_screenshot', { hwnd: npWin.hwnd, include: 'both' });
  assert.ok(appBoth.imageBase64.length > 500);
  console.log(`[${Date.now() - tApp}ms] app_screenshot(include='both') OK (${appBoth.elementCount} UIA elements)`);

  const tType = Date.now();
  const typed = await engine.call('app_type', {
    hwnd: npWin.hwnd,
    text: 'Antigravity Computer Use 实测成功 🚀',
    replace: true,
    include: 'tree',
  });
  assert.ok(typed.typed > 0);
  console.log(`[${Date.now() - tType}ms] app_type (auto-located input, CJK+Emoji) OK method=${typed.method || 'SendInput'}`);

  const bgScroll = await engine.call('app_scroll', { hwnd: npWin.hwnd, direction: 'down', amount: 2, background: true });
  assert.equal(bgScroll.scrolled, true);
  assert.equal(bgScroll.background, true);
  console.log('  app_scroll (background PostMessage) OK');

  await engine.call('write_clipboard', { text: 'antigravity-cu-clip-ok' });
  const clip = await engine.call('read_clipboard');
  assert.equal(clip.text, 'antigravity-cu-clip-ok');
  console.log('  clipboard read/write round-trip OK');

  // Re-enable collision watch and test REAL click on Desktop Top Stop button -> must set emergencyStopped=true and hide overlay!
  const disp = (await engine.call('list_displays')).displays[0];
  const stopX = Math.round((disp.width / 2 + 110) / shot.scaleX);
  const stopY = Math.round(26 / shot.scaleY);
  await engine.call('overlay_control', { action: 'show', label: 'Click Stop Test', collisionWatch: false });
  await new Promise((r) => setTimeout(r, 150));
  await engine.call('left_click', { coordinate: [stopX, stopY] });
  await new Promise((r) => setTimeout(r, 150));
  const afterStopClick = await engine.call('session_guard_state');
  assert.equal(afterStopClick.emergencyStopped, true, 'Clicking desktop Stop pill MUST trigger emergencyStopped=true');
  const hiddenStatus = await engine.call('overlay_control', { action: 'status', collisionWatch: true });
  assert.equal(hiddenStatus.glowVisible, false, 'Glow overlay MUST be hidden after Stop click');
  assert.equal(hiddenStatus.stopBarVisible, false, 'Stop bar pill MUST be hidden after Stop click');
  await engine.call('session_guard_state', { resetEsc: true });
  console.log('  REAL click on Desktop Stop pill verified (emergencyStopped=true, glowVisible=false, stopBarVisible=false)');
  console.log('LIVE DESKTOP AUTOMATION TEST PASSED!');
} finally {
  if (notepadProc && !notepadProc.killed) {
    try { notepadProc.kill(); } catch {}
  }
  await engine.stop();
}
