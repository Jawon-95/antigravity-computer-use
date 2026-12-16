import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const edgeExe = [
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
].find((p) => fs.existsSync(p));

if (!edgeExe) {
  console.log('No Edge/Chrome binary found, skipping real-browser diff test.');
  process.exit(0);
}

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-diff-test-'));
const port = 19222 + Math.floor(Math.random() * 500);
const proc = spawn(edgeExe, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  `--user-data-dir=${prof}`,
  `--remote-debugging-port=${port}`,
  'about:blank',
], { stdio: 'ignore' });

try {
  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 150));
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
  }
  assert.ok(wsUrl, 'Headless Edge CDP did not become ready');

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 1;
  const cdp = (method, params = {}) => new Promise((res, rej) => {
    const myId = id++;
    const onMsg = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id === myId) {
        ws.removeEventListener('message', onMsg);
        if (m.error) rej(new Error(m.error.message));
        else res(m.result);
      }
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });

  const html = `<!doctype html><html><body>
    <!-- Regression test for GitHub's display:contents wrapper around <main> -->
    <div style="display:contents">
      <main>
        <button id="addBtn" style="cursor:pointer" onclick="document.getElementById('dlg').style.display='block'"><span>添加任务</span></button>
        <div style="cursor:pointer"><div style="cursor:pointer"><span>全部分类</span></div></div>
        <select id="freq"><option value="day" selected>每天</option><option value="week">每周</option></select>
        <div id="sw" role="switch" aria-label="进程锁" aria-checked="false" onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked')==='true'?'false':'true')">锁</div>
        <input id="pwd" type="password" aria-label="密码" value="SuperSecret123" />
        <input id="otp" autocomplete="one-time-code" aria-label="验证码" value="998877" />
        <table><tbody>
          <tr>
            <td>测试任务1</td>
            <td>每天03:00</td>
            <td><span style="cursor:pointer">执行</span> <span style="cursor:pointer">编辑</span> <span style="cursor:pointer">删除</span></td>
          </tr>
        </tbody></table>
        <div id="dlg" role="dialog" style="display:none">
          <input id="tname" placeholder="任务名称" />
          <input id="thour" type="number" value="1" />
          <textarea id="tcmd" placeholder="脚本内容"></textarea>
          <button id="okBtn" onclick="document.getElementById('dlg').style.display='none'; const d=document.createElement('div'); d.setAttribute('role','alert'); d.textContent='添加成功'; document.body.appendChild(d);"><span>确定</span></button>
        </div>
        <div style="margin-top:2600px"><button id="farBtn">底部远端按钮</button></div>
      </main>
    </div>
  </body></html>`;

  await cdp('Page.enable');
  await cdp('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) });
  await new Promise((r) => setTimeout(r, 300));

  const axScript = fs.readFileSync(path.resolve('packages/browser-extension/content/accessibility-tree.js'), 'utf8');
  const visScript = fs.readFileSync(path.resolve('packages/browser-extension/content/visual-indicator.js'), 'utf8');
  await cdp('Runtime.evaluate', { expression: axScript });
  await cdp('Runtime.evaluate', { expression: visScript });
  const evalVal = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value;

  // 1. Test display:contents traversal + compact pruning + sensitive redaction + select options + viewport pruning
  const full = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "full" })');
  console.log(`--- FULL VIEWPORT TREE (${full.lineCount} lines, offscreenSkipped=${full.offscreenSkipped}) ---\n${full.tree}`);
  assert.ok(full.tree.includes('button "添加任务"'), 'Content inside display:contents MUST be traversed');
  assert.ok(!full.tree.includes('generic "添加任务"'), 'Duplicate inner span inside button MUST be pruned');
  assert.ok(full.tree.includes('generic "删除"'), 'Clickable leaf span inside table row MUST be preserved');
  assert.ok(full.tree.includes('测试任务1 | 每天03:00'), 'Table row should format cells with " | "');
  assert.equal((full.tree.match(/全部分类/g) || []).length, 1, 'Nested identical cursor:pointer wrappers MUST collapse to 1 line');
  assert.ok(full.tree.includes('option "每天" (selected)') && full.tree.includes('option "每周"'), '<select> options must emit inline');
  assert.ok(!full.tree.includes('SuperSecret123') && !full.tree.includes('998877'), 'Password and OTP fields MUST be redacted');
  assert.ok(full.tree.includes('[value redacted]'), 'Redacted marker must appear for non-empty sensitive fields');
  assert.ok(!full.tree.includes('底部远端按钮') && full.offscreenSkipped >= 1, 'Off-screen button must be pruned by viewportOnly default');

  // 2. Test viewportOnly: false and find across off-screen elements
  const findFar = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", find: "底部远端按钮" })');
  assert.equal(findFar.mode, 'find');
  assert.ok(findFar.tree.includes('底部远端按钮'), 'find must still discover off-screen elements');

  // 3. Test ARIA switch toggle via setFormInput
  const swRef = full.tree.match(/switch "进程锁" \[(ref_\d+)\]/)[1];
  const swRes = await evalVal(`window.__agyBridge.setFormInput("${swRef}", "true")`);
  assert.equal(swRes.ok, true);
  assert.equal(swRes.checked, true);

  // 4. Test incremental diff on unchanged & modal open & submit
  const diffBefore = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "diff" })');
  assert.equal(diffBefore.mode, 'diff');
  assert.ok(diffBefore.changedCount >= 1, 'ARIA switch state change must show in diff');

  const diff0 = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "diff" })');
  assert.equal(diff0.diff, '(no changes)');

  await evalVal('document.getElementById("addBtn").click()');
  const diff1 = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "diff" })');
  console.log(`--- MODAL OPEN DIFF (+${diff1.addedCount} -${diff1.removedCount} ~${diff1.changedCount}) ---\n${diff1.diff}`);
  assert.ok(diff1.diff.includes('dialog') && diff1.diff.includes('任务名称') && diff1.diff.includes('确定'));
  assert.ok(!diff1.diff.includes('添加任务'), 'Unchanged button must NOT appear in diff');

  const rName = diff1.diff.match(/"任务名称" \[(ref_\d+)\]/)[1];
  const rHour = diff1.diff.match(/spinbutton \[(ref_\d+)\]/)[1];
  const rCmd = diff1.diff.match(/"脚本内容" \[(ref_\d+)\]/)[1];
  const fillRes = await evalVal(`window.__agyBridge.setFormInputs(${JSON.stringify([
    { ref: rName, value: 'CPU检测' },
    { ref: rHour, value: '4' },
    { ref: rCmd, value: 'top -bn1' },
  ])})`);
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.count, 3);

  await evalVal('document.getElementById("okBtn").click()');
  const diff2 = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "diff" })');
  console.log(`--- SUBMIT DIFF (+${diff2.addedCount} -${diff2.removedCount} ~${diff2.changedCount}) ---\n${diff2.diff}`);
  assert.ok(diff2.diff.includes('+ alert "添加成功"'));
  assert.ok(/- +dialog/.test(diff2.diff));

  // 5. Verify pixel-matched Claude virtual cursor mounts cleanly in Shadow DOM
  const cursorCheck = await evalVal(`(() => {
    window.__agyVisualIndicator.moveCursor(200, 150, 'Click: 添加任务', 0, true);
    const host = document.getElementById('agy-visual-overlay-host');
    const pathD = host?.shadowRoot?.querySelector('.agy-cursor-arrow path')?.getAttribute('d');
    const fill = host?.shadowRoot?.querySelector('.agy-cursor-arrow path')?.getAttribute('fill');
    const lbl = host?.shadowRoot?.querySelector('.agy-cursor-label')?.getAttribute('data-words');
    return { mounted: !!host, pathD, fill, lbl };
  })()`);
  assert.equal(cursorCheck.mounted, true);
  assert.equal(cursorCheck.pathD, 'M2.2 1.6 L15.4 7.9 L9.5 9.8 L7.2 15.8 Z');
  assert.equal(cursorCheck.fill, 'rgb(198, 97, 63)');
  assert.equal(cursorCheck.lbl, 'Click: 添加任务');
  console.log('--- PIXEL-MATCHED CLAUDE CURSOR VERIFIED ---', JSON.stringify(cursorCheck));

  ws.close();
  console.log('\nALL REAL-EDGE DIFF, DISPLAY:CONTENTS, REDACTION, ARIA SWITCH & CURSOR TESTS PASSED!');
} finally {
  try { proc.kill(); } catch {}
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 400);
}
