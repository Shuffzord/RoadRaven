---
title: Share links
nav_order: 10
layout: default
---

# Share a roadmap as a link

**Share** in the top bar, or **File > Copy Share Link…**, makes a link that holds
the open roadmap. Both are in the desktop app and in the browser tab. Whoever
opens the link sees the roadmap in their browser, read-only, with nothing
installed. They can pan, zoom, fold, open a
card and read its notes, and download the roadmap as a file.

**Anyone who has the link can read it, and you cannot take it back.** The
roadmap is inside the link, behind the `#`. A browser does not send that part
to a server, so nothing is uploaded. The chat or mail you send the link
through does see it.

The link is a copy from that moment. It does not update.

## What goes in

Titles, statuses, types, the tree, and links to branches and pull requests
always go in. You choose the rest:

| Box | At first | What it holds |
|---|---|---|
| Include notes | on | The notes of each card |
| Include checks | on | The commands and file names of each check, the commits it counts from, and the reason an agent gave when it changed a protected test. Also the last result: passed or failed, at which commit, and when. Not its output. |
| Include other tool data (metadata) | off | What agents and tools keep on the cards, and the dates of each card and link |

What you leave out is not in the link, and the page tells the reader that it
was left out. Checks never run on that page: it shows the result you had.

## How big

- Above 2,000 characters the dialog says that the link is too long for some
  chat apps. Discord is one. Leaving notes out often helps.
- Above 16,000 characters there is no link. Share by address instead.

In the longer samples a card with its notes takes about 80 to 200 characters.
The page opens roadmaps of up to 2 MB, 3,000 cards and 200 statuses or types, in
a link or by address. Notes longer than 10,000 characters, or nested very
deeply, appear there as plain text.

## By address

If the roadmap file is public on the web, put its address behind `?url=`:

```
https://shuffzord.github.io/RoadRaven/view/?url=https://github.com/Shuffzord/RoadRaven/blob/master/samples/gsd-roadmap.json
```

This form shows the file as it is when the page opens, and is not bound to
16,000 characters. The page reads that one file, without cookies. The address
has to start with `https://`, and its host has to let other web pages read its
files:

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

## What a stranger's link can do

The page treats every roadmap as untrusted. It is checked before it is shown,
nothing in it runs, and only the address in `?url=` is fetched, and where that
host redirects it to, over `https://`. The page names the host that answered. Pictures in
notes appear as links, so reading a note contacts nobody.
