import React, {useEffect, useId, useRef, useState} from 'react';

import {createDisplacementMap, RefractionFilters, supportsDesktopRefraction, type Lens} from './glass-refraction';
import {sidebarStart, sidebarEntry, sidebarControls, sidebarFooter, sidebarListRow, updateButton} from './sidebar-glass-selectors';

const selectedSession = '[data-row-key^="session:"][aria-selected="true"]';
const sessionOrWorkspace = `:is(${sidebarListRow}, ${selectedSession})`;
const targets = [sidebarStart, sidebarEntry, sidebarControls, sidebarFooter, selectedSession, updateButton].join(', ');
const lensAttribute = 'data-dsh-sidebar-lens';

export function SidebarRefraction() {
  const marker = useRef<SVGSVGElement>(null);
  const id = `dsh-sidebar-lens-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [lenses, setLenses] = useState<Lens[]>([]);

  useEffect(() => {
    if (!supportsDesktopRefraction()) return;
    const root = marker.current?.closest('[data-slot="sidebar"]');
    if (!(root instanceof HTMLElement)) return;
    const sidebar = root;

    const observed = new Set<Element>();
    let hoveredRow = sidebar.querySelector(`${sessionOrWorkspace}:hover`);
    let active = new Map<string, Lens>();
    const resize = new ResizeObserver(updateLenses);

    function updateLenses() {
      const next = new Map<string, Lens>();
      for (const button of observed) {
        const bounds = button.getBoundingClientRect();
        const width = Math.round(bounds.width);
        const height = Math.round(bounds.height);
        if (!width || !height) {
          button.removeAttribute(lensAttribute);
          continue;
        }
        const radius = Math.round(Math.min(parseFloat(getComputedStyle(button).borderTopLeftRadius) || 10, height / 2));
        const key = `${id}-${width}-${height}-${radius}`;
        let lens = next.get(key) ?? active.get(key);
        if (!lens) {
          const map = createDisplacementMap(width, height, radius);
          if (!map) continue;
          lens = {id: key, map, width, height};
        }
        next.set(key, lens);
        if (button.getAttribute(lensAttribute) !== key) button.setAttribute(lensAttribute, key);
      }
      if (next.size !== active.size || [...next.keys()].some(key => !active.has(key))) {
        setLenses([...next.values()]);
      }
      active = next;
    }

    let fixedButtons = new Set<Element>();
    function syncButtons() {
      const buttons = new Set(fixedButtons);
      if (hoveredRow?.matches(sidebarListRow) && sidebar.contains(hoveredRow)) buttons.add(hoveredRow);
      for (const button of observed) {
        if (buttons.has(button)) continue;
        resize.unobserve(button);
        button.removeAttribute(lensAttribute);
        observed.delete(button);
      }
      for (const button of buttons) {
        if (observed.has(button)) continue;
        resize.observe(button);
        observed.add(button);
      }
      updateLenses();
    }

    // Keep displacement maps off idle rows in long or virtualized lists.
    function trackRow(target: EventTarget | null) {
      const next = target instanceof Element ? target.closest(sessionOrWorkspace) : null;
      if (next === hoveredRow) return;
      hoveredRow = next;
      syncButtons();
    }
    const onPointerOver = (event: PointerEvent) => trackRow(event.target);
    const onPointerOut = (event: PointerEvent) => trackRow(event.relatedTarget);
    sidebar.addEventListener('pointerover', onPointerOver);
    sidebar.addEventListener('pointerout', onPointerOut);

    function refreshTargets() {
      fixedButtons = new Set(sidebar.querySelectorAll(targets));
      syncButtons();
    }
    const mutations = new MutationObserver(records => {
      if (records.some(record => !marker.current?.contains(record.target))) refreshTargets();
    });
    mutations.observe(sidebar, {childList: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'disabled', 'aria-disabled', 'aria-selected', 'data-row-key', 'href', 'role']});
    refreshTargets();
    return () => {
      sidebar.removeEventListener('pointerover', onPointerOver);
      sidebar.removeEventListener('pointerout', onPointerOut);
      mutations.disconnect();
      resize.disconnect();
      observed.forEach(button => button.removeAttribute(lensAttribute));
    };
  }, [id]);

  return <RefractionFilters marker={marker} lenses={lenses} lensAttribute={lensAttribute} blur={1} opacity={17} reflection={19}/>;
}
