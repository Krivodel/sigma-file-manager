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
    const tooltip = await cdp.evaluate('window.__scrollProbe.runTooltipTest()');
    console.log('Real Edge tooltip behavior:', tooltip);
    assert.equal(tooltip.wrapperPointerEvents, 'none');
    assert.equal(tooltip.hitUnderlyingButton, true, 'Tooltip intercepted the underlying button');
    assert.equal(tooltip.closedOnLeave, true, 'Tooltip stayed open after leaving the trigger');

    for (const [tag, preselected, scrolled] of [['input', false, false], ['input', true, false], ['textarea', true, false], ['input', true, true], ['textarea', true, true]]) {
      const y = tag === 'input' || scrolled ? 130 : 112;
      const value = scrolled ? `Cascadeur Projects sample text${tag === 'textarea' ? '\n' : ' '}`.repeat(30) : 'Cascadeur Projects sample text';
      await cdp.evaluate(`(() => {
        document.querySelector('#text-reselection-probe')?.remove();
        const field = document.createElement(${JSON.stringify(tag)});
        field.id = 'text-reselection-probe';
        field.value = ${JSON.stringify(value)};
        field.style.cssText = 'position:fixed;left:100px;top:100px;width:500px;height:60px;font:20px monospace;padding:0;border:0;z-index:10000';
        field.dataset.dragStarts = '0';
        field.addEventListener('dragstart', () => field.dataset.dragStarts = String(Number(field.dataset.dragStarts) + 1));
        document.body.appendChild(field);
        field.focus();
        ${preselected ? 'field.select();' : 'field.setSelectionRange(0, 0);'}
        ${scrolled ? tag === 'input' ? 'field.scrollLeft = 120;' : 'field.scrollTop = 60;' : ''}
      })()`);
      await cdp.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 160, y });
      await cdp.command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x: 160, y });
      for (let x = 170; x <= 250; x += 10) {
        await cdp.command('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x, y });
        await delay(20);
      }
      await cdp.command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: 250, y });
      await delay(50);
      const selection = await cdp.evaluate(`(() => {
        const field = document.querySelector('#text-reselection-probe');
        return { start: field.selectionStart, end: field.selectionEnd, value: field.value, dragStarts: Number(field.dataset.dragStarts), scrollLeft: field.scrollLeft, scrollTop: field.scrollTop };
      })()`);
      console.log('Real Edge text reselection:', tag, { preselected, scrolled, ...selection, value: selection.value.slice(0, 35) });
      assert.equal(selection.value, value);
      assert.equal(selection.dragStarts, 0, 'Selected text started dragging');
      assert.ok(selection.start > 0 && selection.end > selection.start && selection.end < selection.value.length,
        'Mouse gesture did not replace the old selection with a new substring');
      if (scrolled) assert.ok(selection.start > (tag === 'input' ? 10 : 30), 'Selection started in an invisible part of the scrolled field');
    }
    await cdp.evaluate('document.querySelector(\'#text-reselection-probe\')?.remove()');
    const tabs = await cdp.evaluate('window.__scrollProbe.runTabWidthTest()');
    console.log('Real Edge tab widths:', tabs);
    assert.ok(tabs.every(result => result.widths.every(width => Math.abs(width - 100) < 1)), 'Original 2.2 tab width changed');
    assert.equal(tabs[1].count, 6);
    assert.ok(tabs[1].scrollWidth <= tabs[1].viewportWidth + 2, 'Tabs could not use the spare toolbar area');
    assert.ok(tabs[2].scrollWidth > tabs[2].viewportWidth, 'Overflowing tabs cannot be scrolled');

    await cdp.evaluate(`(async () => {
      const { useMiddleMouseClick } = await import('/src/composables/use-middle-mouse-click.ts');
      const viewport = document.createElement('div');
      viewport.id = 'middle-click-probe';
      viewport.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:300px;overflow:auto;z-index:9999';
      viewport.innerHTML = '<div style="width:2000px;height:2000px"><span id="middle-click-folder">Folder</span></div>';
      document.body.append(viewport);
      window.middleClickOpens = 0;
      const start = useMiddleMouseClick();
      viewport.querySelector('span').addEventListener('mousedown', event => start(event, () => { window.middleClickOpens++; }));
    })()`);
    await cdp.command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'middle', buttons: 4, clickCount: 1, x: 30, y: 10 });
    assert.equal(await cdp.evaluate('window.middleClickOpens'), 0, 'Folder opened before middle-button release');
    await cdp.command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'middle', buttons: 0, clickCount: 1, x: 30, y: 10 });
    assert.equal(await cdp.evaluate('window.middleClickOpens'), 1);
    await cdp.command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 0, x: 130, y: 150 });
    await delay(200);
    assert.equal(await cdp.evaluate('document.querySelector("#middle-click-probe").scrollTop'), 0, 'Stationary folder click left native autoscroll latched');
    await cdp.command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'middle', buttons: 4, clickCount: 1, x: 30, y: 10 });
    await cdp.command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 4, x: 130, y: 150 });
    await delay(400);
    await cdp.command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'middle', buttons: 0, clickCount: 1, x: 130, y: 150 });
    const middleScroll = await cdp.evaluate('document.querySelector("#middle-click-probe").scrollTop');
    assert.ok(middleScroll > 0, 'Native middle-button autoscroll was blocked on a folder');
    assert.equal(await cdp.evaluate('window.middleClickOpens'), 1, 'Scrolling opened another folder tab');
    assert.equal(await cdp.evaluate('document.documentElement.style.cursor'), '', 'Middle scroll replaced the native cursor');
    await cdp.command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 0, x: 230, y: 250 });
    await delay(100);
    assert.equal(await cdp.evaluate('document.querySelector("#middle-click-probe").scrollTop'), middleScroll, 'Native autoscroll continued after releasing a drag');
    console.log('Native Edge middle-button scrolling and folder click passed');
    await cdp.evaluate('document.querySelector("#middle-click-probe").remove()');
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
