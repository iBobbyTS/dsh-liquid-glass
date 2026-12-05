import React, {useEffect, useId, useState} from 'react';
import {createDisplacementMap, RefractionFilters, supportsDesktopRefraction, type Lens} from './glass-refraction';
import type {Material} from './preferences';

const lensAttribute = 'data-dsh-bubble-lens';

export function BubbleRefraction({selector, material}: {selector: string; material: Material}) {
  const id = `dsh-bubble-lens-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-${material}`;
  const [lenses, setLenses] = useState<Lens[]>([]);

  useEffect(() => {
    if (!supportsDesktopRefraction()) return;
    const observed = new Set<Element>();
    const visible = new Set<Element>();
    let active = new Map<string, Lens>();
    let frame = 0;

    function refresh() {
      frame = 0;
      const next = new Map<string, Lens>();
      for (const bubble of visible) {
        const {width: rawWidth, height: rawHeight} = bubble.getBoundingClientRect();
        const width = Math.round(rawWidth);
        const height = Math.round(rawHeight);
        if (!width || !height) {
          bubble.removeAttribute(lensAttribute);
          continue;
        }
        const cornerRadius = parseFloat(getComputedStyle(bubble).borderTopLeftRadius) || 0;
        const radius = Math.round(Math.min(cornerRadius, width / 2, height / 2));
        const key = `${id}-${width}-${height}-${radius}`;
        let lens = next.get(key) ?? active.get(key);
        if (!lens) {
          const map = createDisplacementMap(width, height, radius, material);
          if (!map) continue;
          lens = {id: key, map, width, height};
        }
        next.set(key, lens);
        if (bubble.getAttribute(lensAttribute) !== key) bubble.setAttribute(lensAttribute, key);
      }
      if (next.size !== active.size || [...next.keys()].some(key => !active.has(key))) {
        setLenses([...next.values()]);
      }
      active = next;
    }

    function scheduleRefresh() {
      if (!frame) frame = requestAnimationFrame(refresh);
    }

    const resize = new ResizeObserver(scheduleRefresh);
    const intersections = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (!observed.has(target)) continue;
        if (isIntersecting) {
          visible.add(target);
          resize.observe(target);
        } else {
          forgetVisible(target);
        }
      }
      scheduleRefresh();
    });

    function forgetVisible(bubble: Element) {
      visible.delete(bubble);
      resize.unobserve(bubble);
      bubble.removeAttribute(lensAttribute);
    }

    function syncBubbles() {
      const bubbles = new Set(Array.from(document.querySelectorAll(selector)));
      for (const bubble of observed) {
        if (bubbles.has(bubble)) continue;
        intersections.unobserve(bubble);
        forgetVisible(bubble);
        observed.delete(bubble);
      }
      for (const bubble of bubbles) {
        if (observed.has(bubble)) continue;
        intersections.observe(bubble);
        observed.add(bubble);
      }
      scheduleRefresh();
    }

    // Only rescan if a conversation or bubble subtree was attached or removed.
    const relevant = (node: Node) => node instanceof Element &&
      (node.matches('[data-message-bubble], [data-conversation-region="chat"]') || node.querySelector('[data-message-bubble]'));
    const changes = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' ||
        Array.from(record.addedNodes).some(relevant) || Array.from(record.removedNodes).some(relevant))) syncBubbles();
    });
    changes.observe(document.body, {subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-message-bubble', 'data-conversation-region']});
    syncBubbles();

    return () => {
      changes.disconnect();
      resize.disconnect();
      intersections.disconnect();
      cancelAnimationFrame(frame);
      observed.forEach(bubble => bubble.removeAttribute(lensAttribute));
    };
  }, [id, material, selector]);

  return <RefractionFilters lenses={lenses} lensAttribute={lensAttribute} lightClear={material === 'clear'}/>;
}
