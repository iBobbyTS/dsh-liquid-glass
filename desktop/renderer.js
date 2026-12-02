(() => {
  const bridge = window.dshGlassPilot;
  if (!bridge || document.getElementById('dsh-glass-pilot-style')) return;
  const pluginSelector = 'style[data-dsh-liquid-glass]';
  const targetAttribute = 'data-dsh-native-targets';
  const paneSelectors = {
    sidebar: '[class$="_frame"] > [class$="_sidebarCol"]',
    chat: '[data-conversation-region="chat"][data-content-phase="active"]',
  };
  const effectAttributes = new Set([
    'data-dsh-native-glass', 'data-dsh-native-fill', 'data-dsh-native-wallpaper',
    'data-dsh-bubble-lens', 'data-dsh-sidebar-lens',
  ]);
  let targetSource = null;
  let targets = [];
  const accessibility = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)');
  const style = document.createElement('style');
  style.id = 'dsh-glass-pilot-style';
  style.textContent = `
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
  `;
  document.head.append(style);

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
  let resolutionQuery;
  let observedPixelRatio;
  const resize = new ResizeObserver(schedule);
  resize.observe(document.body);

  function shouldUseNative() {
    return enabled && targets.length > 0 && focused && !accessibility.matches && document.visibilityState === 'visible';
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
    presentationChanged();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function visibleFrame(element, id, pane, material) {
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
      if (pane === 'chat' && parent.hasAttribute('data-conversation-scroll')) {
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
    if (pane === 'sidebar') {
      const middle = document.elementFromPoint((visibleLeft + visibleRight) / 2, (visibleTop + visibleBottom) / 2);
      if (!middle || !element.contains(middle)) return;
    }
    return {
      id, x: rect.left, y: rect.top, w: rect.width, h: rect.height,
      clip: {x: left, y: top, w: right - left, h: bottom - top},
      radius: parseFloat(css.borderTopLeftRadius) || 0,
      dark: document.body.hasAttribute('data-ds-dark-theme'),
      style: material,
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

  function findPanes() {
    const roots = new Map();
    for (const {pane} of targets) {
      if (!roots.has(pane)) roots.set(pane, document.querySelector(paneSelectors[pane]));
    }
    return roots;
  }

  // Resolution can change when moving between displays without resizing the sidebar.
  function watchResolution() {
    const pixelRatio = window.devicePixelRatio;
    if (pixelRatio === observedPixelRatio) return;
    resolutionQuery?.removeEventListener('change', schedule);
    resolutionQuery = matchMedia(`(resolution: ${pixelRatio}dppx)`);
    resolutionQuery.addEventListener('change', schedule);
    observedPixelRatio = pixelRatio;
  }

  function describePanes(roots) {
    const specs = [];
    const marks = [];
    function add(id, element, fill, image = '', tint = '', filter = '') {
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      const x = Math.max(0, bounds.left), y = Math.max(0, bounds.top);
      const w = Math.min(innerWidth, bounds.right) - x, h = Math.min(innerHeight, bounds.bottom) - y;
      if (w < 1 || h < 1) return;
      const scale = id === 'sidebar' ? window.devicePixelRatio : 1;
      const pixelWidth = image ? Math.max(1, Math.round(w * scale)) : 1;
      const pixelHeight = image ? Math.max(1, Math.round(h * scale)) : 1;
      const key = JSON.stringify([pixelWidth, pixelHeight, fill, image, tint, filter]);
      specs.push({id, x, y, w, h, key, pixelWidth, pixelHeight, fill, image, tint, filter});
    }
    const chat = roots.get('chat');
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
    const sidebar = roots.get('sidebar');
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
    canvas.width = spec.pixelWidth;
    canvas.height = spec.pixelHeight;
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
    watchResolution();
    if (!enabled || waitingForWebPaint) return;
    if (pending) { dirty = true; return; }
    if (!targets.length && !installedPanes.size && !observed.size && !wallpaperCache.size) return;
    const allowNative = shouldUseNative();
    const roots = allowNative ? findPanes() : new Map();
    const entries = new Map();
    for (const {selector, pane, material} of targets) {
      for (const element of roots.get(pane)?.querySelectorAll(selector) ?? []) {
        if (!ids.has(element)) ids.set(element, `region-${++count}`);
        const id = ids.get(element);
        if (!entries.has(id)) entries.set(id, {element, pane, material});
      }
    }
    const elements = new Set(Array.from(entries.values(), ({element}) => element));
    for (const element of observed) if (!elements.has(element)) { resize.unobserve(element); observed.delete(element); }
    for (const element of elements) if (!observed.has(element)) { resize.observe(element); observed.add(element); }
    const {specs, marks} = describePanes(roots);
    const paneIds = new Set(specs.map(({id}) => id));
    const frames = [];
    for (const [id, {element, pane, material}] of entries) {
      if (!paneIds.has(pane)) continue;
      const bounds = visibleFrame(element, id, pane, material);
      if (bounds) frames.push(bounds);
      if (frames.length === 20) break;
    }
    const backdrop = paneSignature(specs);
    const mode = allowNative ? 'native' : targets.length ? 'web' : 'off';
    const signature = JSON.stringify([mode, frames, backdrop]);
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
        if (installedPanes.size) {
          await bridge.show([], []);
          installedPanes.clear();
        }
        if (mode === 'off') wallpaperCache.clear();
        if (version === presentationVersion) previous = signature;
        else dirty = true;
        return;
      }
      const reuse = specs.every(({id,key}) => installedPanes.get(id) === key);
      let shown;
      if (reuse) {
        const panes = specs.map(({id,x,y,w,h}) => ({id,x,y,w,h}));
        const response = bridge.updateGeometry(frames, panes);
        if (!response.ok) throw new Error(response.error);
        shown = response.ids;
      } else {
        const panes = await Promise.all(specs.map(async ({id,x,y,w,h,key,...colors}) => ({
          id,x,y,w,h,
          png: installedPanes.get(id) === key ? null : await paint({id,key,...colors}),
        })));
        if (version !== presentationVersion || !shouldUseNative()) {
          dirty = true;
          return;
        }
        shown = await bridge.show(frames, panes);
      }
      installedPanes = new Map(specs.map(({id,key}) => [id,key]));
      // The IPC acknowledgment confirms the AppKit views were updated. Allow
      // the compositor to present them before dropping the Web background.
      if (marks.some(([element, attribute]) => !marked.some(([node, name]) => node === element && name === attribute))) {
        await afterPaint();
        const current = describePanes(findPanes());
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
          const entry = entries.get(id);
          if (entry?.element.isConnected && roots.get(entry.pane)?.contains(entry.element)) active.add(entry.element);
        }
      }
      synchronizeDecoration(active);
      if (shouldUseNative()) markPanes(marks);
    } catch (error) {
      console.warn('Native glass unavailable:', error);
      enabled = false;
      synchronizeDecoration(new Set());
      markPanes([]);
      await afterPaint();
      await bridge.show([], []).catch(() => {});
    } finally {
      pending = false;
      if (dirty) { dirty = false; schedule(); }
    }
  }

  bridge.onFocusChanged(focusChanged);
  const initialFocusVersion = focusVersion;
  void Promise.all([bridge.available(), bridge.focused()]).then(([available, initialFocus]) => {
    enabled = available;
    if (focusVersion === initialFocusVersion) focused = initialFocus;
    schedule();
  }).catch(() => {});
  accessibility.addEventListener('change', presentationChanged);
  document.addEventListener('visibilitychange', presentationChanged);
  window.addEventListener('resize', schedule);
  watchResolution();
  document.addEventListener('scroll', schedule, { capture: true, passive: true });
  function parseTargets(source) {
    if (!source || source.length > 16_384) return [];
    try {
      const rules = JSON.parse(source);
      if (!Array.isArray(rules) || rules.length > 20) return [];
      for (const rule of rules) {
        if (!rule || typeof rule.selector !== 'string' || typeof rule.pane !== 'string' || !Object.hasOwn(paneSelectors, rule.pane)
            || !['clear', 'regular'].includes(rule.material)) return [];
        document.documentElement.matches(rule.selector);
      }
      return rules;
    } catch {
      return [];
    }
  }

  function pluginChanged(records = []) {
    const next = document.querySelector(pluginSelector)?.getAttribute(targetAttribute) ?? null;
    if (next !== targetSource) {
      targetSource = next;
      targets = parseTargets(next);
      presentationChanged();
      return;
    }
    if (targets.length && records.some(record => !effectAttributes.has(record.attributeName))) schedule();
  }
  const mutations = new MutationObserver(pluginChanged);
  const mutationOptions = {subtree: true, childList: true, characterData: true, attributes: true};
  mutations.observe(document.head, mutationOptions);
  mutations.observe(document.body, mutationOptions);
  pluginChanged();
})();
