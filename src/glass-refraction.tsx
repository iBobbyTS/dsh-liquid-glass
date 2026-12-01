import React from 'react';

export function supportsDesktopRefraction() {
  return Boolean((window as Window & {dshDesktopBoot?: unknown}).dshDesktopBoot)
    && CSS.supports('backdrop-filter', 'url(#dsh-lens)');
}

export type Lens = {id: string; map: string; width: number; height: number};
const displacementScale = 20;

export function createDisplacementMap(width: number, height: number, radius: number) {
  const canvas = document.createElement('canvas');
  const mapWidth = Math.min(width, 1024);
  const mapHeight = Math.min(height, 1024);
  canvas.width = mapWidth;
  canvas.height = mapHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  const image = context.createImageData(mapWidth, mapHeight);
  const bevel = Math.min(8, height / 4);

  for (let y = 0; y < mapHeight; y++) {
    for (let x = 0; x < mapWidth; x++) {
      const dx = (x + .5) * width / mapWidth - width / 2;
      const dy = (y + .5) * height / mapHeight - height / 2;
      const qx = Math.abs(dx) - (width / 2 - radius);
      const qy = Math.abs(dy) - (height / 2 - radius);
      const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const depth = radius - corner - Math.min(Math.max(qx, qy), 0);
      const nx = corner ? Math.max(qx, 0) / corner : Number(qx > qy);
      const ny = corner ? Math.max(qy, 0) / corner : Number(qy >= qx);
      // Sample toward the interior near the rim. Leave the center in place.
      const bend = Math.pow(1 - Math.min(Math.max(depth / bevel, 0), 1), 1.5) * 8;
      const i = (y * mapWidth + x) * 4;
      image.data[i] = 128 - Math.sign(dx) * nx * bend * 255 / displacementScale;
      image.data[i + 1] = 128 - Math.sign(dy) * ny * bend * 255 / displacementScale;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

export function RefractionFilters({marker, lenses, lensAttribute, blur, opacity, reflection}: {
  marker?: React.Ref<SVGSVGElement>;
  lenses: Lens[];
  lensAttribute: string;
  blur: number;
  opacity: number;
  reflection: number;
}) {
  return <svg ref={marker} aria-hidden="true" width="0" height="0" style={{position: 'absolute'}}>
    {!!lenses.length && <>
      <defs>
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
              --dsh-glass-filter: url(#${lens.id}) blur(${blur}px);
              --dsh-glass-opacity: ${opacity}%;
              --dsh-glass-reflection: ${reflection}%;
            }
          `).join('')}
        }
      `}</style>
    </>}
  </svg>;
}
