# makeroom

makeroom shows you what is filling your Mac and clears what is safe to clear. It runs in the Terminal app that comes with macOS.

```bash
npx makeroom
```

![makeroom scanning a Mac, showing the answer, the full list, the map, and clearing](docs/demo.gif)

## What makeroom is

A Mac fills up with files that you never chose to keep. Xcode keeps copies of simulators and debug files. Every JavaScript and Rust project keeps its own build folders. AI coding agents such as Codex, Claude Code and Cursor make a copy of the project for each task, and every copy gets its own build folders too. Tools like npm and Homebrew keep caches of everything they download. Apps keep caches too. macOS shows most of this as "System Data", and it does not tell you what it is.

makeroom measures your whole disk in a few seconds. Then it tells you first how much space you can get back safely. Everything in that number comes back by itself when it is needed, so clearing it does not break anything. You can look at every item before anything is removed, and nothing is removed until you press `y`.

makeroom has no AI and needs no account. It never uses the internet, and it has no dependencies. It is one small package that runs with the Node.js you already have.

## Who it is for

- Developers whose disk keeps filling up with build folders, caches, simulators and Xcode files.
- People who run AI coding agents, which leave a copy of the project behind for each task.
- Anyone who sees a large "System Data" number in macOS settings and wants to know what is in it.
- Anyone who wants to free space without deleting their own files by mistake.

## What happens when you run it

### 1. The scan

makeroom reads your disk and counts up as it goes. Scanning only reads. It does not change anything. On a Mac with about 230,000 folders, the scan takes about 6 seconds.

### 2. The answer

The first screen gives you the answer in one number. It shows how much free space you have now, and how much you will have after clearing. Under that, it lists what the space is, grouped into plain kinds, e.g., "Build folders in your projects". It also tells you what it left out and why, e.g., a project that is in use right now.

![The answer screen](docs/answer.png)

Press `enter` to review and clear. Press `e` to see everything first.

### 3. Everything

Press `e` to see every item on your disk, sorted into five groups. Move with the arrow keys. When you move to an item, makeroom explains what it is, how it comes back if you remove it, and the checks it made, e.g., "ignored by git".

![Everything, sorted into five groups](docs/everything.png)

Items in "Your call" are not selected for you. makeroom asks you a plain question instead, e.g., "Do you still use these models?". Press `space` to select an item, or `k` to keep it forever.

![An item that is your call](docs/your-call.png)

### 4. The map

Press `m` to see your whole disk as a map. Every box is sized by the space it takes and colored by its group. Free space is a box too. Move between boxes with the arrow keys and press `space` to select one.

![The map of the whole disk](docs/map.png)

### 5. Review and clear

Press `enter` to see exactly what will happen to each item before anything changes. Then press `y` to clear.

![The review screen](docs/review.png)

When it finishes, makeroom shows how much space it freed. It measures this on the disk itself, so the number is what you actually got back.

![The finish screen](docs/done.png)

### 6. Undo

If you change your mind, run `makeroom undo`. It puts back everything the last clean moved to the Trash.

## The five groups

| Group | What it means | Selected for you? |
|---|---|---|
| ● Safe to clear | Comes back by itself when it is needed, e.g., build folders, download caches, extra simulator copies and app caches. | Yes |
| ◐ Your call | Does not come back by itself, or makeroom cannot be sure, e.g., AI models, older simulators, installers and the Trash. | No |
| ○ Keep | Yours or in use, e.g., your files, your apps, app data, and anything on your keep list. | Never |
| ◌ macOS | The system itself. Only macOS can manage this space. | Never |
| ◇ Hidden | Space that macOS does not let makeroom read, e.g., Photos, Messages and Mail. | Never |

## Why you can trust it

- Scanning only reads. Nothing changes until you review the list and press `y`.
- A build folder such as `node_modules` or `target` only counts as safe when all of these are true:
  - The file that shows what made it sits next to it, e.g., `package.json` next to `node_modules`.
  - git ignores the folder.
  - git tracks no file inside it.
  - No program is running inside the project.
- makeroom skips the caches of apps that are open.
- Right before it removes anything, makeroom checks each item again. If anything changed since the scan, it skips that item.
- Tools are cleared with their own commands, e.g., `npm cache clean` and `xcrun simctl`. makeroom does not delete their folders behind their back.
- makeroom only deletes things that come back by themselves. Everything else goes to the Trash, so you can drag it back or run `makeroom undo`.
- makeroom never touches these:
  - Your Desktop, Documents, Movies, Music and Pictures.
  - Apple's own caches.
  - Anything outside your home folder.
  - Anything on your keep list.
- Every clean is saved to `~/.makeroom/history`, so you can always see what happened.

## Keys

| Key | What it does |
|---|---|
| `enter` | Review what is selected. |
| `e` | See everything, from the first screen. |
| `m` | Open the map of your disk. |
| `↑` `↓` | Move. |
| `←` `→` or `1` to `5` | Switch between groups. |
| `space` | Select or unselect. |
| `a` | Select the whole group. |
| `k` | Keep forever, so makeroom never suggests it again. |
| `u` | Take it off your keep list. On the finish screen, undo the clean. |
| `o` | Show it in Finder. |
| `y` | Clear, on the review screen. |
| `esc` | Go back. |
| `r` | Scan again. |
| `?` | Help. |
| `q` | Quit. |

The mouse works too. Click a row to move to it, and click it again to select it.

## Commands

```bash
makeroom              # scan your Mac and choose what to clear
makeroom --dry-run    # the same, but clearing only pretends
makeroom --demo       # a made-up Mac, so nothing is read or changed
makeroom --plain      # print a text summary and exit
makeroom --json       # print the summary as JSON and exit
makeroom history      # show what past cleans removed
makeroom undo         # put back what the last clean moved to the Trash
```

You can run any of these with `npx`, e.g., `npx makeroom --demo`.

## See everything with Full Disk Access

macOS hides some folders from every app until you allow it, e.g., Mail, Messages and Photos. makeroom shows that space under Hidden. To see inside it, open System Settings, then Privacy and Security, then Full Disk Access, and turn on your terminal app. In makeroom, go to Hidden and press `a` to open that setting.

## What it looks for

| Kind | Examples |
|---|---|
| Build folders in your projects | `node_modules`, `target`, `.next`, `dist`, `build`, `.venv`, `Pods`, `.gradle`, `.dart_tool` |
| Copies of projects made by AI agents | Build folders in the copies that Codex, Claude Code, Cursor, OpenCode and Conductor make for each task |
| Download caches | npm, npx, pnpm, Yarn, Bun, uv, pip, Homebrew, Cargo, Gradle, Go, CocoaPods |
| Xcode | DerivedData, iPhone debug files, simulator caches, old simulator devices, extra simulator copies, archives |
| Downloaded models and browsers | LM Studio, Hugging Face, Whisper, Playwright, Puppeteer |
| Everyday clutter | App caches, logs, installers in Downloads, the Trash, iPhone backups |

## Privacy

makeroom never connects to the internet. It sends nothing anywhere. It has no account and no tracking.

It writes to one folder, `~/.makeroom`. That folder holds your keep list and the history of your cleans. To remove every trace of makeroom, delete that folder.

## How it works

This section is for people who want to know what happens inside.

### The parts

makeroom is written in TypeScript and compiled to plain JavaScript. It uses only Node.js and tools that come with macOS. The code is split into a core that measures and decides, and a screen that draws and reads keys.

| Part | What it does |
|---|---|
| `src/core/scan.ts` | Measures folders with `du`, many at a time. |
| `src/core/rules.ts` | The list of known caches, tools and build folders, with the plain text for each one. |
| `src/core/classify.ts` | Turns the measurements into items and sorts them into the five groups. |
| `src/core/checks.ts` | Asks git about build folders, and finds running programs and open apps. |
| `src/core/clean.ts` | Checks each item again and removes it, with every safety rule. |
| `src/core/undo.ts` | Puts things back from the Trash. |
| `src/ui/` | The screen: drawing, colors, the disk bar, the map and the keys. |

### Measuring the disk

makeroom asks macOS for the size of the disk and how much is free, with `diskutil`. Then it measures folders with `du`, the tool that comes with macOS. `du` counts the space that files take on the disk. It counts a file with several hard links only once, and it stays on one disk.

makeroom runs several `du` processes at the same time, one for each top folder in your home folder and in `~/Library`. A few folders are much slower to measure than the rest, e.g., `/Applications`, which holds Xcode. makeroom splits those into their subfolders and measures the subfolders at the same time. Then it adds the totals back up. On a test Mac, the measuring time went from 9.7 seconds to 5.8 seconds, and the totals were the same.

Measuring takes most of the time, so the other checks run while it measures: reading the disk, asking `lsof` which programs are running, asking which apps are open, and asking Xcode about simulators. Once the measuring ends, the rest takes less than a tenth of a second. makeroom keeps the size of every folder of 64 kB or more. Smaller folders deep down still count toward the folder they are in, but are not kept one by one, which keeps memory use under about 100 MB.

### Deciding what is safe

Known caches and tools are listed in `rules.ts` with their exact paths. Build folders are found by name, e.g., `node_modules`, and makeroom checks each one with git and with the list of running programs. makeroom skips hidden folders such as `~/.nvm`, because those belong to tools. The exception is the hidden folders where AI agents keep their copies of projects, e.g., `~/.codex/worktrees` and `.claude/worktrees` inside a project. Each copy is a git worktree, so it gets the same git checks as any other project, and a copy that an agent is working in right now is skipped. It finds running programs with `lsof`, and open apps with `lsappinfo`. If `lsof` cannot answer, makeroom counts every project as in use, so it never guesses that nothing is running. It reads the simulators with `xcrun simctl`. It keeps the newest copy of each simulator and offers the extra copies.

### Removing things safely

Right before removing an item, makeroom checks it again. It asks git again and looks for running programs again. It also reads your keep list again. Then every path must pass one last check before anything is removed. The path must be:

- Absolute, with no `..` in it.
- Inside your home folder, and at least two folders deep.
- Not a link, and not reached through a link.

Things that come back by themselves are deleted. Tools are cleared with their own commands. Everything else goes to the Trash with the `trash` command that comes with macOS. makeroom records where each item went in the Trash, which is how `makeroom undo` can put it back. Undo never overwrites anything. If a new file sits where the old one was, undo leaves both alone.

After clearing, makeroom waits until the free space on the disk stops changing, and then it reports the difference. It waits because macOS frees space a moment after files are removed.

### Drawing the screen

makeroom draws the screen itself, with no library. It keeps the whole screen in memory, compares it with the last frame, and only sends the lines that changed. It wraps each update so the terminal draws it all at once, and the screen does not flicker. It picks colors to suit your terminal. It uses full color where the terminal supports it, and fewer colors where it does not, e.g., Apple's Terminal. It respects the `NO_COLOR` setting. It paints its own background, so it looks the same with a light or a dark terminal theme.

The disk bar is made of braille characters, which every Mac terminal can show. The large numbers are drawn with box drawing characters. The map uses a layout called a squarified treemap. It keeps the boxes close to square, so you can read their labels.

### Size and speed

- The package is about 60 kB and has no dependencies.
- makeroom starts in about 50 milliseconds.
- The scan of a full Mac takes about 6 seconds, and the app uses less than about 100 MB of memory.

### Tests and releases

The tests build a pretend home folder with every hard case, e.g., a build folder that git tracks, a project outside git, and a link to a build folder. They check that only the right things are removed. They use a pretend Trash, so running them never touches your own Trash. GitHub runs the tests on a Mac for every change.

GitHub also runs a check on real Macs for every change, on Apple silicon and on Intel. It scans the whole disk, then moves a dummy file it made to the Trash and puts it back with undo. On Macs before macOS 15, which have no `trash` command, makeroom moves things into the Trash folder itself. The check tests that way too.

Releases go through three steps:

1. The owner pushes a version tag to GitHub.
2. GitHub runs the tests on a Mac, builds the package, and stages it on npm. npm trusts this GitHub workflow directly, so no password or token is stored anywhere.
3. The owner approves the staged release on npmjs.com with two-factor authentication. Only then can people install it.

Each release is signed, so anyone can check which commit it was built from. Even if someone took over the GitHub repository, they could not publish a release without the owner's approval.

## Questions

### What is the difference between npx, npm and brew?

npm is where JavaScript packages live, and it is also the tool that installs them. `npx makeroom` downloads makeroom, runs it, and leaves nothing installed. If you want the `makeroom` command to stay, install it once with `npm install -g makeroom`.

If you don't have Node.js, you can install makeroom with Homebrew, which installs Node.js for you:

```bash
brew install sillanaresh/tap/makeroom
```

A shorter `brew install makeroom` will work once makeroom is part of Homebrew's main collection.

### Does it work in Apple's Terminal?

Yes. makeroom was made for it first. It also works in other terminals, e.g., iTerm2 and Ghostty.

### Why does it not clear the Hidden space?

macOS protects that space, and most of it is your own data, e.g., Photos and Messages. makeroom shows it so you know where your space is. It never removes it.

### Can I try it without any risk?

Yes. `npx makeroom --demo` uses a made-up Mac and reads nothing. `npx makeroom --dry-run` scans your real Mac, but clearing only pretends.

## Requirements

- macOS, on Apple silicon or Intel.
- Node.js 20.11 or newer, for `npx`. With Homebrew, it is installed for you.

## Develop

```bash
npm install          # installs TypeScript and builds the code
npm test             # builds, then runs the tests on a pretend home folder
npm run demo         # opens the demo
npm run media        # remakes the video, the GIF and the pictures in docs/
```

`npm run media` draws every frame with makeroom's own screen code, inside a picture of a macOS window. It needs ffmpeg and Google Chrome, Chromium, Microsoft Edge or Brave.

## License

MIT
