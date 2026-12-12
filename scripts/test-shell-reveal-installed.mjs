// Opt-in end-to-end check of installed Windows integration and the actual
// production WebView. No registry writes, mouse input, or system process hooks.
// Start with Sigma fully exited. Enable a temporary loopback-only debug port in
// the parent environment so the shell-launched test instance inherits it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = Number(process.env.SFM_SHELL_TEST_CDP_PORT ?? 9336);
const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'tests/fixtures/shell-reveal');
const results = [];

async function waitUntil(read, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await read();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Condition did not become true in ${timeout} ms`);
}

async function reveal(target) {
  const child = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/probe-shell-reveal.ps1'), '-Path', target], {
    windowsHide: true,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (data) => {
    output += data;
  });
  child.stderr.on('data', (data) => {
    output += data;
  });
  const code = await new Promise((resolve, reject) => {
    child.on('exit', resolve);
    child.on('error', reject);
  });
  assert.equal(code, 0, output);
  const result = JSON.parse(output.slice(output.indexOf('{')));
  assert.equal(result.Result, '0x00000000', output);
  assert.ok(result.Milliseconds < 2000, `Caller blocked for ${result.Milliseconds} ms`);
  return result.Milliseconds;
}

async function connect() {
  const page = await waitUntil(async () => {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return pages.find(page => page.type === 'page' && page.url.includes('tauri.localhost'));
    }
    catch { return null; }
  });
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const requests = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const request = requests.get(message.id);
    if (!request) return;
    requests.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  async function evaluate(expression) {
    const result = await new Promise((resolve, reject) => {
      const nextId = ++id;
      requests.set(nextId, { resolve, reject });
      socket.send(JSON.stringify({ id: nextId, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  return { evaluate, close: () => socket.close() };
}

function selectionExpression(target) {
  return `(() => {
    const wanted = ${JSON.stringify(target.replaceAll('\\', '/').toLowerCase())};
    const row = [...document.querySelectorAll('[data-entry-path][data-selected]')]
      .find(el => el.dataset.entryPath.replaceAll('\\\\', '/').toLowerCase() === wanted);
    if (!row) return null;
    const bounds = row.getBoundingClientRect();
    return { path: row.dataset.entryPath, visible: bounds.height > 0 && bounds.bottom > 0 && bounds.top < innerHeight };
  })()`;
}

const first = path.join(fixtures, 'первый файл, unicode.txt');
let cdp;
try {
  const coldMs = await reveal(first);
  cdp = await connect();
  const coldSelection = await waitUntil(() => cdp.evaluate(selectionExpression(first)));
  assert.ok(coldSelection.visible);
  results.push({ state: 'cold', callerMs: coldMs, selected: coldSelection.path });

  for (const [state, target] of [['open', path.join(fixtures, 'second file.txt')], ['tray', first], ['folder', path.join(fixtures, 'selected folder')]]) {
    if (state === 'tray') {
      await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:window|hide', { label: 'main' })`);
      assert.equal(await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' })`), false);
    }
    const callerMs = await reveal(target);
    const selection = await waitUntil(() => cdp.evaluate(selectionExpression(target)));
    assert.ok(selection.visible);
    assert.equal(await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' })`), true);
    results.push({ state, callerMs, selected: selection.path });
  }
  console.log(JSON.stringify(results, null, 2));
}
catch (error) {
  if (cdp) console.error('Selected rows:', await cdp.evaluate(`[...document.querySelectorAll('[data-entry-path][data-selected]')].map(el => el.dataset.entryPath)`));
  throw error;
}
finally {
  cdp?.close();
}
