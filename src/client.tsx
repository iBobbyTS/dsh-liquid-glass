import React, {useEffect, useState, useSyncExternalStore} from 'react';
import type {ComponentType} from 'react';
import {BubbleRefraction} from './bubble-refraction';
import {SidebarRefraction} from './sidebar-refraction';
import {nativeNewSession, nativeUserBubble, surfaceCss, userBubble} from './surfaces';
import {enabledKey, materialKey, readMaterial, supportsNative, type Material} from './preferences';
import {RepackAction} from './repack-client';

type Slot = {name: string; id: string; order: number; label?: string};
interface ClientContext {
  slots: {
    inject(name: string, register: () => unknown): void;
    register<Props extends object>(slot: Slot, component: ComponentType<Props>): unknown;
  };
}

export const inject = ['slots'];

export function apply(ctx: ClientContext) {
  let settings: {enabled: boolean; material: Material} = {enabled: true, material: 'clear'};
  try {
    settings = {enabled: localStorage.getItem(enabledKey) !== 'false', material: readMaterial(localStorage)};
    localStorage.setItem(materialKey, settings.material);
  } catch {
    // Use the in-memory setting when storage is unavailable.
  }
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const snapshot = () => settings;
  function setMaterial(value: Material) {
    settings = {...settings, material: value};
    try { localStorage.setItem(materialKey, value); } catch { /* Keep the in-memory setting. */ }
    for (const listener of listeners) listener();
  }
  function setEnabled(value: boolean) {
    settings = {...settings, enabled: value};
    try { localStorage.setItem(enabledKey, String(value)); } catch { /* Keep the in-memory setting. */ }
    for (const listener of listeners) listener();
  }

  function GlassSurfaces() {
    const {enabled, material} = useSyncExternalStore(subscribe, snapshot);
    if (!enabled) return null;
    const targets = JSON.stringify([
      {selector: nativeNewSession, pane: 'sidebar', material: 'clear'},
      {selector: nativeUserBubble, pane: 'chat', material},
    ]);
    return <>
      <style data-dsh-liquid-glass="" data-dsh-native-targets={targets}>
        {`:root { --dsh-glass-native-material: ${material}; }\n` + surfaceCss}
      </style>
      <BubbleRefraction selector={userBubble}/>
    </>;
  }

  function SidebarGlass() {
    const {enabled} = useSyncExternalStore(subscribe, snapshot);
    return enabled ? <SidebarRefraction/> : null;
  }

  function GlassSettings() {
    const {enabled, material} = useSyncExternalStore(subscribe, snapshot);
    const [native, setNative] = useState(false);
    useEffect(() => {
      let mounted = true;
      const bridge = (window as Window & {dshGlassPilot?: {available(): Promise<boolean>}}).dshGlassPilot;
      void supportsNative(bridge).then(available => { if (mounted) setNative(available); });
      return () => { mounted = false; };
    }, []);
    return <section>
      <h2>Liquid Glass</h2>
      <label>
        <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)}/>{' '}
        启用 Liquid Glass
      </label>
      {enabled && (native ? <label>
        用户气泡玻璃（原生）{' '}
        <select value={material} onChange={event => setMaterial(event.target.value === 'regular' ? 'regular' : 'clear')}>
          <option value="clear">Clear（通透）</option>
          <option value="regular">Regular（标准）</option>
        </select>
      </label> : <p>当前使用 Web 玻璃。</p>)}
    </section>;
  }

  const register = (name: string, id: string, order: number, component: ComponentType, label?: string) =>
    ctx.slots.inject(name, () => ctx.slots.register({name, id, order, label}, component));
  register('shell.overlay', 'dsh-liquid-glass-surfaces', 10, GlassSurfaces);
  register('sidebar.footer.action', 'dsh-liquid-glass-sidebar', 91, SidebarGlass);
  register('settings.section', 'dsh-liquid-glass-settings', 26, GlassSettings, 'Liquid Glass');
  ctx.slots.inject('plugins.detail.actions', () => ctx.slots.register({
    name: 'plugins.detail.actions', id: 'dsh-liquid-glass-repack', order: 0,
  }, RepackAction));
}
