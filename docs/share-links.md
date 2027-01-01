---
title: Share links
nav_order: 10
layout: default
---

# Share a roadmap as a link

![Share in the top bar, the dialog with what goes into the link, and the same roadmap open in a browser from that link](../screenshots/share-link/flow.gif)

**Share** in the top bar, or **File > Copy Share Link…**, makes a link that holds
the open roadmap. Both are in the desktop app and in the browser tab. Whoever
opens the link sees the roadmap in their browser, read-only, with nothing
installed. They can pan, zoom, fold, open a card and read its notes, and
download the roadmap as a file. The page opens as many levels as can be read at
once on that screen. The number on a card opens one more level, and **Open all
cards** opens the rest. On an upright screen,
such as a phone, the tree runs from left to right; a button turns it.

**Anyone who has the link can read it, and you cannot take it back.** The
roadmap is inside the link, behind the `#`. A browser does not send that part
to a server, so nothing is uploaded. The chat or mail you send the link
through does see it.

The link is a copy from that moment. It does not update.

With a card selected, you can also share **only that card and what is under
it**. The link then has that card as its root and its name, and the page says
that it is one part of a larger roadmap. This is not offered for a card whose id
another card has too.

**Preview** opens the link in your browser, as the reader will see it.

Chats that show a picture beside a link show the same one for every share link,
a sample on the canvas: what is behind the `#` never reaches them.

## What goes in

The title, the tree, every card's title, id, status and type, and the lists of
statuses and types always go in. You choose the rest:

| Box | At first | What it holds |
|---|---|---|
| Include notes | on | The notes of each card |
| Include checks | on | The commands, file names and branch names of each check, the commits it counts from, and the reason an agent gave when it changed a protected test. Also the last result: passed or failed, at which commit, and when. Not its output. |
| Include branch and pull request links | on | The repository, branch and pull request of each card |
| Include other tool data (metadata) | off | What agents and tools keep on the cards, and the dates of each card and link |

The dialog shows on how many cards each part is, and how many characters it
adds. What you leave out is not in the link, and the page tells the reader that
it was left out. Checks never run on that page: it shows the result you had.

A roadmap with several separate trees goes in whole, and the page draws only the
first, as RoadRaven does. The dialog and the page both say so.

Without the other tool data, cards with an automatic id (a UUID) get a short one,
`n1`, `n2` and so on, unless a note or a check names the id.

## How big

A link holds up to 16,000 characters. The roadmap is packed tightly, so that is
a lot. With notes and checks, and without other tool data:

| Sample | Cards | Link | Without notes |
|---|---|---|---|
| A plan of 15 to 20 cards without notes | 15 to 20 | 440 to 540 | the same |
| [Reading plan](https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/parenting-roadmap.json) | 55 | 8,200 | 1,500 |
| [Project](https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/gsd-roadmap.json) | 152 | 15,500 | 3,500 |

- Above 2,000 characters the dialog says that the link is too long for some
  chat apps. Discord is one.
- Above 16,000 characters there is no link. The dialog says by how much, if it
  is not far over, and offers in one click to leave out what makes it fit, or to share only the
  selected card's branch. To share everything, send a file or share by address.

The page opens roadmaps of up to 2 MB, 3,000 cards and 200 statuses or types
with names of up to 250 characters, from a link, a file or an address. Notes longer than 10,000 characters, or nested very deeply,
appear there as plain text.

## As a file

Anybody can open a `roadmap.json` of up to 2 MB on the viewer's page,
<https://shuffzord.github.io/RoadRaven/view/>: with **Open a file**, or by
dropping it on the page. The file is read in that tab and not uploaded.

When a roadmap is too big for a link, **Save a file to send** in the dialog
writes one with your choices applied. Your open roadmap stays as it is. Send the
file together with that address. Results of checks are not in the file: a
roadmap file has no place for them.

## By address

If the roadmap file is public on the web, put its address behind `?url=`:

```
https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/gsd-roadmap.json
```

This form shows the file as it is when the page opens, and takes files of up to
2 MB. The page reads that one file, without cookies. The address has to start
with `https://`, and its host has to let other web pages read its files:

| Host | Works |
|---|---|
| A public GitHub repository: the page of the file, or its raw address | yes |
| GitHub Pages | yes |
| Bitbucket, raw address | yes |
| GitLab, raw address | no: GitLab does not let other pages read it |

When a host refuses, the page says so and names it. Unlike a link that holds
the roadmap, this form shows the file's address to GitHub, which serves the
page, and the visitor's browser contacts the host of the file.

Parts of a roadmap that are kept in other files (`$ref`) are not read. The page
says how many there are. A link made in RoadRaven does hold them, because
RoadRaven has them open.

## What a stranger's link or file can do

The page treats every roadmap as untrusted. It is checked before it is shown,
nothing in it runs, and only the address in `?url=` is fetched, and where that
host redirects it to, over `https://`. The page names the host that answered.
Pictures in notes appear as links, so reading a note contacts nobody.

## The format

After `#v1.` comes, in base64url, two check bytes and the roadmap as compact
JSON, packed with [brotli](https://www.rfc-editor.org/rfc/rfc7932). People keep
links, so this format does not change. A new one would get a new prefix, and the
page would go on reading `#v1.`.
