export type Material = 'clear' | 'regular';
export const materialKey = 'dsh-liquid-glass-material-v1';
export const enabledKey = 'dsh-liquid-glass-enabled-v1';

export function readMaterial(storage: Pick<Storage, 'getItem'>): Material {
  const stored = storage.getItem(materialKey);
  if (stored === 'clear' || stored === 'regular') return stored;
  try {
    const legacy: unknown = JSON.parse(storage.getItem('cyrene-background-v1') ?? 'null');
    if (legacy && typeof legacy === 'object' && 'nativeBubbleGlass' in legacy && legacy.nativeBubbleGlass === 'regular') {
      return 'regular';
    }
  } catch {
    // Ignore malformed legacy preferences.
  }
  return 'clear';
}

export async function supportsNative(bridge?: {available(): Promise<boolean>}): Promise<boolean> {
  try {
    return await bridge?.available() === true;
  } catch {
    return false;
  }
}
