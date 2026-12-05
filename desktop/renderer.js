(() => {
  const bridge = window.dshGlassPilot;
  if (!bridge || document.getElementById('dsh-glass-pilot-style')) return;
  const pluginSelector = 'style[data-dsh-liquid-glass]';
  const targetAttribute = 'data-dsh-native-targets';
  const nativeHoverAttribute = 'data-dsh-native-hover';
  const nativeTabsAttribute = 'data-dsh-native-segments';
  const pluginTabsSelector = '[data-plugin-panel] [data-plugin-bar]:not([data-measuring]) [data-plugin-header-part="tabs"] > [role="tablist"]';
  const pluginBarSelector = '[data-plugin-panel] [data-plugin-bar]:not([data-measuring]):has([data-plugin-toolbar]:not([hidden]))';
  const pluginPanelSelector = '[data-plugin-panel]:has([data-plugin-body])';
  const stickyPluginHeaderSelector = '[data-plugin-bar][data-natural] > header[data-window-drag]';
  const pinnedPluginListAttribute = 'data-dsh-pinned-plugin-list';
  const pinnedPluginBody = `[data-plugin-body][${pinnedPluginListAttribute}]`;
  const pinnedPluginBar = `${pinnedPluginBody} > [data-plugin-bar][data-natural]`;
  const menuBackingAttribute = 'data-dsh-native-menu-backing';
  const webSidebarAttribute = 'data-dsh-web-sidebar-wallpaper';
  const menuCutoutAttribute = 'data-dsh-native-menu-cutout';
  const centerSelector = '[class$="_centerCol"]';
  const conversationHeaderSelector = `${centerSelector} header[data-window-drag]:has([data-conversation-header-corner])`;
  const paneSelectors = {
    sidebar: '[class$="_frame"] > [class$="_sidebarCol"]',
    chat: '[data-conversation-region="chat"][data-content-phase="active"]',
  };
  const effectAttributes = new Set([
    'data-dsh-native-glass', 'data-dsh-native-fill', 'data-dsh-native-wallpaper',
    'data-dsh-bubble-lens', 'data-dsh-sidebar-lens', nativeHoverAttribute, nativeTabsAttribute,
    menuBackingAttribute, menuCutoutAttribute, pinnedPluginListAttribute, webSidebarAttribute,
  ]);
  let targetSource = null;
  let targets = [];
  const accessibility = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)');
  const hoverMedia = matchMedia('(hover: hover)');
  const style = document.createElement('style');
  style.id = 'dsh-glass-pilot-style';
  style.textContent = `
    [data-dsh-native-segments] { background: transparent !important; }
    [data-dsh-native-segments] > * { opacity: 0 !important; }
    [data-dsh-native-segments]:has(> [role="tab"]:focus-visible) {
      outline: 2px solid var(--dsw-alias-label-primary, Highlight);
      outline-offset: 2px;
    }
    body [data-dsh-native-fill] { background-color: transparent !important; }
    body [class$="_frame"] > [data-dsh-native-wallpaper="sidebar"] { background: transparent !important; }
    body [class$="_frame"] > [${webSidebarAttribute}]:not([data-dsh-native-wallpaper]) {
      background: var(--dsh-web-sidebar-wallpaper) left top / 100% 100% no-repeat transparent !important;
    }
    [data-dsh-native-wallpaper="chat"]::before,
    [data-dsh-native-wallpaper="plugins"]:not([data-scrolled])::before,
    [data-dsh-native-wallpaper="chat"]::after { opacity: 0 !important; }
    [data-plugin-panel]:has(> ${pinnedPluginBody}) { position: relative; }
    [data-plugin-panel] > ${pinnedPluginBody} {
      position: static;
      /* DSH includes 8px of breathing room in its compact header scroll padding. */
      --dsh-plugin-compact-height: calc(var(--plugin-header-scroll-padding) - 8px);
      margin-top: var(--dsh-plugin-compact-height);
      scroll-padding-top: 8px;
    }
    ${pinnedPluginBody}::before {
      content: '';
      flex: none;
      height: max(0px, calc(var(--dsh-plugin-rest-height) - var(--dsh-plugin-compact-height)));
    }
    ${pinnedPluginBar} {
      /* The positioned panel owns the header. Only the list is clipped by the scroller. */
      position: absolute;
      inset: 0 0 auto;
      width: 100%;
      margin-inline: 0;
    }
    ${pinnedPluginBar}[data-dsh-native-wallpaper="plugins"][data-scrolled]:has([data-plugin-toolbar] [data-dsh-native-glass])::before {
      opacity: 0 !important;
    }
    body [data-dsh-native-glass] {
      /* Place the tint above the native material and below DOM content. */
      background: rgb(0 0 0 / 12%) !important;
      border-color: transparent !important;
      box-shadow: none !important;
      -webkit-backdrop-filter: none !important;
      backdrop-filter: none !important;
    }
    [data-dsh-native-menu-backing],
    [data-dsh-native-glass][data-menu-material] > :first-child[aria-hidden="true"] { visibility: hidden !important; }
    body [data-dsh-native-glass][data-menu-material] { background: transparent !important; }
    [data-dsh-native-menu-cutout] { clip-path: var(--dsh-native-menu-cutout); }
  `;
  document.head.append(style);

  let enabled = false;
  let focused = false;
  let focusVersion = 0;
  let presentationVersion = 0;
  let nativePresentationVersion = -1;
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
  let webSidebar;
  const ids = new WeakMap();
  const observed = new Set();
  const chatWindows = new Map();
  let refreshChatMembers = true;
  let chatGeometry = new WeakMap();
  let chatViewport = '';
  let pointerPosition;
  let pointerUpdateQueued = false;
  let nativeTabs = null;
  let nativeMenu = null;
  let tabsKey = 0;
  let resolutionQuery;
  let observedPixelRatio;
  const resize = new ResizeObserver(schedule);
  resize.observe(document.body);
  const chatResize = new ResizeObserver(() => {
    // The new chat bounds are available now. Waiting for another animation
    // frame would let Chromium expose the old AppKit edge during a drag.
    chatGeometry = new WeakMap();
    if (frame) cancelAnimationFrame(frame);
    void update();
  });
  let observedChat;
  let pinnedBar;
  let pinnedBody;
  function updatePluginListInset() {
    if (!pinnedBar) return;
    const styles = getComputedStyle(pinnedBar);
    const restHeight = parseFloat(styles.getPropertyValue('--plugin-header-rest-height'));
    const compactHeight = parseFloat(styles.getPropertyValue('--plugin-header-compact-height'));
    if (!(compactHeight > 0 && restHeight >= compactHeight)) return;
    const height = `${restHeight}px`;
    if (pinnedBody.style.getPropertyValue('--dsh-plugin-rest-height') !== height) {
      pinnedBody.style.setProperty('--dsh-plugin-rest-height', height);
    }
    if (!pinnedBody.hasAttribute(pinnedPluginListAttribute)) pinnedBody.setAttribute(pinnedPluginListAttribute, '');
  }
  const pluginBarResize = new ResizeObserver(updatePluginListInset);

  function syncPluginListInset() {
    const bar = enabled && targets.some(rule => rule.scope === 'plugins')
      ? document.querySelector('[data-plugin-panel] > [data-plugin-body] > [data-plugin-bar][data-natural]')
      : null;
    if (bar === pinnedBar) return;
    if (pinnedBar) {
      pluginBarResize.unobserve(pinnedBar);
      pinnedBody.removeAttribute(pinnedPluginListAttribute);
      pinnedBody.style.removeProperty('--dsh-plugin-rest-height');
    }
    pinnedBar = bar;
    pinnedBody = bar?.parentElement;
    if (pinnedBar) {
      updatePluginListInset();
      pluginBarResize.observe(pinnedBar);
    }
  }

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
    clearPluginTabs();

    const needsHandoff = decorated.size > 0 || marked.length > 0 || waitingForWebPaint;
    syncWebSidebar();
    synchronizeDecoration(new Set());
    // Reveal the sidebar wallpaper in Chromium in the same paint as Web glass.
    // Keep the native backing until Chromium has had a chance to draw both.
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
    pointerPosition = undefined;
    presentationChanged();
  }

  function schedule() {
    chatGeometry = new WeakMap();
    queueUpdate();
  }

  function queueUpdate() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function updatePointer() {
    if (!shouldUseNative() || !hoverMedia.matches || pointerUpdateQueued) return;
    if (!marked.some(([, attribute]) => attribute === nativeHoverAttribute)) {
      queueUpdate();
      return;
    }
    // Handoff inside this input turn so Chromium and AppKit can paint the same hover state.
    pointerUpdateQueued = true;
    queueMicrotask(() => {
      pointerUpdateQueued = false;
      if (!shouldUseNative()) return;
      if (frame) cancelAnimationFrame(frame);
      void update();
    });
  }

  function clearPluginTabs() {
    if (!nativeTabs) return;
    nativeTabs.element.removeAttribute(nativeTabsAttribute);
    nativeTabs = null;
    try { bridge.setPluginTabs(null); } catch { /* The original tab list is already visible. */ }
  }

  function syncPluginTabs(allowNative, menu) {
    if (!allowNative || !bridge.setPluginTabs || !document.querySelector(`${pluginSelector}[data-dsh-plugin-tabs]`)) {
      clearPluginTabs();
      return;
    }
    const element = document.querySelector(pluginTabsSelector);
    if (element && menu && overlapsMenu(element.getBoundingClientRect(), menu.rect)) {
      clearPluginTabs();
      return;
    }
    const geometry = element && visibleFrame(element, '', 'plugin-tabs', 'clear');
    if (!geometry) {
      clearPluginTabs();
      return;
    }
    const {x, y, w, h, clip, dark, radius: trackRadius} = geometry;
    // AppKit cannot inherit Chromium's clip-path on the sticky header.
    const header = element.closest(stickyPluginHeaderSelector)?.getBoundingClientRect();
    if (x < clip.x || y < clip.y || x + w > clip.x + clip.w + 0.5 || y + h > clip.y + clip.h + 0.5 ||
        (header && (x < header.left - 0.5 || y < header.top - 0.5 ||
          x + w > header.right + 0.5 || y + h > header.bottom + 0.5))) {
      clearPluginTabs();
      return;
    }
    const buttons = Array.from(element.querySelectorAll(':scope > button[role="tab"]'));
    const indicator = element.querySelector(':scope > span[aria-hidden="true"]');
    if (!indicator || buttons.length < 2 || buttons.some(button => button.matches(':disabled, [aria-disabled="true"]'))) {
      clearPluginTabs();
      return;
    }
    if (element !== nativeTabs?.element) clearPluginTabs();
    const key = nativeTabs?.key ?? ++tabsKey;
    const labels = buttons.map(button => button.textContent.trim());
    const selected = buttons.findIndex(button => button.getAttribute('aria-selected') === 'true');
    const selectedRadius = parseFloat(getComputedStyle(indicator).borderTopLeftRadius);
    const inset = parseFloat(getComputedStyle(element).paddingTop);
    const request = {key, labels, selected, dark, x, y, w, h, trackRadius, selectedRadius, inset};
    const signature = JSON.stringify(request);
    if (signature === nativeTabs?.signature) return;
    try {
      if (bridge.setPluginTabs(request)) {
        nativeTabs = {element, key, signature};
        element.setAttribute(nativeTabsAttribute, '');
        return;
      }
    } catch { /* Restore the original control when the native side is unavailable. */ }
    clearPluginTabs();
  }

  function hoveredElements() {
    if (!hoverMedia.matches || !targets.some(rule => rule.hover)) return [];
    // Use hit testing so scroll can change the hovered row without a mouse move.
    if (pointerPosition === null) return [];
    if (!pointerPosition) return document.documentElement.matches(':hover') ? Array.from(document.querySelectorAll(':hover')) : [];
    const elements = [];
    for (let element = document.elementFromPoint(...pointerPosition); element; element = element.parentElement) {
      elements.push(element);
    }
    return elements;
  }

  // Register membership when the DOM changes. Scroll updates measure only
  // intersecting targets and up to five neighbours in either direction.
  function chatWindow(root, selector) {
    let group = chatWindows.get(selector);
    if (!group) {
      const visible = new Set();
      const observer = new IntersectionObserver(changes => {
        for (const {target, isIntersecting} of changes) {
          if (isIntersecting && group.indices.has(target)) visible.add(target);
          else visible.delete(target);
        }
        schedule();
      });
      group = {root: null, elements: [], indices: new Map(), visible, observer};
      chatWindows.set(selector, group);
    }
    if (refreshChatMembers || root !== group.root) {
      const elements = Array.from(root.querySelectorAll(selector));
      const indices = new Map(elements.map((element, i) => [element, i]));
      for (const element of group.elements) {
        if (!indices.has(element)) {
          group.observer.unobserve(element);
          group.visible.delete(element);
        }
      }
      for (const element of elements) {
        if (!group.indices.has(element)) {
          // Keep an already drawn hover target through its first observation as an expanded target.
          if (decorated.has(element)) group.visible.add(element);
          group.observer.observe(element);
        }
      }
      Object.assign(group, {root, elements, indices});
    }
    const positions = new Set();
    for (const element of group.visible) {
      const i = group.indices.get(element);
      for (let n = Math.max(0, i - 5); n <= Math.min(group.elements.length - 1, i + 5); n++) positions.add(n);
    }
    return Array.from(positions).sort((a, b) => a - b).map(n => group.elements[n]);
  }

  let tintContext;
  function tintComponents(css, tint) {
    const color = css.getPropertyValue(tint).trim();
    if (!CSS.supports('color', color)) return;
    if (!tintContext) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      tintContext = canvas.getContext('2d', {willReadFrequently: true});
    }
    tintContext.clearRect(0, 0, 1, 1);
    tintContext.fillStyle = 'transparent';
    tintContext.fillStyle = color;
    tintContext.fillRect(0, 0, 1, 1);
    const rgba = Array.from(tintContext.getImageData(0, 0, 1, 1).data);
    if (rgba[3]) return rgba;
  }

  function visibleFrame(element, id, pane, material, tint, clipTop = 0, clipBottom = innerHeight) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    const css = getComputedStyle(element);
    if (css.visibility !== 'visible' || Number(css.opacity) === 0) return;
    let left = 0, top = Math.max(0, clipTop), right = innerWidth, bottom = Math.min(innerHeight, clipBottom);
    const headerScroller = element.closest(pinnedPluginBar)?.parentElement;
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (parent === headerScroller) continue;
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
        if (seat && !seat.contains(element)) {
          // The next 36 CSS pixels are the host's translucent composer fade.
          bottom = Math.min(bottom, seat.getBoundingClientRect().top + 36);
        }
      }
    }
    const visibleLeft = Math.max(left, rect.left), visibleRight = Math.min(right, rect.right);
    const visibleTop = Math.max(top, rect.top), visibleBottom = Math.min(bottom, rect.bottom);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;
    if (pane !== 'chat') {
      const middle = document.elementFromPoint((visibleLeft + visibleRight) / 2, (visibleTop + visibleBottom) / 2);
      if (!middle || !element.contains(middle)) return;
    }
    const rgba = tint && tintComponents(css, tint);
    if (tint && !rgba) return;
    return {
      id, x: rect.left, y: rect.top, w: rect.width, h: rect.height,
      clip: {x: left, y: top, w: right - left, h: bottom - top},
      radius: parseFloat(css.borderTopLeftRadius) || 0,
      dark: document.body.hasAttribute('data-ds-dark-theme'),
      style: material,
      ...(pane === 'sidebar' && material === 'clear' && !tint &&
        css.getPropertyValue('--dsh-glass-clear-highlight-mix').trim() !== '0%' ? {sidebarHandoff: true} : {}),
      ...(rgba ? {tint: rgba} : {}),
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
    if (nativeMenu && !elements.has(nativeMenu.element)) syncMenu(null);
  }

  function syncMenu(next) {
    if (nativeMenu?.backing !== next?.backing) nativeMenu?.backing.removeAttribute(menuBackingAttribute);
    if (nativeMenu && nativeMenu.panel !== next?.panel) {
      nativeMenu.panel.removeAttribute(menuCutoutAttribute);
      nativeMenu.panel.style.removeProperty('--dsh-native-menu-cutout');
    }
    if (next && (nativeMenu?.panel !== next.panel || nativeMenu.cutout !== next.cutout)) {
      next.panel.style.setProperty('--dsh-native-menu-cutout', next.cutout);
      if (nativeMenu?.panel !== next.panel) next.panel.setAttribute(menuCutoutAttribute, '');
    }
    if (next && nativeMenu?.backing !== next.backing) next.backing.setAttribute(menuBackingAttribute, '');
    nativeMenu = next;
  }

  function describeMenu(panel, element) {
    const anchor = element.style.getPropertyValue('--dsh-menu-anchor');
    const backing = Array.from(document.body.querySelectorAll(':scope > [data-menu-backing]'))
      .find(node => anchor && node.style.getPropertyValue('--dsh-menu-anchor') === anchor);
    if (!backing) return;
    const panelRect = panel.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    if (rect.left < panelRect.left || rect.top < panelRect.top ||
        rect.right > panelRect.right || rect.bottom > panelRect.bottom) return;
    // AppKit draws below Chromium. Remove the content under the rounded menu
    // so it cannot show through the native surface or obscure the menu labels.
    const l = rect.left - panelRect.left, t = rect.top - panelRect.top;
    const r = rect.right - panelRect.left, b = rect.bottom - panelRect.top;
    const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, rect.width / 2, rect.height / 2);
    const outline = `M0 0H${panelRect.width}V${panelRect.height}H0Z`;
    const hole = `M${l + radius} ${t}H${r - radius}Q${r} ${t} ${r} ${t + radius}V${b - radius}` +
      `Q${r} ${b} ${r - radius} ${b}H${l + radius}Q${l} ${b} ${l} ${b - radius}V${t + radius}` +
      `Q${l} ${t} ${l + radius} ${t}Z`;
    return {panel, element, backing, rect, cutout: `path(evenodd, "${outline} ${hole}")`};
  }

  function wallpaperUrl(value) {
    return /url\("([^"]+)"\)/.exec(value)?.[1] ?? '';
  }

  function findPanes(allowGlass) {
    const roots = new Map();
    if (!allowGlass) return roots;
    for (const {pane, scope} of targets) {
      if (scope) continue;
      if (roots.has(pane)) continue;
      const element = document.querySelector(paneSelectors[pane]) ?? (pane === 'chat'
        ? document.querySelector('[data-conversation-region="chat"][data-content-phase="hero"]') : null);
      if (element) roots.set(pane, element);
    }
    if (targets.some(rule => rule.pane === 'chat' && rule.hover)) {
      const header = document.querySelector(conversationHeaderSelector);
      if (header) roots.set('center', header);
    }
    if (targets.some(rule => rule.scope === 'plugins')) {
      // Keep the center backdrop attached throughout sticky-header scrolling.
      const panel = document.querySelector(pluginPanelSelector);
      if (panel) roots.set('plugins', panel);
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

  function describePanes(roots, allowNative) {
    const specs = [];
    const marks = [];
    function add(id, element, fill, image = '', tint = '', filter = '', handoff = null) {
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      const x = Math.max(0, bounds.left), y = Math.max(0, bounds.top);
      const w = Math.min(innerWidth, bounds.right) - x, h = Math.min(innerHeight, bounds.bottom) - y;
      if (w < 1 || h < 1) return;
      const scale = id === 'sidebar' ? window.devicePixelRatio : 1;
      // Chat uses a reusable cover image. Its crop follows the pane geometry
      // when a sidebar changes width, without encoding a new PNG per frame.
      const pixelWidth = image ? Math.max(1, Math.round(id === 'chat' ? innerWidth : w * scale)) : 1;
      const pixelHeight = image ? Math.max(1, Math.round(h * scale)) : 1;
      const key = JSON.stringify([pixelWidth, pixelHeight, fill, image, tint, filter, handoff]);
      specs.push({id, x, y, w, h, key, pixelWidth, pixelHeight, fill, image, tint, filter, handoff});
      return true;
    }
    const chat = roots.get('chat');
    const header = roots.get('center');
    const pluginPanel = roots.get('plugins');
    const pluginBar = pluginPanel?.querySelector(pluginBarSelector);
    const conversation = chat ?? header ?? pluginPanel;
    const center = conversation?.closest(centerSelector);
    if (center) {
      const root = chat || header ? conversation.parentElement : pluginPanel.querySelector('[data-plugin-body]');
      const base = getComputedStyle(root).getPropertyValue('--dsw-alias-bg-base').trim();
      add('center', center, base);
      marks.push([center, 'data-dsh-native-fill', ''], [root, 'data-dsh-native-fill', '']);
      if (pluginBar) {
        marks.push([pluginBar, 'data-dsh-native-wallpaper', 'plugins'], [pluginBar, nativeHoverAttribute, 'plugins']);
      }
      if (chat) {
        const before = getComputedStyle(chat, '::before');
        const after = getComputedStyle(chat, '::after');
        add('chat', chat, base, before.display === 'none' ? '' : wallpaperUrl(before.backgroundImage),
          after.display === 'none' ? '' : after.backgroundColor, before.filter);
        marks.push([chat, 'data-dsh-native-wallpaper', 'chat']);
      }
    }
    const sidebar = roots.get('sidebar');
    if (sidebar) {
      const css = getComputedStyle(sidebar);
      const picture = wallpaperUrl(css.getPropertyValue('--dsh-glass-sidebar-picture'));
      const filter = css.getPropertyValue('--dsh-glass-sidebar-filter').trim();
      const opacity = parseFloat(css.getPropertyValue('--dsh-glass-sidebar-opacity')) / 100;
      const highlight = css.getPropertyValue('--dsh-glass-sidebar-highlight').trim();
      const base = css.getPropertyValue('--dsh-glass-fill').trim() || css.getPropertyValue('--dsw-alias-bg-layer-1').trim() || 'Canvas';
      const handoff = picture && filter && highlight && opacity > 0 && opacity <= 1
        ? {filter, opacity, fill: `color-mix(in srgb, white ${highlight}, ${base})`} : null;
      const visible = add('sidebar', sidebar, css.getPropertyValue('--dsw-specific-sidebar-fill').trim(), picture,
        css.getPropertyValue('--dsh-glass-sidebar-scrim').trim(), '', handoff);
      if (visible) marks.push([sidebar, 'data-dsh-native-wallpaper', 'sidebar']);
    }
    if (allowNative) {
      for (const {id} of specs) {
        const pane = id === 'center' ? 'chat' : id;
        if (roots.has(id) && targets.some(rule => rule.pane === pane && rule.hover)) {
          marks.push([roots.get(id), nativeHoverAttribute, pane]);
        }
      }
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

  function syncWebSidebar() {
    const sidebar = enabled && targets.length && !accessibility.matches
      ? document.querySelector(paneSelectors.sidebar) : null;
    const prepared = wallpaperCache.get('sidebar');
    const spec = sidebar && prepared?.image
      ? describePanes(new Map([['sidebar', sidebar]]), false).specs[0] : null;
    const image = spec && spec.key === installedPanes.get('sidebar')?.key && spec.key === prepared?.key
      ? prepared.image : null;
    if (webSidebar && (webSidebar.element !== sidebar || webSidebar.image !== image)) {
      webSidebar.element.removeAttribute(webSidebarAttribute);
      webSidebar.element.style.removeProperty('--dsh-web-sidebar-wallpaper');
      webSidebar = undefined;
    }
    if (!image || webSidebar) return;
    sidebar.style.setProperty('--dsh-web-sidebar-wallpaper', `url("${image.src}")`);
    sidebar.setAttribute(webSidebarAttribute, '');
    webSidebar = {element: sidebar, image};
  }

  function releaseWallpaper(entry) {
    if (entry?.image) URL.revokeObjectURL(entry.image.src);
  }

  async function paint(spec) {
    const cached = wallpaperCache.get(spec.id);
    if (cached?.key === spec.key) return cached;
    let source;
    if (spec.image) {
      source = new Image();
      source.src = spec.image;
      await source.decode();
    }
    const canvas = document.createElement('canvas');
    canvas.height = spec.pixelHeight;
    // At this height only the middle of a wide source can ever be visible.
    // Keep all of its height so AppKit can cover narrower and wider panes alike.
    canvas.width = spec.id === 'chat' && source
      ? Math.min(spec.pixelWidth, Math.max(1, Math.round(canvas.height * source.naturalWidth / source.naturalHeight)))
      : spec.pixelWidth;
    const ctx = canvas.getContext('2d', {alpha:false});
    ctx.fillStyle = spec.fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (source) {
      const scale = Math.max(canvas.width / source.naturalWidth, canvas.height / source.naturalHeight);
      const width = source.naturalWidth * scale, height = source.naturalHeight * scale;
      ctx.filter = spec.filter || 'none';
      ctx.drawImage(source, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      ctx.filter = 'none';
    }
    if (spec.tint) {
      ctx.fillStyle = spec.tint;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    if (!blob) throw new Error('Could not prepare wallpaper');
    const png = new Uint8Array(await blob.arrayBuffer());
    let image;
    if (spec.id === 'sidebar' && spec.image) {
      const url = URL.createObjectURL(blob);
      try {
        const preview = new Image();
        preview.src = url;
        await preview.decode();
        image = preview;
      } catch {
        URL.revokeObjectURL(url);
      }
    }
    let handoffPng;
    if (spec.handoff) {
      const tinted = document.createElement('canvas');
      tinted.width = canvas.width;
      tinted.height = canvas.height;
      const tone = tinted.getContext('2d', {alpha:false});
      tone.filter = spec.handoff.filter;
      tone.drawImage(canvas, 0, 0);
      tone.filter = 'none';
      tone.globalAlpha = spec.handoff.opacity;
      tone.fillStyle = spec.handoff.fill;
      tone.fillRect(0, 0, tinted.width, tinted.height);
      const prepared = await new Promise(resolve => tinted.toBlob(resolve));
      if (prepared) handoffPng = new Uint8Array(await prepared.arrayBuffer());
    }
    releaseWallpaper(cached);
    const entry = {key:spec.key, png, image, handoffPng};
    wallpaperCache.set(spec.id, entry);
    return entry;
  }

  async function update() {
    frame = 0;
    watchResolution();
    if (!enabled || waitingForWebPaint) return;
    const allowNative = shouldUseNative();
    if (!allowNative && webSidebar) syncWebSidebar();
    if (pending) { dirty = true; return; }
    if (!targets.length && !installedPanes.size && !observed.size && !wallpaperCache.size && !chatWindows.size) return;
    const roots = findPanes(allowNative);
    const chat = roots.get('chat');
    if (chat !== observedChat) {
      chatResize.disconnect();
      if (chat) chatResize.observe(chat);
      observedChat = chat;
    }
    const header = roots.get('center');
    const pluginPanel = roots.get('plugins');
    const pluginBar = pluginPanel?.querySelector(pluginBarSelector);
    const stickyHeader = pluginPanel?.querySelector(stickyPluginHeaderSelector)?.getBoundingClientRect();
    const stickyBottom = pluginBar?.parentElement.scrollTop > 0 ? stickyHeader?.bottom ?? 0 : 0;
    const hovered = roots.has('chat') || header || pluginPanel ? hoveredElements() : [];
    const entries = new Map();
    const activeChatRules = new Set();
    let menu;
    for (const {selector, pane, scope, material, tint, hover, portal, anchor} of allowNative ? targets : []) {
      const root = roots.get(scope ?? pane);
      const headerHover = hover && !scope && pane === 'chat' ? header : undefined;
      if (!root && !headerHover) continue;
      let candidates;
      if (portal === 'menu') {
        const element = document.querySelector(selector);
        const placement = element && describeMenu(root, element);
        menu = placement && {...placement, material, tint};
        candidates = menu ? [element] : [];
      } else if (hover && pane === 'sidebar') {
        // DSH uses :hover to show the same row's chevron and actions.
        candidates = hoverMedia.matches ? root.querySelectorAll(`:is(${selector}):hover`) : [];
      } else if (hover) {
        candidates = hovered.filter(element => (root?.contains(element) || headerHover?.contains(element))
          && element.matches(selector));
      } else if (pane === 'chat') {
        activeChatRules.add(selector);
        candidates = chatWindow(root, selector);
      } else {
        candidates = root.querySelectorAll(selector);
      }
      for (const element of candidates) {
        if (!ids.has(element)) ids.set(element, `region-${++count}`);
        const id = ids.get(element);
        const regionPane = scope ?? (headerHover?.contains(element) ? 'center' : pane);
        if (!entries.has(id)) entries.set(id, {element, pane: regionPane, material, tint, anchor});
      }
    }
    for (const [selector, group] of chatWindows) {
      if (!activeChatRules.has(selector)) {
        group.observer.disconnect();
        chatWindows.delete(selector);
      }
    }
    refreshChatMembers = false;
    const elements = new Set(Array.from(entries.values(), ({element}) => element));
    for (const element of observed) if (!elements.has(element)) { resize.unobserve(element); observed.delete(element); }
    for (const element of elements) if (!observed.has(element)) { resize.observe(element); observed.add(element); }
    const {specs, marks} = describePanes(roots, allowNative);
    const paneIds = new Set(specs.map(({id}) => id));
    const viewport = paneSignature(specs.filter(spec => spec.id !== 'sidebar'));
    if (viewport !== chatViewport) {
      chatGeometry = new WeakMap();
      chatViewport = viewport;
    }
    const frames = [];
    const menuFrame = menu && visibleFrame(menu.element, ids.get(menu.element), 'plugins', menu.material, menu.tint);
    if (menuFrame && !menu.element.contains(document.activeElement) && !menu.element.matches(':hover')) {
      // A dialog or a sibling menu can take the foreground without unmounting this menu.
      menu = null;
    }
    if (menu && menuFrame) {
      frames.push(menuFrame);
    } else {
      menu = null;
    }
    syncPluginTabs(allowNative, menu);
    for (const [id, {element, pane, material, tint}] of entries) {
      if (element === menu?.element || element.matches('[data-menu-material]')) continue;
      if (!paneIds.has(pane === 'plugins' ? 'center' : pane)) continue;
      let bounds;
      if (pane === 'chat' && chatGeometry.has(element)) bounds = chatGeometry.get(element);
      else {
        const inToolbar = pane === 'plugins' && pluginBar?.contains(element);
        const clipTop = inToolbar ? stickyHeader?.top : pane === 'plugins' ? stickyBottom : 0;
        const clipBottom = inToolbar ? stickyHeader?.bottom : undefined;
        bounds = visibleFrame(element, id, pane, material, tint, clipTop, clipBottom);
        if (pane === 'chat') chatGeometry.set(element, bounds);
      }
      if (bounds && pane === 'plugins') {
        if (menu && overlapsMenu({left: bounds.x, top: bounds.y, right: bounds.x + bounds.w, bottom: bounds.y + bounds.h}, menu.rect)) continue;
        if (element.matches('[role="switch"]')) bounds.level = 1;
      }
      if (bounds) frames.push(bounds);
      if (frames.length === 20) break;
    }
    const backdrop = paneSignature(specs);
    const mode = allowNative ? 'native' : targets.length ? 'web' : 'off';
    const signature = JSON.stringify([mode, frames, backdrop, menu?.cutout]);
    if (signature === previous) return;
    const version = presentationVersion;
    pending = true;
    try {
      // Restore Web paint before removing any native backdrop. Conversely,
      // make Web paint transparent only after the native backdrop is installed.
      markPanes(marked.filter(([element, attribute]) =>
        marks.some(([nextElement, nextAttribute]) => element === nextElement && attribute === nextAttribute)));
      if (!specs.length) {
        synchronizeDecoration(new Set());
        if (installedPanes.size && !allowNative && mode === 'web' && !accessibility.matches) {
          // Chromium owns the visible wallpaper on blur. Leave the AppKit images
          // attached underneath so refocus doesn't expose an unpresented underlay.
          const panes = [];
          for (const [id, {x, y, w, h, hasWallpaper}] of installedPanes) {
            const width = Math.min(w, innerWidth - x), height = Math.min(h, innerHeight - y);
            // The stock sidebar is translucent and needs to reveal the window vibrancy.
            if (width > 0 && height > 0 && (id !== 'sidebar' || hasWallpaper)) {
              panes.push({id, x, y, w: width, h: height});
            } else {
              installedPanes.delete(id);
            }
          }
          const response = bridge.updateGeometry([], panes);
          if (!response.ok) throw new Error(response.error);
        } else if (installedPanes.size) {
          await bridge.show([], []);
          installedPanes.clear();
        }
        if (mode === 'off') {
          for (const entry of wallpaperCache.values()) releaseWallpaper(entry);
          wallpaperCache.clear();
        }
        if (version === presentationVersion) previous = signature;
        else dirty = true;
        return;
      }
      const reuse = specs.every(({id,key}) => installedPanes.get(id)?.key === key);
      const nextPanes = new Map(specs.map(({id,x,y,w,h,key,image}) => [id,{x,y,w,h,key,hasWallpaper:Boolean(image)}]));
      const geometry = specs.map(({id,x,y,w,h}) => ({id,x,y,w,h}));
      let shown;
      if (reuse) {
        const response = bridge.updateGeometry(frames, geometry);
        if (!response.ok) throw new Error(response.error);
        shown = response.ids;
      } else {
        const panes = await Promise.all(specs.map(async ({id,x,y,w,h,key,...colors}) => {
          if (installedPanes.get(id)?.key === key) return {id,x,y,w,h};
          const {png, handoffPng} = await paint({id,key,...colors});
          return {id,x,y,w,h,png,handoffPng};
        }));
        if (version !== presentationVersion) {
          dirty = true;
          return;
        }
        if (installedPanes.size) {
          shown = await bridge.show(frames, panes);
        } else {
          // A newly attached AppKit backdrop needs a paint of its own before
          // the first material is installed and the Web backing is retired.
          await bridge.show([], panes);
          installedPanes = nextPanes;
          await afterPaint();
          if (version !== presentationVersion) {
            dirty = true;
            return;
          }
          const response = bridge.updateGeometry(frames, geometry);
          if (!response.ok) throw new Error(response.error);
          shown = response.ids;
        }
      }
      installedPanes = nextPanes;
      // IPC confirms that AppKit updated the views, before the compositor
      // presents them. Keep Web glass through the first update after focus
      // returns, even when the installed wallpaper can be reused.
      const switchingToNative = shown.length > 0 && version !== nativePresentationVersion;
      if (switchingToNative || marks.some(([element, attribute]) =>
        !marked.some(([node, name]) => node === element && name === attribute))) {
        await afterPaint();
        const current = describePanes(findPanes(allowNative), allowNative);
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
      const sidebar = roots.get('sidebar');
      const waitForSidebar = sidebar && !marked.some(([element, attribute]) => element === sidebar && attribute === 'data-dsh-native-wallpaper')
        && [...entries.values()].some(entry => entry.anchor)
        && !shown.some(id => entries.get(id)?.anchor);
      const active = new Set();
      if (shouldUseNative()) {
        for (const id of shown) {
          const entry = entries.get(id);
          if (waitForSidebar && entry?.pane === 'sidebar') continue;
          if (entry?.element.isConnected && (entry.element === menu?.element || roots.get(entry.pane)?.contains(entry.element))) {
            active.add(entry.element);
          }
        }
      }
      synchronizeDecoration(active);
      syncMenu(menu && active.has(menu.element) ? menu : null);
      if (active.size) nativePresentationVersion = version;
      markPanes(waitForSidebar ? marks.filter(([element]) => element !== sidebar) : marks);
    } catch (error) {
      console.warn('Native glass unavailable:', error);
      enabled = false;
      clearPluginTabs();
      syncWebSidebar();
      synchronizeDecoration(new Set());
      markPanes([]);
      await afterPaint();
      await bridge.show([], []).catch(() => {});
    } finally {
      pending = false;
      if (dirty) { dirty = false; schedule(); }
    }
  }

  function overlapsMenu(rect, menu) {
    return rect.left < menu.right && rect.right > menu.left && rect.top < menu.bottom && rect.bottom > menu.top;
  }

  bridge.onFocusChanged(focusChanged);
  bridge.onPluginTabSelected?.((key, index) => {
    if (nativeTabs?.key !== key || !nativeTabs.element.isConnected || !shouldUseNative()) return;
    const button = nativeTabs.element.querySelectorAll(':scope > button[role="tab"]').item(index);
    if (button && !button.matches(':disabled, [aria-disabled="true"]')) button.click();
  });
  const initialFocusVersion = focusVersion;
  void Promise.all([bridge.available(), bridge.focused()]).then(([available, initialFocus]) => {
    enabled = available;
    if (focusVersion === initialFocusVersion) focused = initialFocus;
    syncPluginListInset();
    schedule();
  }).catch(() => {});
  accessibility.addEventListener('change', presentationChanged);
  document.addEventListener('visibilitychange', presentationChanged);
  window.addEventListener('resize', schedule);
  function rememberPointer(event) {
    if (event.pointerType === 'touch') return;
    pointerPosition = [event.clientX, event.clientY];
    if (event.type === 'pointerover') updatePointer();
  }
  function forgetPointer(event) {
    if (event.pointerType === 'touch' || event.relatedTarget) return;
    pointerPosition = null;
    updatePointer();
  }
  document.addEventListener('pointermove', rememberPointer, {capture: true, passive: true});
  document.addEventListener('pointerover', rememberPointer, {capture: true, passive: true});
  document.addEventListener('pointerout', forgetPointer, {capture: true, passive: true});
  document.addEventListener('pointercancel', forgetPointer, {capture: true, passive: true});
  document.addEventListener('focusin', queueUpdate);
  document.addEventListener('focusout', queueUpdate);
  hoverMedia.addEventListener('change', queueUpdate);
  watchResolution();
  document.addEventListener('scroll', ({target}) => {
    if (target instanceof Element && target.closest(paneSelectors.sidebar)) queueUpdate();
    else schedule();
  }, {capture: true, passive: true});
  document.addEventListener('scrollend', ({target}) => {
    if (target instanceof Element && target.closest(paneSelectors.sidebar)) queueUpdate();
  }, {capture: true});
  function parseTargets(source) {
    if (!source || source.length > 16_384) return [];
    try {
      const rules = JSON.parse(source);
      if (!Array.isArray(rules) || rules.length > 20) return [];
      for (const rule of rules) {
        if (!rule || typeof rule.selector !== 'string' || typeof rule.pane !== 'string' || !Object.hasOwn(paneSelectors, rule.pane)
            || !['clear', 'regular'].includes(rule.material) || (rule.hover !== undefined && typeof rule.hover !== 'boolean')) return [];
        if (rule.scope !== undefined && (rule.scope !== 'plugins' || rule.pane !== 'chat')) return [];
        if (rule.anchor !== undefined && (rule.anchor !== true || rule.pane !== 'sidebar' || rule.scope || rule.hover)) return [];
        if (rule.portal !== undefined && (rule.portal !== 'menu' || rule.scope !== 'plugins' || rule.hover)) return [];
        if (rule.tint !== undefined && (typeof rule.tint !== 'string' || !/^--[a-z0-9-]+$/i.test(rule.tint))) return [];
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
      refreshChatMembers = true;
      targetSource = next;
      targets = parseTargets(next);
      syncPluginListInset();
      presentationChanged();
      return;
    }
    const relevant = records.filter(record => !effectAttributes.has(record.attributeName));
    if (!targets.length || !relevant.length) return;
    if (relevant.some(record => record.type === 'childList' || record.attributeName === 'data-natural')) syncPluginListInset();
    const sidebar = document.querySelector(paneSelectors.sidebar);
    if (sidebar && relevant.every(record => sidebar.contains(record.target))) {
      queueUpdate();
    } else {
      refreshChatMembers = true;
      schedule();
    }
  }
  const mutations = new MutationObserver(pluginChanged);
  const mutationOptions = {subtree: true, childList: true, characterData: true, attributes: true};
  mutations.observe(document.head, mutationOptions);
  mutations.observe(document.body, mutationOptions);
  pluginChanged();
})();
