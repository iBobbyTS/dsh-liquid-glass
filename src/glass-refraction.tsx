import React from 'react';
import type {Material} from './preferences';

export function supportsDesktopRefraction() {
  return Boolean((window as Window & {dshDesktopBoot?: unknown}).dshDesktopBoot)
    && CSS.supports('backdrop-filter', 'url(#dsh-lens)');
}

export type Lens = {id: string; map: string; width: number; height: number};
const displacementScale = 64;
export const lightClearToneId = 'dsh-light-clear-tone';

// Keep the SDR white endpoint fixed and tune the shadow and near-white ranges independently.
const lightClearCurveAnchors = [
  [0, 0], [0.18, 0.124], [0.28, 0.24], [0.4, 0.4], [0.6, 0.6],
  [0.76, 0.76], [0.86, 0.847],
  [0.93, 0.917], [0.975, 0.987], [1, 1],
];
const lightClearToneCurve = Array.from({length: 65}, (_, step) => {
  const input = step / 64;
  const upper = lightClearCurveAnchors.findIndex(([x]) => x >= input);
  if (upper === 0) return '0';
  const [start, low] = lightClearCurveAnchors[upper - 1];
  const [end, high] = lightClearCurveAnchors[upper];
  return (low + (high - low) * (input - start) / (end - start)).toFixed(6);
}).join(' ');

const luminanceWeights = [0.2126, 0.7152, 0.0722];
const lightClearContrast = 1.035;
const lightClearSaturation = 1.48;
const lightClearOffset = (1 - lightClearContrast) / 2 + 0.0145;
const lightClearMatrix = [
  ...luminanceWeights.map((_, channel) => [
    ...luminanceWeights.map((weight, source) => lightClearContrast * (
      (source === channel ? lightClearSaturation : 0) + (1 - lightClearSaturation) * weight
    )),
    0, lightClearOffset,
  ]),
  [0, 0, 0, 1, 0],
].flat().join(' ');

function roundedNormalComponent(distance: number, softness: number) {
  if (distance >= softness) return distance;
  if (distance <= -softness) return 0;
  const blend = distance + softness;
  return blend * blend / (4 * softness);
}

export function createDisplacementMap(width: number, height: number, radius: number, material: Material = 'clear') {
  const canvas = document.createElement('canvas');
  const mapWidth = Math.min(width, 1024);
  const mapHeight = Math.min(height, 1024);
  canvas.width = mapWidth;
  canvas.height = mapHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(mapWidth, mapHeight);
  const shortSide = Math.min(width, height);
  const bevel = Math.min(24, shortSide / 2, shortSide * 0.24 + 4.5);
  const maxBend = Math.min(28, bevel * 1.2);
  const cornerFade = radius * 1.35;
  const softenClearCorners = material === 'clear' && cornerFade > 0;
  const normalSoftness = softenClearCorners ? Math.min(radius, shortSide / 2 - radius) : 0;

  for (let y = 0; y < mapHeight; y++) {
    for (let x = 0; x < mapWidth; x++) {
      const dx = (x + .5) * width / mapWidth - width / 2;
      const dy = (y + .5) * height / mapHeight - height / 2;
      const qx = Math.abs(dx) - (width / 2 - radius);
      const qy = Math.abs(dy) - (height / 2 - radius);
      let normalX = Math.max(qx, 0);
      let normalY = Math.max(qy, 0);
      const corner = Math.hypot(normalX, normalY);
      const depth = radius - corner - Math.min(Math.max(qx, qy), 0);
      // Pull the backdrop inward at the rim and taper the bend quickly toward the flat center.
      const rim = 1 - Math.min(Math.max(depth / bevel, 0), 1);
      // Fade the corner adjustment along both adjoining edges.
      const cornerWeight = softenClearCorners ? Math.min(Math.max(1 + Math.min(qx, qy) / cornerFade, 0), 1) : 0;
      let normalLength = corner;
      if (cornerWeight && normalSoftness > 0 && rim) {
        // Start turning the displacement direction before reaching the rounded arc.
        normalX = roundedNormalComponent(qx, normalSoftness);
        normalY = roundedNormalComponent(qy, normalSoftness);
        normalLength = Math.hypot(normalX, normalY);
      }
      const nx = normalLength ? normalX / normalLength : Number(qx > qy);
      const ny = normalLength ? normalY / normalLength : Number(qy >= qx);
      const falloff = rim + 0.5 * (1 - rim) * cornerWeight;
      const peakBend = Math.min(displacementScale / 2, maxBend * (1 + 0.2 * cornerWeight));
      const bend = rim * rim * falloff * peakBend;
      const i = (y * mapWidth + x) * 4;
      image.data[i] = 128 - Math.sign(dx) * nx * bend * 255 / displacementScale;
      image.data[i + 1] = 128 - Math.sign(dy) * ny * bend * 255 / displacementScale;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

export function RefractionFilters({marker, lenses, lensAttribute, lightClear = false}: {
  marker?: React.Ref<SVGSVGElement>;
  lenses: Lens[];
  lensAttribute: string;
  lightClear?: boolean;
}) {
  return <svg ref={marker} aria-hidden="true" width="0" height="0" style={{position: 'absolute'}}>
    {!!lenses.length && <>
      <defs>
        {lightClear && <filter id={lightClearToneId} colorInterpolationFilters="sRGB">
          <feComponentTransfer>
            <feFuncR type="table" tableValues={lightClearToneCurve}/>
            <feFuncG type="table" tableValues={lightClearToneCurve}/>
            <feFuncB type="table" tableValues={lightClearToneCurve}/>
          </feComponentTransfer>
          <feColorMatrix type="matrix" values={lightClearMatrix}/>
        </filter>}
        {lenses.map(lens => <filter key={lens.id} id={lens.id} x="0" y="0" width={lens.width} height={lens.height}
          filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feImage href={lens.map} preserveAspectRatio="none" x="0" y="0" width={lens.width} height={lens.height} result="rim"/>
          <feDisplacementMap in="SourceGraphic" in2="rim" scale={displacementScale} xChannelSelector="R" yChannelSelector="G"/>
        </filter>)}
      </defs>
      <style>{`
        @media (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) {
          ${lenses.map(lens => `
            [${lensAttribute}="${lens.id}"] {
              --dsh-glass-filter: url(#${lens.id}) var(--dsh-glass-refraction-finish, blur(0.8px));
            }
          `).join('')}
        }
      `}</style>
    </>}
  </svg>;
}
