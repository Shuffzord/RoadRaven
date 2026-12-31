// Stands in for `electrobun/view` in the host bundle (aliased in
// vite.host.config.ts): src/mainview/rpc.ts, unmodified, gets an Electroview
// whose requests are local calls into the host's main-process handlers
// (./bridge.ts) instead of messages to another process. Only the surface
// rpc.ts uses exists: Electroview.defineRPC, `new Electroview({ rpc })`, and
// `electroview.rpc.request.<name>(params)`.

import {
	type RendererHandlers,
	registerRendererHandlers,
	requestMain,
} from "./bridge";

interface LocalRpc {
	request: Record<string, (params: unknown) => Promise<unknown>>;
}

export class Electroview {
	readonly rpc: LocalRpc;

	constructor(config: { rpc: LocalRpc }) {
		this.rpc = config.rpc;
	}

	static defineRPC(config: { handlers: RendererHandlers }): LocalRpc {
		registerRendererHandlers(config.handlers);
		return {
			// Any request name resolves to a caller; an unknown one rejects in
			// requestMain, like a request the main process does not handle.
			request: new Proxy(
				{},
				{
					get: (_target, name) => (params: unknown) =>
						requestMain(String(name), params),
				},
			),
		};
	}
}
