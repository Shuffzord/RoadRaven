// Real mouse and keyboard input for scripts/macos/exercise.ts:
//   osascript -l JavaScript input.js click <x> <y>
//   osascript -l JavaScript input.js key <virtual key code> [cmd] [shift]
//   osascript -l JavaScript input.js type <text>
ObjC.import("CoreGraphics");
ObjC.import("Foundation");

const FLAGS = { shift: 1 << 17, cmd: 1 << 20 };
const post = (event) => {
	$.CGEventPost($.kCGHIDEventTap, event);
	$.NSThread.sleepForTimeInterval(0.04);
};

function click(x, y) {
	const at = $.CGPointMake(Number(x), Number(y));
	for (const type of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
		post($.CGEventCreateMouseEvent($(), type, at, $.kCGMouseButtonLeft));
	}
}

function key(code, ...mods) {
	const flags = mods.reduce((sum, m) => sum | FLAGS[m], 0);
	for (const down of [true, false]) {
		const event = $.CGEventCreateKeyboardEvent($(), Number(code), down);
		$.CGEventSetFlags(event, flags);
		post(event);
	}
}

function run([verb, ...args]) {
	if (verb === "click") click(...args);
	else if (verb === "key") key(...args);
	else if (verb === "type") Application("System Events").keystroke(args[0]);
	else throw new Error(`unknown verb ${verb}`);
}
