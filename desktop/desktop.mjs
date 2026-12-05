import { app, BrowserWindow, ipcMain } from 'electron';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
if (process.env.DSH_GLASS_PILOT_TEST === '1') {
  const state = process.env.DSH_GLASS_PILOT_STATE || join(app.getPath('appData'), 'DSH Liquid Glass Pilot');
  const userData = join(state, 'electron');
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  app.setPath('userData', userData);
  app.setAppLogsPath(join(state, 'logs'));
  process.env.DSH_HOME = join(state, 'dsh');
}

let addon;
try {
  const candidate = require('./underlay.node');
  if (candidate.available()) addon = candidate;
} catch (error) {
  console.warn('Native glass library:', error.message);
}
const rendererCode = readFileSync(new URL('./renderer.js', import.meta.url), 'utf8');
const active = new WeakSet();
const pluginTabs = new WeakMap();
const empty = JSON.stringify({panes: [], regions: []});

function isPrimary(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'dsh-app:' && parsed.hostname === 'app';
  } catch {
    return false;
  }
}

function trustedWindow(event) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isPrimary(event.senderFrame.url)) {
    throw new Error('Native glass pilot requires the DSH application frame');
  }
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) throw new Error('Native glass pilot requires a desktop window');
  return window;
}

function clear(window) {
  if (addon && !window.isDestroyed() && active.has(window)) {
    addon.apply(window.getNativeWindowHandle(), empty, []);
    active.delete(window);
  }
}

function clearPluginTabs(window) {
  if (pluginTabs.delete(window) && !window.isDestroyed()) {
    addon.setPluginTabs(window.getNativeWindowHandle(), 'null');
  }
}

ipcMain.on('dsh-glass-pilot:plugin-tabs', (event, tabs) => {
  let attached = false;
  let window;
  try {
    window = trustedWindow(event);
    if (tabs === null || !window.isFocused() || !addon?.setPluginTabs) {
      clearPluginTabs(window);
      return;
    }
    const {key, labels, selected, dark, x, y, w, h, trackRadius, selectedRadius, inset} = tabs;
    const zoom = event.sender.getZoomFactor();
    const [width, height] = window.getContentSize();
    if (!Number.isSafeInteger(key) || key < 1 || !Array.isArray(labels) || labels.length < 2 || labels.length > 8
        || labels.some(label => typeof label !== 'string' || !label.trim() || label.length > 120)
        || !Number.isInteger(selected) || selected < 0 || selected >= labels.length
        || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w < 36 || h < 18
        || ![trackRadius, selectedRadius, inset].every(value => Number.isFinite(value) && value >= 0)
        || inset * 2 >= Math.min(w, h)
        || (x + w) * zoom > width + 1 || (y + h) * zoom > height + 1) {
      clearPluginTabs(window);
      return;
    }
    if (pluginTabs.get(window) !== key) clearPluginTabs(window);
    const config = {labels, selected, dark: dark === true, x: x * zoom, y: y * zoom, w: w * zoom, h: h * zoom,
      trackRadius: trackRadius * zoom, selectedRadius: selectedRadius * zoom, inset: inset * zoom};
    if (addon.setPluginTabs(window.getNativeWindowHandle(), JSON.stringify(config), index => {
      if (pluginTabs.get(window) === key && !window.isDestroyed() && isPrimary(window.webContents.getURL())) {
        window.webContents.send('dsh-glass-pilot:plugin-tab-selected', key, index);
      }
    })) {
      pluginTabs.set(window, key);
      attached = true;
    } else {
      clearPluginTabs(window);
    }
  } catch (error) {
    if (window) clearPluginTabs(window);
    console.warn('Native plugin tabs:', error.message);
  } finally {
    event.returnValue = attached;
  }
});

ipcMain.handle('dsh-glass-pilot:available', (event) => Boolean(trustedWindow(event) && addon));
ipcMain.handle('dsh-glass-pilot:focused', (event) => trustedWindow(event).isFocused());
function update(event, requested, requestedPanes, geometryOnly = false) {
  const window = trustedWindow(event);
  if (!addon) return [];
  if (!Array.isArray(requested) || requested.length > 20 ||
      !Array.isArray(requestedPanes) || requestedPanes.length > 3) throw new Error('Invalid glass frames');
  if (!requestedPanes.length) {
    clear(window);
    return [];
  }
  const [width, height] = window.getContentSize();
  const zoom = event.sender.getZoomFactor();
  function geometry(item, withinWindow = true) {
    const {x, y, w, h} = item;
    if (![x,y,w,h].every(value => Number.isFinite(value) && Math.abs(value) <= 1_000_000) || w <= 0 || h <= 0 ||
        (withinWindow && (x < -2 || y < -2 || (x + w) * zoom > width + 2 || (y + h) * zoom > height + 2))) {
      throw new Error('Invalid glass geometry');
    }
    return {x:x*zoom, y:y*zoom, w:w*zoom, h:h*zoom};
  }
  const images = [];
  let sidebarHandoff;
  const panes = requestedPanes.map(item => {
    if (!['center','chat','sidebar'].includes(item.id)) throw new Error('Invalid backdrop');
    const png = item.png;
    if (png != null && (geometryOnly || !(png instanceof Uint8Array) || png.byteLength > 16_000_000)) throw new Error('Invalid backdrop image');
    const handoff = item.handoffPng;
    if (handoff != null && (item.id !== 'sidebar' || png == null ||
        !(handoff instanceof Uint8Array) || handoff.byteLength > 16_000_000)) {
      throw new Error('Invalid sidebar handoff image');
    }
    if (item.id === 'sidebar') sidebarHandoff = handoff;
    images.push(png == null ? null : Buffer.from(png));
    return {id:item.id, ...geometry(item), ...(item.id === 'sidebar' && png != null ? {replaceHandoff:true} : {})};
  });
  if (sidebarHandoff) images.push(Buffer.from(sidebarHandoff));
  const ids = new Set();
  const regions = requested.map(item => {
    const frame = geometry(item, false);
    const clip = geometry(item.clip);
    const {tint, level = 0} = item;
    if (typeof item.id !== 'string' || !/^region-[1-9][0-9]{0,8}$/.test(item.id) || ids.has(item.id)
        || !['clear', 'regular'].includes(item.style) || (level !== 0 && level !== 1)
        || (tint !== undefined && (!Array.isArray(tint) || tint.length !== 4 ||
          tint.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255)))
        || !Number.isFinite(item.radius) || item.radius < 0) throw new Error('Invalid glass region');
    ids.add(item.id);
    return {id:item.id, ...frame, clip, style:item.style, level, dark:item.dark === true,
      ...(tint ? {tint} : {}), sidebarHandoff:item.sidebarHandoff === true && item.style === 'clear' && !tint,
      radius:Math.min(item.radius * zoom, frame.h / 2, frame.w / 2)};
  });
  active.add(window);
  if (!addon.apply(window.getNativeWindowHandle(), JSON.stringify({panes, regions}), images)) {
    clear(window);
    throw new Error('Could not draw glass backdrop');
  }
  return regions.map(region => region.id);
}
ipcMain.handle('dsh-glass-pilot:show', (event, regions, panes) => update(event, regions, panes));
ipcMain.on('dsh-glass-pilot:geometry', (event, regions, panes) => {
  try {
    event.returnValue = {ok:true, ids:update(event, regions, panes, true)};
  } catch (error) {
    event.returnValue = {ok:false, error:error.message};
  }
});

app.on('browser-window-created', (_event, window) => {
  const contents = window.webContents;
  const publishFocus = (focused) => {
    if (!contents.isDestroyed() && isPrimary(contents.getURL())) {
      contents.send('dsh-glass-pilot:focus-changed', focused);
    }
  };
  window.on('focus', () => publishFocus(true));
  window.on('blur', () => {
    publishFocus(false);
    clearPluginTabs(window);
  });
  contents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) {
      clearPluginTabs(window);
      clear(window);
    }
  });
  contents.on('dom-ready', () => {
    if (isPrimary(contents.getURL())) {
      void contents.executeJavaScript(rendererCode).catch(error => console.warn('Native glass UI:', error.message));
    }
  });
  const clearWindow = () => { clearPluginTabs(window); clear(window); };
  contents.on('render-process-gone', clearWindow);
  window.on('close', clearWindow);
});

await import('../lib/main.js');
