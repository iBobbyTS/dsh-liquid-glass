(() => {
  const bridge = window.dshGlassPilot;
  if (!bridge || document.getElementById('dsh-glass-pilot-style')) return;
  const pluginSelector = 'style[data-dsh-liquid-glass]';
  let installed = Boolean(document.querySelector(pluginSelector));
  const buttonSelector = 'button[class$="_newSession"][aria-label]';
  const chatSelector = '[data-conversation-region="chat"][data-content-phase="active"]';
  const accessibility = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)');
  const style = document.createElement('style');
  style.id = 'dsh-glass-pilot-style';
  style.textContent = `
    #dsh-glass-pilot-switch {
      appearance: none; position: fixed; z-index: 500;
      bottom: 14px; left: 14px; padding: 5px 9px; border-radius: 8px;
      border: 1px solid #b9add453; color: #f7effa; background: #332e40;
      font: 12px system-ui; cursor: pointer;
    }
    #dsh-glass-pilot-switch:focus-visible { outline: 2px solid #f8afd9; }
    body [data-dsh-native-fill] { background-color: transparent !important; }
    body [class$="_frame"] > [data-dsh-native-wallpaper="sidebar"] { background: transparent !important; }
    [data-dsh-native-wallpaper="chat"]::before,
    [data-dsh-native-wallpaper="chat"]::after { opacity: 0 !important; }
    body [data-dsh-native-glass] {
      /* Place the tint above the native material and below DOM content. */
      background: rgb(0 0 0 / 12%) !important;
      border-color: transparent !important;
      box-shadow: none !important;
      -webkit-backdrop-filter: none !important;
      backdrop-filter: none !important;
    }
    @media (hover: hover) {
      body ${buttonSelector}[data-dsh-native-glass]:not(:disabled, [aria-disabled="true"]):hover {
        background-color: rgb(0 0 0 / 6%) !important;
      }
    }
  `;
  document.head.append(style);
  const toggle = document.createElement('button');
  toggle.id = 'dsh-glass-pilot-switch';
  toggle.type = 'button';
  toggle.title = '切换 Web 与 macOS 原生 Liquid Glass';
  document.body.append(toggle);

  let native = localStorage.getItem('dsh-glass-pilot-mode') !== 'web';
  let enabled = false;
  let focused = false;
  let focusVersion = 0;
  let presentationVersion = 0;
  let waitingForWebPaint = false;
  let frame = 0;
  let pending = false;
  let dirty = false;
  let count = 0;
  let previous = '';
  let decorated = new Set();
  let marked = [];
  let installedPanes = new Map();
  const wallpaperCache = new Map();
  const ids = new WeakMap();
  const observed = new Set();
  const resize = new ResizeObserver(schedule);
  resize.observe(document.body);

  function shouldUseNative() {
    return installed && native && focused && !accessibility.matches && document.visibilityState === 'visible';
  }

  function label() {
    toggle.hidden = !installed || !enabled;
    toggle.textContent = !enabled ? '玻璃：Web（原生不可用）'
      : !native ? '玻璃：Web'
      : accessibility.matches ? '玻璃：Web（辅助功能）'
      : focused ? '玻璃：原生' : '玻璃：Web（失焦）';
    toggle.disabled = !enabled;
    toggle.setAttribute('aria-pressed', String(enabled && native));
  }

  function afterPaint() {
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  function presentationChanged() {
    const version = ++presentationVersion;
    previous = '';
    if (shouldUseNative()) {
      waitingForWebPaint = false;
      schedule();
      return;
    }

    const needsHandoff = marked.length > 0 || waitingForWebPaint;
    synchronizeDecoration(new Set());
    markPanes([]);
    if (!needsHandoff) {
      schedule();
      return;
    }

    // Keep AppKit's backing available until the restored Web paint can cover it.
    waitingForWebPaint = true;
    void afterPaint().then(() => {
      if (version !== presentationVersion) return;
      waitingForWebPaint = false;
      schedule();
    });
  }

  function focusChanged(value) {
    ++focusVersion;
    focused = value;
    label();
    presentationChanged();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function visibleFrame(element, id, bubbleGlass) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    const css = getComputedStyle(element);
    if (css.visibility !== 'visible' || Number(css.opacity) === 0) return;
    let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const css = getComputedStyle(parent);
      const clipX = /hidden|clip|auto|scroll/.test(css.overflowX);
      const clipY = /hidden|clip|auto|scroll/.test(css.overflowY);
      if (!clipX && !clipY) continue;
      const bounds = parent.getBoundingClientRect();
      if (clipX) {
        const start = bounds.left + parent.clientLeft;
        left = Math.max(left, start);
        right = Math.min(right, start + parent.clientWidth);
      }
      if (clipY) {
        const start = bounds.top + parent.clientTop;
        top = Math.max(top, start);
        bottom = Math.min(bottom, start + parent.clientHeight);
      }
      if (id !== 'new-session' && parent.hasAttribute('data-conversation-scroll')) {
        const seat = parent.querySelector('[data-composer-seat]');
        if (seat) {
          // The next 36 CSS pixels are the host's translucent composer fade.
          bottom = Math.min(bottom, seat.getBoundingClientRect().top + 36);
        }
      }
    }
    const visibleLeft = Math.max(left, rect.left), visibleRight = Math.min(right, rect.right);
    const visibleTop = Math.max(top, rect.top), visibleBottom = Math.min(bottom, rect.bottom);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;
    if (id === 'new-session') {
      const middle = document.elementFromPoint((visibleLeft + visibleRight) / 2, (visibleTop + visibleBottom) / 2);
      if (!middle || !element.contains(middle)) return;
    }
    return {
      id, x: rect.left, y: rect.top, w: rect.width, h: rect.height,
      clip: {x: left, y: top, w: right - left, h: bottom - top},
      radius: parseFloat(css.borderTopLeftRadius) || 0,
      dark: document.body.hasAttribute('data-ds-dark-theme'),
      style: id === 'new-session' ? 'clear' : bubbleGlass,
    };
  }

  function synchronizeDecoration(elements) {
    for (const element of decorated) {
      if (!elements.has(element)) element.removeAttribute('data-dsh-native-glass');
    }
    for (const element of elements) {
      if (!decorated.has(element)) element.setAttribute('data-dsh-native-glass', '');
    }
    decorated = elements;
  }

  function wallpaperUrl(value) {
    return /url\("([^"]+)"\)/.exec(value)?.[1] ?? '';
  }

  function describePanes(allowNative, chat) {
    const specs = [];
    const marks = [];
    function add(id, element, fill, image = '', tint = '', filter = '') {
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      const x = Math.max(0, bounds.left), y = Math.max(0, bounds.top);
      const w = Math.min(innerWidth, bounds.right) - x, h = Math.min(innerHeight, bounds.bottom) - y;
      if (w < 1 || h < 1) return;
      const key = JSON.stringify([Math.round(w), Math.round(h), fill, image, tint, filter]);
      specs.push({id, x, y, w, h, key, fill, image, tint, filter});
    }
    if (!allowNative) return {specs, marks};
    const center = chat?.closest('[class$="_centerCol"]');
    if (chat && center) {
      const root = chat.parentElement;
      const base = getComputedStyle(root).getPropertyValue('--dsw-alias-bg-base').trim();
      const before = getComputedStyle(chat, '::before');
      const after = getComputedStyle(chat, '::after');
      add('center', center, base);
      add('chat', chat, base, before.display === 'none' ? '' : wallpaperUrl(before.backgroundImage),
        after.display === 'none' ? '' : after.backgroundColor, before.filter);
      marks.push([center, 'data-dsh-native-fill', ''], [root, 'data-dsh-native-fill', ''],
        [chat, 'data-dsh-native-wallpaper', 'chat']);
    }
    const sidebar = document.querySelector(buttonSelector)?.closest('[class$="_sidebarCol"]');
    if (sidebar) {
      const css = getComputedStyle(sidebar);
      add('sidebar', sidebar, css.getPropertyValue('--dsw-specific-sidebar-fill').trim(),
        wallpaperUrl(css.getPropertyValue('--dsh-glass-sidebar-picture')),
        css.getPropertyValue('--dsh-glass-sidebar-scrim').trim());
      marks.push([sidebar, 'data-dsh-native-wallpaper', 'sidebar']);
    }
    return {specs, marks};
  }

  function markPanes(next) {
    for (const [element, attribute] of marked) {
      if (!next.some(([nextElement, nextAttribute]) => element === nextElement && attribute === nextAttribute)) {
        element.removeAttribute(attribute);
      }
    }
    for (const [element, attribute, value] of next) {
      if (element.getAttribute(attribute) !== value) element.setAttribute(attribute, value);
    }
    marked = next;
  }

  function paneSignature(specs) {
    return JSON.stringify(specs.map(({id,x,y,w,h,key}) => [id,x,y,w,h,key]));
  }

  async function paint(spec) {
    const cached = wallpaperCache.get(spec.id);
    if (cached?.key === spec.key) return cached.png;
    const canvas = document.createElement('canvas');
    canvas.width = spec.image ? Math.max(1, Math.round(spec.w)) : 1;
    canvas.height = spec.image ? Math.max(1, Math.round(spec.h)) : 1;
    const ctx = canvas.getContext('2d', {alpha:false});
    ctx.fillStyle = spec.fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (spec.image) {
      const image = new Image();
      image.src = spec.image;
      await image.decode();
      const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      ctx.filter = spec.filter || 'none';
      ctx.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      ctx.filter = 'none';
    }
    if (spec.tint) {
      ctx.fillStyle = spec.tint;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    if (!blob) throw new Error('Could not prepare wallpaper');
    const png = new Uint8Array(await blob.arrayBuffer());
    wallpaperCache.set(spec.id, {key:spec.key, png});
    return png;
  }

  async function update() {
    frame = 0;
    if (!enabled || waitingForWebPaint || (!installed && !installedPanes.size && !decorated.size)) return;
    if (pending) { dirty = true; return; }
    const entries = new Map();
    const allowNative = shouldUseNative();
    const chat = allowNative ? document.querySelector(chatSelector) : null;
    if (allowNative) {
      const sidebar = document.querySelector(buttonSelector);
      if (sidebar) entries.set('new-session', sidebar);
      for (const bubble of chat?.querySelectorAll('[data-message-bubble]') ?? []) {
        if (!ids.has(bubble)) ids.set(bubble, `bubble-${++count}`);
        entries.set(ids.get(bubble), bubble);
      }
    }
    const elements = new Set(entries.values());
    for (const element of observed) if (!elements.has(element)) { resize.unobserve(element); observed.delete(element); }
    for (const element of elements) if (!observed.has(element)) { resize.observe(element); observed.add(element); }
    const frames = [];
    const bubbleGlass = getComputedStyle(document.documentElement).getPropertyValue('--dsh-glass-native-material').trim() === 'regular'
      ? 'regular' : 'clear';
    for (const [id, element] of entries) {
      const bounds = visibleFrame(element, id, bubbleGlass);
      if (bounds) frames.push(bounds);
      if (frames.length === 20) break;
    }
    const {specs, marks} = describePanes(allowNative, chat);
    const paneIds = new Set(specs.map(({id}) => id));
    const availableFrames = frames.filter(({id}) => paneIds.has(id === 'new-session' ? 'sidebar' : 'chat'));
    const backdrop = paneSignature(specs);
    const signature = JSON.stringify([availableFrames, backdrop]);
    if (signature === previous) return;
    const version = presentationVersion;
    pending = true;
    try {
      // Restore Web paint before removing any native backdrop. Conversely,
      // make Web paint transparent only after the native backdrop is installed.
      markPanes(marked.filter(([element, attribute]) =>
        marks.some(([nextElement, nextAttribute]) => element === nextElement && attribute === nextAttribute)));
      if (!allowNative) {
        synchronizeDecoration(new Set());
        if (!installed) {
          await bridge.show([], []);
          installedPanes.clear();
          wallpaperCache.clear();
          previous = signature;
          return;
        }
        // Leave the backing attached behind the opaque Web wallpaper. Only
        // the glass itself needs to go away during a mode or focus change.
        if (installedPanes.size) await bridge.hideGlass();
        previous = signature;
        return;
      }
      const reuse = specs.every(({id,key}) => installedPanes.get(id) === key);
      let shown;
      if (reuse) {
        const panes = specs.map(({id,x,y,w,h}) => ({id,x,y,w,h}));
        const response = bridge.updateGeometry(availableFrames, panes);
        if (!response.ok) throw new Error(response.error);
        shown = response.ids;
      } else {
        const panes = await Promise.all(specs.map(async ({id,x,y,w,h,key,...colors}) => ({
          id,x,y,w,h,
          png: installedPanes.get(id) === key ? null : await paint({id,w,h,key,...colors}),
        })));
        if (version !== presentationVersion || !shouldUseNative()) {
          dirty = true;
          return;
        }
        shown = await bridge.show(availableFrames, panes);
      }
      installedPanes = new Map(specs.map(({id,key}) => [id,key]));
      // The IPC acknowledgment confirms the AppKit views were updated. Allow
      // the compositor to present them before dropping the Web background.
      if (marks.some(([element, attribute]) => !marked.some(([node, name]) => node === element && name === attribute))) {
        await afterPaint();
        const current = describePanes(true, document.querySelector(chatSelector));
        if (marks.some(([element, attribute]) => !current.marks.some(([node, name]) => node === element && name === attribute))
            || backdrop !== paneSignature(current.specs)) {
          dirty = true;
          return;
        }
      }
      if (version !== presentationVersion) {
        dirty = true;
        return;
      }
      previous = signature;
      const active = new Set();
      if (shouldUseNative()) {
        for (const id of shown) {
          const element = entries.get(id);
          if (element?.isConnected) active.add(element);
        }
      }
      synchronizeDecoration(active);
      if (shouldUseNative()) markPanes(marks);
    } catch (error) {
      console.warn('Native glass unavailable:', error);
      native = false;
      enabled = false;
      synchronizeDecoration(new Set());
      markPanes([]);
      label();
      await afterPaint();
      await bridge.show([], []).catch(() => {});
    } finally {
      pending = false;
      if (dirty) { dirty = false; schedule(); }
    }
  }

  label();
  bridge.onFocusChanged(focusChanged);
  const initialFocusVersion = focusVersion;
  void Promise.all([bridge.available(), bridge.focused()]).then(([available, initialFocus]) => {
    enabled = available;
    if (focusVersion === initialFocusVersion) focused = initialFocus;
    label();
    schedule();
  }).catch(() => {});
  toggle.addEventListener('click', () => {
    native = !native;
    localStorage.setItem('dsh-glass-pilot-mode', native ? 'native' : 'web');
    label();
    presentationChanged();
  });
  accessibility.addEventListener('change', () => { label(); presentationChanged(); });
  document.addEventListener('visibilitychange', presentationChanged);
  window.addEventListener('resize', schedule);
  document.addEventListener('scroll', schedule, { capture: true, passive: true });
  function pluginChanged() {
    const next = Boolean(document.querySelector(pluginSelector));
    if (next !== installed) {
      installed = next;
      label();
      presentationChanged();
      return;
    }
    if (installed) schedule();
  }
  new MutationObserver(pluginChanged).observe(document.head, { subtree: true, childList: true, characterData: true });
  new MutationObserver(pluginChanged).observe(document.body, { subtree: true, childList: true, characterData:true, attributes: true,
    attributeFilter: ['class', 'hidden', 'aria-hidden', 'data-ds-dark-theme'] });
})();
