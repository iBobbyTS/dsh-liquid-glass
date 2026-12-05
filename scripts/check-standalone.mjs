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
      <button class="test_newSession" aria-label="New session"><span class="test_newSessionLabel">New session</span></button></aside>
      <div class="warm_centerCol" style="--dsw-alias-bg-base:#232034;width:360px;transition:width 200ms linear"><section>
        <div id="warm-chat" data-conversation-region="chat" data-content-phase="active" style="height:80px"></div>
      </section></div></div>`;
  await cdp.call('Page.navigate', {url: 'data:text/html,' + encodeURIComponent(html)});
  async function evaluate(expression) {
    const {result, exceptionDetails} = await cdp.call('Runtime.evaluate', {expression, returnByValue: true});
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }
  await poll(() => evaluate('!!document.querySelector(".test_sidebarCol")'), 'Missing sidebar fixture', chromium);
  await evaluate(`
    const sidebar = document.querySelector('aside'), button = sidebar.querySelector('button');
    document.body.setAttribute('data-ds-dark-theme', '');
    const startupCover = document.createElement('div');
    startupCover.style.cssText = 'position:fixed;z-index:5;inset:0 0 auto;height:90px';
    document.body.append(startupCover);
    const style = document.querySelector('style'), calls = [];
    const rules = ${JSON.stringify(targets)};
    style.dataset.dshNativeTargets = JSON.stringify(rules);
    style.textContent = ${JSON.stringify(css)};
    const wallpaper = document.createElement('canvas');
    wallpaper.width = 120;
    wallpaper.height = 80;
    const ctx = wallpaper.getContext('2d');
    ctx.fillStyle = '#302550';
    ctx.fillRect(0, 0, 60, 80);
    ctx.fillStyle = '#b7a6e1';
    ctx.fillRect(60, 0, 60, 80);
    sidebar.style.setProperty('--dsh-glass-sidebar-picture', 'url("' + wallpaper.toDataURL() + '")');
    sidebar.style.setProperty('background', 'var(--dsh-glass-sidebar-picture) center / cover');
    const warmChat = document.querySelector('#warm-chat');
    const chatStyle = document.createElement('style');
    chatStyle.textContent = '#warm-chat::before{content:"";background:url("' + wallpaper.toDataURL() + '") center / cover}';
    document.head.append(chatStyle);
    const webWallpaper = () => ['data:image/png', 'blob:'].some(source => getComputedStyle(sidebar).backgroundImage.includes(source));
    const webSamplesWallpaper = () => webWallpaper() && getComputedStyle(button).backdropFilter !== 'none';
    const marked = () => sidebar.hasAttribute('data-dsh-native-wallpaper');
    const glass = () => button.hasAttribute('data-dsh-native-glass');
    const webGlass = () => getComputedStyle(button).backgroundImage.includes('radial-gradient');
    const transparent = element => {
      const css = getComputedStyle(element);
      return css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none';
    };
    let nativePanes = [];
    const sidebarUploads = [];
    const chatWidths = [];
    let paintTurn = 0;
    const handoffs = [];
    const tick = () => { paintTurn++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const transitions = new MutationObserver(() => handoffs.push([glass() ? 'native' : 'web', paintTurn, marked()]));
    transitions.observe(button, {attributes: true, attributeFilter: ['data-dsh-native-glass']});
    transitions.observe(sidebar, {attributes: true, attributeFilter: ['data-dsh-native-wallpaper']});
    let focus, selectPluginTab, nativePluginTabs, acceptPluginTabs = true;
    window.dshGlassPilot = {
      available: async () => true, focused: async () => true, onFocusChanged: fn => { focus = fn; },
      onPluginTabSelected: fn => { selectPluginTab = fn; },
      setPluginTabs: config => {
        nativePluginTabs = acceptPluginTabs ? config : null;
        return acceptPluginTabs && config !== null;
      },
      show: async (frames, panes) => {
        nativePanes = panes.map(pane => pane.id);
        for (const pane of panes) {
          if (pane.id === 'sidebar' && pane.png) sidebarUploads.push(Boolean(pane.handoffPng?.length));
        }
        calls.push(panes.length ? 'upload' : 'clear');
        handoffs.push([frames.length ? 'install' : 'remove', paintTurn]);
        return frames.map(f => f.id);
      },
      updateGeometry: (frames, panes) => {
        nativePanes = panes.map(pane => pane.id);
        const chatPane = panes.find(pane => pane.id === 'chat');
        if (chatPane) chatWidths.push(chatPane.w);
        calls.push(panes.length ? 'geometry' : 'clear');
        handoffs.push([frames.length ? 'install' : 'remove', paintTurn]);
        return {ok:true, ids:frames.map(f => f.id)};
      }
    };
  `);
  assert.ok(await evaluate('webGlass() && webSamplesWallpaper()'), 'Web glass must initially sample the sidebar wallpaper');
  await evaluate(renderer);
  await poll(() => evaluate(`calls.includes('upload') && calls.includes('geometry') &&
    paintTurn >= handoffs.find(([event]) => event === 'remove')[1] + 4`),
    'AppKit did not stage a backdrop behind the startup cover', chromium);
  assert.ok(await evaluate('!marked() && !glass() && webSamplesWallpaper()'),
    'A cold sidebar must keep its Web wallpaper and glass until AppKit can draw the primary button');
  await evaluate('startupCover.remove()');
  await poll(() => evaluate('marked() && glass()'), 'Failed to install sidebar wallpaper', chromium);
  assert.ok(await evaluate("handoffs.every(([event, , wallpaper]) => event !== 'web' || !wallpaper)"),
    'The sidebar must never suppress Web wallpaper while its primary control is still waiting for glass');
  assert.equal(await evaluate('webGlass() || webWallpaper()'), false, 'The Web button and wallpaper must yield to AppKit');
  assert.deepEqual(await evaluate('sidebarUploads'), [true], 'The dark themed sidebar must stage its transition bitmap with the wallpaper');
  await evaluate(`
    calls.length = 0;
    chatWidths.length = 0;
    warmChat.closest('.warm_centerCol').style.width = '140px';
  `);
  await poll(() => evaluate('chatWidths.at(-1) === 140'), 'Native chat backdrop did not follow the final width', chromium);
  assert.ok(await evaluate('chatWidths.some(width => width > 140 && width < 360)'),
    'Native chat backdrop must follow intermediate layout widths');
  assert.ok(await evaluate("!calls.includes('upload') && warmChat.dataset.dshNativeWallpaper === 'chat'"),
    'Changing the chat width must retain the native wallpaper without re-encoding it');
  await evaluate(`
    calls.length = 0;
    handoffs.length = 0;
    focus(false);
  `);
  await poll(() => evaluate('!glass()'), 'Glass did not release on blur', chromium);
  assert.ok(await evaluate('webGlass() && webSamplesWallpaper() && !marked()'),
    'On blur, both the Web glass and its wallpaper must be visible to Chromium');
  assert.ok(await evaluate(`getComputedStyle(sidebar).backgroundImage.includes('blob:') &&
    getComputedStyle(sidebar).backgroundColor === 'rgba(0, 0, 0, 0)'`),
    'The first Web paint must use the prepared wallpaper without an opaque fill over the AppKit backing');
  await evaluate("sidebar.style.backgroundImage = 'none'");
  assert.ok(await evaluate('webSamplesWallpaper()'), 'A delayed theme background must not interrupt Web glass sampling');
  await evaluate("sidebar.style.background = 'var(--dsh-glass-sidebar-picture) center / cover'");
  await poll(() => evaluate("calls.includes('geometry')"), 'AppKit did not remove its glass views after Web paint', chromium);
  assert.deepEqual(await evaluate('nativePanes'), ['center', 'chat', 'sidebar'],
    'The AppKit backdrop must stay attached beneath the visible Web sidebar and chat wallpapers');
  assert.equal(await evaluate('document.querySelector("#warm-chat").hasAttribute("data-dsh-native-wallpaper")'), false,
    'The retained AppKit backdrop must not suppress the Web chat wallpaper');
  assert.ok(await evaluate(`
    handoffs.find(([event]) => event === 'remove')[1] - handoffs.find(([event]) => event === 'web')[1] >= 2
  `), 'Web glass must get a paint opportunity before the native view is removed');
  await evaluate('handoffs.length = 0; focus(true)');
  await poll(() => evaluate('glass()'), 'Glass did not return on focus', chromium);
  assert.ok(await evaluate(`
    handoffs.find(([event]) => event === 'native')[1] - handoffs.find(([event]) => event === 'install')[1] >= 2
  `), 'Native glass must get a presentation opportunity before Web glass is dropped');
  assert.equal(await evaluate('webWallpaper()'), false, 'The sidebar must yield its wallpaper after AppKit has painted');
  assert.equal(await evaluate("calls.some(call => call === 'clear' || call === 'upload')"), false,
    'A focus cycle must reuse the installed background images');
  await evaluate(`focus(false); focus(true); focus(false); focus(true)`);
  await poll(() => evaluate('marked() && glass()'), 'Rapid focus changes left the sidebar in the wrong mode', chromium);
  assert.equal(await evaluate('webWallpaper()'), false, 'A canceled blur handoff must not expose Web wallpaper after focus settles');
  await evaluate("calls.length = 0; sidebar.style.removeProperty('--dsh-glass-sidebar-picture')");
  await poll(() => evaluate("calls.includes('upload')"), 'The stock sidebar did not replace the themed backdrop', chromium);
  assert.deepEqual(await evaluate('sidebarUploads'), [true, false],
    'Focus changes must reuse the same bitmap and the stock sidebar must discard it');
  await evaluate('focus(false)');
  await poll(() => evaluate('!marked() && !glass() && !nativePanes.includes("sidebar")'),
    'The blurred stock sidebar must reveal its original vibrancy', chromium);
  assert.deepEqual(await evaluate('nativePanes'), ['center', 'chat'], 'The opaque center should remain backed by AppKit');
  await evaluate("calls.length = 0; style.dataset.dshNativeTargets = '[]'");
  await poll(() => evaluate("!marked() && !glass() && calls.includes('clear')"), 'Disable did not release backdrop', chromium);
  await evaluate('document.querySelector(".warm_centerCol").remove(); document.body.removeAttribute("data-ds-dark-theme"); focus(true)');
  await checkChatWindow(evaluate, chromium);
  await checkInteractiveSurfaces(cdp, evaluate, chromium);
  await checkPluginTabs(cdp, evaluate, chromium);
  await checkStickyPluginList(cdp, evaluate, chromium);
}

async function checkStickyPluginList(cdp, evaluate, chromium) {
  await evaluate(`
    document.body.innerHTML = \`
      <style>
        #sticky-panel { display: flex; flex-direction: column; height: 220px; }
        #sticky-body { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: auto; --plugin-header-scroll-padding: 60px; }
        [data-plugin-bar][data-natural] { position: sticky; top: 0; z-index: 2; flex: none; height: 68px; pointer-events: none;
          --plugin-header-rest-height: 68px; --plugin-header-compact-height: 52px; }
        #sticky-bar::before { content: ''; position: absolute; inset: 0 0 auto; height: 52px; background: black; }
        #sticky-bar header { height: 52px; }
        #sticky-toolbar { position: absolute; right: 0; top: 0; pointer-events: auto; --dsw-alias-button-primary-fill: pink; }
        #sticky-list { flex: none; height: 440px; background: purple; }
      </style>
      <div class="test_centerCol"><main id="sticky-panel" data-plugin-panel><div id="sticky-body" data-plugin-body>
        <div id="sticky-bar" data-plugin-bar data-natural data-scrolled>
          <header data-window-drag><div id="sticky-toolbar" data-plugin-toolbar>
            <div role="group" class="test_addGroup"><button>Add plugin</button></div>
          </div></header>
        </div>
        <section id="sticky-list">Plugin list</section>
      </div></main></div>\`;
    const stickyBody = document.querySelector('#sticky-body');
    const stickyBar = document.querySelector('#sticky-bar');
    const stickyList = document.querySelector('#sticky-list');
    const toolbarTransparent = () => getComputedStyle(stickyBar, '::before').opacity === '0';
    const listOccluded = () => {
      const {left, top} = stickyBar.getBoundingClientRect();
      return document.elementFromPoint(left + 20, top + 40) !== stickyList &&
        document.elementFromPoint(left + 20, top + 60) === stickyList;
    };
    stickyBody.scrollTop = 30;
    focus(true);
  `);
  await poll(() => evaluate('toolbarTransparent() && listOccluded()'), 'Missing the native sticky toolbar or its list clip', chromium);
  assert.ok(await evaluate(`stickyBody.getBoundingClientRect().top === stickyBar.getBoundingClientRect().top + 52 &&
    getComputedStyle(stickyList).clipPath === 'none'`), 'The scrollport itself must clip the list under the pinned toolbar');
  const {x, y} = await evaluate(`(() => {
    const {left, top} = stickyBody.getBoundingClientRect();
    return {x: left + 100, y: top + 130};
  })()`);
  await evaluate(`
    const requestFrame = window.requestAnimationFrame;
    const heldFrames = [];
    window.requestAnimationFrame = callback => requestFrame.call(window, () => heldFrames.push(callback));
  `);
  try {
    for (const [deltaY, offset] of [[110, 140], [60, 200], [-125, 75]]) {
      await cdp.call('Input.dispatchMouseEvent', {type: 'mouseWheel', x, y, deltaX: 0, deltaY});
      await poll(() => evaluate(`stickyBody.scrollTop === ${offset} && heldFrames.length > 0`),
        'Wheel input did not reach the scroller while bridge updates were held', chromium);
      assert.ok(await evaluate('toolbarTransparent() && listOccluded()'),
        'List text must stay below the native sticky header before bridge geometry updates');
    }
  } finally {
    await evaluate(`window.requestAnimationFrame = requestFrame;
      for (const callback of heldFrames) requestAnimationFrame(callback);`);
  }
  await evaluate('focus(false)');
  await poll(() => evaluate('!toolbarTransparent() && listOccluded()'),
    'The stock sticky header and list must return on blur', chromium);
  await evaluate('stickyBar.remove()');
  await poll(() => evaluate('!stickyBody.hasAttribute("data-dsh-pinned-plugin-list")'),
    'Removing the toolbar must restore the full scrollport for detail pages', chromium);
}

async function checkChatWindow(evaluate, chromium) {
  await evaluate(`
    const center = document.createElement('div');
    center.className = 'test_centerCol';
    center.innerHTML = '<section><div data-conversation-region="chat" data-content-phase="active"></div></section>';
    document.body.append(center);
    const chat = center.querySelector('[data-conversation-region]');
    chat.style.cssText = 'height:100px;overflow:auto';
    const bubbleTheme = document.createElement('style');
    bubbleTheme.textContent = '[data-message-bubble] { background: rgba(100, 75, 135, .4); }';
    center.prepend(bubbleTheme);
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
  assert.ok(await evaluate('transparent(bubbles[0])'), 'A native chat bubble must not also paint a Web background');
  assert.ok(await evaluate('Math.max(...measured) <= 10'), 'Measured distant chat history on mount');
  await evaluate('chat.scrollTop = 2000');
  await poll(() => evaluate("bubbles[100].hasAttribute('data-dsh-native-glass') && !bubbles[0].hasAttribute('data-dsh-native-glass')"),
    'Native glass did not follow a jump to the middle of the conversation', chromium);
  assert.ok(await evaluate('transparent(bubbles[100])'), 'The bubble reached by scrolling must also have a clear Web background');
  assert.ok(await evaluate('!measured.has(60) && !measured.has(160)'), 'Measured unrelated history during a scroll jump');
  await evaluate('focus(false)');
  await poll(() => evaluate("!bubbles[100].hasAttribute('data-dsh-native-glass') && getComputedStyle(bubbles[100]).backgroundImage.includes('radial-gradient')"),
    'The visible bubble must recover its Web glass on blur', chromium);
  await evaluate('focus(true)');
}

async function checkInteractiveSurfaces(cdp, evaluate, chromium) {
  const html = `<style>
    [data-row-key][aria-selected="true"], [data-row-key]:hover { background: rgba(100, 75, 135, .4); }
    #workspace .triangle, #workspace:hover .folder { display: none; }
    #workspace:hover .triangle { display: inline; }
    #compression:is([aria-expanded="true"], :hover) { background: rgb(60, 46, 76); }
  </style><div class="test_frame" style="display:flex;gap:16px">
    <aside class="test_sidebarCol" data-slot="sidebar" style="width:160px">
      <nav class="test_panelList">
        <div id="nav" class="test_panelEntry"><button aria-current="page">Navigation</button></div>
        <button id="tool" class="test_panelRow" aria-expanded="true">Sidebar tool</button>
      </nav>
      <div id="current" data-row-key="session:current" aria-selected="true" style="border-inline:3px solid transparent">Active session</div>
      <div id="sidebar-scroll" style="height:48px;overflow:auto">
        <div id="workspace" data-row-key="workspace:idle" aria-expanded="false" style="height:24px"><span class="folder">Folder</span><span class="triangle">Triangle</span> Workspace</div>
        <div id="idle" data-row-key="session:idle" aria-selected="false" style="height:24px">Inactive session</div>
        <div style="height:24px"></div>
      </div>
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
    const clearCompaction = () => !native('compression') && transparent(fixture('compression'));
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
  const persistent = ['nav', 'tool', 'current', 'update', 'footer', 'thinking', 'preview', 'usage'];
  await poll(() => evaluate(`${JSON.stringify(persistent)}.every(native)`),
    'Selected, expanded or persistent glass did not reach the bridge', chromium);
  assert.ok(await evaluate(`${JSON.stringify(persistent)}.every(id => transparent(fixture(id)))`),
    'A native surface must not also paint a Web background');
  assert.equal(await evaluate("['idle', 'workspace', 'action', 'hero'].some(id => native(id) || web(id))"), false,
    'Idle controls must have neither native nor Web glass');
  assert.ok(await evaluate('clearCompaction()'), 'Expanded compaction must have a clear background and no glass');
  for (const id of ['idle', 'workspace', 'action']) {
    await hover(id);
    await poll(() => evaluate(`native(${JSON.stringify(id)})`), `Missing native hover glass for ${id}`, chromium);
    assert.ok(await evaluate(`transparent(fixture(${JSON.stringify(id)}))`), `A native hover surface must not also paint a Web background: ${id}`);
  }
  assert.ok(await evaluate("native('current') && !native('idle') && !native('workspace')"));
  await evaluate("fixture('usage').setAttribute('aria-expanded', 'false')");
  await poll(() => evaluate("!native('usage')"), 'Closing usage must clear its idle native glass', chromium);
  await hover('usage');
  await poll(() => evaluate("native('usage')"), 'Missing native hover for the closed usage button', chromium);
  const handoffs = await evaluate('pointerHandoffs');
  assert.deepEqual([...new Set(handoffs.map(({id}) => id))], ['idle', 'workspace', 'action', 'usage']);
  assert.deepEqual(handoffs.filter(({webAtEntry, native, oldRow}) => webAtEntry || !native || oldRow), [],
    'Native hover must take ownership during the input turn without Web glass or a departed row');
  await cdp.call('DOM.enable');
  await cdp.call('CSS.enable');
  const {root} = await cdp.call('DOM.getDocument');
  async function forceHover(selector, hovering) {
    const {nodeId} = await cdp.call('DOM.querySelector', {nodeId: root.nodeId, selector});
    await cdp.call('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: hovering ? ['hover'] : []});
  }
  await hover('workspace');
  await poll(() => evaluate("native('workspace') && !native('usage')"),
    'Moving from usage to the workspace must switch native hover glass', chromium);
  // Control CSS hover independently of the position reported to the renderer.
  await forceHover('#workspace', true);
  await hover(null);
  await evaluate(`
    const workspace = fixture('workspace');
    const scroller = fixture('sidebar-scroll');
    const bounds = workspace.getBoundingClientRect();
    const pointer = [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2];
    const triangle = () => getComputedStyle(workspace.querySelector('.triangle')).display !== 'none';
    workspace.dispatchEvent(new PointerEvent('pointerover', {bubbles:true, pointerType:'mouse', clientX:pointer[0], clientY:pointer[1]}));
    workspace.setAttribute('aria-expanded', 'true');
    scroller.scrollTop = 16;
  `);
  const nextPaint = () => cdp.call('Runtime.evaluate', {
    expression: 'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))', awaitPromise: true,
  });
  await nextPaint();
  assert.ok(await evaluate("document.elementFromPoint(...pointer) === fixture('idle') && workspace.matches('#workspace:hover') && triangle()"),
    'Fixture must preserve the old DSH hover while the pointer hits the next row');
  assert.ok(await evaluate("native('workspace') && !native('idle') && transparent(workspace)"),
    'Glass must stay with the DSH hover and triangle during scrolling');
  await forceHover('#workspace', false);
  await forceHover('#idle', true);
  await evaluate("scroller.dispatchEvent(new Event('scrollend'))");
  await poll(() => evaluate("native('idle') && !native('workspace')"),
    'Glass must switch when DSH moves the hover at scroll end', chromium);
  assert.ok(await evaluate('!triangle() && transparent(workspace)'), 'The old row must release its glass and triangle together');
  await forceHover('#idle', false);
  await evaluate("scroller.dispatchEvent(new Event('scrollend'))");
  await poll(() => evaluate("!native('idle') && !native('workspace')"), 'Leaving the list must clear hover glass', chromium);
  await evaluate('scroller.scrollTop = 0');

  await hover('compression');
  // Headless mouse dispatch can move the pointer without updating the CSS hover state.
  await forceHover('#compression', true);
  assert.ok(await evaluate('clearCompaction()'), 'Expanded compaction must stay clear on hover');
  await evaluate("fixture('compression').setAttribute('aria-expanded', 'false')");
  assert.ok(await evaluate('clearCompaction()'), 'Collapsed compaction must stay clear on hover');
  await evaluate('focus(false)');
  await poll(() => evaluate("!native('current') && web('current')"), 'Blur must restore Web glass in the sidebar', chromium);
  assert.ok(await evaluate('clearCompaction()'), 'Compaction must stay clear when the window loses focus');
  await forceHover('#compression', false);
  await evaluate('focus(true)');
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
  await nextPaint();
  await poll(() => evaluate("native('hero')"), 'An open hero menu must retain glass without hover', chromium);
  assert.equal(await evaluate('heroGlassRemoved'), false, 'Changing from hovered to expanded must keep native glass');
  await evaluate('focus(false)');
  await poll(() => evaluate("!native('hero') && web('hero') && !native('current') && web('current')"),
    'Blur must restore Web glass in both panes', chromium);
  await hover('workspace');
  await poll(() => evaluate("web('workspace') && !native('workspace')"), 'Blur must restore hover-only Web glass', chromium);
  await evaluate(`
    const hasSidebarTone = id => getComputedStyle(fixture(id)).backdropFilter.includes('brightness(');
    document.body.setAttribute('data-ds-dark-theme', '');
  `);
  assert.ok(await evaluate("hasSidebarTone('current') && hasSidebarTone('workspace') && !hasSidebarTone('hero')"),
    'The dark palette must calibrate both selected and hovered sidebar Clear without changing chat Clear');
  assert.ok(await evaluate(`['current', 'workspace'].every(id => {
    const {boxShadow} = getComputedStyle(fixture(id));
    return boxShadow !== 'none' && !boxShadow.includes('inset');
  }) && getComputedStyle(fixture('current')).borderLeftWidth === '3px'`),
    'Rows with transparent inline borders must draw one rim around the outside of the Web glass');
  assert.ok(await evaluate("getComputedStyle(fixture('update')).getPropertyValue('--dsh-glass-clear-highlight-mix').trim() === '0%'"),
    'The update button must keep its accent fill');
  await evaluate("document.body.removeAttribute('data-ds-dark-theme')");
  assert.ok(await evaluate("!hasSidebarTone('current') && !hasSidebarTone('workspace')"),
    'The light sidebar must keep its existing Clear calibration');
  console.log('Verified native Clear target states, hover, Web handoff and dark sidebar calibration.');
}

async function checkPluginTabs(cdp, evaluate, chromium) {
  await evaluate(`
    document.body.innerHTML = '<div class="test_centerCol"><section data-plugin-panel><div data-plugin-body style="height:120px;overflow:auto">' +
      '<div data-plugin-bar><div data-plugin-header-part="tabs">' +
      '<div role="tablist" style="display:flex;width:244px;padding:2px;border-radius:10px;background:rgb(60,46,76)">' +
      '<span aria-hidden="true" style="border-radius:8px;background:rgb(50,50,53)"></span>' +
      '<button role="tab" aria-selected="true">已安装</button><button role="tab" aria-selected="false">发现</button>' +
      '</div></div></div><section data-plugin-group="extensions" style="height:300px;padding-top:40px">' +
      '<button class="test_groupMore">更多</button></section></div></section></div>';
    style.dataset.dshPluginTabs = '';
    const pluginTrack = document.querySelector('[data-plugin-panel] [role=tablist]');
    const pluginBody = document.querySelector('[data-plugin-body]');
    const pluginButtons = Array.from(pluginTrack.querySelectorAll('button'));
    const nativeTrack = () => pluginTrack.hasAttribute('data-dsh-native-segments');
    const stockTrack = () => !nativeTrack() && getComputedStyle(pluginTrack).backgroundColor === 'rgb(60, 46, 76)' &&
      getComputedStyle(pluginTrack.querySelector('span')).backgroundColor === 'rgb(50, 50, 53)' &&
      getComputedStyle(pluginTrack).backgroundImage === 'none' && getComputedStyle(pluginButtons[0]).opacity === '1';
    pluginTrack.addEventListener('click', event => {
      if (!pluginButtons.includes(event.target)) return;
      for (const button of pluginButtons) button.setAttribute('aria-selected', String(button === event.target));
    });
  `);
  assert.ok(await evaluate('stockTrack()'), 'The package must preserve the exact DSH tabs in Web mode');
  await evaluate('focus(true)');
  await poll(() => evaluate('nativeTrack() && nativePluginTabs?.selected === 0'), 'Native segmented control did not attach', chromium);
  assert.deepEqual(await evaluate('nativePluginTabs.labels'), ['已安装', '发现']);
  assert.deepEqual(await evaluate('(({trackRadius,selectedRadius,inset}) => [trackRadius,selectedRadius,inset])(nativePluginTabs)'), [10,8,2]);
  await evaluate('pluginTrack.querySelector("span").style.borderRadius = "6px"');
  await poll(() => evaluate('nativePluginTabs.selectedRadius === 6'), 'Native corners did not follow the DSH indicator style', chromium);
  await evaluate('selectPluginTab(nativePluginTabs.key, 1)');
  await poll(() => evaluate('nativePluginTabs?.selected === 1 && pluginButtons[1].getAttribute("aria-selected") === "true"'),
    'Native selection did not update DSH', chromium);
  await evaluate('pluginButtons[0].click()');
  await poll(() => evaluate('nativePluginTabs?.selected === 0'), 'DSH selection did not update native control', chromium);
  await evaluate('focus(false)');
  await poll(() => evaluate('stockTrack() && nativePluginTabs === null'), 'Blur must restore unstyled DSH tabs', chromium);
  await evaluate('acceptPluginTabs = false; focus(true)');
  await poll(() => evaluate('stockTrack() && nativePluginTabs === null'), 'A rejected native control must leave DSH tabs intact', chromium);
  await evaluate('acceptPluginTabs = true; focus(true)');
  await poll(() => evaluate('nativeTrack()'), 'Native control did not restore after recovery', chromium);
  await evaluate('pluginBody.scrollTop = 30');
  await poll(() => evaluate('stockTrack() && nativePluginTabs === null'), 'Scrolling must restore the sticky DSH control', chromium);
  console.log('Verified AppKit tab selection contract and stock DSH fallback.');

  const more = "document.querySelector('.test_groupMore')";
  const nativeMore = `${more}.hasAttribute('data-dsh-native-glass')`;
  assert.equal(await evaluate(nativeMore), false, 'The idle More button must use DSH styling');
  const {x, y} = await evaluate(`(() => {
    const rect = ${more}.getBoundingClientRect();
    return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
  })()`);
  await cdp.call('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
  await poll(() => evaluate(nativeMore), 'Missing native hover glass on the scrolled More button', chromium);
  await evaluate('focus(false)');
  await poll(() => evaluate(`!${nativeMore} && getComputedStyle(${more}).backgroundImage === 'none'`),
    'More must fall back to DSH styling on blur', chromium);
}

async function checkStandaloneRefraction(cdp, chromium, bubbleMaterial) {
  async function evaluate(expression) {
    const {result, exceptionDetails} = await cdp.call('Runtime.evaluate', {expression, returnByValue: true});
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }
  const lensInstalled = (selector, material = 'clear') => `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const id = element?.getAttribute('data-dsh-bubble-lens') ?? element?.getAttribute('data-dsh-sidebar-lens');
    const backdrop = element && getComputedStyle(element).backdropFilter;
    return Boolean(id?.includes('-' + ${JSON.stringify(material)} + '-') && document.getElementById(id) && backdrop.includes(id));
  })()`;
  await poll(() => evaluate(lensInstalled('[data-slot="sidebar"] button[class$="_newSession"]')),
    'The real sidebar did not install the shared Web lens', chromium);

  await evaluate(`(() => {
    const fixture = document.createElement('div');
    fixture.id = 'web-glass-fixture';
    fixture.style.cssText = 'position:fixed;z-index:100000;left:40px;top:80px;width:200px;height:160px;overflow:auto';
    fixture.dataset.conversationRegion = 'chat';
    fixture.innerHTML = '<div id="web-glass-bubble" data-message-bubble style="height:40px;border-radius:12px;corner-shape:superellipse(1.5)">Bubble</div>' +
      '<div data-turn-tail><div data-clock="end"><button id="web-glass-hover" style="border-radius:9999px;corner-shape:superellipse(1.5)">Copy</button></div></div>' +
      '<div style="height:1500px"></div><div id="web-glass-offscreen" data-message-bubble style="height:40px">Offscreen</div>';
    document.body.append(fixture);
  })()`);
  await poll(() => evaluate(lensInstalled('#web-glass-bubble', bubbleMaterial)),
    `Visible bubbles did not install the shared Web ${bubbleMaterial} lens`, chromium);
  const supportsCornerShape = await evaluate('CSS.supports("corner-shape", "round")');
  const cornerStyle = selector => evaluate(`(() => {
    const css = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
    return [css.cornerShape === 'superellipse(1)' ? 'round' : css.cornerShape, css.borderTopLeftRadius];
  })()`);
  if (supportsCornerShape) {
    assert.deepEqual(await cornerStyle('#web-glass-bubble'), ['round', '12px']);
    await cdp.call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-transparency', value: 'reduce'}]});
    try {
      assert.deepEqual(await cornerStyle('#web-glass-bubble'), ['superellipse(1.5)', '12px']);
    } finally {
      await cdp.call('Emulation.setEmulatedMedia', {features: []});
    }
  }
  assert.ok(await evaluate(`!document.querySelector('#web-glass-offscreen').hasAttribute('data-dsh-bubble-lens') &&
    !document.querySelector('#web-glass-hover').hasAttribute('data-dsh-bubble-lens')`), 'Idle and offscreen controls must not get lenses');
  const {x, y} = await evaluate(`(() => {
    const {left, top, width, height} = document.querySelector('#web-glass-hover').getBoundingClientRect();
    return {x: left + width / 2, y: top + height / 2};
  })()`);
  await cdp.call('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
  await poll(() => evaluate(lensInstalled('#web-glass-hover')), 'Hover did not install the shared lens on a message action', chromium);
  if (supportsCornerShape) assert.deepEqual(await cornerStyle('#web-glass-hover'), ['round', '9999px']);
  await cdp.call('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 0, y: 0});
  await poll(() => evaluate("!document.querySelector('#web-glass-hover').hasAttribute('data-dsh-bubble-lens')"),
    'The hover-only lens was not released', chromium);
  await evaluate("document.querySelector('#web-glass-fixture').remove()");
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
    await cdp.call('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
    const navigation = await cdp.call('Page.navigate', {url});
    assert.equal(navigation.errorText, undefined);
    await poll(async () => {
      const {result} = await cdp.call('Runtime.evaluate', {
        expression: 'Boolean(document.querySelector("style[data-dsh-liquid-glass]")) && !window.dshGlassPilot',
        returnByValue: true,
      });
      return result?.value === true;
    }, 'Standalone Client did not mount on the real DSH web page', chromium);
    await checkStandaloneRefraction(cdp, chromium, 'clear');
    await cdp.call('Runtime.evaluate', {expression: "localStorage.setItem('dsh-liquid-glass-material-v1', 'regular')"});
    await cdp.call('Page.reload');
    await checkStandaloneRefraction(cdp, chromium, 'regular');
    console.log('The real DSH Client installed both bubble materials and kept shared Clear lenses on sidebar and hovered controls without the native bridge.');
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
