import type {Material} from './preferences';

const nativeGlass = '[data-dsh-native-glass]';

export const nativeGlassCss = `
${nativeGlass} {
  /* A Web fill can drift away from its native glass view when the page scrolls. */
  background: transparent !important;
}
`;

export function glassTarget({selector, pane, scope, material = 'clear', tint, portal, compact, hover = false, nativeOnly = false}: {
  selector: string;
  pane: 'sidebar' | 'chat';
  scope?: 'plugins';
  material?: Material;
  tint?: `--${string}`;
  portal?: 'menu';
  compact?: boolean;
  hover?: boolean;
  nativeOnly?: boolean;
}) {
  const activeSelector = hover ? `:is(${selector}):hover` : selector;
  const nativeHover = hover ? `:not(:where([data-dsh-native-hover="${pane}"] *))` : '';
  const webCss = glassSurface(`:is(${activeSelector}):not(${nativeGlass})${nativeHover}`, {compact});
  return {
    // The desktop renderer resolves hover separately from target eligibility.
    native: {selector, pane, material, ...(scope ? {scope} : {}), ...(tint ? {tint} : {}),
      ...(portal ? {portal} : {}), ...(hover ? {hover} : {})},
    webCss: nativeOnly ? '' : hover ? `@media (hover: hover) {${webCss}}` : webCss,
  };
}

// Important declarations in this layer take precedence over unlayered host and theme rules.
function glassSurface(surface: string, {compact = false} = {}) {
  const blur = compact ? '6px' : '10px';
  const opacity = compact ? '28%' : '56%';
  const shadow = compact ? '0 1px 4px' : '0 4px 16px';
  const fill = 'var(--dsh-glass-fill, var(--dsw-alias-bg-layer-1, Canvas))';
  const light = 'var(--dsh-glass-light, white)';
  const fallback = `
    background: var(--dsh-glass-fallback, var(--dsw-alias-bg-layer-1, Canvas)) !important;
    border-color: var(--dsh-glass-edge, var(--dsw-alias-border-l2, transparent)) !important;
    box-shadow: none !important;
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;`;
  return `
${surface} {
  background:
    radial-gradient(ellipse 72px 22px at top left,
      color-mix(in srgb, ${light} var(--dsh-glass-reflection, 12%), transparent), transparent),
    radial-gradient(ellipse 60px 18px at bottom right,
      color-mix(in srgb, ${light} 6%, transparent), transparent),
    color-mix(in srgb, ${fill} var(--dsh-glass-opacity, ${opacity}), transparent) !important;
  border-color: transparent !important;
  -webkit-backdrop-filter: var(--dsh-glass-filter, blur(${blur})) !important;
  backdrop-filter: var(--dsh-glass-filter, blur(${blur})) !important;
  box-shadow: ${shadow} rgb(24 20 32 / 15%),
    inset 0 0 0 1px color-mix(in srgb, ${light} 14%, transparent) !important;
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  ${surface} {${fallback}}
}
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  ${surface} {${fallback}}
}
`;
}
