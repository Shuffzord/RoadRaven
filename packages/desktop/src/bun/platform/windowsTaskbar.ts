import type { Pointer } from "bun:ffi";
import { readFileSync } from "node:fs";
import { win32 } from "node:path";

type TaskbarMetadata = {
	identifier: string;
	displayName: string;
	channel: string;
};

// PKEY_AppUserModel_* share this format ID. ID (5) must be written last:
// https://learn.microsoft.com/windows/win32/properties/props-system-appusermodel-id
const propertyFormat = Buffer.from("55284c9f799f394ba8d0e1d42de1d5f3", "hex");

export function windowsTaskbarProperties(
	executable: string,
	metadata: TaskbarMetadata,
): [number, string][] {
	const bin = win32.dirname(executable);
	return [
		[2, `"${win32.join(bin, "launcher.exe")}"`],
		[3, `${win32.join(bin, "../Resources/app.ico")},0`],
		[
			4,
			metadata.channel === "stable"
				? metadata.displayName
				: `${metadata.displayName} (${metadata.channel})`,
		],
		[5, `${metadata.identifier}.${metadata.channel}`],
	];
}

/** Set explicit window identity so pins relaunch Electrobun, not its JS runtime. */
export function configureWindowsTaskbar(window: Pointer | null): () => void {
	if (!window) throw new Error("Windows taskbar: missing HWND");
	// Resolve from the runtime executable, never cwd or a version/hash directory.
	const resources = win32.join(win32.dirname(process.execPath), "../Resources");
	const metadata = JSON.parse(
		readFileSync(win32.join(resources, "version.json"), "utf8"),
	) as TaskbarMetadata;
	const properties = windowsTaskbarProperties(process.execPath, metadata);
	setWindowProperties(window, properties);
	// Microsoft requires VT_EMPTY before destroying the HWND to free shell resources.
	return () =>
		setWindowProperties(
			window,
			properties.map(([id]) => [id, null]),
		);
}

export function setWindowProperties(
	window: Pointer,
	properties: [number, string | null][],
): void {
	// Loaded only for packaged Windows windows. Cottontail implements bun:ffi.
	const { CFunction, dlopen, ptr, read } =
		require("bun:ffi") as typeof import("bun:ffi");
	const shell = dlopen("shell32.dll", {
		SHGetPropertyStoreForWindow: {
			args: ["ptr", "ptr", "ptr"],
			returns: "i32",
		},
	});
	const ole = dlopen("ole32.dll", {
		CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
		CoUninitialize: { args: [], returns: "void" },
	});
	const initialized = ole.symbols.CoInitializeEx(null, 2);
	const iid = Buffer.from("eb8e6d88f28c46448d02cdba1dbdcf99", "hex"); // IID_IPropertyStore
	const output = Buffer.alloc(8);
	const check = (result: number) => {
		if (result < 0) {
			throw new Error(
				`Windows taskbar HRESULT 0x${(result >>> 0).toString(16)}`,
			);
		}
	};
	try {
		// RPC_E_CHANGED_MODE means this thread already has a different apartment.
		if (initialized !== -2147417850) check(initialized);
		check(
			shell.symbols.SHGetPropertyStoreForWindow(window, ptr(iid), ptr(output)),
		);
		const store = Number(output.readBigUInt64LE()) as Pointer;
		const vtable = Number(read.ptr(store)) as Pointer;
		const setValue = CFunction({
			ptr: Number(read.ptr(vtable, 6 * 8)) as Pointer,
			args: ["ptr", "ptr", "ptr"],
			returns: "i32",
		});
		const release = CFunction({
			ptr: Number(read.ptr(vtable, 2 * 8)) as Pointer,
			args: ["ptr"],
			returns: "u32",
		});
		try {
			for (const [id, value] of properties) {
				const key = Buffer.alloc(20);
				propertyFormat.copy(key);
				key.writeUInt32LE(id, 16);
				const variant = Buffer.alloc(24); // x64/arm64 PROPVARIANT, VT_LPWSTR
				const text =
					value === null ? null : Buffer.from(`${value}\0`, "utf16le");
				if (text) {
					variant.writeUInt16LE(31);
					variant.writeBigUInt64LE(BigInt(ptr(text)), 8);
				}
				check(setValue(store, ptr(key), ptr(variant)));
			}
		} finally {
			release(store);
			setValue.close();
			release.close();
		}
	} finally {
		if (initialized >= 0) ole.symbols.CoUninitialize();
		ole.close();
		shell.close();
	}
}
