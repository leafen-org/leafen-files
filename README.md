# File Collection

Every file you put in [Leafen](https://github.com/leafen-org/leafen)'s pages,
images too, in one place — as an app on Leafen's app platform. Each file links
to its page; tag files, narrow and group them by tag, kind or page, and put a
view of them on any page. Everyone sees only the files they can see: the app
reads them from Leafen as the person looking, each time.

![Every file of a workspace, each with its page and tags](screenshots/desktop-1.png)

| On a phone | Pictures in a grid |
|---|---|
| ![The list of files on a phone](screenshots/mobile-1.png) | ![Images in a grid on a phone](screenshots/mobile-2.png) |

![Files in a grid, grouped by page](screenshots/desktop-2.png)

## Install

Only a server's administrator installs an app. In Leafen, go to Server admin ›
Apps › Add app, then ⋯ and either:

- **Install from GitHub** — give `leafen-org/leafen-files`; Leafen reads the
  newest release, shows what the app asks for, and installs it when you say so.
- **Install from file** — download `files-<version>.zip` from this repository's
  releases, check it against the release's `SHA256SUMS`, and choose the file.

Each person allows it to read their pages the first time they open it; it
changes no page and reaches nothing outside Leafen.

## Using it

- **The app's page** lists the files of a workspace you can see, newest first:
  find them by name, narrow them to documents, images, videos, audio or other
  files, to a tag or to a page, group them by tag, kind or page, and see them as
  a list or a grid. A file's page opens from its line. Pictures show as small
  previews, and a film as its still where its page has one.
- **Tags**: press + on a file to tag it, × to take a tag off. A file with more
  than one tag shows its first and +n for the rest, so its name keeps its line:
  point at +n to read them all, press it to see them all, each with its ×.
  Tags are the workspace's: anyone who can see a file sees and changes its
  tags, and nobody sees a tag on a file they can't see.
- **On a page**: type `/Files view` in a page. One who may edit the page sets
  what the view shows — a kind, a tag, this page's files only, a grouping, list
  or grid — under ⚙; everyone who opens the page sees it with the files they
  can see.

## Build

    ./scripts/build.sh          # dist/files-<version>.zip, with Leafen's `leafen` (or LEAFEN=<path>) and Go 1.24+

A release is made from its tag (`./scripts/release.sh v1.0.0`, with `KEY` the
signing key the manifest names): the package, signed, and its `SHA256SUMS`.

## How it works

The worker (`worker/main.go`) asks Leafen's list of a workspace's files as the
person (`GET /api/leafen/v1/workspaces/{id}/documents`), a hundred at a time,
newest first, narrowed by kind, page, words or the files of a tag, any of them
together. A tag's files are asked for by their blocks and put in that order
among all of them; a tag on more than 1,000 files is read along Leafen's list
instead, keeping the tag's files as it goes. Each tag's count is of the files
the person can see: a run of the worker asks for the tagged blocks a hundred
at a time, up to a thousand, and the screen asks on from where it stopped
until every one is counted. The app keeps tags alone, by the file's block, in
its own data (`data/1.sql`) — never a file's or a page's name — so what it
shows always comes from what the person can see now. The
screen (`ui/app.js`) is the app's page and, in a page, its block; it shows a
picture's 512-pixel copy through the SDK's `fileURL`, which Leafen reads as
the person looking, the way they would download it. Its words are in
`ui/locales/`, one file for each of the 58 languages Leafen speaks, read
through the SDK's `words()` in the person's language. The worker refuses with
a short code and its values (`{"refused": "tagsMax", "count": 20}`), which the
screen says in those words, under `refused`.

Licensed under the Apache License 2.0 (`LICENSE`, `NOTICE`).
