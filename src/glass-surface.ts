import type {Material} from './preferences';

export function glassTarget({selector, pane, material = 'clear', compact}: {
  selector: string;
  pane: 'sidebar' | 'chat';
  material?: Material;
  compact?: boolean;
}) {
  return {
    native: {selector, pane, material},
    webCss: glassSurface(selector, {compact}),
  };
}

// Important declarations in this layer take precedence over unlayered host and theme rules.
export function glassSurface(selector: string, {compact = false} = {}) {
  const surface = `:is(${selector}):not([data-dsh-native-glass])`;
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
