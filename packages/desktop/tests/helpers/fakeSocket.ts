import type { BrowserFrame } from "../../../../shared/browserProtocol";
import type { SocketLike } from "../../src/mainview/browser/hostLink";

/** A WebSocket the test plays the host's side of. */
export class FakeSocket implements SocketLike {
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: (() => void) | null = null;
	readonly sent: BrowserFrame[] = [];
	closed = false;

	constructor(readonly url: string) {}

	send(data: string): void {
		this.sent.push(JSON.parse(data) as BrowserFrame);
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.onclose?.();
	}

	/** The host accepts the socket. */
	accept(): void {
		this.onopen?.();
	}

	/** A frame from the host. */
	receive(frame: BrowserFrame | string): void {
		this.onmessage?.({
			data: typeof frame === "string" ? frame : JSON.stringify(frame),
		});
	}

	/** The request frames the tab sent for `method`. */
	requests(method: string) {
		return this.sent.filter(
			(f): f is Extract<BrowserFrame, { type: "request" }> =>
				f.type === "request" && f.method === method,
		);
	}

	/** Answer the newest request for `method`. */
	answer(method: string, result: unknown): void {
		const request = this.requests(method).at(-1);
		if (!request) throw new Error(`no ${method} request to answer`);
		this.receive({ type: "response", id: request.id, result });
	}
}

/** `createSocket` for HostLink plus every socket it made, newest last. */
export function socketFactory() {
	const sockets: FakeSocket[] = [];
	return {
		sockets,
		createSocket: (url: string) => {
			const socket = new FakeSocket(url);
			sockets.push(socket);
			return socket;
		},
		last: () => sockets[sockets.length - 1],
	};
}
