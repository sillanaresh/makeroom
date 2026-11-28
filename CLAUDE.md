# Working on makeroom

makeroom is a terminal app for macOS. It measures the whole disk, sorts everything into five groups, explains each item in one plain line, and clears only what the user picks and confirms. It is published on npm, so anyone can run `npx makeroom`.

Read `README.md` first for what users see.

## Run it

```bash
npm install                      # installs TypeScript and builds dist/
npm test                         # builds, then runs the tests on a pretend home folder
npm run typecheck
node bin/makeroom.js --demo      # a made-up Mac, so nothing is read or changed
node bin/makeroom.js --dry-run   # macOS only: a real scan, but clearing only pretends
node bin/makeroom.js --plain     # macOS only: prints a text summary and exits
node dist/dev/snapshot.js out/   # draws demo screens to HTML files
node dist/dev/smoke.js           # macOS only: a real scan, then a dummy file to the Trash and back
npm run media                    # remakes the video, the GIF and the pictures in docs/
```

`npm run media` needs ffmpeg and Google Chrome, Chromium, Microsoft Edge or Brave.

When you give commands to someone to paste into zsh, do not put `# comments` after them. zsh passes the `#` along as words.

## Where it runs

- macOS: everything works, including the real scan.
- Linux, e.g., a cloud machine: `npm install`, `npm test`, `--demo` and the snapshot script work. The real scan needs macOS tools (`diskutil`, `xcrun simctl`, `lsappinfo` and `/usr/bin/trash`), so it refuses to start without `--demo`.

## Rules that must not break

These rules are why people can trust makeroom. Every change must keep them.

1. Scanning only reads. Nothing changes until the review screen and the `y` key.
2. Never run a real clean on someone's Mac without asking first. Use `--dry-run`, `--demo` or the test fixture.
3. `assertRemovable` in `src/core/clean.ts` is the last check before anything is removed. The path must be absolute and normalized, inside the home folder, at least two folders deep, not a link, and not reached through a link. Do not loosen it.
4. A build folder such as `node_modules` counts as safe only when all of these are true:
   - The file that shows what made it sits next to it, e.g., `package.json`.
   - git ignores it.
   - git tracks nothing inside it.
   - No program is running in the project.
5. Every item is checked again right before removal, even in a dry run. Anything that changed is skipped.
6. Only things that come back by themselves are deleted. Everything else goes to the Trash. Tools are cleared with their own commands, e.g., `npm cache clean`.
7. Never touch Desktop, Documents, Movies, Music, Pictures, `com.apple.*` caches, anything outside the home folder, or anything on the keep list.
8. No AI, no account, no network and no runtime dependencies. It must work in the Terminal app that comes with macOS.
9. Tests must never touch the real Trash or real files. `cleanItems` takes a `trash` function for this.
10. The demo and the pictures use made-up names. Never put real project names in them.

## Map of the code

| Path | What it does |
|---|---|
| `bin/makeroom.js` | Entry point. Checks the Node version, then loads `dist/cli.js`. |
| `src/app-info.ts` | The name and data folder (`~/.makeroom`). The version comes from `package.json`. |
| `src/cli.ts` | Flags, commands, help text, and the choice between the full screen app and plain output. |
| `src/plain.ts` | `--plain`, `--json`, `history` and `undo` output. |
| `src/core/disk.ts` | Disk size and free space from `diskutil`, with a `statfs` fallback. |
| `src/core/scan.ts` | Measures folders with `du`, many at once. Slow folders are split into subfolders and added back up. |
| `src/core/rules.ts` | Known caches, tools and build folders, with the plain text for each, and the hidden folders where AI agents keep copies of projects. Most new features start here. |
| `src/core/classify.ts` | Turns measurements into items and groups. |
| `src/core/checks.ts` | git checks, running programs (`lsof`) and open apps (`lsappinfo`). |
| `src/core/clean.ts` | Checks again and removes, with the safety rules. Records where things went in the Trash. |
| `src/core/undo.ts` | Puts back what the last clean moved to the Trash. Never overwrites. |
| `src/core/store.ts` | The keep list and the history of cleans in `~/.makeroom`. |
| `src/core/demo.ts` | The made-up Mac used by `--demo`, the tests and the pictures. |
| `src/ui/app.ts` | Screen state, keys and drawing. Screens: scan, home (the answer), explore (everything), map, review, clean, help and error. |
| `src/ui/copy.ts` | All the words users see. Change wording here. |
| `src/ui/style.ts` | Colors, with fallbacks for 256 and 16 colors and `NO_COLOR`. |
| `src/ui/screen.ts` | Rows of colored text, the renderer that only redraws changed lines, and HTML output for pictures. |
| `src/ui/widgets.ts` | The disk bar, line bars, big digits and the spinner. |
| `src/ui/map.ts` | The treemap layout and the grid it is drawn on. |
| `src/ui/tui.ts` | Terminal setup: alternate screen, raw keys, mouse, resize, and restoring the terminal on exit. |
| `src/dev/` | Tools for development only: snapshots, the media script and the music for the video. They are not in the npm package. |
| `src/test/` | `fixture.ts` builds a pretend home folder with every hard case. `core.test.ts` covers rules, removal and undo. `ui.test.ts` covers keys, selection and layout. |

## Writing

All text that people read follows one plain style. This covers the screen, the README, commit messages and comments.

- Use simple, everyday words and complete sentences.
- Do not use em dashes or en dashes anywhere.
- Use a colon only to introduce a list.
- Do not use jargon. If a technical word is needed, explain it once.

## Releasing

1. Bump `version` in `package.json`, then commit.
2. Tag the commit, e.g., `git tag v0.2.0`, and push the commit and the tag.
3. `.github/workflows/release.yml` runs the tests and stages the release with `npm stage publish`. GitHub can only stage a release, not publish it.
4. The owner approves the staged release on npmjs.com with two-factor authentication. Only then can people install it.
5. Update the Homebrew formula in the `sillanaresh/homebrew-tap` repo: set `url` to the new npm tarball and `sha256` to its checksum (`curl -sL <url> | shasum -a 256`), then push. Test with `brew reinstall sillanaresh/tap/makeroom`.

`npm pack --dry-run` should list about 29 files at about 60 kB, with no tests and nothing from `src/dev`.

## Before you finish a change

- `npm test` passes and `npm run typecheck` is clean.
- If you changed the screen, look at it at 80×24 and at a wide size, e.g., with the snapshot script. Then run `npm run media` so the README matches.
- On a Mac, `node bin/makeroom.js --dry-run` reaches the end with nothing removed and the terminal restored.
