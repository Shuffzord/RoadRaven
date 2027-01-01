// Runs in a disposable Bun/Cottontail process. Never shows a window or touches pins.

import { CFunction, dlopen, type Pointer, ptr, read } from "bun:ffi";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { win32 } from "node:path";
import {
	configureWindowsTaskbar,
	setWindowProperties,
	windowsTaskbarProperties,
} from "../../src/bun/platform/windowsTaskbar";

const user = dlopen("user32.dll", {
	CreateWindowExW: {
		args: [
			"u32",
			"ptr",
			"ptr",
			"u32",
			"i32",
			"i32",
			"i32",
			"i32",
			"ptr",
			"ptr",
			"ptr",
			"ptr",
		],
		returns: "ptr",
	},
	DestroyWindow: { args: ["ptr"], returns: "i32" },
});
const shell = dlopen("shell32.dll", {
	SHGetPropertyStoreForWindow: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
});
const ole = dlopen("ole32.dll", {
	CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
	CoUninitialize: { args: [], returns: "void" },
	PropVariantClear: { args: ["ptr"], returns: "i32" },
});
const windowClass = Buffer.from("STATIC\0", "utf16le");
const nativeWindow = user.symbols.CreateWindowExW(
	0,
	ptr(windowClass),
	null,
	0,
	0,
	0,
	1,
	1,
	null,
	null,
	null,
	null,
);
assert.ok(nativeWindow, "CreateWindowExW failed");
const window = Number(nativeWindow) as Pointer;

try {
	const packaged = process.env.RR_TASKBAR_PACKAGED_PROBE === "1";
	const metadata = packaged
		? JSON.parse(
				readFileSync(
					win32.join(
						win32.dirname(process.execPath),
						"../Resources/version.json",
					),
					"utf8",
				),
			)
		: {
				identifier: "RoadRaven.DisposableTest",
				displayName: "RoadRaven test Żółć",
				channel: "stable",
			};
	const properties = windowsTaskbarProperties(process.execPath, metadata);
	if (packaged) {
		const bin = win32.dirname(process.execPath);
		assert.ok(existsSync(win32.join(bin, "launcher.exe")));
		assert.ok(existsSync(win32.join(bin, "../Resources/app.ico")));
	}
	const cleanup = packaged
		? configureWindowsTaskbar(window)
		: (() => {
				setWindowProperties(window, properties);
				return () =>
					setWindowProperties(
						window,
						properties.map(([id]) => [id, null]),
					);
			})();
	// The product call above must work on a thread without a COM apartment.
	// Initialize only now so this independent reader can inspect persisted values.
	assert.ok(ole.symbols.CoInitializeEx(null, 2) >= 0);
	const iid = Buffer.from("eb8e6d88f28c46448d02cdba1dbdcf99", "hex");
	const output = Buffer.alloc(8);
	assert.equal(
		shell.symbols.SHGetPropertyStoreForWindow(window, ptr(iid), ptr(output)),
		0,
	);
	const store = Number(output.readBigUInt64LE()) as Pointer;
	const vtable = Number(read.ptr(store)) as Pointer;
	const getValue = CFunction({
		ptr: Number(read.ptr(vtable, 5 * 8)) as Pointer,
		args: ["ptr", "ptr", "ptr"],
		returns: "i32",
	});
	const release = CFunction({
		ptr: Number(read.ptr(vtable, 2 * 8)) as Pointer,
		args: ["ptr"],
		returns: "u32",
	});
	try {
		for (const [id, expected] of properties) {
			const key = Buffer.from(
				"55284c9f799f394ba8d0e1d42de1d5f300000000",
				"hex",
			);
			key.writeUInt32LE(id, 16);
			const value = Buffer.alloc(24);
			assert.equal(getValue(store, ptr(key), ptr(value)), 0);
			assert.equal(value.readUInt16LE(), 31);
			const text = Number(value.readBigUInt64LE(8)) as Pointer;
			let actual = "";
			for (let offset = 0; read.u16(text, offset); offset += 2) {
				actual += String.fromCharCode(read.u16(text, offset));
			}
			assert.equal(actual, expected);
			assert.equal(ole.symbols.PropVariantClear(ptr(value)), 0);
		}
		cleanup();
		for (const [id] of properties) {
			const key = Buffer.from(
				"55284c9f799f394ba8d0e1d42de1d5f300000000",
				"hex",
			);
			key.writeUInt32LE(id, 16);
			const value = Buffer.alloc(24);
			assert.ok(getValue(store, ptr(key), ptr(value)) >= 0);
			assert.equal(
				value.readUInt16LE(),
				0,
				"property must be VT_EMPTY before destruction",
			);
		}
	} finally {
		release(store);
		getValue.close();
		release.close();
	}
	process.stdout.write("Windows taskbar property round-trip passed\n");
} finally {
	user.symbols.DestroyWindow(window);
	ole.symbols.CoUninitialize();
	user.close();
	shell.close();
	ole.close();
}
