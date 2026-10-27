// The raven mark in the pane's header: a surface module (Client) that animates on the surface's own
// frame clock, so no frame costs a `ui.render` pass. The frames are pure (core/mark), the clock is here.
import type { ClientModule } from "claude-code";
import { frameAt, MARK_TICK_MS, type MarkMode, STILL_FRAME } from "./core/mark";

export const MARK_KEY = "raven-mark";
// `body` and `hi` are colours: the palette's accent and its primary text.
export type MarkProps = {
	still: boolean;
	mode: MarkMode;
	body: string;
	hi: string;
};

type MarkState = { t: number };
type Surface = Parameters<ClientModule<MarkProps, MarkState>>[1];

const elapsed = (surface: Surface) => surface.state?.t ?? 0;

// Reduced motion or a screen reader: the clock never starts. Else it starts once, on the first call.
function startClock(props: MarkProps, surface: Surface) {
	if (props.still || surface.state !== undefined) return;
	surface.setState({ t: 0 });
	surface.every(MARK_TICK_MS, () =>
		surface.setState({ t: elapsed(surface) + MARK_TICK_MS }),
	);
}

const RavenMark: ClientModule<MarkProps, MarkState> = (props, surface) => {
	startClock(props, surface);
	const frame = props.still
		? STILL_FRAME
		: frameAt(elapsed(surface), props.mode);
	const { Box, Text } = surface.elements;
	return (
		<Box flexDirection="column">
			{frame.map((row, r) => (
				<Text key={`row-${r}`}>
					{row.map((run, i) => (
						<Text key={`run-${i}`} color={props[run.ink]}>
							{run.text}
						</Text>
					))}
				</Text>
			))}
		</Box>
	);
};
export default RavenMark;
