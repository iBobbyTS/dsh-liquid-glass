import {glassTarget, nativeGlassCss, sidebarToneCss} from './glass-surface';
import type {Material} from './preferences';
import {sidebarStart, sidebarEntry, sidebarControls, sidebarFooter, sidebarListRow, updateButton} from './sidebar-glass-selectors';

const chat = '[data-conversation-region="chat"]';
export const userBubble = `${chat} [data-message-bubble]`;
const thinkingHeader = `${chat} [data-variant="think"][data-expanded] > [data-open] > [data-disclosure-header]`;
const compactionToggle = `${chat} button:has([data-compaction-disclosure])`;
const turnActions = `${chat} [data-turn-tail] [data-clock="end"]`;
const turnAction = `${turnActions} > button:not(:disabled, [data-unavailable])`;
const feedbackAction = `${turnActions} > [data-slot="conversation.chat.assistant-actions"] > button[aria-pressed]:not(:disabled)`;
const ratedTurn = `${feedbackAction}[data-active][aria-pressed="true"]`;
const turnUsage = `${turnActions} > [class$="_endInfo"] button[aria-haspopup="dialog"]`;
const headerControl = `header[data-window-drag]:has([data-conversation-header-corner]) :is(
  button[data-forge-header],
  button[class*="_headerMenuButton"],
  button[data-sidebar-right-expand]
):not(:disabled, [aria-disabled="true"])`;
const previewBadge = `${chat} [class$="_titleGroup"] > [class$="_previewBadge"]`;
const heroRow = `${chat} [class$="_heroWorkspaceRow"]`;
const heroMenu = 'button[aria-haspopup="menu"]:not(:disabled)';
const heroControl = `${heroRow} :is(${heroMenu}, button:is([data-forge-current-branch], [data-forge-base-branch]), [data-forge-worktree] label:not([data-disabled]))`;
const selectedSession = '[data-slot="sidebar"] [data-row-key^="session:"][aria-selected="true"]';
const sidebarRows = `body [data-slot="sidebar"] ${sidebarListRow}`;
const currentSidebarEntry = `${sidebarEntry}:has(> button[aria-current="page"], :focus-visible)`;
const activeSidebarControl = `${sidebarControls}:is([aria-current="page"], [aria-expanded="true"])`;
const activeSidebarFooter = `${sidebarFooter}:is([aria-current="page"], [aria-expanded="true"])`;
const pluginToolbar = '[data-plugin-bar]:not([data-measuring]) [data-plugin-toolbar]:not([hidden])';
const refreshPlugins = `${pluginToolbar} > button[aria-busy="false"]:not(:disabled)`;
const morePlugins = '[data-plugin-group="extensions"] button[class$="_groupMore"]:not(:disabled, [aria-disabled="true"])';
const addPluginGroup = `${pluginToolbar} > [role="group"][class$="_addGroup"]`;
const addPlugin = `${addPluginGroup}:not(:has(button:disabled))`;
const addPluginFace = `${addPlugin}[data-dsh-native-glass] button:is([class*="_addPrimary"], [class*="_addMore"])`;
const pluginCards = '[data-plugin-panel] :is([data-plugin-package], [data-plugin-item])[class*="_cardLink"]';
const pluginSwitch = `${pluginCards} button[role="switch"]:not(:disabled, [aria-disabled="true"])`;
const addPluginMenu = `body:has(${addPluginGroup} button[aria-expanded="true"]:not(:disabled)) > [data-menu-material][role="menu"][class*="_addMenu"]`;

const sharedTargets = [
  glassTarget({selector: sidebarStart, pane: 'sidebar', compact: true, anchor: true}),
  glassTarget({selector: `${selectedSession}, ${currentSidebarEntry}, ${activeSidebarControl}, ${activeSidebarFooter}`, pane: 'sidebar', compact: true}),
  glassTarget({selector: updateButton, pane: 'sidebar', compact: true}),
  glassTarget({selector: `${sidebarRows}, ${sidebarEntry}, ${sidebarControls}, ${sidebarFooter}`, pane: 'sidebar', compact: true, hover: true}),
  glassTarget({selector: thinkingHeader, pane: 'chat'}),
  glassTarget({selector: `${previewBadge}, ${ratedTurn}, ${turnUsage}[aria-expanded="true"], ${heroRow} ${heroMenu}[aria-expanded="true"]`, pane: 'chat', compact: true}),
  glassTarget({selector: `${turnAction}, ${feedbackAction}, ${turnUsage}, ${heroControl}, ${headerControl}`, pane: 'chat', compact: true, hover: true}),
  glassTarget({selector: addPlugin, pane: 'chat', scope: 'plugins', material: 'regular',
    tint: '--dsw-alias-button-primary-fill', nativeOnly: true}),
  glassTarget({selector: `${refreshPlugins}, ${morePlugins}`, pane: 'chat', scope: 'plugins',
    material: 'regular', hover: true, nativeOnly: true}),
  glassTarget({selector: addPluginMenu, pane: 'chat', scope: 'plugins', material: 'regular', portal: 'menu',
    tint: '--dsw-menu-surface-fill', nativeOnly: true}),
  glassTarget({selector: `${pluginCards}:not([data-plugin-highlight])`, pane: 'chat', scope: 'plugins',
    material: 'regular', hover: true, nativeOnly: true}),
  glassTarget({selector: `${pluginSwitch}[aria-checked="true"]`, pane: 'chat', scope: 'plugins',
    material: 'regular', tint: '--dsw-alias-brand-primary', nativeOnly: true}),
  glassTarget({selector: `${pluginSwitch}[aria-checked="false"]`, pane: 'chat', scope: 'plugins',
    material: 'regular', nativeOnly: true}),
];

export function glassSurfaces(bubbleMaterial: Material) {
  const targets = [
    ...sharedTargets,
    glassTarget({selector: userBubble, pane: 'chat', material: bubbleMaterial}),
  ];
  return {
    nativeTargets: targets.map(({native}) => native),
    webTargets: targets.flatMap(({web}) => web ? [web] : []),
    css: `@layer dsh-liquid-glass {\n${nativeGlassCss}${sidebarToneCss}${targets.map(({webCss}) => webCss).join('\n')}\n${surfaceStyles}\n}`,
  };
}

const surfaceStyles = `
${addPlugin} {
  border-radius: var(--dsw-radius-md);
}
${addPluginFace} {
  background: transparent !important;
}
@media (hover: hover) {
  ${addPluginFace}:hover {
    background: color-mix(in srgb, currentColor 9%, transparent) !important;
  }
}
${addPluginFace}:active {
  background: color-mix(in srgb, currentColor 15%, transparent) !important;
}
${compactionToggle} {
  background: transparent !important;
}
${thinkingHeader} {
  --dsh-glass-reflection: 7%;
  border-radius: 10px;
}
[data-dsh-native-wallpaper="sidebar"] ${sidebarStart} {
  /* The wallpaper is in AppKit and unavailable to Chromium's backdrop filter. */
  --dsh-glass-filter: none !important;
}
${selectedSession}, ${sidebarRows} {
  /* The host's transparent inline borders inset a shadow from the glass silhouette. */
  --dsh-glass-edge-shadow: 0 0 0 0.65px;
}
${updateButton} {
  --dsh-glass-fill: var(--dsh-glass-update-fill, #4D96AD);
  --dsh-glass-opacity: 24%;
  --dsh-glass-clear-highlight-mix: 0%;

  position: relative;
  z-index: 2;
}
@media (hover: hover) {
  ${sidebarRows}:where([data-dsh-native-hover="sidebar"] *):hover {
    /* Chromium can keep :hover on a departed row during a scroll gesture. */
    background-color: transparent !important;
  }
  @media (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) {
    @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
      ${sidebarStart}:not(:disabled, [aria-disabled="true"], [data-dsh-native-glass]):hover {
        background-color: color-mix(in srgb, var(--dsh-glass-surface-fill) var(--dsh-glass-opacity, var(--dsh-glass-base-opacity)), rgb(255 255 255 / 6%)) !important;
      }
    }
  }
}
`;
