import {glassTarget} from './glass-surface';
import type {Material} from './preferences';
import {sidebarStart, sidebarEntry, sidebarControls, sidebarFooter, sidebarListRow, updateButton} from './sidebar-glass-selectors';

const chat = '[data-conversation-region="chat"]';
export const userBubble = `${chat} [data-message-bubble]`;
const thinkingHeader = `${chat} [data-variant="think"][data-expanded] > [data-open] > [data-disclosure-header]`;
const compactionToggle = `${chat} button:has([data-compaction-disclosure])`;
const openCompaction = `${compactionToggle}[aria-expanded="true"]`;
const turnActions = `${chat} [data-turn-tail] [data-clock="end"]`;
const turnAction = `${turnActions} > button:not(:disabled, [data-unavailable])`;
const turnUsage = `${turnActions} > [class$="_endInfo"] button[aria-haspopup="dialog"]`;
const previewBadge = `${chat} [class$="_titleGroup"] > [class$="_previewBadge"]`;
const heroRow = `${chat} [class$="_heroWorkspaceRow"]`;
const heroMenu = 'button[aria-haspopup="menu"]:not(:disabled)';
const heroControl = `${heroRow} :is(${heroMenu}, button:is([data-forge-current-branch], [data-forge-base-branch]), [data-forge-worktree] label:not([data-disabled]))`;
const selectedSession = '[data-slot="sidebar"] [data-row-key^="session:"][aria-selected="true"]';
const currentSidebarEntry = `${sidebarEntry}:has(> button[aria-current="page"], :focus-visible)`;
const activeSidebarControl = `${sidebarControls}:is([aria-current="page"], [aria-expanded="true"])`;
const activeSidebarFooter = `${sidebarFooter}:is([aria-current="page"], [aria-expanded="true"])`;

const clearTargets = [
  glassTarget({selector: sidebarStart, pane: 'sidebar', compact: true}),
  glassTarget({selector: `${selectedSession}, ${currentSidebarEntry}, ${activeSidebarControl}, ${activeSidebarFooter}`, pane: 'sidebar', compact: true}),
  glassTarget({selector: updateButton, pane: 'sidebar', compact: true}),
  glassTarget({selector: `body [data-slot="sidebar"] ${sidebarListRow}, ${sidebarEntry}, ${sidebarControls}, ${sidebarFooter}`, pane: 'sidebar', compact: true, hover: true}),
  glassTarget({selector: `${thinkingHeader}, ${openCompaction}`, pane: 'chat'}),
  glassTarget({selector: `${previewBadge}, ${turnUsage}[aria-expanded="true"], ${heroRow} ${heroMenu}[aria-expanded="true"]`, pane: 'chat', compact: true}),
  glassTarget({selector: `${turnAction}, ${turnUsage}, ${heroControl}`, pane: 'chat', compact: true, hover: true}),
  glassTarget({selector: `${compactionToggle}[aria-expanded]`, pane: 'chat', hover: true}),
];

export function glassSurfaces(bubbleMaterial: Material) {
  const targets = [
    ...clearTargets,
    glassTarget({selector: userBubble, pane: 'chat', material: bubbleMaterial}),
  ];
  return {
    nativeTargets: targets.map(({native}) => native),
    css: `@layer dsh-liquid-glass {\n${targets.map(({webCss}) => webCss).join('\n')}\n${surfaceStyles}\n}`,
  };
}

const surfaceStyles = `
:is(${selectedSession}, [data-slot="sidebar"] ${sidebarListRow})[data-dsh-native-glass] {
  /* A separate DOM tint becomes visible whenever the native glass lags behind the row. */
  background: transparent !important;
}
${thinkingHeader},
${compactionToggle} {
  --dsh-glass-reflection: 7%;
}
[data-dsh-native-wallpaper="sidebar"] ${sidebarStart} {
  /* The wallpaper is in AppKit and unavailable to Chromium's backdrop filter. */
  --dsh-glass-filter: none !important;
}
${updateButton} {
  --dsh-glass-fill: var(--dsh-glass-update-fill, #4D96AD);
  --dsh-glass-opacity: 24%;

  position: relative;
  z-index: 2;
}
@media (hover: hover) {
  body ${sidebarStart}[data-dsh-native-glass]:not(:disabled, [aria-disabled="true"]):hover {
    background-color: rgb(0 0 0 / 6%) !important;
  }
  @media (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) {
    @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
      ${sidebarStart}:not(:disabled, [aria-disabled="true"], [data-dsh-native-glass]):hover {
        background-color: color-mix(in srgb, var(--dsh-glass-fill, var(--dsw-alias-bg-layer-1, Canvas)) var(--dsh-glass-opacity, 28%), rgb(255 255 255 / 6%)) !important;
      }
    }
  }
  ${compactionToggle}[aria-expanded]:hover {
    border-radius: 10px;
  }
}
${thinkingHeader},
${openCompaction} {
  border-radius: 10px;
}
`;
