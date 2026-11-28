# Tagtrail – TODO Tree, FIXME Highlights & Export

Every `TODO`, `FIXME`, `BUG`, `HACK`, `XXX` and `NOTE` in your workspace, in one tree. Click to jump. Tags are highlighted in the editor, marked in the scroll bar and counted in the status bar.

![Tagtrail: TODO tree in the Explorer, tags highlighted in the editor](images/demo.png)

**No ripgrep path to break.** Tagtrail does not call a bundled search binary. It finds files through VS Code's own file APIs and reads them itself, so a moved or renamed ripgrep inside an editor update cannot leave the tree empty.

## Free

- **TODO tree** in the Explorer, grouped by file, with a count badge.
- **Live while you type**: unsaved changes update the tree; new, changed and deleted files are picked up.
- **Highlights** for each tag, with its own color in the scroll bar. Change colors with `tagtrail.colors`.
- **Your own tags**: add `REVIEW`, `OPTIMIZE` or anything else in `tagtrail.tags`.
- **Owners**: `TODO(ana): …` shows the owner.
- **Current file only** with one click.
- Tags count only inside comments: `// # /* * <!-- -- ; % ' REM`. `TODO_COUNT = 0` in code is not a tag.
- Respects `search.exclude` and `files.exclude`, and skips `node_modules`, build output, minified and binary files.

## Pro (one-time $9)

- **Group by tag or owner**: see every `FIXME` at once, or everything assigned to one person.
- **Changed in git**: show only files you changed or added since the last commit — check your own TODOs before you push.
- **Export** the tree to a Markdown checklist or a CSV for a spreadsheet or issue tracker.

## Settings

| Setting | Default | |
|---|---|---|
| `tagtrail.tags` | `TODO FIXME BUG HACK XXX NOTE` | words to find in comments |
| `tagtrail.caseSensitive` | `true` | `TODO` but not `todo` |
| `tagtrail.highlight` | `true` | editor highlights and scroll-bar marks |
| `tagtrail.colors` | built in | e.g. `{ "REVIEW": "#2f80ed" }` |
| `tagtrail.include` | `**/*` | files to scan |
| `tagtrail.exclude` | `node_modules`, `dist`, `build`, … | extra globs to skip |
| `tagtrail.maxFiles` / `tagtrail.maxFileSizeKB` | `20000` / `1024` | limits for very large repos |

## Privacy

Everything runs inside VS Code. No telemetry. The only network call is the Pro license check with Polar (our payment provider), about once a week, and only after you enter a key.

Korean UI included (한국어 메뉴 지원).

## Also from the same author

**[Docquill – Python Docstring Generator](https://marketplace.visualstudio.com/items?itemName=sukyo.docquill)** — type `"""` under a `def` and get a Google, NumPy or Sphinx docstring; it keeps the docstring in sync when you add or rename arguments. Docstrings and TODOs: the two things that drift when code changes.

**[Doxquill – Doxygen Documentation Generator for C/C++](https://marketplace.visualstudio.com/items?itemName=sukyo.doxquill)** — Doxygen comments for C, C++ and CUDA: type `/**` and press Enter; a maintained, doxdocgen-compatible successor.

## License

MIT
