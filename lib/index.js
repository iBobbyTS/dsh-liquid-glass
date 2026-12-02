import { repackHeader, repackPath } from "./repack-contract.js";
import { cleanCompletedRepack, createRepack, findDesktop, hasRepackTools } from "./repack-host.js";
// src/index.ts
function apply(ctx) {
	const desktop = findDesktop();
	if (!desktop) return;
	cleanCompletedRepack(desktop).catch((error) => console.warn("Liquid Glass 临时目录清理失败", error));
	if (!hasRepackTools()) return;
	const repack = createRepack(desktop);
	ctx.effect(() => () => repack.dispose());
	ctx.inject(["connection"], ({ connection }) => {
		connection.fetch.register({
			path: repackPath,
			methods: ["GET", "POST"],
			requestBody: "buffered",
			async fetch(request) {
				let state;
				if (request.method === "POST") {
					const action = request.headers.get(repackHeader);
					if (action !== "1" && action !== "open") return new Response(null, { status: 403 });
					state = action === "open" ? await repack.open() : repack.start();
				} else state = await repack.status();
				return Response.json(state, { headers: { "cache-control": "no-store" } });
			}
		});
	});
}
export { apply };

//# sourceMappingURL=index.js.map