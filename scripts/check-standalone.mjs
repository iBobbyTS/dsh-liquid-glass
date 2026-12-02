import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {closeSync, mkdirSync, openSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import upstream from '../desktop/upstream.json' with {type: 'json'};

const dshVersion = upstream.version;
const hostScript = fileURLToPath(new URL('./check-dsh-host.mjs', import.meta.url));

async function poll(check, timeoutMessage, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.launchError) throw child.launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw Error(timeoutMessage + ' (process exited)');
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw Error(timeoutMessage);
}

function start(executable, args, env, cwd, log, ipc = false) {
  const fd = openSync(log, 'w');
  try {
    const child = spawn(executable, args, {env, cwd, detached: true, stdio: ['ignore', fd, fd, ...(ipc ? ['ipc'] : [])]});
    child.on('error', error => { child.launchError = error; });
    return child;
  } finally {
    closeSync(fd);
  }
}

async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  const signalGroup = signal => {
    try { process.kill(-child.pid, signal); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  if (child.connected) child.disconnect();
  else signalGroup('SIGTERM');
  await Promise.race([exited, delay(1500, undefined, {ref: false})]);
  if (child.exitCode !== null || child.signalCode !== null) return;
  signalGroup('SIGKILL');
  await exited;
}

async function devTools(url) {
  const socket = new WebSocket(url);
  const opened = new Promise((accept, reject) => {
    const timeout = setTimeout(() => reject(Error('Timed out connecting to Chrome DevTools')), 3000);
    socket.addEventListener('open', () => { clearTimeout(timeout); accept(); }, {once: true});
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(Error('Could not connect to Chrome DevTools')); }, {once: true});
  });
  try {
    await opened;
  } catch (error) {
    socket.close();
    throw error;
  }
  let nextId = 0;
  return {
    close: () => socket.close(),
    call(method, params) {
      const id = ++nextId;
      return new Promise((accept, reject) => {
        const timeout = setTimeout(() => {
          socket.removeEventListener('message', onMessage);
          reject(Error(`Chrome DevTools timed out: ${method}`));
        }, 3000);
        function onMessage(event) {
          const {id: responseId, result, error} = JSON.parse(event.data);
          if (responseId !== id) return;
          socket.removeEventListener('message', onMessage);
          clearTimeout(timeout);
          if (error) reject(Error(`${method}: ${error.message}`));
          else accept(result);
        }
        socket.addEventListener('message', onMessage);
        socket.send(JSON.stringify({id, method, params}));
      });
    },
  };
}

// Exercise the shipped renderer and its IPC contract in an isolated browser document.
async function checkSidebarWallpaper(cdp, chromium, renderer, {css, targets}) {
  const html = `<style data-dsh-liquid-glass></style>
    <div class="test_frame"><aside class="test_sidebarCol" style="height:80px">
      <button class="test_newSession" aria-label="New session"><span class="test_newSessionLabel">New session</span></button></aside></div>`;
  await cdp.call('Page.navigate', {url: 'data:text/html,' + encodeURIComponent(html)});
  async function evaluate(expression) {
    const {result, exceptionDetails} = await cdp.call('Runtime.evaluate', {expression, returnByValue: true});
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }
  await poll(() => evaluate('!!document.querySelector(".test_sidebarCol")'), 'Missing sidebar fixture', chromium);
  await evaluate(`
    const sidebar = document.querySelector('aside'), button = sidebar.querySelector('button');
    const style = document.querySelector('style'), calls = [];
    const rules = ${JSON.stringify(targets)};
    style.dataset.dshNativeTargets = JSON.stringify(rules);
    style.textContent = ${JSON.stringify(css)};
    sidebar.style.setProperty('--dsh-glass-sidebar-picture', 'url("' + document.createElement('canvas').toDataURL() + '")');
    const marked = () => sidebar.hasAttribute('data-dsh-native-wallpaper');
    const glass = () => button.hasAttribute('data-dsh-native-glass');
    const webGlass = () => getComputedStyle(button).backgroundImage.includes('radial-gradient');
    const updates = new MutationObserver(records => calls.push(...records.map(() => 'marker')));
    let paintTurn = 0;
    const handoffs = [];
    const tick = () => { paintTurn++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    new MutationObserver(() => handoffs.push([glass() ? 'native' : 'web', paintTurn]))
      .observe(button, {attributes: true, attributeFilter: ['data-dsh-native-glass']});
    let focus;
    window.dshGlassPilot = {
      available: async () => true, focused: async () => true, onFocusChanged: fn => { focus = fn; },
      show: async (frames, panes) => { calls.push(panes.length ? 'upload' : 'clear'); return frames.map(f => f.id); },
      updateGeometry: (frames, panes) => {
        calls.push(panes.length ? 'geometry' : 'clear');
        handoffs.push([frames.length ? 'install' : 'remove', paintTurn]);
        return {ok:true, ids:frames.map(f => f.id)};
      }
    };
  `);
  assert.ok(await evaluate('webGlass()'), 'The package must style New Session before the bridge claims it');
  await evaluate(renderer);
  await poll(() => evaluate('marked() && glass()'), 'Failed to install sidebar wallpaper', chromium);
  assert.equal(await evaluate('webGlass()'), false, 'Web glass must yield to native glass');
  await evaluate(`
    calls.length = 0;
    handoffs.length = 0;
    updates.observe(sidebar, {attributes:true, attributeFilter:['data-dsh-native-wallpaper']});
    focus(false);
  `);
  await poll(() => evaluate("!glass() && calls.includes('geometry')"), 'Glass did not release on blur', chromium);
  assert.ok(await evaluate('webGlass()'), 'The packaged Web style must resume on blur');
  assert.ok(await evaluate(`
    handoffs.find(([event]) => event === 'remove')[1] - handoffs.find(([event]) => event === 'web')[1] >= 2
  `), 'Web glass must get a paint opportunity before the native view is removed');
  await evaluate('handoffs.length = 0; focus(true)');
  await poll(() => evaluate('glass()'), 'Glass did not return on focus', chromium);
  assert.ok(await evaluate(`
    handoffs.find(([event]) => event === 'native')[1] - handoffs.find(([event]) => event === 'install')[1] >= 2
  `), 'Native glass must get a presentation opportunity before Web glass is dropped');
  assert.deepEqual(await evaluate("calls.filter(call => call !== 'geometry')"), [],
    'Focus changes must preserve the installed wallpaper and its DOM marker');
  await evaluate("style.dataset.dshNativeTargets = '[]'");
  await poll(() => evaluate("!marked() && !glass() && calls.includes('clear')"), 'Disable did not release backdrop', chromium);
  await checkChatWindow(evaluate, chromium);
}

async function checkChatWindow(evaluate, chromium) {
  await evaluate(`
    const center = document.createElement('div');
    center.className = 'test_centerCol';
    center.innerHTML = '<section><div data-conversation-region="chat" data-content-phase="active"></div></section>';
    document.body.append(center);
    const chat = center.querySelector('[data-conversation-region]');
    chat.style.cssText = 'height:100px;overflow:auto';
    const measured = new Set();
    const bubbles = Array.from({length:200}, (_, i) => {
      const bubble = document.createElement('div');
      bubble.dataset.messageBubble = '';
      bubble.style.height = '20px';
      bubble.getBoundingClientRect = () => {
        measured.add(i);
        return Element.prototype.getBoundingClientRect.call(bubble);
      };
      chat.append(bubble);
      return bubble;
    });
    style.dataset.dshNativeTargets = JSON.stringify(rules.filter(rule => rule.pane === 'chat'));
  `);
  await poll(() => evaluate("bubbles[0].hasAttribute('data-dsh-native-glass')"), 'Missing first visible bubble', chromium);
  assert.ok(await evaluate('Math.max(...measured) <= 10'), 'Measured distant chat history on mount');
  await evaluate('chat.scrollTop = 2000');
  await poll(() => evaluate("bubbles[100].hasAttribute('data-dsh-native-glass') && !bubbles[0].hasAttribute('data-dsh-native-glass')"),
    'Native glass did not follow a jump to the middle of the conversation', chromium);
  assert.ok(await evaluate('!measured.has(60) && !measured.has(160)'), 'Measured unrelated history during a scroll jump');
}

export async function checkStandalone(scratch, archive, manifest) {
  assert.equal(process.platform, 'darwin', 'Standalone installation check requires macOS with the official DSH Desktop and Chrome');
  const app = resolve(process.env.DSH_GLASS_STOCK_APP || '/Applications/DeepSeek Harness.app');
  const chrome = resolve(process.env.DSH_GLASS_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  const plist = (field) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${field}`, join(app, 'Contents', 'Info.plist')], {encoding: 'utf8'}).trim();
  assert.equal(plist('CFBundleIdentifier'), 'com.deepseek.dsh', 'DSH_GLASS_STOCK_APP must be the official app');
  assert.equal(plist('CFBundleShortVersionString'), dshVersion, 'Unexpected official DSH version');
  const resources = join(app, 'Contents', 'Resources');
  const executable = join(app, 'Contents', 'MacOS', 'DeepSeek Harness');
  const cli = join(resources, 'runtime', 'cli', 'bin', 'dsh');
  const home = join(scratch, 'home');
  const state = join(home, 'dsh');
  const profile = join(state, 'profiles', 'desktop');
  const browser = join(scratch, 'chrome');
  mkdirSync(home);
  mkdirSync(browser);
  const env = {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: home,
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'),
    XDG_DATA_HOME: join(home, 'data'),
    TMPDIR: scratch,
    DSH_HOME: state,
    DSH_CLIENT_VERSION: dshVersion,
    DSH_TELEMETRY_DISABLED: '1',
    DSH_PRIMARY_RUNTIME: join(resources, 'runtime', 'primary-runtime'),
    ELECTRON_RUN_AS_NODE: '1',
  };
  const options = {cwd: scratch, env, stdio: 'inherit', timeout: 45_000};
  const hostArgs = mode => ['--expose-internals', hostScript, mode, resources, profile, manifest.name];
  execFileSync(executable, hostArgs('init'), options);
  execFileSync(cli, ['plugin', '--profile', 'desktop', 'add', archive, '--offline'], options);
  const installed = JSON.parse(readFileSync(join(profile, 'node_modules', manifest.name, 'package.json'), 'utf8'));
  const profileManifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  assert.equal(installed.version, manifest.version, 'Profile installed a different plugin version');
  assert.ok(profileManifest.dsh.profile.bundles.includes(manifest.name), 'Plugin missing from the isolated Profile selection');
  console.log(`Official Desktop CLI installed ${manifest.name}@${manifest.version} in an isolated Profile.`);

  let host, chromium, cdp;
  const hostLog = join(scratch, 'dsh-host.log');
  const chromeLog = join(scratch, 'chrome.log');
  try {
    host = start(executable, hostArgs('serve'), env, scratch, hostLog, true);
    let url;
    host.on('message', message => { url = message.url; });
    await poll(() => url, 'DSH Host did not report an active plugin', host);
    console.log('The live DSH Host inventory reports the standalone plugin active.');

    chromium = start(chrome, [
      '--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--use-mock-keychain',
      `--user-data-dir=${browser}`, '--remote-debugging-port=0', 'about:blank',
    ], env, scratch, chromeLog);
    const portFile = join(browser, 'DevToolsActivePort');
    const target = await poll(async () => {
      let port;
      try { [port] = readFileSync(portFile, 'utf8').split('\n'); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(2000),
      }).catch(() => undefined);
      if (!response?.ok) return;
      const pages = await response.json();
      return pages.find(page => page.type === 'page' && page.url === 'about:blank');
    }, 'Dedicated Chrome tab did not start', chromium);
    cdp = await devTools(target.webSocketDebuggerUrl);
    const navigation = await cdp.call('Page.navigate', {url});
    assert.equal(navigation.errorText, undefined);
    await poll(async () => {
      const {result} = await cdp.call('Runtime.evaluate', {
        expression: 'Boolean(document.querySelector("style[data-dsh-liquid-glass]")) && !window.dshGlassPilot',
        returnByValue: true,
      });
      return result?.value === true;
    }, 'Standalone Client did not mount on the real DSH web page', chromium);
    console.log('The real DSH Client rendered the standalone Liquid Glass surface without the native bridge.');
    const renderer = readFileSync(join(profile, 'node_modules', manifest.name, 'desktop/renderer.js'), 'utf8');
    const {result} = await cdp.call('Runtime.evaluate', {returnByValue: true, expression: `(() => {
      const style = document.querySelector('style[data-dsh-liquid-glass]');
      return {css: style.textContent, targets: JSON.parse(style.dataset.dshNativeTargets)};
    })()`});
    await checkSidebarWallpaper(cdp, chromium, renderer, result.value);
  } catch (error) {
    for (const log of [hostLog, chromeLog]) {
      try { console.error(readFileSync(log, 'utf8').slice(-2500).replace(/token=[^&\s]+/g, 'token=[redacted]')); }
      catch (readError) { if (readError.code !== 'ENOENT') throw readError; }
    }
    throw error;
  } finally {
    cdp?.close();
    await Promise.all([stop(chromium), stop(host)]);
  }
}
