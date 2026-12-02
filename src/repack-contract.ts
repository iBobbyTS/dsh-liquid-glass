export const repackPath = '/api/liquid-glass.repack';
export const repackHeader = 'x-dsh-liquid-glass-repack';
export const packageName = '@local/dsh-liquid-glass';

export type RepackState =
  | {phase: 'unavailable' | 'failed'; message: string}
  | {phase: 'idle'; app: string}
  | {phase: 'building'}
  | {phase: 'prepared'; app: string; message?: string};
