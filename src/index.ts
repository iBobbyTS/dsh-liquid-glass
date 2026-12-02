import {repackHeader, repackPath, type RepackState} from './repack-contract.js';
import {cleanCompletedRepack, createRepack, findDesktop, hasRepackTools} from './repack-host.js';

interface DesktopConnection {
  fetch: {
    register(route: {
      path: string;
      methods: ('GET' | 'POST')[];
      requestBody: 'buffered';
      fetch(request: Request): Promise<Response>;
    }): unknown;
  };
}

interface HostContext {
  inject(keys: string[], effect: (scope: {connection: DesktopConnection}) => void): unknown;
  effect(dispose: () => () => void): unknown;
}

export function apply(ctx: HostContext): void {
  const desktop = findDesktop();
  if (!desktop) return;
  void cleanCompletedRepack(desktop).catch(error => console.warn('Liquid Glass 临时目录清理失败', error));
  if (!hasRepackTools()) return;
  const repack = createRepack(desktop);
  ctx.effect(() => () => repack.dispose());
  ctx.inject(['connection'], ({connection}) => {
    connection.fetch.register({
      path: repackPath,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        let state: RepackState;
        if (request.method === 'POST') {
          const action = request.headers.get(repackHeader);
          if (action !== '1' && action !== 'open') return new Response(null, {status: 403});
          state = action === 'open' ? await repack.open() : repack.start();
        } else {
          state = await repack.status();
        }
        return Response.json(state, {headers: {'cache-control': 'no-store'}});
      },
    });
  });
}
