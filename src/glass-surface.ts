import {lensAttributes, lightClearToneId} from './glass-refraction';
import type {Material} from './preferences';

const nativeGlass = '[data-dsh-native-glass]';
export type WebTarget = {selector: string; pane: keyof typeof lensAttributes; material: Material; hover: boolean};
// Clear lets the wallpaper show through. Regular uses more of the theme fill to stabilize contrast behind text.
const webMaterials = {
  clear: {opacity: '29%', compactOpacity: '21%', highlight: '30%', reflection: '11%', secondaryReflection: '5%', edge: '21%'},
  regular: {opacity: '59%', compactOpacity: '53%', highlight: '10%', reflection: '9%', secondaryReflection: '4%', edge: '19%'},
};
const topReflectionStops = [0, 0.5, 1, 2.1, 4, 6];

// The Desktop bridge uses these values to prepare its bitmap before focus changes.
export const sidebarToneCss = `
body[data-ds-dark-theme] {
  --dsh-glass-sidebar-filter: brightness(1.095) saturate(1.11);
  --dsh-glass-sidebar-opacity: 13%;
  --dsh-glass-sidebar-highlight: 96%;
}
`;

function clearTopReflection(light: string, strengths: number[]) {
  const stops = strengths.map((strength, index) =>
    `color-mix(in srgb, ${light} calc(var(--dsh-glass-reflection, 100%) * ${strength}), transparent) ${topReflectionStops[index]}px`);
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}

export const nativeGlassCss = `
${nativeGlass} {
  /* A Web fill can drift away from its native glass view when the page scrolls. */
  background: transparent !important;
}
`;

export function glassTarget({selector, pane, scope, material = 'clear', tint, portal, compact, anchor, hover = false, nativeOnly = false}: {
  selector: string;
  pane: 'sidebar' | 'chat';
  scope?: 'plugins';
  material?: Material;
  tint?: `--${string}`;
  portal?: 'menu';
  compact?: boolean;
  anchor?: boolean;
  hover?: boolean;
  nativeOnly?: boolean;
}) {
  const activeSelector = hover ? `:is(${selector}):hover` : selector;
  const nativeHover = hover ? `:not(:where([data-dsh-native-hover="${pane}"] *))` : '';
  return {
    // The desktop renderer resolves hover separately from target eligibility.
    native: {selector, pane, material, ...(scope ? {scope} : {}), ...(tint ? {tint} : {}),
      ...(portal ? {portal} : {}), ...(anchor ? {anchor} : {}), ...(hover ? {hover} : {})},
    web: nativeOnly ? null : {selector, pane, material, hover} satisfies WebTarget,
    webCss: nativeOnly ? '' : glassSurface(`:is(${activeSelector}):not(${nativeGlass})${nativeHover}`, pane, material, compact, hover),
  };
}

// Important declarations in this layer take precedence over unlayered host and theme rules.
function glassSurface(surface: string, pane: WebTarget['pane'], material: Material, compact = false, hover = false) {
  const blur = compact ? '6px' : '10px';
  const tone = webMaterials[material];
  const opacity = compact ? tone.compactOpacity : tone.opacity;
  const shadow = `${compact ? '0 1px 4px' : '0 4px 16px'} rgb(24 20 32 / 15%)`;
  const base = 'var(--dsw-alias-bg-layer-1, Canvas)';
  const light = 'var(--dsh-glass-light, white)';
  const rim = 'var(--dsh-glass-edge-shadow, inset 0 0 0 1px)';
  const fill = 'color-mix(in srgb, var(--dsh-glass-surface-fill) var(--dsh-glass-opacity, var(--dsh-glass-base-opacity)), transparent)';
  const backdrop = `var(--dsh-glass-filter, blur(${blur}) var(--dsh-glass-backdrop-tone,))`;
  const fallback = `
    background: var(--dsh-glass-fallback, var(--dsw-alias-bg-layer-1, Canvas)) !important;
    border-color: var(--dsh-glass-edge, var(--dsw-alias-border-l2, transparent)) !important;
    box-shadow: none !important;
    -webkit-backdrop-filter: none !important;
    backdrop-filter: none !important;`;
  // In the dark palette, extra fill keeps light text legible over bright wallpaper.
  const darkRegular = material === 'regular' ? `
:where(body[data-ds-dark-theme]) ${surface} {
  --dsh-glass-base-opacity: ${compact ? '73%' : '79%'};
}
` : '';
  const clearPalette = material === 'clear' ? `
${surface} {
  --dsh-glass-top-reflection: ${clearTopReflection(light, [0.64, 0.44, 0.16, 0.06, 0.01, 0])};
}
:where(body:not([data-ds-dark-theme])) ${surface} {
  --dsh-glass-top-reflection: ${clearTopReflection(light, [0.71, 0.73, 0.23, 0.09, 0.02, 0])};
  --dsh-glass-base-fill: color-mix(in srgb, ${base}, ${light} 69%);
  --dsh-glass-base-opacity: ${compact ? tone.compactOpacity : '31.5%'};
  background:
    var(--dsh-glass-top-reflection),
    radial-gradient(ellipse 75% 12px at 72% bottom,
      color-mix(in srgb, ${light} 11%, transparent), transparent),
    ${fill} !important;
  box-shadow: 0 0 0 0.65px color-mix(in srgb, var(--dsw-alias-label-primary, CanvasText) 11%, transparent),
    ${rim} color-mix(in srgb, ${light} 34%, transparent) !important;
}
:where(body:not([data-ds-dark-theme])) ${surface}:where([${lensAttributes.sidebar}], [${lensAttributes.chat}]) {
  --dsh-glass-refraction-finish: url(#${lightClearToneId});
}
` : '';
  // Native Clear lifts the dark sidebar backdrop. A pale, low-opacity fill
  // plus a small backdrop adjustment matches that lift across wallpaper tones.
  const darkSidebarClear = material === 'clear' && pane === 'sidebar' ? `
:where(body[data-ds-dark-theme]) ${surface} {
  --dsh-glass-surface-fill: color-mix(in srgb, white var(--dsh-glass-clear-highlight-mix, var(--dsh-glass-sidebar-highlight)), var(--dsh-glass-fill, ${base}));
  --dsh-glass-base-opacity: var(--dsh-glass-sidebar-opacity);
  --dsh-glass-backdrop-tone: var(--dsh-glass-sidebar-filter);
  --dsh-glass-refraction-finish: blur(0.8px) var(--dsh-glass-backdrop-tone);
  --dsh-glass-top-reflection: ${clearTopReflection(light, [0.58, 0.26, 0.15, 0.07, 0.03, 0])};
  background-origin: border-box !important;
}
` : '';
  const css = `
${surface} {
  --dsh-glass-base-fill: color-mix(in srgb, ${base}, ${light} ${tone.highlight});
  --dsh-glass-surface-fill: var(--dsh-glass-fill, var(--dsh-glass-base-fill));
  --dsh-glass-base-opacity: ${opacity};
  background:
    var(--dsh-glass-top-reflection, radial-gradient(ellipse 72px 22px at top left,
      color-mix(in srgb, ${light} var(--dsh-glass-reflection, ${tone.reflection}), transparent), transparent)),
    radial-gradient(ellipse 60px 18px at bottom right,
      color-mix(in srgb, ${light} ${tone.secondaryReflection}, transparent), transparent),
    ${fill} !important;
  border-color: transparent !important;
  -webkit-backdrop-filter: ${backdrop} !important;
  backdrop-filter: ${backdrop} !important;
  box-shadow: ${shadow},
    ${rim} color-mix(in srgb, ${light} ${tone.edge}, transparent) !important;
}
${darkRegular}
${clearPalette}
${darkSidebarClear}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  ${surface} {${fallback}}
}
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  ${surface} {${fallback}}
}
`;
  return hover ? `@media (hover: hover) {${css}}` : css;
}
