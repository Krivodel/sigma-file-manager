// Exercise the real Chromium layout/paint path without starting Sigma or touching Windows shell integration.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const edgePath = process.env.SFM_TEST_EDGE_PATH
  ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const fixturePath = '/tests/browser/scroll-latency.html';

async function waitUntil(read, timeoutMs = 15_000) {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }

  throw new Error(`Timed out after ${timeoutMs} ms`);
}

async function connectCdp(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });

  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text ?? 'Browser evaluation failed');
    }
    return result.result.value;
  }

  return { socket, evaluate, command };
}

async function main() {
  assert.ok(existsSync(edgePath), `Edge not found: ${edgePath}`);
  const tempRoot = await realpath(os.tmpdir());
  const profile = await mkdtemp(path.join(tempRoot, 'sigma-scroll-browser-'));
  const vite = await createServer({
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
  });
  let edge;
  let cdp;

  try {
    await vite.listen();
    const port = vite.httpServer.address().port;
    const fixtureUrl = `http://127.0.0.1:${port}${fixturePath}`;
    const fixtureResponse = await fetch(fixtureUrl);
    assert.equal(fixtureResponse.status, 200, `Fixture request failed: ${fixtureResponse.status}`);
    edge = spawn(edgePath, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      fixtureUrl,
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let browserError = '';
    edge.stderr.on('data', (chunk) => {
      browserError = (browserError + chunk).slice(-4000);
    });

    const devToolsPortFile = path.join(profile, 'DevToolsActivePort');
    const devToolsPort = await waitUntil(async () => {
      if (edge.exitCode !== null) throw new Error(`Edge exited (${edge.exitCode}): ${browserError}`);
      if (!existsSync(devToolsPortFile)) return null;
      const contents = await readFile(devToolsPortFile, 'utf8');
      return Number(contents.split(/\r?\n/)[0]);
    });
    const page = await waitUntil(async () => {
      const response = await fetch(`http://127.0.0.1:${devToolsPort}/json/list`);
      const pages = await response.json();
      return pages.find(item => item.type === 'page' && item.url.includes(fixturePath));
    });
    cdp = await connectCdp(page.webSocketDebuggerUrl);
    await cdp.command('Page.navigate', { url: fixtureUrl });
    try {
      await waitUntil(() => cdp.evaluate('window.__scrollProbe?.ready === true'));
    }
    catch (error) {
      console.error('Fixture state:', await cdp.evaluate('({ href: location.href, body: document.body.innerText, html: document.documentElement.outerHTML.slice(0, 1200) })'));
      throw error;
    }
    const result = await Promise.race([
      cdp.evaluate('window.__scrollProbe.runBurst()'),
      delay(10_000, undefined, { ref: false }).then(() => { throw new Error('Browser scroll test timed out'); }),
    ]);

    console.log('Real Edge large-folder scroll:', result);
    assert.ok(result.scrollHeight >= 20_000 * 42, 'Large folder did not create its scroll extent');
    assert.ok(result.initialOffset > 0, 'First wheel event produced no immediate motion');
    assert.ok(result.dispatchDurationMs < 500, `Wheel burst blocked for ${result.dispatchDurationMs} ms`);
    assert.ok(result.firstFrameLatencyMs < 500, `First frame took ${result.firstFrameLatencyMs} ms`);
    assert.ok(result.totalDurationMs < 2000, `Scroll took ${result.totalDurationMs} ms`);
    assert.ok(Math.abs(result.finalOffset - 4800) < 1, `Wrong final offset: ${result.finalOffset}`);
    assert.ok(result.visibleCount < 50, `Virtual list rendered ${result.visibleCount} rows`);
    assert.ok(result.firstVisibleIndex >= 100 && result.firstVisibleIndex < 120,
      `Wrong visible range: ${result.firstVisibleIndex}`);
  }
  finally {
    cdp?.socket.close();
    edge?.kill();
    await vite.close();

    const resolvedProfile = await realpath(profile);
    const relative = path.relative(tempRoot, resolvedProfile);
    if (relative.startsWith('sigma-scroll-browser-') && !relative.includes('..') && !path.isAbsolute(relative)) {
      try {
        await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
      catch (error) {
        console.warn(`Could not remove temporary Edge profile ${resolvedProfile}:`, error);
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
