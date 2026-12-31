---
title: Mac test kit
nav_order: 10
layout: default
---

# Try RoadRaven on your Mac

Thank you for helping. This takes about five minutes. RoadRaven is a desktop app that shows a plan as a tree. Nobody on the project owns a Mac, so what you see matters.

You need macOS 14 (Sonoma) or newer, on Apple Silicon (M1 or later) or Intel. You need no account and no password.

## 1. Install

Open **Terminal** (press `⌘ Space`, type `Terminal`, press Return). Paste this line and press Return:

```bash
curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/install.sh | sh
```

It downloads about 180 MB, puts RoadRaven in your Applications folder and starts it.

## 2. Check these things

Write down the number of anything that goes wrong, with a few words.

1. RoadRaven opened by itself, and macOS showed no warning.
2. A welcome box is there. Click **Skip setup**.
3. Click **Hello World** under "Try a sample". A tree of cards appears.
4. Move around with two fingers on the trackpad, and pinch to zoom. It feels smooth.
5. Click a card, press Return, type a name, press Return again. The card has the new name.
6. Press `⌘ F`, type `First`. The card is found. `⌘ A`, `⌘ C`, `⌘ V` work in that box.
7. Press `⇧ ⌘ S`, choose the Desktop, save. The file is there.
8. Press `⌘ N`, add a card, then press `⌘ Q`. RoadRaven asks before it throws your work away.
9. Quit. Open RoadRaven again from Applications. Your saved file is back.
10. Text is sharp, nothing is cut off, and the icon in the Dock looks right.

## 3. Send one file back

Paste this in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/Shuffzord/RoadRaven/master/scripts/macos/collect-logs.sh | sh
```

It puts `RoadRaven-report.txt` on your Desktop and sends nothing by itself. The file holds your Mac's model, the macOS version and RoadRaven's log. It has no contents of your plans, and your user name is taken out. File names of plans you opened are in it.

Please send that file, your notes from step 2, and a screenshot of anything odd (`⇧ ⌘ 4`).
