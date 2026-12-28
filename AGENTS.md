# Agent guide

HackDesk is the Electron desktop app for HackMD. The renderer is React + Vite (`src/`), and the
main process lives in `electron/src/`. See `CONTRIBUTING.md` for setup.

## Verify changes

Run focused tests while working. The [CI workflow](.github/workflows/build.yml)
runs the full unit and E2E suites on pull requests and pushes to `main`, with the E2E suite on
Linux and Windows. On macOS, where runners are scarce, a pull request runs only the specs about macOS
itself, in `package (macos-latest)`; pushes to `main` run the whole suite. Add the label `full-macos` to a
pull request that may behave differently on macOS to run it there too. A pull request that changes only
documents skips the E2E suite and the packages.

- Run unit tests by file or directory, for example
  `pnpm exec vitest run plugins/hackdesk.editor`. Keep the full test output so failures are visible.
- For an E2E spec, run `pnpm run build`, then
  `pnpm exec playwright test --config electron/playwright.config.ts electron/e2e/<spec>.spec.ts`.

Before every push, run `pnpm run check:static`. It runs the same checks as CI's `static` job,
including Knip for unused exports and dependencies.

Use `gh pr checks <pr>` to check CI. Wait for all checks to pass. If a runner never picks up a job
("The job was not acquired by Runner"), rerun it with `gh run rerun <run-id> --failed`.

If a test times out during a parallel build or test run, rerun it alone. For slow jsdom tests, profile
with `--cpu-prof` in the renderer project's `execArgv` before changing components. Scope expensive
queries such as `*ByRole` with `within()` when searching a large tree such as the Settings dialog.

- Playwright's Electron launcher makes the app use the basic password store, so the E2E suite only
  covers a Linux machine without a keyring. For HackMD token storage, also run the keyring specs
  against a real Secret Service with `xvfb-run --auto-servernum scripts/e2e-linux-keyring.sh`
  (Linux, needs gnome-keyring). CI runs it in the first E2E shard.
- The E2E suite runs on X11 (Xvfb), but most Linux desktops use Wayland, where Electron runs natively.
  For changes to how windows are created, shown or hidden, also run `scripts/e2e-linux-wayland.sh`
  (Linux, needs mutter and python3-gi). It starts a headless GNOME Wayland session with a virtual
  mouse. CI runs it in the first E2E shard.
  Playwright drives a page even while its window is hidden, so check `BrowserWindow.isVisible()`.
- For changes to text input, keyboard handling or how windows take focus, also run
  `scripts/e2e-linux-ime.sh` (Linux, needs fcitx5, fcitx5-chewing, fcitx5-frontend-gtk3, dbus-x11,
  xdotool, sway and wtype). It types Zhuyin through fcitx5 on X11 and on Wayland. CI runs it in the
  second E2E shard. On Linux the page sees keys the input method takes as `Process` (X11) or not at
  all (Wayland); on macOS, Enter and Escape that end a composition arrive with `isComposing` set, so
  key handlers in text fields must ignore those.
- For changes to the tray, also run `xvfb-run --auto-servernum scripts/e2e-linux-tray.sh` (Linux,
  needs python3-dbus, python3-gi and libnotify4). It drives the tray icon over StatusNotifierItem and dbusmenu,
  as KDE Plasma and most other Linux panels do. CI runs it in the third E2E shard.
- For changes to dragging in the note tree, also run `scripts/e2e-linux-drag-out.sh` (Linux, needs Xvfb, openbox and
  xdotool). It drags notes out onto another app with the real pointer: Playwright's never leaves the page, so no other
  spec sees the system's drag. CI runs it in the third E2E shard.
- For changes to auto-updates or to how Linux releases are built, run `scripts/e2e-linux-updates.sh`
  after `pnpm run build` (Linux, needs Xvfb, xdotool, FUSE 2 and root or passwordless sudo; it
  installs the .deb). It builds 900.0.0 and 900.0.1 releases and checks that the AppImage and the
  .deb each update themselves from a local feed. CI runs it when `scripts/update-changes.ts` finds
  an update-related change.
- E2E specs run on Windows too, unless they skip it. There Playwright starts Electron through
  `cmd.exe`, so end an app with `killApp` or `killProcessTree` (`electron/e2e/fixtures/process.ts`),
  never `kill('SIGKILL')`: that ends only the shell, and the Electron left running keeps the
  Playwright worker from exiting. A spec with a temp home sets `USERPROFILE` as well as `HOME`,
  since `os.homedir()` reads `USERPROFILE` on Windows. The Windows job uploads traces even when a
  test passed only on retry.
- For app-wide flows such as startup, workspaces, tabs, and settings, verify the full E2E suite in CI
  or locally. To run it locally, omit the spec path from the command above.
- Dictation on Windows and Linux runs `plugins/hackdesk.dictation/engine/` in a process of its own, with native
  libraries that `scripts/dictation-engine-files.ts` copies to `build/native/dictation-engine`. E2E specs replace
  it with a stand-in (`HACKDESK_DICTATION_ENGINE`) and record Chromium's fake microphone. To try the real
  recognizer in a development build without downloading its 850 MB model again, set `HACKDESK_DICTATION_MODEL`
  to the GGUF file.
- Before refactoring a flow, land characterization tests. Verify that each test fails when the
  behavior it covers is removed.

## See a rendering change in the running app

`pnpm render:preview` (`scripts/render-preview.ts`) opens a note in a throwaway profile and writes
editor screenshots, in light and dark mode, to `.local/render-preview/`. It starts its own Vite dev
server, so every run reflects the current source; it never touches your real settings or windows.

- The default note, `scripts/fixtures/render-preview/Render Preview.md`, covers every live-preview
  feature (lists, images and sizes, inline HTML, code fences, alerts, containers, tables, math).
  Add a section there when you add a rendering feature.
- `--scroll-to "<source text>"` starts the shot where that markdown appears, `--click "<source text>"`
  puts the cursor there (to see that line's source revealed), `--modes dark`, `--preset <id>` (another theme
  preset, e.g. `dracula`), `--note <file.md>`, `--eval "<js>"` to print DOM facts.
- `--editor-mode <vim|helix|emacs|kakoune>` opens the note in that mode, and `--keys "<k1> <k2>"` presses
  Playwright keys in the editor before the shot (e.g. `--editor-mode helix --keys ": c"` for the
  command prompt with completions, `--keys "Space"` for a pending key).
- Look at both screenshots before calling a visual change done.

Use `localhost` for the dev server. Vite may bind only to the IPv6 loopback address (`::1`).

The default shots are page screenshots of the editor. They never include what macOS draws behind
the page: the vibrancy material of a translucent window or sidebar, the frame and traffic lights.
For any change to translucency, the sidebar's sticky rows or the window frame, use
`pnpm render:preview --window --translucency <subtle|medium|clear>`. It shows the window on screen
and captures it as the screen shows it; it needs an awake, unlocked screen and Screen Recording
permission. If you cannot capture the window, note that in the PR and have someone verify the change
on a Mac before merging.

## Run the app in a Git worktree

Run `pnpm install` in each new worktree. If Electron fails to launch because its binary or
`@rpath/Electron Framework` is missing, reinstall the Electron binary from the worktree root.

```sh
rm -rf node_modules/electron/dist && node node_modules/electron/install.js
```

`app-lifecycle.spec.ts` requires a macOS desktop session where the app can take window focus. If
your environment cannot provide that, use `package (macos-latest)` in CI.

## The editor's rendering pipeline

The note editor is a CodeMirror 6 live preview, not an HTML renderer: the markdown source stays in
the document and is decorated in place. markdown-it is only used for slides (`src/pages/presentation`).
Everything is in the plugin `plugins/hackdesk.editor/`, which imports only `@hackdesk/plugin`:

- `inline-preview.ts`: the viewport-only ViewPlugin. It adds line classes (headings, quotes, code),
  inline marks, and hides syntax on lines without the cursor ("active lines" show source).
- `hfm-*.ts`: HackMD-flavoured recognizers (alerts, containers, `[name=]` tags, fence options,
  HackMD inline marks) run per line; `hfm-document-index.ts` caches per-document results.
- `hfm-blocks.ts` (images), `rich-preview-widgets.ts` (fences that plugins render, math, emoji, icons),
  `hackmd-tables.ts`, `task-list-widgets.ts` (bullets, ordered markers, checkboxes): widgets.
  Block widgets must come from a StateField, not a ViewPlugin.
- `plugins/hackdesk.markdown` draws math, Mermaid and `csvpreview` (`hd.fences`), with its own CSS.
- `hackmd-preview-theme-sections.ts`: all editor CSS (as `EditorView.theme` objects);
  `hackmd-syntax.ts`: the highlight style. Colours come from theme tokens in `src/lib/themes.ts`
  (`--text-*`, `--background-*`, `--code-*`); never hard-code a colour that must work in both modes.

The workbench knows nothing of CodeMirror: it asks the editor for its text, selection and keys through
`src/core/editors.ts`, and `src/pages/electron-home/NoteEditor.tsx` gives it what it needs of the app
(`src/core/editor-host.ts`). The editor knows nothing of AI, dictation and note links either: each attaches to it as
a CodeMirror extension. `plugins/hackdesk.ai` and `plugins/hackdesk.dictation` do so with the editor plugin's
`addExtension`; note links live in `src/features/` and use `<NoteEditor extensions>`, with what they need of the
editor from `attach.ts`.
`src/test/route-boundaries.test.ts` checks both.

Widgets build DOM with `createElement`/`textContent`. Never assign note content to `innerHTML`
except output from a renderer that sanitizes it (KaTeX, Mermaid with its strict config).

## HackMD compatibility

The same notes open in the HackMD web app, so HackMD-specific syntax must mean the same thing here.
How a note renders on hackmd.io (and in HackMD's public docs) is the reference; where HackDesk shows
something differently, it must still accept the same source. Examples: the image size grammar
(`![alt](src "title" =WxH)`, the `x` is required, `%` allowed) and code fence options
(`=` / `=N` / `=+` line numbers, `!` wrapping).

## Names

Code uses the words the app shows. Some older code still uses earlier names: use the current name in new code, and
rename the old code when a feature moves or is rewritten, not in a separate sweep. A name stored on the user's machine
(a `settings.json` key, a localStorage key) changes only with a migration that reads the old name.

| The app says | Code says | Older code says |
| --- | --- | --- |
| Quick Hack | `quick-hack`, `quickHack` | `quick-capture`, `quickCapture` |
| Note Details | `details`, `NoteDetails` | `inspector`, `NoteInspector` |
| Local Vault | `local-vault`, `localVault` | |
| Plugin | `plugin` | "Extension" means a CodeMirror extension, never a plugin |

HackDesk targets only Electron, so new files need no `electron-` prefix.

## Constraints

- This repository is public. Don't reference private HackMD code, repositories or internal paths in
  code, comments, docs or commit messages; describe HackMD behaviour as it is publicly observable.

- Ask before large design changes (a new code-block theme, the typography scale, new chrome).
- Keep commits small and focused, with tests for testable behaviour.
- Don't push or open PRs unless asked.
