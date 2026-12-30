# Homebrew store

One store made from many sources. `src/core/catalog.ts` reads and merges them,
`src/core/github.ts` collects numbers, and `src/core/homebrew.ts` installs and removes.

## Sources

Built in: SW2 Store (All NRO), dadadush, MarioMasta64, Switch2Homebrew, KaiUpdater and the two
Ouncebrew lists of hpak. Each can be
turned off. Added sources can be:

- any https address that returns JSON, a table, Markdown, a web page or text
- a GitHub repository (its catalog file, else its README list, else its own releases), user or gist
- a file on this computer

Known formats are read exactly. In anything else, the reader looks for `.nro` and `.zip` downloads
and for links to GitHub projects, with the names, versions and checksums beside them. Pages that
build their content with scripts, or that refuse automated readers, do not work.

A project that is only linked appears once GitHub's release list shows a Switch 2 program in it.

## One entry per repository

The key is the GitHub address in lower case, following renames. The newest version on offer wins.
A repository with several programs is still one entry, and the programs are listed inside it.

## Popularity

- Stars: read for many repositories at once, every 6 hours.
- Downloads: the sum over all release files of a repository, up to its newest 100 releases, once
  a day. GitHub allows 60 of these requests an hour without an account, so a first run takes a few
  hours. Until then the catalog's own number is shown, which can cover a single file only.
- A daily record gives the change over the last week. It starts on the first day of use.

Numbers from repositories that also publish for Switch 1 include those downloads.

## Apps that are already on the card

Installed lists every program in `/switch` and every plugin in `/kaihen/plugins`, whoever put it
there. An app is matched to the store by its path, by a file name that only one store app has, or by
the title inside the program. A match by title alone is only a suggestion.

A matched app is updated and removed here at once, whoever installed it. For an app without a sure match, **Choose app**
links it to a store app: that writes to `/switch/nx2upload/data/installed.json` and changes nothing else.

- An update replaces the program where it is, so shortcuts keep working. Settings files stay.
- Only the program file is known to belong to an app that something else installed. Removing it leaves its
  other files, except those that a later update wrote.
- Programs in the SD root, such as `hbmenu.nro`, are not listed: they are part of how kaiHEN starts.
