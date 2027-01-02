# Working on Vektora

How to build it, how it is checked and where each thing is. See the
[README](../README.md) for what it is.

## Develop

Requirements: [Rust](https://rustup.rs) with the platform toolchain (MSVC Build Tools
on Windows), [Bun](https://bun.sh).

```sh
bun install
bun run app:dev      # the desktop app, with hot reload
bun run dev          # the interface alone in a browser, on a mocked core
bun run app:build    # release build and installer
python scripts/menu_package.py # the package of the first menu of Windows 11, before a release build that brings it
bun run app:portable # the portable zip, from the release build
```

Checks:

```sh
bun run typecheck && bun run lint && bun run stylelint
bun run test         # interface (Vitest)
bun run test:rust    # core (cargo test)
cargo test --lib real_databases -- --ignored --nocapture # in src-tauri: what is written and read in real databases (VEKTORA_DATABASES, VEKTORA_DATABASES_PASSWORD_FILE); it makes a table in each and takes it away
cargo test --lib a_real_iris -- --ignored --nocapture # in src-tauri: a real IRIS, only read (VEKTORA_IRIS_HOST, _PORT, _NAMESPACE, _USER, _PASSWORD_FILE)
cargo test --lib a_real_server_tells -- --ignored --nocapture # in src-tauri: the services of a real server of gRPC (VEKTORA_GRPC)
VEKTORA_JDBC_TEST=<file> cargo test --lib jdbc_tests -- --ignored --nocapture # in src-tauri: real servers by JDBC, beside the native engine; src/db/jdbc_tests.rs says what the file has. `a_real_server_gives` exports from them, `a_driver_and_a_java` downloads one of each
JAVA_HOME=<a JDK 11 or later> node scripts/build-jdbc-bridge.mjs # only when src-tauri/jdbc/Bridge.java changes: its jar is kept in the repository, and a test says when it is an old one
node e2e/ui-check.mjs    # the interface in a real browser, on the mocked core
node e2e/ux-check.mjs    # panes, menus, search, tabs, avatars and git, same way
node e2e/omnisearch-check.mjs # the search of the title bar: chips, prefixes and where each result goes, on the mocked core
node e2e/http-check.mjs  # the API client: the tree, its tabs, forms, names offered, scripts and requests that need others, on the mocked core
node e2e/api-look-check.mjs # the client at three widths, light and dark, in each density and with the keyboard, on the mocked core
node e2e/api-run-check.mjs # code of a request, imports, collections that are run, exports and examples, on the mocked core
node e2e/api-access-check.mjs # tokens of OAuth 2, what a file shares, cookies, the proxy and the certificates, on the mocked core
node e2e/api-live-check.mjs # gRPC, WebSocket, events, Socket.IO and MQTT: opened, spoken over and closed, on the mocked core
node e2e/api-live-real-check.mjs # the same in the real app, against servers of this machine that it starts: starts the app itself (VEKTORA_EXE)
node e2e/rail-check.mjs  # the rail of icons, its groups and the card of a tab, on the mocked core
node e2e/tool-order-check.mjs # the buttons of a panel on their islands, dragged to another place, and the settings last in the rail, on the mocked core
node e2e/tab-close-check.mjs # what is seen as a tab closes, beside others and in a group, on the mocked core
node e2e/panels-check.mjs # the three panels: their buttons, and views and tabs dragged to them, on the mocked core
node e2e/panels-real-check.mjs # a terminal with a command running taken to a panel and back: starts the app itself (VEKTORA_EXE)
node e2e/files-follow-check.mjs # the files follow the tab, its folder and the open file, on the mocked core
node e2e/notices-check.mjs # notices that are seen, their history, and two windows, on the mocked core
node e2e/long-lists-check.mjs # 10,000 files and 5,000 commits: few rows drawn, and the keyboard from end to end, on the mocked core
node e2e/viewers-look-check.mjs # how the viewers look: changes, conflicts, Markdown, tables, PDF, on the mocked core
node e2e/html-check.mjs  # an HTML page: links, back and on, what it is not let do, and one of 7 MB, on the mocked core
node e2e/pages-real-check.mjs # pages served by the core, and a hostile one: starts the app itself (VEKTORA_EXE); VEKTORA_REPORT opens a report of yours, only read
node e2e/agent-panel-real-check.mjs # the panel of a harness, and a hostile one: starts the app itself (VEKTORA_EXE)
node e2e/files-nav-check.mjs # back, on, home, folding and unfolding all of the files, on the mocked core
node e2e/drop-check.mjs  # files dragged from the system and from the tree, and what each place does with them, on the mocked core
node e2e/hints-check.mjs # the tooltips: when they show and when they go, on the mocked core
node e2e/tooltips-check.mjs # the tooltip of every control of every view: one, and in its place, on the mocked core
node e2e/composer-check.mjs # the box to write a message to an agent, on the mocked core
node e2e/claude-cards-check.mjs # permissions, questions and plans of Claude in cards, on the mocked core
node e2e/claude-drive-check.mjs # what Claude does in Vektora, and what it asks for, on the mocked core
node e2e/claude-editor-check.mjs # what is shared with Claude and the edits it proposes, on the mocked core
node e2e/recent-real-check.mjs # who takes Ctrl+R in PowerShell and in the real Claude Code, by the settings: starts the app itself (VEKTORA_EXE)
node e2e/claude-cards-real-check.mjs # the cards with the real Claude Code, against a server of this machine that stands for its API (no account, no tokens): starts the app itself (VEKTORA_EXE)
node e2e/claude-work-real-check.mjs # the tools, the plugin, the box of messages and the editor channel, the same way: starts the app itself (VEKTORA_EXE)
node e2e/data-check.mjs  # databases: the tree, a connection, queries, results and what asks first, on the mocked core
node e2e/data-edit-check.mjs # the rows that are changed in the grid: keys, menu, what waits, what asks and what is refused, on the mocked core
node e2e/data-real-check.mjs # a real file of SQLite, a query that comes back, a diagram and the versions of a file: starts the app itself (VEKTORA_EXE; Node 22.13 or later)
node e2e/jdbc-check.mjs  # the drivers of JDBC: which engine goes by them, versions, sources, a jar of yours and what is missing, on the mocked core
node e2e/jdbc-real-check.mjs # a driver downloaded, checked and used: starts the app itself (VEKTORA_EXE); it needs a network and Java
node e2e/bpmn-check.mjs  # a BPMN diagram: drawn, searched and followed to its source, on the mocked core
node e2e/prompts-check.mjs # what was asked, by kind and by day, and the report of a subagent, on the mocked core
node e2e/drafts-check.mjs # what Claude wrote to be copied: its buttons, the preview and the clipboard, on the mocked core
node e2e/agents-check.mjs # the agents by state and by harness, in the panel and in their window, on the mocked core
node e2e/histories-check.mjs # the versions of a file and what was asked to the agents, on the mocked core
node e2e/language-check.mjs # the language of a file, chosen from the status bar, on the mocked core
node e2e/typing-check.mjs # what is written goes to the agent, unless a field has the keyboard; what is pasted cannot end itself, and a program copies only while it may, on the mocked core
node e2e/diff-check.mjs  # changes taken by blocks and by lines, on the mocked core
node e2e/merge-check.mjs # a conflict settled, on the mocked core
node e2e/runtime-real-check.mjs # the Node of a terminal as its PATH changes: starts the app itself (VEKTORA_EXE)
node e2e/lists-check.mjs # the menu of a new tab and the list of harnesses when there are many, on the mocked core
node e2e/tab-config-check.mjs # the window of a route and of an agent, and what is kept of it, on the mocked core
node e2e/viewer-close-check.mjs # whatever a tab shows is closed from its own bar, on the mocked core
node e2e/look-check.mjs  # the colour picker, the icons and the avatars, on the mocked core
node e2e/files-check.mjs # side bars, the tree of files and the viewers, same way
node e2e/file-look-check.mjs # the icons of the tree, the ways to close a file, and a CSV as a table, on the mocked core
node e2e/subtabs-check.mjs # files under their tab, and the width of the column of the tabs and of those of a table, on the mocked core
node e2e/drag-check.mjs  # tabs and groups dragged, and who has the keyboard, on the mocked core
node e2e/controls-check.mjs # the zoom, the button of the files, the closed tabs and the densities, on the mocked core
node e2e/tab-focus-check.mjs # a tab gives its terminal the keyboard, and the icons of the tabs, on the mocked core
node e2e/themes-check.mjs # the colour themes: chosen, imported, edited and there from the first paint, on the mocked core
node e2e/format-check.mjs # the colours of ObjectScript, and a document formatted, on the mocked core
node e2e/notebook-check.mjs # a notebook read, edited and run, on the mocked core
node e2e/claude-tools-check.mjs # the servers and the rules of Claude: added, tested, removed, and which rule wins, on the mocked core
node e2e/terminal-output-check.mjs # what a terminal shows: the files it names and the corner of each command, on the mocked core
node e2e/terminal-output-real-check.mjs pwsh # the same with a real shell (powershell, pwsh, cmd or bash), in the built app
node e2e/completion-check.mjs # what a terminal suggests, its keys and its settings, on the mocked core
node e2e/completion-real-check.mjs pwsh # the same with a real shell (powershell, pwsh, cmd or bash): starts the app itself (VEKTORA_EXE)
node e2e/resize-check.mjs # no empty frame in a terminal while the edge of its pane is dragged, on the mocked core (RENDERER)
node e2e/notebook-real-check.mjs # cells in the Python and the Node of this computer, stopped and started over: starts the app itself (VEKTORA_EXE)
node e2e/claude-tools-real-check.mjs # servers changed by the real Claude Code with settings of its own and no account (no tokens): starts the app itself (VEKTORA_EXE)
node e2e/markdown-check.mjs # what a page of Markdown and one of MDX draw, on the mocked core
node e2e/git-check.mjs   # branches, the remote, commits, a merge that stops and the history, on the mocked core
node e2e/status-check.mjs # links, copying, the items of the status bar and Claude from a tab, on the mocked core
node e2e/perf-working-check.mjs # how much the page and the GPU take while agents work, and the terminal is seen through: starts the app itself (VEKTORA_EXE)
node e2e/newline-real-check.mjs # the keyboard of a new terminal and Shift+Enter in PowerShell and Command Prompt: starts the app itself (VEKTORA_EXE); --claude also writes two lines to the real Claude Code and never sends them (VEKTORA_REAL_HARNESS; no tokens)
node e2e/documents-real-check.mjs # maths, diagrams and a formatted document in the real app, and the files under their tab after a restart: starts the app itself (VEKTORA_EXE)
node e2e/project-real-check.mjs # a diagram laid out by ELK, a task of tasks.json, the tabs with the keys held and a panel that cannot be shown: starts the app itself (VEKTORA_EXE)
node e2e/tab-groups-check.mjs # groups: their icon, name, colours at random, card, and the look kept for a folder, on the mocked core
node e2e/terminal-scroll-check.mjs # a terminal that stays at its end, and the button that goes back to it, on the mocked core
node e2e/glass-check.mjs # the transparency of the cards, tooltips, search and dialogs, on the mocked core
node e2e/close-list-check.mjs # the tabs a question about closing tells of, and going to one, on the mocked core
node e2e/tab-claude-check.mjs # the agent picture of a tab where you open Claude, and its sign, on the mocked core
node e2e/line-glyphs-check.mjs # the bar of a quote and the lines of a table with no cuts, on the mocked core
node e2e/menus-check.mjs # every menu: an icon in each entry, submenus, the keyboard and their transparency, on the mocked core
node e2e/agent-mode-check.mjs # the mode an agent enters in, kept or just this once, on the mocked core
node e2e/claude-mode-real-check.mjs # the same with the real Claude Code, over the mode of its settings (no tokens)
node e2e/claude-link-check.mjs # the connection of Claude in the status bar, and putting it right, on the mocked core
node e2e/claude-link-real-check.mjs # the same with the real Claude Code and settings of its own (no tokens): starts the app itself (VEKTORA_EXE)
node e2e/usage-check.mjs # the usage of Claude, and what opening an agent does, on the mocked core
node e2e/app-check.mjs   # the real app, attached over the DevTools protocol
node e2e/windows-check.mjs # tabs moved between windows of the real app, and a real file
node e2e/viewers-check.mjs # diff, branches, DBML, HTML and PDF of a real repository
node e2e/nesting-check.mjs # the files listed under another as `.vscode/settings.json` says, on the mocked core
node e2e/dbml-design-check.mjs # the designer of a diagram: its bar, the pointer, its menus, its properties, the plain DBML, a SQL that is brought and two schemas compared, on the mocked core
node e2e/dbml-check.mjs  # the diagram of a DBML file: groups, notes, a table dragged and folded, its map, its search, its errors and its SQL, on the mocked core
node e2e/mermaid-check.mjs # the canvas of a Mermaid file: zoom, errors on their line, ELK, what to start from, on the mocked core
node e2e/tab-switch-check.mjs # Alt with a number or an arrow, and the switcher of Ctrl+Tab in its four designs, on the mocked core
node e2e/visits-check.mjs # back and forward over what was seen, on the mocked core
node e2e/files-tools-check.mjs # the list of files, compact or not, and its buttons dragged, on the mocked core
node e2e/plan-review-check.mjs # a plan of Claude, corrected as a document, on the mocked core
node e2e/rail-views-check.mjs # the menu of the views of the rail: hidden, folded, and where the tabs are, on the mocked core
node e2e/secrets-check.mjs # a real secret, the broker and `vektora http` (VEKTORA_EXE, VEKTORA_CONFIG_DIR)
node e2e/tasks-check.mjs # scheduled tasks with a made-up tool: starts the app itself (VEKTORA_EXE), ~3 min
node e2e/perf-check.mjs  # how fast the real app answers (--budget fails over budget)
node e2e/motion-check.mjs # what bars, drags, menus and hover cost in layouts, styles and frames: starts the app itself (VEKTORA_EXE); it measures, never fails
node e2e/system-check.mjs # started with a folder, a second Vektora, the grid after a restart: starts the app itself (VEKTORA_EXE, VEKTORA_SCRATCH)
node e2e/agent-check.mjs # a real agent in the real app (uses your login; run by hand)
node e2e/commit-check.mjs # the commit box (type, scope, a message asked of an open agent) and the bot of a harness, on the mocked core
node e2e/accounts-check.mjs # the accounts of Claude: added, chosen for a tab, told by their mark and removed, on the mocked core
node e2e/accounts-real-check.mjs # two accounts that do not mix, with the real Claude Code against a server of this machine (no account, no tokens): starts the app itself (VEKTORA_EXE)
node e2e/claude-edits-real-check.mjs # edits answered once from any place, the dialogs of Claude Code and the effort in the bar, as the one above: starts the app itself (VEKTORA_EXE)
node e2e/agent-bar-check.mjs # the bar under an agent: its session, what it types and what new agents start with, on the mocked core
node e2e/quick-open-check.mjs # the new tab menu with the agents, and a terminal saved as a profile, on the mocked core
node e2e/settings-apply-check.mjs # what is changed in the settings waits for Apply, on the mocked core
node e2e/settings-check.mjs # the categories of the settings, their search, and an image pasted into a terminal, on the mocked core
node e2e/harness-check.mjs # harnesses: a folder with none, the gear of one, pins and their order, on the mocked core
node e2e/profiles-check.mjs # shell profiles: their order, by dragging and by keyboard, and their icons, on the mocked core
node e2e/toasts-check.mjs # the notifications of each tone, and the settings of the window material, on the mocked core
node e2e/tabs-look-check.mjs # the card of a tab, its colour (any one) and the mark of a terminal that asks for you, on the mocked core
node e2e/flows-check.mjs # flows: template, drag, configure, a run with a way back and a gate, on the mocked core
node e2e/attention-check.mjs # an agent that needs you, with a made-up tool: starts the app itself (VEKTORA_EXE)
node e2e/flows-real-check.mjs # a flow of real processes with a made-up tool and `vektora-cli flow done`: starts the app itself (VEKTORA_EXE)
node e2e/commit-real-check.mjs # a commit message asked of an open agent, with a made-up tool: starts the app itself (VEKTORA_EXE); --real asks the real Claude Code (VEKTORA_REAL_HARNESS; spends tokens; run by hand)
node e2e/agent-bar-real-check.mjs # the bar under an agent with a made-up tool: starts the app itself (VEKTORA_EXE); --real uses Claude Code itself (spends tokens, and changes the model it keeps as your default)
node e2e/tabs-look-real-check.mjs # the marks of a real terminal (bell, a long command that fails), a window of Mica and of Acrylic, and terminals that let it through: starts the app itself (VEKTORA_EXE)
node e2e/file-changes-check.mjs # the changes among the lines of a file, their summary, what they are compared with and who wrote each line, on the mocked core
node e2e/editor-look-check.mjs # how code looks in every editor, the marks in the text, the right click of a file and what is done when it is saved, on the mocked core
node e2e/claude-box-real-check.mjs # the box of Claude stays in its place while it is written in, with a made-up answer (no tokens): starts the app itself (VEKTORA_EXE)
node e2e/claude-rows-real-check.mjs # the lines Claude draws stay in their rows when the terminal narrows, and the bar says the model of a session taken up again (no tokens): starts the app itself (VEKTORA_EXE)
node e2e/agent-jobs-check.mjs # what an agent has in the background: its button, the list and what each writes, on the mocked core
node e2e/claude-offers-real-check.mjs # the menu of @ and / over the real Claude Code, with a made-up API, so no tokens: starts the app itself (VEKTORA_EXE)
node e2e/claude-session-real-check.mjs # the model and the reasoning of one session of the real Claude Code, with a made-up API, so no tokens: starts the app itself (VEKTORA_EXE)
node e2e/claude-jobs-real-check.mjs # a command the real Claude Code leaves in the background, with a made-up API, so no tokens: starts the app itself (VEKTORA_EXE)
node e2e/spare-shell-check.mjs # the shell that waits behind the agent in use, on the mocked core
node e2e/spare-shell-real-check.mjs # how long a shell takes to be there once an agent ends, ready and not: starts the app itself (VEKTORA_EXE)
node e2e/claude-resume-real-check.mjs # the card of the conversations to go on with, with the real Claude and no tokens: starts the app itself (VEKTORA_EXE)
node e2e/tab-group-editor-check.mjs # a group seen before it is made, and what names and colours it, on the mocked core
node e2e/claude-survey-real-check.mjs # the notice of what Claude asks of itself, with a made-up program: starts the app itself (VEKTORA_EXE)
node e2e/editor-real-check.mjs # the authors and the changes of a file of thousands of lines, how long a letter takes there, and what is read of the VS Code of this computer (only read): starts the app itself (VEKTORA_EXE)
node e2e/settings-real-check.mjs # the settings that were only in the file (cursor, shell integration, long command, commit instructions, trusted repositories, window buttons): starts the app itself (VEKTORA_EXE)
node e2e/paste-real-check.mjs # an image pasted into a real terminal, with the keys and from the menu: starts the app itself (VEKTORA_EXE) and uses the clipboard of the system, which it puts back
node e2e/tab-stars-check.mjs # the favorite tabs and the right click of the +, on the mocked core
node e2e/csv-check.mjs   # a CSV read and written in its table, on the mocked core
node e2e/regex-check.mjs # the panel of regular expressions, on the mocked core
node e2e/spelling-check.mjs # the words that are wrong, in Markdown, commits and code, on the mocked core
node e2e/links-check.mjs # where a link opens, and the pane of the browser, on the mocked core
node e2e/browser-real-check.mjs # the browser inside against a server of this machine, a hostile page too: starts the app itself (VEKTORA_EXE)
node e2e/text-tools-real-check.mjs # the bytes of a CSV, one of 100,000 rows, the ICU of Windows and the dictionaries: starts the app itself (VEKTORA_EXE)
node e2e/tab-signs-real-check.mjs # what each tab is at, with a made-up Claude: starts the app itself (VEKTORA_EXE)
node e2e/claude-signs-real-check.mjs # the same with the real Claude Code opened by hand and a made-up answer (no tokens): starts the app itself (VEKTORA_EXE)
node e2e/claude-mouse-real-check.mjs # what is written to Claude edited as any text, with a made-up answer (no tokens): starts the app itself (VEKTORA_EXE)
node e2e/task-real-check.mjs # one scheduled task with the real Claude Code, then continued in a terminal (spends tokens; run by hand)
node e2e/attention-real-check.mjs # a real agent that asks for a permission while you look elsewhere (spends tokens; run by hand)
node e2e/flows-claude-check.mjs # a flow of two short steps with the real Claude Code (spends tokens; run by hand)
```

The e2e scripts need `playwright-core` (`PLAYWRIGHT_CORE=<path>` or installed) and
drive an installed Edge or the app's own web view: no browser is downloaded.

### Release a version

`checks.yml` runs the types, the lint and the tests on every push to `main` and on every pull request. `release.yml` builds
the files of the four systems: by hand (_Run workflow_) it only leaves them in the run, and with a
tag it publishes them.

1. `python scripts/version.py --set 0.4.0` writes the version in every file that says it.
2. Write `docs/releases/0.4.0.md`: it is what the page of the version says.
3. Commit, push `main` and wait for the checks.
4. `git tag v0.4.0 && git push origin v0.4.0`.

The version comes out only when every system was built and every check passed, with `SHA256SUMS` and
the attestation of where each file comes from. If one fails, nothing is published: fix it, delete
the tag and put it again. The package of the first menu of Windows 11 is not in these builds,
because a certificate of your computer signs it.

### The pictures of the docs

```sh
bun run dev                          # in another terminal
node docs/assets/render.mjs          # all of them, light and dark, in about a minute
node docs/assets/render.mjs flows    # only some
```

`hero.png` comes from `hero.svg`, and the rest from the interface on its imitated core, so none
shows anything of a person. Each one is a scene in `docs/assets/render.mjs`: a new picture is a new
scene. The diagrams are Mermaid, written in the documents.

### How it is made

```mermaid
flowchart TB
    subgraph view ["Web view: src/app and src/libs/ui-core"]
        features["features/<br/>a folder for each thing"] --> ipc["ipc/<br/>one bridge, two ends"]
    end
    ipc -- "in the app" --> commands["commands.rs"]
    ipc -. "in a browser and in the tests" .-> demo["*.demo.ts<br/>the imitated core"]
    subgraph core ["Core: src-tauri/src"]
        commands --> pty["pty, shells, complete"]
        commands --> git["git"]
        commands --> db["db/<br/>a file for each engine"]
        commands --> http["http_*, live"]
        commands --> agents["agents, claude_*"]
        link["link, drive, ide"]
    end
    link -- "asks the person" --> features
    pty --> shell["A shell"]
    db --> java["Java, for JDBC<br/>a process of its own"]
    cli["vektora-cli<br/>hooks of Claude"] -- "loopback, with the word<br/>of its terminal" --> link
```

### Layout

```
src-tauri/src/   the core, in Rust: pty, cwd, config, session, shells, fonts, memory,
                 providers, harness, agents, panel, page, strategies, git, files, windows, kernels,
                 claude_config, runtime, commands; what Claude is connected by: link, drive,
                 ide, claude_plugin, claude_options, usage; what is kept: history, prompts;
                 databases and db/ (a file for each engine, and what tells a statement that
                 writes from one that reads); and the API client: broker, vault, http_*
                 (file, run, auth, cookies, net, collection), live (gRPC, WebSocket, events,
                 Socket.IO, MQTT)
src-tauri/claude-plugin the plugin of Claude Code: hooks, server and skill
src/app/         the interface: features/, layout/, ipc/, store/, i18n/
src/libs/ui-core the UI kit (tokens, themes, components)
fixtures/        a demo harness, with commands and a panel
e2e/             checks in a real browser and in the real app
```

Stack: Tauri 2, Rust, React 19, TypeScript, Jotai, xterm.js. Bun is the development
toolchain only; nothing of it ships in the app.
