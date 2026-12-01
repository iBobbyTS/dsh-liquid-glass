import React, {useEffect, useState, useSyncExternalStore} from 'react';
import type {ComponentType} from 'react';
import {BubbleRefraction} from './bubble-refraction';
import {SidebarRefraction} from './sidebar-refraction';
import {surfaceCss, userBubble} from './surfaces';
import {materialKey, readMaterial, supportsNative, type Material} from './preferences';

type Slot = {name: string; id: string; order: number; label?: string};
interface ClientContext {
  slots: {
    inject(name: string, register: () => unknown): void;
    register(slot: Slot, component: ComponentType): unknown;
  };
}

export const inject = ['slots'];

export function apply(ctx: ClientContext) {
  let material: Material = 'clear';
  try {
    material = readMaterial(localStorage);
    localStorage.setItem(materialKey, material);
  } catch {
    // Use the in-memory setting when storage is unavailable.
  }
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const snapshot = () => material;
  function setMaterial(value: Material) {
    material = value;
    try { localStorage.setItem(materialKey, value); } catch { /* Keep the in-memory setting. */ }
    for (const listener of listeners) listener();
  }

  function GlassSurfaces() {
    const style = useSyncExternalStore(subscribe, snapshot);
    return <>
      <style data-dsh-liquid-glass="">{`:root { --dsh-glass-native-material: ${style}; }\n` + surfaceCss}</style>
      <BubbleRefraction selector={userBubble}/>
    </>;
  }

  function GlassSettings() {
    const style = useSyncExternalStore(subscribe, snapshot);
    const [native, setNative] = useState(false);
    useEffect(() => {
      let mounted = true;
      const bridge = (window as Window & {dshGlassPilot?: {available(): Promise<boolean>}}).dshGlassPilot;
      void supportsNative(bridge).then(available => { if (mounted) setNative(available); });
      return () => { mounted = false; };
    }, []);
    return <section>
      <h2>Liquid Glass</h2>
      {native ? <label>
        用户气泡玻璃（原生）{' '}
        <select value={style} onChange={event => setMaterial(event.target.value === 'regular' ? 'regular' : 'clear')}>
          <option value="clear">Clear（通透）</option>
          <option value="regular">Regular（标准）</option>
        </select>
      </label> : <p>当前使用 Web 玻璃。</p>}
    </section>;
  }

  const register = (name: string, id: string, order: number, component: ComponentType, label?: string) =>
    ctx.slots.inject(name, () => ctx.slots.register({name, id, order, label}, component));
  register('shell.overlay', 'dsh-liquid-glass-surfaces', 10, GlassSurfaces);
  register('sidebar.footer.action', 'dsh-liquid-glass-sidebar', 91, SidebarRefraction);
  register('settings.section', 'dsh-liquid-glass-settings', 26, GlassSettings, 'Liquid Glass');
}
