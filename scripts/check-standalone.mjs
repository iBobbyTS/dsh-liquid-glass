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
  await checkInteractiveSurfaces(cdp, evaluate, chromium);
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
    style.dataset.dshNativeTargets = JSON.stringify(rules.filter(rule => rule.selector.endsWith('[data-message-bubble]')));
  `);
  await poll(() => evaluate("bubbles[0].hasAttribute('data-dsh-native-glass')"), 'Missing first visible bubble', chromium);
  assert.ok(await evaluate('Math.max(...measured) <= 10'), 'Measured distant chat history on mount');
  await evaluate('chat.scrollTop = 2000');
  await poll(() => evaluate("bubbles[100].hasAttribute('data-dsh-native-glass') && !bubbles[0].hasAttribute('data-dsh-native-glass')"),
    'Native glass did not follow a jump to the middle of the conversation', chromium);
  assert.ok(await evaluate('!measured.has(60) && !measured.has(160)'), 'Measured unrelated history during a scroll jump');
}

async function checkInteractiveSurfaces(cdp, evaluate, chromium) {
  const html = `<div class="test_frame" style="display:flex;gap:16px">
    <aside class="test_sidebarCol" data-slot="sidebar" style="width:160px">
      <nav class="test_panelList">
        <div id="nav" class="test_panelEntry"><button aria-current="page">Navigation</button></div>
        <button id="tool" class="test_panelRow" aria-expanded="true">Sidebar tool</button>
      </nav>
      <div id="current" data-row-key="session:current" aria-selected="true">Active session</div>
      <div id="idle" data-row-key="session:idle" aria-selected="false">Inactive session</div>
      <div id="workspace" data-row-key="workspace:idle">Workspace</div>
      <div class="test_settingsArea"><div class="test_triggerRow"><button id="update" class="test_indicator" aria-disabled="false">Update</button></div></div>
      <div data-slot="sidebar.footer.action"><button id="footer" aria-current="page">Footer</button></div>
    </aside><div class="test_centerCol" style="width:340px"><section>
      <main data-conversation-region="chat" data-content-phase="active">
        <div id="chat-history">
          <div data-variant="think" data-expanded><div data-open><div id="thinking" data-disclosure-header>Thinking</div></div></div>
          <button id="compression" aria-expanded="true"><span data-compaction-disclosure>Compaction</span></button>
          <div class="test_titleGroup"><span id="preview" class="test_previewBadge">Preview</span></div>
          <div data-turn-tail><div data-clock="end">
            <button id="action">Turn action</button>
            <div class="test_endInfo"><button id="usage" aria-haspopup="dialog" aria-expanded="true">Usage</button></div>
          </div></div>
        </div>
        <div data-conversation-scroll style="overflow:auto;height:140px">
          <div data-composer-seat style="padding-top:60px">
            <div class="test_heroWorkspaceRow"><button id="hero" aria-haspopup="menu" aria-expanded="false">Hero workspace</button></div>
          </div>
        </div>
      </main>
    </section></div></div>`;
  await evaluate(`
    document.body.innerHTML = ${JSON.stringify(html)};
    style.dataset.dshNativeTargets = JSON.stringify(rules);
    const fixture = id => document.getElementById(id);
    const native = id => fixture(id).hasAttribute('data-dsh-native-glass');
    const web = id => getComputedStyle(fixture(id)).backgroundImage.includes('radial-gradient');
    const pointerHandoffs = [];
    document.addEventListener('pointerover', event => {
      const id = event.target.closest('#idle, #workspace, #action, #usage')?.id;
      if (!id) return;
      const webAtEntry = web(id);
      queueMicrotask(() => pointerHandoffs.push({id, webAtEntry, native: native(id), oldRow: id === 'workspace' && native('idle')}));
    });
  `);
  async function hover(id) {
    const {x, y} = id === null ? {x: 1, y: 1} : await evaluate(`(() => {
      const rect = fixture(${JSON.stringify(id)}).getBoundingClientRect();
      return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
    })()`);
    await cdp.call('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
  }
  await hover(null);
  await poll(() => evaluate("['nav', 'tool', 'current', 'update', 'footer', 'thinking', 'compression', 'preview', 'usage'].every(native)"),
    'Selected, expanded or persistent glass did not reach the bridge', chromium);
  assert.equal(await evaluate("['idle', 'workspace', 'action', 'hero'].some(id => native(id) || web(id))"), false,
    'Idle controls must have neither native nor Web glass');
  for (const id of ['idle', 'workspace', 'action']) {
    await hover(id);
    await poll(() => evaluate(`native(${JSON.stringify(id)})`), `Missing native hover glass for ${id}`, chromium);
  }
  assert.ok(await evaluate("native('current') && !native('idle') && !native('workspace')"));
  await evaluate("fixture('usage').setAttribute('aria-expanded', 'false'); fixture('compression').setAttribute('aria-expanded', 'false')");
  await poll(() => evaluate("!native('usage') && !native('compression')"), 'Closing disclosures must clear their idle native glass', chromium);
  await hover('usage');
  await poll(() => evaluate("native('usage')"), 'Missing native hover for the closed usage button', chromium);
  const handoffs = await evaluate('pointerHandoffs');
  assert.deepEqual([...new Set(handoffs.map(({id}) => id))], ['idle', 'workspace', 'action', 'usage']);
  assert.deepEqual(handoffs.filter(({webAtEntry, native, oldRow}) => webAtEntry || !native || oldRow), [],
    'Native hover must take ownership during the input turn without Web glass or a departed row');
  await hover('compression');
  await poll(() => evaluate("native('compression') && !native('action')"), 'Collapsed compaction must still respond to hover', chromium);
  await hover(null);
  await evaluate("fixture('chat-history').remove(); fixture('hero').closest('main').dataset.contentPhase = 'hero'");
  await hover('hero');
  await poll(() => evaluate("native('hero')"), 'Missing native glass inside the hero composer seat', chromium);
  await evaluate(`
    let heroGlassRemoved = false;
    new MutationObserver(records => { heroGlassRemoved ||= records.some(record => record.oldValue !== null); })
      .observe(fixture('hero'), {attributes: true, attributeOldValue: true, attributeFilter: ['data-dsh-native-glass']});
    fixture('hero').setAttribute('aria-expanded', 'true');
  `);
  await hover(null);
  await cdp.call('Runtime.evaluate', {expression: 'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))', awaitPromise: true});
  await poll(() => evaluate("native('hero')"), 'An open hero menu must retain glass without hover', chromium);
  assert.equal(await evaluate('heroGlassRemoved'), false, 'Changing from hovered to expanded must keep native glass');
  await evaluate('focus(false)');
  await poll(() => evaluate("!native('hero') && web('hero') && !native('current') && web('current')"),
    'Blur must restore Web glass in both panes', chromium);
  await hover('workspace');
  await poll(() => evaluate("web('workspace') && !native('workspace')"), 'Blur must restore hover-only Web glass', chromium);
  console.log('Verified native Clear target states, hover and Web handoff in both panes.');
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
