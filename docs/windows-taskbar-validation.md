# Windows taskbar relaunch — for verification

## Product behavior

Packaged Windows windows receive the following properties before being shown:

- `System.AppUserModel.RelaunchCommand`: the quoted sibling `bin/launcher.exe`.
- `System.AppUserModel.RelaunchIconResource`: the existing packaged `Resources/app.ico,0`.
- `System.AppUserModel.RelaunchDisplayNameResource`: the name from `version.json`, with the channel appended for non-stable builds.
- `System.AppUserModel.ID`, written last: `<identifier>.<channel>` from `version.json`, without a version or content hash.

The installer and updater retain the channel's `app/bin/launcher.exe` location.
Using the launcher preserves Electrobun's runtime entry point and environment.
An approved close clears the window properties with `VT_EMPTY` before closing.
Each property operation initializes COM on its calling thread and balances its
own successful initialization; an existing apartment is preserved.
Development and non-Windows window creation keep their existing behavior.

This uses the shell's window relaunch recipe for a newly created taskbar pin.
It does not rewrite Start Menu/Desktop shortcuts or existing taskbar pins.
Electrobun's installer still creates its shortcuts without an explicit AppID;
matching their identity for other shell entry points would require separate
installer integration. Existing pins that target `cottontail.exe` need to be
unpinned and recreated from the fixed running window by the user.

## Automated and disposable checks

Run from the repository root:

```powershell
bun run test:file tests/unit/bun/windowsTaskbar.test.ts tests/unit/bun/window.taskbar.test.ts tests/integration/windowsTaskbar.test.ts tests/unit/bun/closeGuard.test.ts
bun run verify
bunx fallow audit --base origin/master --no-baseline
```

The Windows integration test starts a disposable process and creates an unseen
`STATIC` HWND. It reads all four values back through `IPropertyStore`, including
Unicode text, and verifies that cleanup leaves `VT_EMPTY`. No shell pins,
shortcuts, user settings or application data are involved.
The initial product write runs before the fixture initializes COM for its
independent reader, so the test covers runtime threads without an apartment.

For a packaged-runtime check, build with `bun run --cwd packages/desktop
build:stable`. To avoid fetching a previous release for a delta patch in a local
test build, set `ROADRAVEN_UPDATE_BASE_URL` to a loopback test server first.
Extract `packages/desktop/artifacts/stable-win-x64-RoadRaven.tar.zst` to a fresh
temporary directory. Keep the built artifacts intact. In the extracted copy
only, replace `Resources/app/bun/index.js` with a bundle of
`packages/desktop/tests/fixtures/windows-taskbar-probe.ts` (`bun build`,
`--target=bun`, `--format=esm`). Set `RR_TASKBAR_PACKAGED_PROBE=1` and run that
copy's `bin/launcher.exe` hidden, from an unrelated working directory. Give the
copied `Resources/main.js` an explicit exit wrapper because Electrobun's native
event loop otherwise keeps this windowless test process alive:

```js
import { writeFileSync } from "node:fs";
import("./app/bun/index.js").then(
  () => { writeFileSync(process.env.RR_TASKBAR_PROBE_RESULT, "passed"); process.exit(0); },
  error => { writeFileSync(process.env.RR_TASKBAR_PROBE_RESULT, String(error.stack || error)); process.exit(1); },
);
```

Set `RR_TASKBAR_PROBE_RESULT` to a file in that same temporary directory.
Expected result: exit zero and `passed` in the marker file. Console mode also
prints `Windows taskbar property round-trip passed`. This checks
the shipped launcher/Cottontail, executable-relative metadata, icon and command
targets without launching RoadRaven's entry point. Repeat with a temporary path
containing spaces and Unicode, then change only the copied version/hash metadata
and repeat to check version independence. Do not run the installer on the host.

## Manual shell acceptance in Windows Sandbox or a disposable VM

These steps require a fresh desktop profile; they are not covered by the hidden
HWND tests. Use test roadmaps and a loopback update feed, not a production profile.

1. Install build A into the disposable environment. Launch it through its Start
   Menu shortcut. Verify the app loads and seed a test setting and roadmap.
2. Pin the running window's taskbar button. Inspect the new shortcut: its target
   must be `launcher.exe`, not `cottontail.exe`; its AppID must match the running
   window and its icon must resolve. Check the name and icon while the app runs.
3. Close the app normally, including an unsaved-change cancellation first. Check
   that a canceled close keeps the taskbar identity and the final close exits.
   Launch through the fresh pin with no RoadRaven process running. Verify the
   real application opens, retains the setting/roadmap, and uses the pinned
   taskbar button. Check the closed-app pin's icon and Jump List relaunch too.
4. Publish newer build B to the isolated feed and update A through the app.
   Verify B starts and preserves the test data. Close B, launch through the
   original fresh pin, and verify B opens with the same AppID and working icon.
5. Repeat for canary alongside stable. Confirm the channels have different
   AppIDs and each fresh pin launches its own channel after an update.
6. With an old pin targeting `cottontail.exe`, verify that the fix leaves it
   untouched. Unpin it manually, pin the fixed running window, and repeat step 3.

## Upstream requirements and upgrade overlap

- [RelaunchCommand](https://learn.microsoft.com/en-us/windows/win32/properties/props-system-appusermodel-relaunchcommand): requires an explicit window AppID and the paired display name.
- [AppID](https://learn.microsoft.com/en-us/windows/win32/properties/props-system-appusermodel-id): set relaunch properties before the ID.
- [Display name](https://learn.microsoft.com/en-us/windows/win32/properties/props-system-appusermodel-relaunchdisplaynameresource): supports plain text from a source without MUI resources, as used for the packaged app/channel name.
- [Icon](https://learn.microsoft.com/en-us/windows/win32/properties/props-system-appusermodel-relaunchiconresource): supports an ICO path and index.
- [Window property store](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shgetpropertystoreforwindow): values take effect immediately without `Commit`; remove them before destroying the window.
- [COM initialization](https://learn.microsoft.com/en-us/windows/win32/api/combaseapi/nf-combaseapi-coinitializeex): balance successful calls (including `S_FALSE`) with `CoUninitialize`; `RPC_E_CHANGED_MODE` means an existing apartment has a different mode.
- [Electrobun 2.0.1 launcher](https://github.com/blackboardsh/electrobun/blob/v2.0.1/package/src/launcher/main.zig): supplies the main script and runtime environment.
- Electrobun [2.0.8 Windows native wrapper](https://github.com/blackboardsh/electrobun/blob/v2.0.8/package/src/native/win/nativeWrapper.cpp), [configuration](https://github.com/blackboardsh/electrobun/blob/v2.0.8/package/src/config/ElectrobunConfig.ts) and [shortcut creator](https://github.com/blackboardsh/electrobun/blob/v2.0.8/package/src/extractor/main.zig) still lack an AppUserModelID/relaunch implementation. This fix stays on 2.0.1 and does not change dependencies. Re-run these checks after an Electrobun upgrade; the 2.0.8 upgrade alone does not supply this fix.
