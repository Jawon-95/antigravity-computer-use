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
    <button id="addBtn" style="cursor:pointer" onclick="document.getElementById('dlg').style.display='block'"><span>添加任务</span></button>
    <div style="cursor:pointer"><div style="cursor:pointer"><span>全部分类</span></div></div>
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
  </body></html>`;

  await cdp('Page.enable');
  await cdp('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) });
  await new Promise((r) => setTimeout(r, 300));

  const script = fs.readFileSync(path.resolve('packages/browser-extension/content/accessibility-tree.js'), 'utf8');
  await cdp('Runtime.evaluate', { expression: script });
  const evalVal = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true })).result.value;

  const full = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "full" })');
  console.log(`--- FULL TREE (${full.lineCount} lines) ---\n${full.tree}`);
  assert.ok(!full.tree.includes('generic "添加任务"'), 'Duplicate inner span inside button MUST be pruned');
  assert.ok(full.tree.includes('generic "删除"'), 'Clickable leaf span inside table row MUST be preserved');
  assert.ok(full.tree.includes('测试任务1 | 每天03:00'), 'Table row should format cells with " | "');
  assert.equal((full.tree.match(/全部分类/g) || []).length, 1, 'Nested identical cursor:pointer wrappers MUST collapse to 1 line');

  const diff0 = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", mode: "diff" })');
  assert.equal(diff0.mode, 'diff');
  assert.equal(diff0.diff, '(no changes)');
  console.log(`--- UNCHANGED DIFF ---\n${diff0.diff}`);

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
  assert.ok(diff2.diff.includes('- dialog'));

  const findRes = await evalVal('window.__agyBridge.generateTree({ filter: "interactive", find: "删除" })');
  console.log(`--- FIND "删除" (${findRes.matchCount} match) ---\n${findRes.tree}`);
  assert.equal(findRes.mode, 'find');
  assert.ok(findRes.tree.includes('generic "删除"'));

  ws.close();
  console.log('\nALL REAL-EDGE COMPACT PRUNING, DIFF & MULTI-FIELD FILL TESTS PASSED!');
} finally {
  try { proc.kill(); } catch {}
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 400);
}
