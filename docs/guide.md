# Using Vektora

Everything the app does, one thing at a time. For a first look, start with the
[README](../README.md).

- [Install](#install)
- [Use](#use)
    - [Getting around](#getting-around)
    - [The terminal](#the-terminal)
    - [Tabs, panes and bars](#tabs-panes-and-bars)
    - [Git](#git)
    - [Files and the editor](#files-and-the-editor)
    - [Documents and diagrams](#documents-and-diagrams)
    - [API client](#api-client)
    - [Secrets and your settings](#secrets-and-your-settings)
    - [Agents at work](#agents-at-work)
    - [Look and comfort](#look-and-comfort)
    - [Shortcuts and messages](#shortcuts-and-messages)
    - [Window material](#window-material)
    - [Style](#style)
    - [Autocomplete](#autocomplete)
    - [Settings](#settings)
    - [Databases](#databases)
    - [Claude tools](#claude-tools)
    - [Several accounts of Claude](#several-accounts-of-claude)
    - [Integration with Claude](#integration-with-claude)
    - [Harnesses](#harnesses)
    - [Panels](#panels)
    - [HTML pages, what they can and cannot](#html-pages-what-they-can-and-cannot)
    - [Creating agents](#creating-agents)
    - [Files and commands, as they are named](#files-and-commands-as-they-are-named)
    - [What runs in the background](#what-runs-in-the-background)
    - [When an agent ends](#when-an-agent-ends)
    - [Plans and questions](#plans-and-questions)
    - [Agent status](#agent-status)
    - [Flows](#flows)
- [Memory](#memory)

## Install

Windows: run the installer of the [last version](https://github.com/calvear93/vektora/releases/latest),
or the one you build with `bun run app:build` (`src-tauri/target/release/bundle/nsis/`). It installs for the current user, with no administrator rights,
in English or Spanish. The build is not code-signed, so SmartScreen warns the first
time it runs. It adds _Open with Vektora_ to the menu of a folder, of a drive and of a
file in the file manager (and of the empty space inside a folder; on Windows 11, under
_Show more options_), for the current user only. _Settings › Windows › File manager of
Windows_ turns it off and on, also in the portable version, and an update leaves it as you
did.

The first menu of Windows 11 only takes entries from a signed package. _In the first menu of
Windows 11_, off until you turn it on, registers a small one, _Vektora (menu)_, whose
library only starts Vektora with what you click. Its signature is of whoever built the app,
so Windows asks for an administrator to trust that certificate on the computer (in
`LocalMachine\TrustedPeople`; it can only sign code); with the developer mode of Windows on,
none is needed. Turning it off takes away the package, the library and the certificate.
Uninstalling takes the package, and not the certificate: turn it off first. A build brings
all this when `python scripts/menu_package.py` was run before it, and the published ones do not (it needs the SDK of
Windows, and makes the certificate the first time, in your own store and with a key that
cannot be taken out).

Uninstalling takes that away, and the entry that starts Vektora with
the system when you had turned it on; your settings stay where they are. What Vektora writes by
itself (the record of its tasks, the files of running agents) is in
`%LOCALAPPDATA%\dev.vektora.app`, apart from the program: the uninstaller offers to
delete it, and the settings (`%APPDATA%\vektora`) with it. The secrets stay in the
credential store of the system: delete them in the app first.

Portable: the zip of each version, or the one `bun run app:portable` makes
(`src-tauri/target/release/bundle/portable/`), has the program and `vektora-cli`. Unzipped anywhere, it keeps its
settings, its sessions and the record of its tasks in a `vektora-data` folder beside
itself, because of the `vektora.portable` file next to it. Secrets still go to the
credential store of the system. The portable program adds nothing to the file
manager: start it with a folder (`vektora.exe <folder>`) to open that folder.

Linux: `sudo apt install ./Vektora_<version>_amd64.deb`, or give the AppImage permission to run
and open it (`chmod +x`). It is built on Ubuntu 22.04 and needs that or later. macOS: open the
`.dmg` and drag Vektora to _Applications_; the first time, _System Settings › Privacy & Security ›
Open Anyway_. Nobody has tried macOS by hand.

Requirements: Windows 10 or 11 with WebView2 (part of Windows 11; the installer fetches
it on Windows 10).

## Use

### Getting around

Where to start, how to find a thing and where the app tells you something.

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/search-dark.webp" />
	<img src="assets/search-light.webp" alt="The search over the window: the word user finds files, a branch and a way to look inside the files, with a filter for each kind" width="100%" />
</picture>

- **Home**: a window with nothing open shows where to start: a terminal, a folder,
  the folders opened last, your harnesses and your scheduled tasks. The terminals of
  the last run come back instead when there were any (agents are not started again).
- **Open a folder**: from the home view, by dropping it on the window from the file
  manager (a file dropped opens in a tab), with _Open with Vektora_ on its right click,
  or by starting Vektora with it (`vektora <folder>`). A Vektora that is already running takes
  the folder; no second one starts. Folders of the network are not opened. Started with a
  file (`vektora <file>`, or _Open with Vektora_ on it), it opens in a tab beside what is
  there, and its folder is seen in the files.
- **Search**: the field in the title bar, which at rest says which tab you are in and its
  folder, or `Ctrl+Shift+K`, finds everything: what is
  open (each terminal, agent, file and flow, with how it is), files, agents to start and
  their commands, commands of the app, every option of the settings, text and Git. The
  icon and its color say what a result is; the dot and its word, how it is. `Enter` on a
  harness with an agent open goes to that agent, and `Ctrl+Enter` starts another one;
  on a file, `Ctrl+Enter` opens it to the side.
    - The chips narrow it, and so does what is typed first: `>` commands (`Ctrl+Shift+P`),
      `@` agents, `/` commands of the harnesses, `%` text, `#` branches and commits, `?` the
      list of these. `Ctrl+P` starts on the files. `Tab` goes through the chips, and
      `Backspace` with nothing typed goes back to everything.
    - Each filter has a shortcut, as in VS Code: `Ctrl+R` the last folders, `Ctrl+P` files,
      `Ctrl+Shift+P` commands, `Ctrl+Shift+F` text and `Ctrl+Alt+I` agents. What is open, Git
      and the settings have theirs with no key, to give them one in _Settings › Keyboard_.
      The same shortcut again closes the search.
    - _Recent_ (`Ctrl+R`) has the last 30 folders you opened a terminal or an agent in, or
      closed a terminal in, on this computer. `Enter` opens one as it was the last time,
      `Ctrl+Enter` the other way, and `Delete` takes it out of the list. In a terminal
      `Ctrl+R` is the app's too, instead of the search of the shell in its history:
      _Settings › Keyboard › Open recent folders from the terminal too_ gives it back. Over
      a web page it loads the page again.
    - _Text_ looks in what the terminals show and inside the files of the folder (up to
      1 MB each, 200 lines, 2 seconds). A terminal of the last session that was not opened
      yet has no text. Choosing a line goes to it.
    - It remembers which results were chosen, on this computer; never what was typed nor
      what a terminal says.
- **From tab to tab**: `Alt+1` to `Alt+8` go to that tab and `Alt+9` to the last one.
  `Alt+↓` and `Alt+↑` go to the next and the previous one (`Alt+→` and `Alt+←` with the
  tabs at the top; in the files panel and in a page those keys stay what they were, back
  and forward). `Ctrl+Tab` is the switcher, as the one of the windows of the system: a
  short press goes to the tab used before; held, it shows every tab, the last used first,
  each by its icon or avatar in its colour, its name and what it is at, `Tab` goes on to the
  next (`Shift+Tab` back, the arrows too) and letting `Ctrl` go goes there. `Esc` gives
  it up. Closing the tab on show goes to the one used before it. _Settings › Tabs › Switcher › Tab
  switcher_ draws it as tiles, a list, a row of icons, or a list with what the one chosen has
  on it beside; there too, how large the icons are and what is said of each tab.
- **Back and forward**: the arrows beside the search, `Ctrl+Alt+←` and `Ctrl+Alt+→`, or the side
  buttons of the mouse, go over what was seen: terminals, agents, files, requests and views. A
  right click on them lists the last ones. A file that was closed opens again; a terminal that
  was closed is passed over.
- **Status bar**: the branch of the current terminal with the lines not in a commit yet, the icon of its
  shell and those of what runs its code (Node, and Bun, Deno or Python in a project of theirs;
  a press says their versions and where they are), whether the
  sessions of Claude you open by hand are connected, the agents that work
  or need you, the context an agent has used, how the last command ended, the line, the
  column and the language of a document, the next task, the ports your terminals listen
  on, the environment, the words, the zoom, the usage of Claude, the processor and the memory in use, and the notices kept for you. A press on the processor draws both as they go, for the last two minutes, over what each terminal and agent takes; the share is of all the processors of the computer. A right click chooses what it shows. _Settings › Panels and status bar › Status bar_
  tells the memory of the app apart from that of its terminals, leaves the zoom out while it is at 100%, keeps the
  connection with Claude there also while all is well, and adds the folder.
- **Notices**: the bell of the status bar has first what waits for you, and it is answered
  right there: a permission, a question, a plan, or a message to an agent that ended. Under
  it, what happened, by day, kept on this computer (the last 500, with their text) until you
  clear it. One is seen when its tab is in sight with the window in front, however you got
  there. _Do not disturb_ keeps the list and stops the sound, the blinking and the notices of
  the system.
- **Tray**: the icon is there while Vektora runs. Its menu opens a terminal or a window,
  starts an agent (the last ones first) and lists the scheduled tasks, marking the
  ones that run. Closing the last window still ends Vektora, unless _Keep Vektora in the
  tray_ is on.
- **Windows**: drag a tab away from its strip and let go to give it a window of its
  own; drop it on another Vektora window to move it there (or use _Move to a new window_
  / _Move to …_ in the menu of the tab). A terminal moves with its process still
  running and its screen as it was. A window that closes ends what runs in it; the
  app ends with its last window.
- **Buttons where you want them**: the buttons at the head of a panel sit each on a quiet
  island of its own. Those of the files, and the views at the foot of the icon rail, go to
  another place when dragged along their bar (or with `Alt+Shift` and an arrow), and the
  order is one of the settings, so it goes with them to another computer; dragged out of the rail, a view still goes to another bar. The
  settings are not moved: they stay last, past a line.
- **What fails stays in its place**: a pane or a side view that cannot be drawn says why and can
  be shown again; the rest of the app goes on, with its terminals.

### The terminal

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/output-dark.webp" />
	<img src="assets/output-light.webp" alt="A terminal with the pointer on a command: a line marks what it wrote, and its corner copies it, opens it as a table and runs it again" width="100%" />
</picture>

- **New terminal**: `Ctrl+Shift+T`, or the arrow next to `+` to choose a profile.
  It takes the keyboard as it opens, and so does the one of a tab you go to.
- **The last line stays in sight**: a terminal follows what its program prints, also after
  its size changes or its history is cleared, unless you went up to read. Then a round button
  (`Alt+End`) goes back to the end, with a dot when something new came.
- **A line without sending**: `Shift+Enter` in Claude Code, in PowerShell and in any
  program of a terminal. In the prompt of `cmd` it is an Enter, as that prompt has no
  more than one line.
- **Pasting several lines** into a program that would run each as it arrives (one without
  bracketed paste, as `cmd`) asks first. The main window opens where it was left, at the
  size it had, while that place is still on a screen. Closing several tabs at once asks one
  question for all that would be cut short.
- **Paste an image**: with an image in the clipboard (a screenshot) and no text,
  pasting in a terminal keeps it as a file and types its path, so the tool that runs
  there (Claude Code, any other) can read it; nothing is sent until you press Enter.
  The files are kept for a week in a folder of your own (`vektora/paste` among the
  caches of your account), and a terminal of WSL gets the path as WSL sees it.
  _Settings › Terminal › Behavior › Paste images as a file_ turns it off. Files copied in the
  file manager are typed as their paths too. The fields whose words are for an agent (what
  you answer to a plan or a question, a task, a step of a flow, a note on a change) take
  images and files the same way, pasted or dropped on them.
- **Links and copying**: a link of a terminal opens with `Ctrl` and a click, with no
  question; a click alone does nothing, so that one to select or to come back to the terminal opens
  nothing. _Settings › Terminal › Output › Open with a single click_ has it do so, for the files
  below too. What Claude says it has in the background (`2 shells`) always takes a click alone. _Copy_ in the menu of a terminal takes what is
  selected, also what Claude Code selects itself; _Settings › Terminal › Behavior › Copy on select_
  copies as you select. A program may copy by itself too, one over SSH among them (OSC 52):
  _Settings › Terminal › Behavior › Programs may copy_ turns it off, and what it copied then waits
  for _Copy_ in the menu. No program is ever told what the clipboard has.
- **What you paste is text and nothing else**: the escapes that a page may have hidden in what you
  copied are taken out, so that none can end the paste and go on as if you had typed it. (`src/a.ts:12:3`, `a.ts(12,3)`, `"a b.py", line 33`, a path of
  git) open with `Ctrl` and a click, at that line; with `Shift` too, beside. They are looked for
  from the folder of the shell and from the one of its repository, and only the ones that are
  there are marked. A folder opens in the file manager, and a right click offers the rest.
- **Each command that ended** has a corner while the pointer is on it or on what it wrote: how it
  ended and how long it took, copying its output, opening it, and running it again (only with the
  prompt free and empty). A table (`psql`, `mysql`, PowerShell, `docker ps`, Markdown) or a list of
  a JSON opens in the grid, any other JSON as JSON, and the rest as text. It is in the menu of the
  terminal too. It needs a shell that marks its prompt, as PowerShell, `cmd` and Bash do when
  Vektora starts them; `cmd` does not tell how a command ended. _Settings › Terminal › Output of
  the programs_ turns off the files and the corner, each on its own.
- **Where a link opens** (_Settings › Links and browser_): in your browser, as always, in
  Vektora, or only what is of this computer (`localhost`) in Vektora. `Ctrl+Shift` and a
  click does the other, and a right click offers both and copies it. Mail and the pages where
  you sign in always go to your browser.
- **A browser inside** (Windows): _Web page_ in the right click of `+`, or a link. Back,
  forward, reload, address, find, zoom and tools of a developer. It keeps a session of its
  own, apart from the one of your browser, and _Delete the browsing data_ empties it. A page
  reaches nothing of Vektora: it asks for the camera, the microphone or where you are, a
  download is confirmed, one with a certificate that is not valid is not opened, and it keeps
  no passwords. The agents cannot read it or drive it.
- **More of a terminal** (_Settings › Terminal_, a group with _Behavior_, _Font and cursor_ and _Shells_): the shape of the cursor (block, bar
  or underline), the integration with the shell (off, PowerShell is started as it
  is, and tabs no longer follow its folder), and how long a command is to take for
  its end to mark the tab (10 s unless you say otherwise).
- **Shell profiles**: _Settings › Terminal › Shells_ lists them in the order they are offered
  everywhere; drag one by its handle, or move it with the arrows. Each has the icon you
  choose; without one, a drawing of the program it runs (PowerShell, Command Prompt, Git
  Bash, WSL, Ubuntu, Debian, Bash, Zsh, fish, Nushell, Python, Node, SSH) or, on Windows,
  the icon of the program itself.
- **Right click** on a terminal, a tab, a harness or a running agent opens its menu.
- **A terminal that ended**: one that ends badly stays to be read, and _Start again_ runs
  its shell again in the same pane. How long a command took is counted from the Enter that
  began it, not from the last one typed into it.
- **Runtime**: Node is looked for in the `PATH` of the shell itself, so a change with fnm or
  nvm shows in PowerShell and Command Prompt. It warns when `.nvmrc` or `.node-version` ask
  for another. Git Bash and the shells of Linux do not tell what changed after they opened,
  Volta and pyenv answer their default version, a range (`lts/*`) is shown and not compared,
  and of WSL only the shell is told.

### Tabs, panes and bars

- **Split**: `Ctrl+Shift+D` to the right, or _Split down_ in the menu of the pane; a
  tab takes up to four panes, in a grid. Each pane has a bar to close it
  (`Ctrl+Shift+W`) or to make it fill the tab (`Ctrl+Shift+M`). Drag a pane by that
  bar onto another: the pane it will be is drawn where it lands (an edge, or the middle to swap
  places), and `Esc` leaves it where it was. Dropped among the tabs it becomes a tab;
  a tab of one pane dragged onto a pane becomes a split. The search moves the
  pane with the keyboard (_Move the pane to the left_ …). The grid is kept with the
  session.
- **Closing** asks first when it would cut something short: a terminal that runs
  something, an agent, or a window with many tabs (_Settings › Startup and session › Ask before
  closing_: when something runs, always, or never).
- **Tabs**: double click (or `F2`) renames one; its menu gives it a color and an icon,
  puts it in a group that folds, moves it and duplicates it; drag to reorder. It is seen under the pointer while the others make
  room for it, and `Esc` leaves all as it was. A group is dragged whole by its name, and
  its colour is the ground of its tabs, but for those with one of their own. While a tab is
  dragged the pointer says where it goes: held over the middle of another tab it makes a group of
  both, drawn before it is let go, with its name and colour to be chosen after; over a group it joins it, and a folded group opens. Over another window its place shows in
  the bar of that one, and out of them all it opens a window of its own. A group can have an icon,
  gives its tabs colours at random (_undo_ is in the notice), and resting the pointer on it opens
  a card with its tabs, the agents that wait and the processor and memory they take. The open tab
  has a firm edge; one that wants you blinks and shakes a little
  (_Settings › Notifications_ turns that off; _Settings › Tabs › Icons_ chooses whether terminals
  and agents have an icon). With no icon, two letters say where it is: `api-gateway` is Ag, `vektora`
  is Ve, and no two tabs have the same;
  _Letters_, where the icon is chosen, takes up to three of your own. _Keep the look for this folder_
  keeps the name, the colour and the icon for what you open there from then on, or in a folder
  inside it (_Settings › Tabs › Layout › Settings of each folder_ lists them).
  _Configure this route…_, or _this agent…_, the first in the menu of a tab, opens a window with
  all of it: the model, the reasoning, the mode and the account Claude starts with there, how its
  tabs look, and its shell or its shortcuts. What you change is only of that tab until you press _Set as
  default_. _Save the settings of tabs automatically_ (off) keeps each change by itself, and the button
  goes away; the look of your home folder and of the root of a drive is not kept so: every tab
  would take it. A `claude` you type yourself starts with what Claude has. The menu of a tab also opens Claude in its folder, new or going on with the last
  conversation, in the tab itself: the terminal waits behind it, with all that was in it, and comes
  back when Claude ends. With a session at work there, a new one asks before closing it, and going
  on only says so.
  The color washes the tab and edges it; _Other color…_ takes any one, from a palette, the
  picker of the system or its code (`#ff6600`), and so does a profile. A tab
  shows the folder its shell is in, and resting the pointer on it opens a card with
  the rest: what each pane runs and where, its branch and changes, whether it still
  runs or how it ended, and for an agent its state and the model, reasoning and mode
  of its session. The card also draws the processor and the memory its panes took in the
  last two minutes.
- **What each tab is at** is over the corner of its icon: an hourglass while it works, `?` when
  it waits for your answer, `!` when it asks for a permission, a tick when it is done, a cross
  when it failed (both until you look) and a line once it is over. A folded group shows the one
  that asks most of you. It is so for agents and for any terminal where you opened Claude by
  hand, also without the plugin: its title and its screen tell it.
- **Favorite tabs**: _Favorite_, in the menu of a tab, puts a star on it, which lasts with the tab.
  It stays on show when its group is folded.
  The right click of `+` lists them, and also opens a terminal, an agent, a flow, a document,
  a page or an expression to try, or one of the tabs you closed.
- **Closed tabs**: the clock beside the tabs lists the last 100, to open one again with its
  name, colour, icon, panes and folder; `Ctrl+Shift+U` opens the last one. Its process
  does not come back: a terminal starts a new shell there, an agent a new conversation.
- **Closing a tab** shows which one goes: it fades where it was, and only then the others
  come together. The one that arrives under the mouse takes no click until you move.
- **Files under their tab**: a file opens under the tab whose tree it came from, set in and
  tied to it. It goes where that tab goes, and into its group; the count on the tab folds
  its files away. Dragged out, or with _Take out of its tab_, it is a tab like the others,
  and so are all of them when their tab closes: nothing unsaved goes with it.
- **What a tab shows** (a file, a change, the history, a request, a query, a page, a flow) has at the
  end of its bar the button that closes it. A terminal and an agent are closed by their tab. The panel
  of an agent is closed too; the menu of its bar shows it again.
- **Icon rail**: the tabs start in a narrow bar of icons, with the views (files, Git,
  HTTP, databases, agents, flows) under them. It opens over the content while the mouse or the keyboard is
  in it, so no terminal changes its size. _Settings › Tabs › Layout › Icon bar_ has it never open
  instead: resting on a tab, or reaching it with the keyboard, shows a card beside it with
  what it is doing. The same page puts the
  tabs in a column of their own (`Ctrl+Shift+B` narrows it to icons, and its edge drags
  its width) or at the top. _Surfaces_ draws each area
  as an island of its own, which is how the app comes; _Frame_ draws them in one block.
  The button that opens a new tab is apart from the tabs, past a line.
- **The views of the rail**: a right click on them, or on the room between them, offers
  which ones show (one that is hidden still opens with its shortcut and from the
  search), _Fold the views into one button_, which offers them in a menu, whether the rail
  opens under the pointer, where the tabs are, and the page of the settings for the
  rest. On a view, the same menu moves it to another bar.
- **Views that hide by themselves**: _Hide the views, and show them under the pointer_, in that menu, leaves a
  thin strip over the settings. They come up over the tabs as the pointer or the keyboard gets
  there, and the strip keeps their counts.
- **Panels**: one at each side and one below, each with a button at the right of the title
  bar that opens it on what it showed last (`Ctrl+Shift+L` for the one below). Views (Files, Agents, Git, HTTP, Data) and tabs (a terminal, an
  agent, a file) are dragged to any of them: the places light up as you drag, `Esc` leaves it
  where it was, and _Move to_ in a menu does the same. A panel holds several things as tabs of
  its own, or two at once. What is in one stays in sight as you change tabs, and a terminal
  goes on running, without starting again. The inner edge sets the size.

### Git

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/changes-dark.webp" />
	<img src="assets/changes-light.webp" alt="A changed file, before and after side by side, each line across from its own, next to the Git panel" width="100%" />
</picture>

- **Git panel**: `Ctrl+Shift+G`, on the repository of the current terminal: stage,
  commit, fetch, pull (fast-forward only), push, branches and stash. One button does what
  the remote needs next, and the arrow of _Commit_ also amends, or commits and pushes. Commit messages follow
  Conventional Commits with the gitmoji of their type (`feat(scope) ✨: summary`): a
  picker of the type and a field for the scope write the prefix, and a note tells what
  a message lacks without stopping the commit (_Settings › Git › Commits_ turns the
  emoji off). The sparkle button has the message written, only when pressed and always
  in that standard: it asks the agent that is open in that repository and ready (the
  one last used, among several), which already knows what changed, so far fewer tokens
  are spent than by a new session that reads the changes again. The request is typed
  in its terminal; the agent answers with the message between two marks and the hook
  that tells its turn ended hands it to the app, so it runs nothing and works in any
  permission mode, plan included. An agent that works or asks something is never
  typed to. The arrow beside the button chooses another open agent or a new session,
  which is also what is used when no agent can be asked. Nothing is committed. Vektora never
  forces a push nor resets; it deletes a branch only when git says its commits are in
  another, and does not amend nor rebase what was already pushed. Discarding and pushing
  ask first.
  What is discarded can be taken back: a file git follows keeps how it was in the local
  history, also when only a block of it is discarded, and one git never followed goes to
  the recycle bin of the system.
  _History_ opens in a tab: the local and remote branches,
  how far each is from its upstream, and the graph of the commits, to search and to act
  on (branch, tag, cherry-pick, revert). A merge that stops says which files are in
  conflict, and is gone on with, skipped (a commit of a rebase) or called off; a commit shows the files
  it changed, and each of them what the commit did to it.
  A repository whose own settings or hooks name programs for git to run (filters,
  hooks, a signing or SSH program) is not read until you trust it in the panel, and
  git is never run in a network folder that a terminal names.
  _Settings › Git › Trust_ lists the repositories you trusted, to stop trusting
  one, and _Commits_ takes instructions of your own for the message that is written for you
  (`{diff}` is where the changes go).
  The changed files are listed one after another or as a tree of their folders, as you choose
  with the button over them; a folder is staged, unstaged or discarded whole.
- **Sync**, beside the branch in the status bar, brings what the remote has and then sends your
  commits (`↓2 ↑1` says how many); it explains itself the first time, publishes a branch with no
  remote, asks how to join two that went apart, and never forces. The little panel of the branch
  has fetch, fetch from all the remotes, pull, push and sync at hand. The same five are commands of
  the search, on the repository of the terminal in focus, and take a shortcut of yours in
  _Settings › Keyboard_ (they come with none).
- **Sensitive branches** (_Settings › Git › Branches_): `main`, `master`, `develop` and `release/*`
  wear a shield wherever they are named, and the commit says so, with a way out to a new
  branch. It only tells: nothing is stopped. The list is yours, and empty turns it off. The same
  page chooses the style of all this, with words or compact.
- **Changes**: a changed file opens in a tab, side by side or as one text, with the other
  files beside it to tick as seen. `F7` and `Shift+F7` go through the changes, `Alt+Page Down`
  through the files. Each block, or the lines you choose, is staged, unstaged or discarded
  by itself, and undone; the right side can be edited there. Two or more lines that were taken away
  with nothing in their place are one bar, _12 removed lines_, that opens and folds with a click; the
  menu of the change, or _Settings › Editor › Git in the lines_, leaves them always open. Moved blocks are told apart,
  and spaces and empty lines can be left out. What you write about some lines goes to the
  terminal of an agent, written and **not sent**. Nothing is written when the file changed
  since it was shown.
- **What changed in a file** is marked beside its lines, against what the repository has
  staged: a green bar for new lines, a yellow one for lines that say something else, a red
  arrow where lines were taken away. A press on a mark opens the change right there, with
  what it said before, the way to the next one, a button that stages that change alone
  (the file itself is not touched, and the others stay to be staged), and (while editing)
  one that puts it back. A file git ignores, or one in a repository that is not trusted, has no marks.
- **The changes, among the lines**: a button over the file (or `Ctrl+Alt+C`) shows what was
  added, changed and taken away in its place, down to the words, while you go on editing;
  what went is never copied nor saved, and is folded as in _Changes_. The bar says how much it is, goes along it (`Alt+F3`,
  `Shift+Alt+F3`) and compares the file with the last commit, a branch or another commit too.
- **Who wrote each line**: a column with a block for each commit (`Ctrl+Alt+B`), or only the
  author of the line of the cursor, at its end. Its card has the whole message, opens the
  commit, and shows the file as it was before it, to go back along the history of a line. The
  same column is in the changes. Pointing at a commit, in the graph or in the panel, shows
  that card as well.
- **Conflicts**: your side, the result and the other side, by the names of their branches.
  What does not clash is settled already. For the rest: one side (`Alt+1`, `Alt+2`), both
  in either order (`Alt+3`), as it was (`Alt+0`), some lines, or your own text. _Settle the
  simple ones_ takes those that differ in spaces or in different words of a line, each
  marked and reversible. The file is not touched until _Apply_ (`Ctrl+Enter`), and what
  you had settled is kept if you close the tab. _Settings › Git › Conflicts_ can add a
  button that asks Claude for a proposal: off by default, it shows what is sent first, and you
  accept what it says or not.

### Files and the editor

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/markdown-dark.webp" />
	<img src="assets/markdown-light.webp" alt="A Markdown file split in two: its text at the left, and how it reads at the right, with a formula and a tip" width="100%" />
</picture>

- **Files**: `Ctrl+Shift+E` shows the folder of the current tab, with its path to
  go up by, and what git says of each file. It follows the tab, and a `cd` in its terminal;
  the open file is marked. A button starts from the root of the repository instead, and the
  pin keeps it where it is until you let it follow again or restart. One click looks at a file in a tab the next
  look reuses, two clicks keep it open. Arrows move, `Enter` opens, `F2` renames,
  `Delete` sends to the recycle bin (nothing is deleted outright). `Ctrl+P` goes to a
  file by its name or a part of its path.
  Back, on, up and home (the folder of the tab) are at the start of the path, with `Alt` and
  the arrows and with the side buttons of the mouse; the menu of home has the root of the
  repository, your folder, the desktop and the last ones. One button folds everything or
  unfolds it: it leaves out what Git ignores, and stops at 2,000 items. Another one opens the
  folder in the file manager of the system. _Settings › Explorer_ says whether its buttons are
  always seen or only under the pointer; there they are dragged between the bar and its menu.
  How the list looks is chosen there too, from a whole style or part by part (`explorer` under
  `window`): the pack of icons (Symbols, Material, Catppuccin, VSCode Icons, line or none), the
  folders, the arrows, what Git says of a file (a badge, a letter, an icon or a dot), the
  indent guides, the height of the rows and the row chosen. The packs are made by
  `node scripts/icon-packs.mjs`, and read only when chosen. A file that is open has a button on its row that
  closes it, as do the middle button of the mouse, its menu and the bar over the file.
- **Drag files in**: from the file manager of the system or from the files of Vektora,
  one or many, folders too. The place under the mouse lights up and says what will be done: an
  agent or a message gets them mentioned, without sending; a terminal gets the path, with the
  quotes of its shell; the tabs and the viewers open them; a folder of the tree takes them,
  copied from outside and moved from inside, and asks before it replaces anything.
- **Files in tabs**: code is shown highlighted and read-only; _Edit_ lets you change
  it and `Ctrl+S` saves. Colours for more than a hundred
  languages, ObjectScript (`.cls`, `.mac`, `.int`, `.inc`) among them. The language in the
  status bar is a button: it takes another one for that file, or for all that end as it does.
  Markdown opens as its page, its source or both, which scroll together: tables, code
  with a button to copy it, Mermaid diagrams (drawn in the colours, the letter and the
  corners of the app, and they follow a change of theme as they are; resting on one
  offers to enlarge it, and to copy its text, its SVG or its image), maths (KaTeX), notes, footnotes, tabs, an
  index, `:emoji:` and tasks that are ticked on the page. A page of MDX draws the usual
  components and never runs its code; a link to a file opens it in Vektora, a link to
  the web in your browser. Pictures of other machines are not fetched. A PDF is read here, with its pages in small, its index and a search (up to 25 MB;
  one written with old Asian encodings and no fonts of its own may lack letters).
  A `.csv` or `.tsv` file is a table: a press on a title sorts by it (up, down, as the
  file is), the edge of a title drags the width of its column (pressed twice, the one
  that fits), and a search leaves the rows that match. None of that changes the file.
- **Nothing typed is lost unasked**: closing a pane, a tab or the window with changes that
  are not saved asks first, whatever _Ask before closing_ says, and offers to save them.
  Saving over a file that an agent or another program wrote after you opened it asks which
  of the two stays. A `config.json` with a mistake is never written over: Vektora says so,
  runs on its defaults, and the first change you save leaves the file as it was in
  `config.json.broken`.
- **Local history**: a copy of a file is kept before Vektora, or an agent with its editing
  tools, changes it: up to 50 versions and 30 days (_Settings › Local history_), on this
  computer and apart from Git. _Local history_, in the menu of a file, lists them, compares
  each with how it is now, and goes back to one; what that replaces is kept as well. `.env*`
  files, keys and binaries are never copied, and what a command of the terminal writes is not
  seen.
- **Timeline**, at the foot of the explorer: the versions kept of the file on show and its commits,
  by date, or only one of the two. A press compares it with the one before; its menu compares it
  with now, goes back to it or copies it. It reads only while it is open, up to 50 at a time, and
  _Settings › Local history_ shows it with detail or compact.
- **How code looks** (_Settings › Editor_): the font, its size, the height of the lines, the
  space between letters, the cursor and more, for files, changes, conflicts and queries at
  once, over a sample that follows. A file may also be put in order when it is saved (spaces
  at the end of its lines, empty lines at its end); it starts off.
- **Marks in the text**, off until you ask for them: a sample beside each colour, in styles
  and strings, and the words you choose (`TODO`, `FIXME`…) in the comments.
- **The right click of a file** puts what is chosen in quotes, brackets, a tag, an `if` or a
  `try` of its language, sorts the keys of a JSON (not of one with comments, which would be
  left out of place), and goes to the words of its comments. `Ctrl+D` writes the line again
  and `Ctrl+Alt+D` adds the next one that says the same to what is chosen.
- **Tools for the text**: what is chosen, in every cursor, or the word at the cursor when nothing
  is. They change its case (`camelCase`, `snake_case`, `UPPER CASE`…), clean it, sort and join its
  lines, or write it as Base64, URL, HTML or JSON and back. _Normalize_ takes away the accents, the
  apostrophes and the quotes at once. They are in the search of the top bar and in the right click of
  a file or a query that can be edited; one undo brings the text back. None has a key until you give
  it one (_Settings › Keyboard_).
- **Format a document**: `Shift+Alt+F`, the search or the button over the file, for JSON,
  JavaScript, TypeScript, CSS, HTML, Vue, Markdown, YAML and GraphQL (Prettier, with the
  nearest `.prettierrc` in JSON or YAML, `package.json` and `.editorconfig`; a configuration written in
  JavaScript is told and not run) and for ObjectScript. The one of ObjectScript changes
  only the indentation and the spaces at the ends: if anything else would change, it leaves the file as it is. The
  result is not saved until you save it, and `Ctrl+Z` takes it back; a file with a
  mistake is left alone, and its line told.
- **Regular expressions**: _Try a regular expression_, in the search, the right click of `+` or
  the one of the code. The expression is coloured and told part by part, with what it finds,
  its groups, what it replaces and splits, texts that must and must not match, and a library to
  start from and add to. It runs as JavaScript or with the ICU of Windows, the engine ObjectScript
  uses (the version of your IRIS may be another), is stopped after a second, warns of
  the shapes that can take forever, and is copied as either.
- **Spelling** (_Settings › Spelling_), in Spanish and English at once and with no internet:
  Markdown and text, the message of a commit, and, if you ask for it, the comments and texts of
  code and what you write to the agents, each with a switch of its own. `Ctrl+.` or a right click
  offers other words, or adds it to your dictionary or to the one of the project
  (`.vektora/words.txt`). The words of cSpell are read too.
- **The `.vscode` folder of a project**: the tree of files follows what its
  `.vscode/settings.json` says (the nearest one, from the folder on show up; it is only
  read). With `explorer.fileNesting.enabled`, the files that
  go with another are listed under it (`a.spec.ts` under `a.ts`, the lock file under
  `package.json`), by its `explorer.fileNesting.patterns` or the usual ones where it has
  none: the arrow of the file, or `→` and `←`, show them and put them away, and
  `explorer.fileNesting.expand` has them in sight from the start. What `files.exclude`
  leaves out is listed with the hidden files only. _Settings › Explorer › Files under the
  file they go with_ has _As the project says_, _Always_ and _Never_. The file on show is
  found in the tree also when it is under another.
- **The tasks of a project**: those of its `.vscode/tasks.json` are in the search (_Task:
  …_), and one runs in a new terminal of its folder, in your usual shell. Nothing of that
  file runs by itself: what would run is shown first, with its folder and what it sets, and
  waits for your yes, unless you trust the repository (_Settings › Git › Trust_). Only the
  ones of type `shell` and `npm` that need nothing else are offered: one that waits for
  others, or asks for the open file or for an answer, is left to VS Code.
- **Import from VS Code** (_Settings › Editor › Type_, or the search): what a profile of your VS Code
  has other than here, side by side, to take what you mark and undo it from the notice. Only a
  closed list of settings is read (fonts, cursor, lines, terminal, theme): never the rest of
  the file, where keys and servers are, and nothing is written in VS Code.

### Documents and diagrams

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/designer-dark.webp" />
	<img src="assets/designer-light.webp" alt="The DBML designer: tables, a view, a type and a procedure drawn as boxes, with the lines that join them" width="100%" />
</picture>

- **DBML**: a `.dbml` file is drawn as a diagram of its tables and relations (wheel to
  zoom, drag to move): each column with its key, what it points at and its marks (`NN`,
  `U`, `AI`, `IX`), the columns a table takes from a partial (`~base`), each enum as a box
  of its own tied to the columns that are of it, the groups of tables as a zone with
  their name and colour, the notes, the colour of a head, and each end of a relation as
  one (a bar), many (a foot) or none (a ring). The relations go around the tables, and the
  ones that are `inactive` are broken lines. Seen from closer, a small map says what is on
  show and takes you elsewhere. Resting on a table or a column says it
  whole: its note, its default, what deleting does. A table goes where it is dragged
  and folds to its head; where they are left is kept in `<file>.dbml.layout.json` beside
  the file (whole numbers, in order, so it goes well in a repository), and _Tidy up_
  forgets it. A search finds a table or a column, a double press
  goes to the line it is written on, and the menu of a table shows it with its related
  tables only. _Take the diagram out_ copies it or saves it as SVG or as an image, or
  opens the SQL that creates it (PostgreSQL, MySQL, SQL Server) as a draft. The text is coloured as DBML and
  _Format_ sets it in order; what is wrong is marked on its line, the tables, columns,
  types and settings that fit are offered as you write, and the table the cursor is in is
  pointed out in the diagram.
- **Designing a diagram**: the drawing is also where it is made. Its bar puts a table, a
  view, a procedure, a function, a type or a note; a double press on a name writes it
  there; a column is dragged to another place of its table, and from the ring at its side
  to a column of another table to relate them. `Shift` and dragging chooses several, that
  are moved, put in line, coloured or grouped at once. The menus (right button) of the
  ground, a table, a column, a relation and a group have what each can do, and the
  properties at the side have the rest: type, key, default, note, tags, colour, what
  deleting does. The text is always the truth: each thing you do is written in it, without
  touching your remarks nor the order, and `Ctrl+Z` takes it back whole. A tag shows only
  what has it, and a relation can show which way it flows (it is still with _reduced
  motion_).
- **`.vdbml`**: DBML has no words for views, functions, procedures, triggers, sequences,
  types of your own, tags or flows. A `.vdbml` file is DBML with them:

  ```
  Procedure sales.close_month [tags: [billing], color: #7a56c8] {
    in period date
    out total decimal(12,2)
    uses: [sales.bills]
    body: ```sql
      UPDATE sales.bills SET closed = 1
    ```
  }
  ```

  When a `.dbml` needs one of them, Vektora offers to make a `.vdbml` beside it, and leaves
  yours as it is. _Export to plain DBML_ gives what any program reads, with what is new
  taken out or left in comments that come back when Vektora opens the file.
- **From a database, from SQL, and against another**: the menu of a schema in _Data_ has
  _Draw it as a diagram_: its tables with their indexes and their keys of several columns,
  and its views, routines and triggers with their code (by JDBC and ODBC, only the tables
  and their keys). What the server does not let be read is told, and the rest is drawn. A
  `.sql` file has a button that draws what it makes, and _Bring from SQL…_ in the bar adds
  to a diagram only what it lacks: PostgreSQL, MySQL, SQL Server, SQLite, Oracle and IRIS
  scripts, as their tools write them. _Compare with another file…_ tells what this diagram
  has that a `.dbml`, a `.vdbml` or a `.sql` does not, and the other way round.
- **Mermaid**: a `.mmd` or `.mermaid` file has a canvas of its own (wheel to zoom, drag to
  move), and it is copied or saved as SVG or as an image. While the text cannot be read the
  last drawing stays, with what is wrong and its line, marked in the text too. An empty file
  offers a flow, a sequence, entities, classes, states or a Gantt to start from. A text that
  sets `layout: elk` is laid out by ELK, here and in Markdown.
- **BPMN**: a `.bpmn` file (2.0) is drawn: pools, lanes, tasks, events, gateways, data and
  the messages between them. Wheel to zoom, drag to move, the arrows to go from step to step,
  a search, and for each step its details, what comes before and after, and its line in the
  source; _Split_ draws what you write. A process without a drawing of its own is laid out. It
  is a viewer: nothing is moved in the drawing. The colours a file gives, choreographies,
  conversations, and groups with no place of their own are not drawn.
- **HTML pages** work as in a browser, however long they are: their scripts run, their links
  lead on, and there are back, on, home, reload, zoom and a search, with the keys and the side
  buttons of one. A link to another kind of file opens it in its viewer; the web, in your
  browser. A page is kept apart: it reaches neither the app nor the files, and no network until
  you allow it for that page, which is forgotten when the file changes. One that insists on
  taking the keyboard while you type elsewhere is no longer shown.
- **CSV as a sheet**: a `.csv` or `.tsv` is written in its table: `Enter` or a letter writes a
  cell, a range is copied to and from Excel, rows and columns are added, moved, copied and
  taken out, and `Ctrl+Z` goes back. **Only what you change is written again**: the quotes, the
  ends of line and the rest of the file stay as they were, byte by byte. The bar over it has the
  separator (found by itself, or the one you say), the titles and a colour for each column. The
  menu of a title sorts, filters, hides, pins, tells what the column holds, says how its dates
  and numbers are read and shown, and converts them, with a sample first. Rows with more or
  fewer cells are marked. One over 2 MB is only read, from its start.
- **Notebooks**: an `.ipynb` file opens as its cells, with what they gave: text, errors in
  their colours, tables, pictures, Markdown and maths. HTML is shown apart, with no
  scripts. Cells are written, moved, split and undone (`Ctrl+Z`), and only what you
  change is written when you save. _Run_ (`Ctrl+Enter`; `Shift+Enter` goes on to the
  next one) uses the Python of the nearest `.venv` or of the system, or the Node.js of
  this computer (22.13 or later), for JavaScript and TypeScript: types are taken out, not
  checked, and `enum` is not understood. Jupyter is not needed. A notebook runs with your
  permissions, so the first run asks, and again when its code changes outside its
  view; opening one never runs anything. Other languages are read and edited.

### API client

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/api-dark.webp" />
	<img src="assets/api-light.webp" alt="A request and its answer: the address over its parts, and under them the JSON that came back, with its status and time" width="100%" />
</picture>

- **API client**: `Ctrl+Shift+H` has the requests of the folder as a tree, to look through,
  drag, rename and run, with what was sent by day and the variables. They are `.http` files:
  Git keeps them and an agent can read them. A request opens in a tab with its address,
  parameters, headers, authorization, body and scripts in forms that edit the text of the
  file and nothing else; _See the text_ shows it. The answer goes below or beside: JSON as a
  tree that is searched, filtered by path and turned into a table, its cookies, its times, and
  a comparison with another answer. A `curl` pasted in the address becomes the request.
- **Collections and answers**: a collection is a `.http` file of the folder on show; the panel
  says which folder that is and opens it, and a file or a folder of them is renamed, copied
  beside itself or sent to the recycle bin from its menu. An answer opens in the view of what
  it says it is (JSON, HTML, XML, a picture) with its tree, its table and its text beside,
  and _Timing_ tells where its time went stage by stage, its sizes, and how it compares with
  the answers that request had before.
- **Examples**: the bookmark of an answer keeps it in a file beside the request, with its
  secrets hidden, and writes `<> ./name.200.json` at the end of it, as JetBrains does. It is
  compared with later answers.
- **Connections that stay open**: gRPC (from `.proto` files, or asking the server what it has),
  WebSocket, server-sent events, Socket.IO (v3 and v4, over WebSocket) and MQTT (3.1.1 and 5).
  They are chosen where the method is, and share a view: each message with its way, time and
  size, to filter, pause, see whole and save. It holds 5,000 messages or 20 MB and tells what
  is gone. An ordinary answer that is a stream of events is followed the same way. A
  connection closes with its tab, and does not open again by itself. In a file:

    ```http
    ### Greet
    # @proto protos/greeter.proto
    GRPC localhost:50051/greet.v1.Greeter/SayHello

    {"name": "Ana"}

    ### Live
    WEBSOCKET wss://api.example.com/live

    {"join": 1}
    === wait-for-server
    {"join": 2}

    ### Room
    SOCKETIO https://api.example.com/rooms

    ack ["join", {"room": 1}]

    ### Sensors
    MQTT mqtts://broker.example.com
    Version: 5
    Subscribe: sensors/# qos=1

    sensors/kitchen qos=1 retain
    {"t": 21}
    ```

    `===` goes between two messages and `=== end` says that nothing more is sent. gRPC also
    takes `# @proto-path folder` and `# @timeout 5000`; MQTT takes `Client-Id`, `Username`,
    `Password`, `Keep-Alive`, `Clean`, `Will` and `Will-Message` as headers, and Socket.IO
    `Socket-IO-Path` and `Socket-IO-Auth`.
- **Who asks**: a token, a user and password (Basic or Digest), a key, a signature of AWS or a
  token of OAuth 2. A token of OAuth 2 is got by logging in with the browser of the system
  (with PKCE), with a code in another device, or by the client by itself; it is kept in the
  credential store, renewed on its own and sent only to its sites. The file has only its
  name. Forgetting it does not tell the server.
- **What a file shares**: headers and who asks, for all its requests. One may leave some out
  or say its own. In the file:

    ```http
    # @common-header X-Tenant: north
    # @common-auth oauth2 people

    ### Log in
    # @auth none
    POST https://api.example.com/login

    ### Files
    # @auth aws {{key}} {{secret:AWS_SECRET}} region=us-east-1 service=s3
    # @without X-Tenant
    # @no-cookie-jar
    GET https://files.example.com/
    ```

    `# @auth` also takes `bearer TOKEN`, `basic USER PASSWORD` and `digest USER PASSWORD`. MQTT
    takes nothing that is shared.
- **Requests that need others**: `# @depends login` runs another request of the file
  first, and `# @save ACCESS_TOKEN = $.access_token secret api.example.com` keeps a value
  of its answer as a secret of the session: in memory, never shown, sent only to its
  hosts. It is used again until its `expires_in` ends. Both are written from _Before_
  and _After_.
- **Variables and secrets at hand**: the _HTTP_ panel (`Ctrl+Shift+H`) has the environment
  in use, the requests of the folder, the variables and the secrets, and creates any of
  them. Typing `{{` or `[[` offers their names, or to create the one that is missing.
  `"$VEKTORA_CLI" env` lists them for an agent, a secret only by its name.
- **Environments**: _Settings › Variables and secrets_ keeps sets of values (`dev`, `qa`, `prod`) and
  the one in use: `{{host}}` takes its value from it, in a `.http` file (which can
  say otherwise with `@host = …`) and in `vektora http`, where `--env qa` names another
  and `--var host=…` wins over both. _Every environment_ holds the values of all of them;
  an environment may say its own. A value lives in `config.json`, in plain text,
  unless you mark it as a _Secret_: then it is hidden, kept in the credential store
  with the hosts it may be sent to, and the environment keeps only its name. It is
  used as any other value (`{{token}}`), with the rules of a secret.
- **Scripts**: JavaScript before (`< {% %}`) and after (`> {% %}`) a request, with what is
  usual of Postman: `pm.variables`, `pm.environment`, `pm.request`, `pm.response`,
  `pm.test`, `pm.expect`, `pm.sendRequest` and `pm.secrets.set`. They run in a small engine
  inside the core (QuickJS) with no disk, no network of their own and no value of a
  secret, for 2 seconds, 32 MB and 10 requests at most. A file that has them, or that sends
  files, asks for your trust before its first run, and again if it changes outside.
  `"$VEKTORA_CLI" http run api.http "My user" --env qa` runs one from a terminal or an
  agent (it ends with 1 if a test fails); `http list api.http` names them.
- **Cookies**: what a site gives goes back to it, in each environment by its own. The button
  beside the environment shows them, to change or delete. They are forgotten when Vektora
  closes unless _Settings › Network_ keeps them, in the credential store.
- **Network** (_Settings › Network_): the proxy of the system or one of your own,
  authorities of your company (each is trusted by its fingerprint), certificates that say who
  you are to a site, and sites whose certificate is not checked. To one of those no secret,
  token or cookie is ever sent, and each answer says so. An automatic proxy script (PAC) is
  not read, and this machine is always reached directly.
- **Run a collection**: a folder, a file or the requests you tick, in the order you drag
  them, several times, with a pause and once for each row of a CSV or a JSON. It tells how each
  went as it goes, runs again only what failed, and saves a report (JSON or JUnit). From a
  terminal: `"$VEKTORA_CLI" http run folder/ --trust --data rows.csv --repeat 2 --bail
--junit report.xml`; it ends with 1 when something fails and 2 when it could not start.
- **Try a server** (_Performance_, where a collection is run): the requests you tick, asked
  again and again by several at once. _Smoke_ is one alone for a short while, _Load_ lets them
  come in little by little and stay, _Stress_ adds more at each step, _Spike_ sends them all
  at once for a while. It tells requests per second, the share that failed, median, p90, p95
  and p99, what came second by second, and why what failed did. It is made for your own
  server and kept small on purpose: 100 at once and 10 minutes at most, 200,000 requests, a
  question before any try with more than one, and a report with numbers only (no address, no
  body, no words of an error), that is exported as JSON or, second by second, as CSV. The
  _weight_ of a request is how many times it goes in each round.
- **Code, import and export**: a request is written as curl, fetch, axios, Python, C#, Java,
  Go, PHP, PowerShell or ObjectScript, with its secrets by name only. OpenAPI 3, Swagger 2,
  Postman, Insomnia, Hoppscotch, HAR and curl are imported: what would be written is shown
  first, and credentials go to the store of the system. Requests are exported to Postman,
  OpenAPI and `.http`. A credential typed by hand in a file, and not kept as a secret, is
  in the code and in the export to `.http` as it was written. The one to OpenAPI has none, and
  the one to Postman leaves empty the variables called as one.

### Secrets and your settings

- **Settings**: `Ctrl+,`, with a search over every option. The sections are at the left, by groups
  (General, Workspace, Terminal, Code, Agents, Connections), and the parts of a section are tabs
  over it. A dot marks what is not as it came, and _Reset section_ puts it back after asking.
- **Secrets**: _Settings › Variables and secrets_ keeps credentials in the credential store of your
  system (Credential Manager, Keychain, Secret Service), never in a file of Vektora (but
  sealed, when you ask for it: see _Vault_), and never shows one again. A request names a secret as `{{secret:NAME}}`; the broker puts
  it in on the way out and takes it out of the answer. A secret goes only to the hosts
  you allowed for it (the list is kept with the value, where editing a file of Vektora
  cannot widen it), only over https (or to this machine), and redirections are not
  followed. An agent in a terminal of Vektora uses it without seeing it:
  `"$VEKTORA_CLI" http GET https://api.example.com/users -H "Authorization: Bearer {{secret:API_TOKEN}}"`.
  `VEKTORA_CLI` is `vektora-cli`, a program of the console installed next to the app: a
  shell waits for it and gets the code it ends with, which it would not of a program
  with a window.
  The broker guards HTTP requests; a program of your own user can still read the
  store of the system by itself.
- **A secret for a command**: a tool that takes a credential no other way gets it in
  its environment, for that one command:
  `"$VEKTORA_CLI" run --secret DB_PASSWORD=PGPASSWORD --env qa -- psql -h db.example.com`.
  `--secret NAME` puts the secret in a variable of its name (or the one after `=`);
  `--env` puts the values of an environment in variables of their names. This is
  the one way a secret leaves the broker: the command can print it or send it
  anywhere, the hosts allowed for it do not apply, and nothing is taken out of what
  it prints. A secret is given to a command only once you turned _May be given to a
  command_ on for it (off for a new one); that is kept with its value, in the store
  of the system, where editing a file of Vektora cannot turn it on. Whoever can run a
  command in your terminal, an agent too, can ask for the ones you allowed.
- **Vault** (_Settings › Settings folder_): your settings in a folder you choose, like a vault of notes,
  to keep them in git and open them on another computer. An empty folder gets the settings of
  now (settings, environments, connections, themes, flows, tasks); one that already has
  settings is used as it is. It is used from the next start, and nothing is taken away from
  where the settings were. What is of one computer (open windows, history, the record of the
  tasks) stays out of it. From the same page the folder is made a repository of its own, told
  its remote, and its changes are committed (all of them in one commit), fetched, pulled
  (only forward) and pushed: never forced, as everywhere else. A folder inside another
  repository is left to the panel of Git. Which folder it is is said in `home.json`, beside
  the settings the app starts with.
  The values of the secrets never go in the folder as they are. To take them with you they
  are **sealed** with words only you know: `secrets.sealed.json`, AES-256-GCM with a key made
  of the words by scrypt (N=2^17, r=8, p=1). The words have 12 letters or more and are kept
  nowhere: without them nobody opens the file, you neither. Sealing and opening are each
  agreed to in a dialog of the system, which nothing of the page can answer; opening keeps
  each secret in the credential store of that computer, over the one of the same name.
  The open sessions (OAuth 2 tokens and the cookies that are kept) go with them only when
  you tick it; it is off each time. _Start again_ restarts Vektora in the folder.

### Agents at work

More of them is in [Integration with Claude](#integration-with-claude), [Agent status](#agent-status) and [Flows](#flows).

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/agents-dark.webp" />
	<img src="assets/agents-light.webp" alt="Two agents in the panel, one that needs you and one that is ready, with the harnesses at hand under them" width="100%" />
</picture>

- **Agents**: _New_, in the panel, or `Ctrl+Shift+N`, opens the window of the agents: choose a
  harness, say what you want, with which model and how much reasoning, and start it. The
  panel at the side follows the ones that run, and keeps the pinned harnesses at hand.
- **Agents panel**: `Ctrl+Shift+A`. The agents that are open, a Claude you opened by hand among
  them, go by what they need: first the ones that wait for you, with their answers there, then
  the ones at work and the ones that are ready. A button puts them by harness instead, each
  with its agents in it. The window of the agents has both too, and it is remembered.
  _Add a folder_ asks, with the dialog of the system, for a harness or for a folder that holds
  several. Then start an agent from a harness or from one of its commands. The gear of a harness, in
  the window of the agents or in _Settings › Harnesses_, changes what it starts with, its
  name, what it says it does, its icon, its colour and its avatar, for you alone. The gear of a folder that holds several takes a filter of its
  sub-folders (for example `AI.Harness.*`); a folder where no harness is found says so.
- **Many agents at once**: `Ctrl+Shift+J` goes to the next one that waits for you. The
  panel tells the branch and how many files are changed in the folder of each; a press
  shows them. _Mention in the agent_, in the menu of a file or with `Alt+K` over a
  document, writes the file (and the lines you chose) in its terminal, without sending it.
- **What you write goes to the agent**: with no field holding the keyboard, typing in its tab
  writes to it, wherever you clicked last (_Settings › At work_ turns it off).
- **Edit what you write to Claude** as in any field: a press puts the cursor, dragging, `Shift`
  with the arrows, two or three presses and `Ctrl+A` select, and then you cut, copy, paste over
  it, type over it, erase it or drag it elsewhere (with `Ctrl`, a copy). `Ctrl+Z` undoes. It is
  done with the keys Claude itself takes; _Settings › Terminal › Behavior_ turns it off.
- **Write a message**: `Ctrl+G` opens a box under the terminal of an agent, with several
  lines, undo and a draft that is kept. `@` looks for files, `/` for commands and skills, the arrow
  up brings what was sent before, and pictures and files go as chips. `Enter` sends and
  `Shift+Enter` goes to a new line, or the other way round. While Claude works, the message
  waits its turn. `Ctrl+G` opens an editor in Claude itself: to
  have that back, give `compose` another key under `keybindings` in the settings file.
- **Copy what Claude writes for you**: with the pointer on a quote, a piece of code or a table of
  its answer, two buttons copy it with its format, for Teams or Outlook, or show how it will
  look, where it is also copied as text or as Markdown. The bar of the agent tells when a draft
  is ready. It is the text Claude wrote, not the rows of the terminal, and nothing of it is
  kept. It takes all that was written in each turn, the plans too, and what was there before
  a session was taken up again, in the agents of Vektora and in the sessions with its plugin.
  A quote it was not told of (Claude is still writing, or has no plugin) is read from the
  screen, without its bar or the breaks that were only to fit. A table and a JSON also open in
  the grid, and a code of a shell (`bash`, `powershell`, `cmd`) has a button that runs it in a
  new terminal, in the folder of the agent. Code and tables can do without the buttons.
- **What was said**: `Ctrl+Shift+R` lists every message you sent to Claude in a terminal of
  Vektora, and what Claude answered, by day and by session, folder or all, to search, copy, go to that point, or use
  again (left written, not sent). Its chips add the answers of
  Claude and the reports of the subagents, which are read as a page, the commands and the notes of
  the system; the choice is remembered. The answers (the last 2,000) are read from the logs that
  Claude keeps in its own folder, of the folder you are in or of all: nothing is copied, and
  _Include what Claude kept_ leaves them out.
  The pin leaves the last message in sight over the terminal. All of it is on this computer;
  _Settings › Cards and messages_ stops keeping it.
- **An agent in its own worktree**: from the menu of a harness or the search. It asks for a
  branch, makes a folder for it in `<repository>.worktrees`, beside the repository, and
  opens Claude there: what it changes does not mix with the rest. It has the permissions
  of the harness. The Git panel lists these folders, and takes one away once all in it is
  committed; its branch stays.
- **Pinned harnesses** go first in the panel, the menu of a new tab, the home view, the
  search and the tray: drag them by their name in the panel or by
  their handle in _Settings › Harnesses_, or move them from their menu. The others follow by their last use.
- **Usage of Claude**: how much of the hours in a row and of the week is spent, in the
  status bar; a press lists the limits and when each starts again, and its detail opens
  `/usage` in a terminal, with the part of each model. The agents started from Vektora tell
  it with each answer, and in between Vektora asks Claude Code itself (`claude -p "/usage"`, which calls
  no model and spends no tokens): every 5 minutes with the window in sight, and with the
  button of the list. _Settings › At work › Refresh the usage_ changes how often, or turns it
  off. The list says from when the numbers are.
- **Options of Claude**: _Settings › Claude › Options_ changes the most used ones of Claude Code
  itself (model, effort, language, how it asks for permission, its signature in commits…).
  It shows what will change in its `settings.json`, writes that and nothing else, and only if
  nobody changed the file meanwhile. They apply in any terminal, from the next session.
- **Scheduled tasks**: _Settings › Tasks_ has an agent do something by itself: a
  harness, what to tell it (a command such as `/harness-start`, or any text), the AI
  tool, and when (every hour, every day at 9:00, or a cron expression of five
  fields). A run has no terminal: the tool is started in the folder of the harness,
  what it prints is kept, and its answer is told in a notice of the system. _History_
  shows how each run went and what the agent said. **Each run spends tokens of your
  subscription**: a new task is off until you turn it on, and _Run now_ asks first.
  Nobody is there to answer a question of permission, so what the harness does not
  allow is refused; a task may ask to only read (`plan`) or to change files
  (`acceptEdits`), never to skip permissions. Tasks run while Vektora is open; with
  _Keep Vektora in the tray_ (off by default) closing the last window leaves it in the
  tray, and _Start with the system_ (off by default) starts it there. What was due
  while Vektora was closed is written down as missed, and is not run late. A run that
  ended can be gone on with: _Continue in a terminal_, in the history, opens its
  session in a tab (`--resume`), and nothing is sent until you write.

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/history-dark.webp" />
	<img src="assets/history-light.webp" alt="The messages of a folder by day, what the person wrote and what Claude answered, with the chosen one laid out" width="100%" />
</picture>

### Look and comfort

- **Colour themes**: _Choose themes…_, in _Settings › Appearance_, opens them all drawn in small, and takes one for the light look and one for the
  dark, each for the interface, the terminals and the code; _Change the theme_ in the
  search shows each as you walk the list. _Import a theme_ takes a theme of VS Code, a
  scheme of Windows Terminal or one exported from here; any can be duplicated and
  edited, and a `.json` left in the `themes` folder beside the settings is taken as
  well. Only colours are read from a file, never styles.
- **Fonts**: terminals start in Cascadia Code at 14 px. _Settings › Terminal › Font and cursor › Use the
  font of VS Code_ takes the font, the size and the ligatures your VS Code is set to
  (it only reads its settings file, when you press it).
- **Densities**: _Settings › Accessibility_ has compact, normal and touch, with taller and
  more spaced controls and nothing that shows only under the pointer. _Density_ in the
  search changes it too.
- **Zoom of the content**: `Ctrl +`, `Ctrl -`, `Ctrl 0`, or the wheel with `Ctrl`
  held over the workspace. It changes the text of every terminal and document of the
  window at once, not the bars, and is remembered. At 100% it is drawn a tenth larger than the
  sizes the settings say. The zoom of the whole interface is
  apart: `−` and `+` in the status bar, whose figure opens both.
- **Window buttons**: _Settings › Appearance › Window › Window buttons_ puts minimise,
  maximise and close at the left or at the right of the title bar, whatever the
  system does.
- **Smooth scrolling**: _Settings › Appearance › Window › Smooth scrolling_ is on, off or as the system
  says. Terminals follow it at once, lists and pages when Vektora starts again.
- **Movement**: avatars, the signs of the tabs and loaders move at 60 frames a second. _Settings ›
  Agents › Movement_ takes them to the pace of the screen, or stills them.
- **Scroll bars** stay out of the way: they show while the pointer or the keyboard is on
  what they scroll, and fade after. _Settings › Appearance › Window › Hide the scroll bars_ keeps
  them always in sight instead.

### Shortcuts and messages

Every shortcut can be changed in the settings file. A shortcut of the app is only that:
the editor does not also take it for one of its own. Holding one down does not repeat
it, but for zoom and for going from tab to tab or agent to agent. `Ctrl` `+` zooms in on
any keyboard, the numeric one too.

What the app cannot do it says in your language, with what to do about it; what the
program behind it said (git, a server, the system) stays under it, as it came.

### Window material

_Settings › Appearance › Window › Window material_ makes the window of Mica or of
Acrylic on Windows 11: the desktop shows through the bars around what you work on,
while terminals and documents keep a ground of their own. It is off by default,
applies when Vektora starts again (`"window": { "backdrop": "mica" }`), follows the
theme of the app, and stays off with the memory saver or with reduced transparency.
macOS and Linux have none yet.

With a material, two more settings need no restart. _Transparency_
says how much of it shows through the bars and the notifications
(`"backdropTransparency": 40`, of 100). _Also in terminals and the workspace_
(`"backdropContent": true`, off by default) lets terminals and the workspace show it
too, half as much so text stays readable; documents and cards keep their own ground.

_Menu and floating window transparency_ is apart, for the menus, the cards of the tabs, the
search and the questions, with or without a material (`"menuTransparency": 28`, up to 60; 0 is
opaque). They are a blurred material with the colour of the theme in two of its corners. The
large dialogs are solid, and so are the questions over a window of Mica or Acrylic.

Over a window of Mica or of Acrylic, what is under a menu is blurred as over any other
ground. WebView2 draws no blur where the page under a surface lets the window through,
so while a menu, a card, the search or the tab switcher is open, the page
has an opaque patch of its own ground exactly under it, and only there. What floats does not
slide there: it is with its ground from the first frame
(`src/libs/ui-core/internal/glass/glass-backing.ts`, turned on by `--ui-glass-backing`).

### Style

_Settings › Appearance › Window › Style_ is flat (`"window": { "style": "flat" }`): no gradients nor
highlights, a control is told by its fill or its line and only what floats casts a shadow.
_Raised_ (`"raised"`) is the look of before. A style is a block of tokens
(`src/libs/ui-core/styles/themes/flat.css`).

The icons of the menus have the colour of what they do: running is green, agents orange, the
terminal turquoise, Git purple, opening blue, creating teal, editing pink, favourites yellow, and
what deletes red. Moving, copying and folding have none. _Settings › Appearance › Window › Colour of
the icons in menus_ (`"window": { "menuIcons": "always" }`) leaves it only under the pointer
(`"hover"`) or takes it away (`"plain"`).

Notifications appear at the bottom right, over the status bar, as a surface of the
theme: their tone (information, success, warning, error) is told by their icon and by
a line of its colour.

### Autocomplete

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/autocomplete-dark.webp" />
	<img src="assets/autocomplete-light.webp" alt="The list beside the cursor of a terminal offers the branches for git switch, with the last commit of the chosen one" width="100%" />
</picture>

The lists of what can be written next are the same one everywhere: in the terminal, in the editor, in
the queries and in the fields that an agent reads. _Settings › Code › Autocomplete_ gives them one of
four looks (_JetBrains_, _Cards_, _Compact_, _With panel_), and turns off by themselves the color of
the icons, where each thing comes from, the panel with the detail, and each of the places below.

#### Naming things with `@`

In every field that an agent reads (messages, plans, questions, tasks, flows, reviews) `@` offers:

- **Files and folders** of where the agent works, written as `@path`, which Claude reads.
- **What is open**: files, pages, queries, terminals.
- **Git**: branches and commits.
- **Tables** of the databases you opened. Only the name is written, never what a table holds.

`↓` and `↑` choose, `Enter` or `Tab` write it, `Esc` closes the list. Each group can be turned off. In
a terminal with Claude the list is the one Claude gives: only its look is ours.

#### In the editor and the queries

A file offers what its language knows, its words, blocks to fill (`Tab` goes from one place to the
next) and the words that are already in the file. It is not an analysis of your project: it does not
know the methods of a class of yours. A query offers tables and columns with their type, their key
and where they point at; after `JOIN` or `ON` it writes the condition from the foreign keys.

#### In the terminal

While you write a command it suggests how to go on: commands and options, folders and files,
branches, scripts of the `package.json`, containers. The list beside the cursor and the grey text in
the line are turned off each by itself.

| Key | What it does |
| --- | --- |
| `Tab` or `→` | Writes the suggestion. You choose one of them, or both |
| `↓` | Goes into the list; until then, `↑` is still the history of the shell |
| `Esc` | Closes it until the next line |
| `Ctrl+Space` | Opens it. It can be changed |
| `Enter` | Always runs what is written, never takes a suggestion |

`Tab` also **goes over the folders**. With a path being written it opens the list of its folder: `Tab`
or `→` goes into one, `←` goes up, writing filters, and `Enter` writes the path without running the
line; a second `Enter` runs it. After `cd` there are only folders. With no path to offer, `Tab` is the
one of the shell. It works with the rest of the autocomplete off, and can be turned off too.

- **Where**: PowerShell, Command Prompt and Git Bash, at their prompt. Not in WSL nor over SSH, nor
  inside a program. Where PowerShell already shows its own grey text, ours is left out.
- **By modules**: each one is turned on or off. The ones that ask a service or use the network
  (Docker and Kubernetes, Azure and GitHub), the one of the tools of the computer and your own files
  come off.
- **What you ran in each folder** is offered there again. It is kept only on this computer, what seems
  to hold a secret is left out, and one button forgets it all.
- **Your own programs**: a JSON file for each one, named after it
  (`deploy.json`), in the folder that the settings open.

```json
{
	"description": "Puts a version in an environment",
	"subcommands": [
		{ "name": "up", "args": [{ "name": "environment", "values": ["qa", "prod"] }] }
	],
	"options": [
		{ "name": ["-c", "--config"], "description": "The file to use", "files": true },
		"--dry-run"
	]
}
```

### Settings

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/settings-dark.webp" />
	<img src="assets/settings-light.webp" alt="The settings with two changes that wait: each one says what it was and what it will be, over the button Apply" width="100%" />
</picture>

Settings live in one JSON file (its path is shown in _Settings › Settings folder_), which
holds only what differs from the defaults. A JSON Schema is written next to it, so an
editor completes and checks it. Lists (shell profiles, providers) are merged with the
built-in ones by `id`; `"disabled": true` hides a built-in one.

Nothing changed in the window of the settings reaches the app until _Apply_ (`Ctrl+S`), one
button for what is of Vektora and what is of Claude; the samples inside the window do show it. An
**orange dot** with a ring marks what is changed and not applied, in the option, its section and the
menu, with how many; a **blue** one marks what is not as it came. The bar at the foot says how many
changes wait: pressed, it lists them, what each was and will be, with a way back for each one. The
list scrolls when it is long, and `Esc` closes it.

The button tells how far it is as it applies. When something cannot be applied the rest is, and what
failed stays in the list with its reason. _Discard_ takes it all back, and closing with something not
applied asks first. What does something there and then (accounts, secrets, forgetting a history,
installing the plugin) does not wait for it.

```mermaid
flowchart LR
    change["You change<br/>an option"] --> queue["It waits in the list<br/>(orange dot)"]
    queue -- "Undo, Discard" --> before["As it was"]
    queue -- "Apply" --> each{"Can it be<br/>applied?"}
    each -- "yes" --> live["The app uses it<br/>(blue dot: not as it came)"]
    each -- "no" --> why["It stays in the list,<br/>with the reason"]
    why --> queue
```

```jsonc
{
	"terminal": {
		"fontFamily": "\"Cascadia Code\", monospace",
		"fontLigatures": true,
		"renderer": "dom", // or "webgl": faster with a lot of output, more memory
	},
	"shells": [
		{
			"id": "ubuntu",
			"label": "Ubuntu",
			"command": "wsl.exe",
			"args": ["-d", "Ubuntu"],
		},
	],
	"harnessRoots": [{ "path": "~/harnesses", "pattern": "AI.Harness.*" }],
}
```

### Databases

`Ctrl+Shift+X` opens them. PostgreSQL, SQL Server, MySQL and MariaDB, InterSystems IRIS,
MongoDB, Redis and SQLite, each with its own protocol and nothing to install, and any other
through its ODBC or JDBC driver.

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/databases-dark.webp" />
	<img src="assets/databases-light.webp" alt="The rows of a table under the query that brought them, next to the tree of connections" width="100%" />
</picture>

- **Connect**: choose the engine and fill the form, or paste an address (`postgres://…`) in the
  field of the server. IRIS is reached by its web port (the one of its portal: 52773, or
  443/80 behind a web gateway), not by the superserver (1972): pasting the address of its
  portal fills server, port, encryption and prefix. _Test the connection_ tries it before it is saved. Passwords go to the credential
  store of the system, tied to their server: if the server, the user, the tunnel or the certificates change, it is asked again.
- **Native or JDBC**: PostgreSQL, SQL Server, MySQL and IRIS are reached by the engine that comes
  with Vektora, which needs nothing else. _Driver_, in the form of a connection, changes it for the
  JDBC driver of its maker, which needs Java 8 or later. It never goes from one to the other by
  itself: if the driver, or Java, is missing, it says so and offers what to do. With IRIS, JDBC goes to
  the superserver (1972), and tells a null from a zero or an empty text, which the web API of IRIS does not.
- **Any other engine by JDBC**: choose _JDBC_, its driver and its address. Oracle, DB2, Snowflake,
  MariaDB and H2 are known; _Settings › Data › Drivers_ takes any other by its name in Maven
  (`group:name`) or as a `.jar` of yours.
- **Drivers** are in _Settings › Data › Drivers_: which way each engine goes, the version of each driver,
  where they are downloaded from (Maven Central, and your own Nexus or Artifactory, with its password
  in the credential store), and the Java they run with: the one of this computer, one you choose, or
  one downloaded only for Vektora. Nothing is downloaded until you say so, only over `https`, and
  each file is compared with the checksum of its source. A `.jar` of yours is a program that is given
  your password: it asks once before it runs, and again if the file changes.
- **A try** shows its steps (server, encryption, credentials, database) and where it stopped. Each
  cause has what to do about it: a button takes you to the field, tries again or waits longer.
  What the server said is under _Technical detail_. A try can be stopped, and so can a connection
  that is being opened in the tree, which says the same in its row.
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/connection-dark.webp" />
	<img src="assets/connection-light.webp" alt="A connection that was tried: it stopped at the server, which did not answer in time, with what to do about it" width="100%" />
</picture>

- **Security, tunnel and options** are the other parts of the form. The certificate of an authority
  of your own, the one of a client and the name to expect; a tunnel through a machine of your
  `~/.ssh/config`, opened by the `ssh` of the system with its own keys (it has to enter without
  asking for anything); how long to wait; and SQL to run each time a session opens, which in a
  connection that only reads is refused when it writes or changes the session.
- **A colour and a folder** keep connections in order in the tree.
- _Settings › Data_ has how long is waited for a server and a statement (5 minutes, then it is
  stopped in the server), when an unused connection closes, whether new ones only read, whether
  production asks before each write, and whether a lost session is opened again by itself. A
  connection can say something else in its _Options_.
- **Read only** is how a connection starts. PostgreSQL, MySQL and SQLite refuse to write by
  themselves in that mode. SQL Server, IRIS, ODBC, JDBC, MongoDB and Redis have no such session:
  there Vektora looks at each statement and stops the ones that write, which is a help and
  not a wall. Use a database user that can only read when it matters.
- **Writing** asks before a `DELETE` or an `UPDATE` with no condition, and before anything that
  destroys, as a `$out` of MongoDB, which takes the place of a collection. In a connection marked as _Production_ it asks before all that writes. The question
  lists every statement, before the first one runs.
- **Looking at a table** (_Show its rows_) brings a page of them, 200 if _Settings › Data_
  says nothing else, and the bar under them goes on to the next ones, which are asked of the
  server in the order of the key of the table. One with no key says _In no order_: a row may come
  twice until you press a title. ODBC, MongoDB and the engines that only go by JDBC have no pages. The bar over them, _WHERE_, asks the
  database for the ones that are so, while the search of the rows only looks in the ones that were
  brought, and says so. The whole statement is always in the editor; once you change it by hand the
  bar goes away. _Filter by this value_, in the menu of a cell, adds it to the condition.
- **Order and columns**: a press on a title asks the server for that order, of all the rows of the
  table; in the result of a query of yours it only sorts what was brought. Titles are dragged to
  another place, and their menu hides them or pins them to the left. _Columns_ brings them back.
  What you copy is what you see. _Settings › Data_ also says how dates and nulls are read, and how
  much of a long text is brought.
- **What is seen in the tree**: tables, views and routines have a folder each, and the schemas of the
  system are hidden; both are in _Settings › Data_. _Filter of objects_, in the menu of a connection,
  a database or a schema, writes rules that include or exclude by schema, name or kind: exact,
  prefix, wildcard or regular expression, with what they leave at the side. A filter has a name and
  is used in as many places as you want; the one of a schema is over the one of its connection.
  A filter only hides: it is not a permission.
- **The search of the tree** looks in what was read. When there are schemas that are closed it offers
  to look in them too, one by one, and it can be stopped.
- **Keys**: when the rows are of only one table, the titles mark its key and the columns that
  point at another table. `Ctrl` and a click on one of those values, or _Go to the row of…_ in its
  menu, opens that row in a tab. Where there is any doubt of what a column is, nothing is marked.
- **Changing rows**: when the rows are of only one table, with its whole primary key on show, and the
  connection is not read only, they are changed in the grid. Two clicks, `F2` or `Enter` write over a
  value; `Enter` takes it and goes down, `Tab` to the side, `Shift+Enter` is a new line and `Esc`
  leaves it as it was. The menu puts `NULL`, and adds, duplicates and deletes rows; `+` adds one too.
  `Space` opens the value at the side.
  - **Nothing is written at once.** What you change waits marked, and a bar shows its SQL, discards
    it or saves it. Another page, another query or closing the tab ask first.
  - **All or none**: it is saved in one transaction, apart from the one of the editor. If a row was
    changed by somebody since you read it, or is not there any more, nothing is saved and it says which.
  - In a connection marked as _Production_ the statements are always shown before.
  - With PostgreSQL, MySQL, SQL Server, SQLite, and IRIS by its JDBC driver. Not views, joins, binary
    values nor what is not whole in the grid; where it cannot be done, the menu says why.
- **Taking a table to a file** (_Export to a file_, in the menu of a table or of its rows) goes on in
  the background, page by page, with nothing of it kept in memory: CSV, TSV, JSON or JSON lines,
  in one file or many, and compressed if you want.
  - **How it is read**: _By key_ asks for the rows after the last one, so the last page costs the same
    as the first; _Parallel ranges_ reads many stretches of a numeric key at once; _Continuous read_
    is one query, for what has no key; _By offset_ is the last resort. The automatic one says why it
    chose. A key that repeats stops it: no row is left out in silence.
  - **When it is cut** (the network, an error, the app is closed) it goes on from the last whole page,
    with no row twice. What may pass is tried again by itself; a password, a permission or a wrong
    statement is not. If the columns changed in between it says so and starts again. _Continuous
    read_ always starts again.
  - **Columns** are chosen, dragged, renamed and given a format, and a fixed value can be added. In
    JSON a name with points makes objects (`customer.city`). The first rows are shown as they will
    be. Columns and format can be saved with a name.
  - The file ends in `.part` until it is whole, and never takes the place of another without asking.
    By pages it is not the picture of one moment if the table changes meanwhile.
  - The list of exports is in the header of the panel and in the status bar. _Settings › Data_ has how
    they begin and how many go at once. How far each one is stays in this computer, with the last key
    it read, and never with a password. MongoDB and Redis cannot be exported this way yet.
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/export-dark.webp" />
	<img src="assets/export-light.webp" alt="The form of an export: how the table is read and why, its columns, and the first rows as they will be" width="100%" />
</picture>

```mermaid
flowchart LR
    ask["Export to a file"] --> page["Read a page,<br/>after the last key"]
    page --> write["Write it to .part"]
    write --> mark["Keep how far it is"]
    mark --> more{"More rows?"}
    more -- "yes" --> page
    more -- "no" --> done["The file takes<br/>its name"]
    page -- "network, error,<br/>app closed" --> cut["Paused"]
    cut -- "Resume, from the<br/>last whole page" --> page
```

- **The connections** say whether they are connected, and the ones marked as _Production_ are apart
  when there are others.
- **Queries**: `Ctrl+Enter` runs the statement of the cursor or what is selected, and
  `Ctrl+Shift+Enter` all of it. Names are completed from the database. The rows can be
  searched, sorted, copied as CSV, JSON or `INSERT`, and opened as a file; a long value opens
  at the side, or all of its row, a line for each column. Each result is called by its table when it is of only one. Each tab has a session of its own, kept while it is used: one that rests for
  30 minutes closes, and a transaction left open in it is lost.
- **Agents have no access to any of it**, and a restored tab never runs its query by itself.

Known limits: SQL Server takes no Windows login nor a
certificate of a client. A tunnel leads to one server only, and MongoDB cannot check a certificate through one. Only IRIS
goes through the proxy, and only with its certificate checked: any program could write a
proxy in the settings, and read the password of the rest. In the same way, a data source of
ODBC says itself where it goes, and Vektora does not see it change. The fields of MongoDB are guessed from 20 documents. Redis has no
`SUBSCRIBE` nor `MONITOR`. IRIS does not tell how many rows changed nor stops a query in the
server. ODBC gives the first result only, and is for Windows. A driver of JDBC
does not go through the proxy of the settings, takes no certificate of a client, and refuses to
connect when it cannot check what _Security_ asks for. PostgreSQL, MySQL, SQL Server, IRIS and
SQLite have been tried against the real engine, both ways but SQLite; Oracle, DB2, Snowflake, MongoDB, Redis and
ODBC wait for one.

### Claude tools

_Settings › Claude › Servers and permissions_ shows what applies to Claude Code in a harness, or in every
project, each thing with the file it comes from:

- **MCP servers** of every scope, and whether each one is used, not approved yet or
  replaced by another. Values of variables and headers are never shown. Nothing is started by
  looking; _Test_ starts a server, and spends no tokens. Adding and removing is done by
  `claude mcp`, once you have seen what will be run.
- **Vektora-only servers** go to the agents of the harnesses where you turn them on,
  and leave the settings of Claude as they are. A variable can take a secret of
  Vektora (one that commands may have): it is given by `vektora-cli run`, and its value is in no file.
- **Permissions**: what is denied, asked and allowed, the rules that have no effect
  because another one wins, additional folders, the starting mode and the hooks. For a harness you can
  add rules that only its agents in Vektora get, tasks and flows too, or write them to
  its `.claude/settings.json` after seeing the change.

- **Own tools**: a `.js` file in the `tools` folder of the settings gives your agents a tool:
  its name, what it takes, and what it may use (hosts, secrets, reading files). It is
  off until you approve it, having seen its code; any change of the file asks again.
  It only reads inside of the harness, never `.git`, `.env` files or keys, and never writes; its
  requests go through the broker. _Try_ runs it without Claude, and the list
  says about how much context each one takes. Those you turn on for a harness are served
  to its agents by `vektora-cli mcp`.

Vektora reads the files of Claude and never its credentials, and does not offer to skip
its permissions. Servers of plugins, connectors of claude.ai and policies set from the
console of an organization or the registry are not listed.

### Several accounts of Claude

_Settings › Claude › Accounts_ keeps more than one account, each in a folder of its own
(`CLAUDE_CONFIG_DIR`): its sign in, history, settings, `CLAUDE.md`, skills, plugins and MCP servers
are apart from those of the others. With more than one, _New session with…_ and _Terminal with…_
are in the menu of a new tab, _Start with account_ in the one of a harness, and creating an agent
asks for it. The tab, its card and the bar of the agent tell the account by its colour; the main
one has no mark. A tab comes back with its account, and one whose account was removed says so
and never goes to the main one by itself.

Claude signs in by itself (`claude auth login`, in a terminal you see): the app never reads or
keeps a credential, and removing an account does not delete its folder. The limits of usage, the
prompts and the settings on show are of each account; flows and tasks go with the main one. With
`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN` in the system, Claude uses
that in every account, and the settings say so.

### Integration with Claude

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/question-dark.webp" />
	<img src="assets/question-light.webp" alt="A question of Claude in a card over its terminal: three numbered answers, and room for one in your own words" width="100%" />
</picture>

_Settings › Claude › Integration_ connects the two. It is off until you turn
it on, and each part has its own switch:

- **Answer from cards**: a permission, a question or a plan shows in a card over the terminal,
  with the whole command, the changes of the file or the plan laid out. Allow it, allow it from
  now on (only what Claude itself suggests), or refuse it saying why. `Ctrl+Shift+Y` goes to the
  next one, and the agents panel lists all that wait. _Answer in the terminal_ leaves it to
  Claude, and so does anything that goes wrong: nothing is ever allowed by itself. Until then a
  key typed in the terminal goes to the card over it: a number chooses, and the card stays.
  `/resume` and `claude --resume` have a card too, where the conversations are searched, filtered
  by project or branch, and chosen.
  A plan is read as a document, and corrected as one: select a part, or right click it, to strike
  it out, change it or leave a note. All of it goes back to Claude as one answer.
  A question is in bold, and what explains it goes under it with its lines and its lists. A
  card is never lost: answered in the terminal, or left for later, a pill brings it back while
  Claude waits. Each option of a question is a card with its number: that key chooses it (or a click), the
  last one is for an answer in your own words, and `Enter` goes on to the next question. With
  several, what you answered is shown together before it is sent.
  A plan is approved as it is, accepting edits, or with _Approve and auto mode_, which leaves
  Claude in its automatic mode for that session. That is the one place the app turns on a mode
  that asks less, only because you press it on that plan, each time; it is never offered on a
  loose permission, a mode that checks nothing (bypass) is never offered at all, and where your
  Claude does not have the automatic mode the plan is approved and the mode stays as it was.
  Plans and questions take the width of their pane; _Settings › Cards and messages › Room at the sides of
  plans and questions_ sets the margin (tight, normal, wide, or a number of pixels).
- **What Claude asks of itself** (how it is doing, whether to share the conversation) shows in a
  small notice at the corner of its terminal, that takes no keyboard. It is read from the
  screen, so a new version of Claude may leave it in the terminal, as before. Vektora never
  answers by itself; _Settings › Cards and messages_ leaves it in the terminal or has Claude not ask.
- **Its avatar** is also in a terminal where you opened Claude by hand, and goes when it ends
  (_Settings › At work_). Without the integration it is at rest: what Claude does is not known.
- **Claude can use Vektora**: it opens a file at a line, changes, a page or a table beside you
  without taking the keyboard, names its tab and leaves you a notice. Running something in a
  terminal, reading one or sending a request asks you first, once or for that terminal during the
  session; writing in a terminal asks every time. It cannot close tabs, change the settings,
  see secrets or answer a permission, and it only opens files of the folder of its session. What
  it did is listed in the bar under its terminal. It takes some context of each session.
- **Connect as an editor**: Claude knows the file you look at and what you select, never one
  of `.env`, a key or one its rules keep it from reading. A mark in the bar tells it, and stops it.
  Its edits open side by side, to accept, correct first or refuse. Claude does not document this
  channel: a new version may leave it without effect, and the cards go on.

How a question travels, and why nothing is allowed by itself:

```mermaid
sequenceDiagram
    actor You
    participant App as Vektora
    participant Hook as vektora-cli
    participant Claude as Claude Code
    Claude->>Hook: may I run this?
    Hook->>App: the question, with the word of its terminal
    App->>You: a card over that terminal
    alt You answer the card
        You->>App: allow, refuse or change
        App->>Hook: your answer
        Hook->>Claude: your answer
    else Answered in the terminal, or anything goes wrong
        Hook->>Claude: nothing
        Claude->>You: it asks in its terminal, as always
    end
```

It never leaves the computer: `vektora-cli` speaks to the app on the loopback, with a word that each
terminal has of its own and that is worth nothing once its process ends.

The agents Vektora starts have it at once. For the sessions you open by hand, _Install in Claude…_
adds a plugin with the commands of Claude itself (`claude plugin`), and _Remove_ takes it away.
Outside Vektora the plugin does nothing.

_Claude_ in the status bar says how that connection is: a plugin that was turned off, one of another
folder, files of another version, or a Claude newer than the last one seen connected. _Repair_ does
only what is missing, always with the commands of Claude and only when you press it; the sessions
already open have to be restarted. It is looked at as Vektora opens and when you ask, not at
intervals. The same panel tells whether the shell of the terminal is integrated, and if not, why:
PowerShell and Bash (Git Bash too) are; Command Prompt, WSL and SSH are not, nor a PowerShell whose
profile already runs a command.

The bar under the terminal also tells the context, the cost, the limits, the branch and the pull
request, when Claude tells them. For a session opened by hand it tells less: no context, cost or
limits, which only the status line has.

Known limits:

- Claude in WSL or over SSH does not reach Vektora.
- Another program that runs as you can read the files the editor channel leaves in
  `~/.claude/ide`. With them it can show you an edit as if it came from that terminal, and
  get what you select. It cannot answer a card.
- A terminal where an agent other than Claude was opened by hand is taken for a plain one.

### Harnesses

A harness needs no manifest: its name comes from its folder, its description from the
first paragraph of `AGENTS.md` (or `README.md`), and its commands from the command
files of Claude (`.claude/commands/*.md`). An
optional `vektora.json` at its root says otherwise:

```json
{
	"name": "PR reviews",
	"description": "Reviews pull requests.",
	"entry": ["start"],
	"shortcuts": [
		{ "label": "Review a PR", "text": "/review", "icon": "git-branch", "isDraft": true },
		{ "label": "Clear", "text": "/clear", "asksFirst": true }
	]
}
```

`shortcuts` are the buttons of its own in the bar of its agents (below).

_Enters in mode_, in the menu of a harness and beside the model where an agent is started, is the
mode its agents begin with: as Claude is set to, manual, plan, accept edits, auto or don’t ask. It
goes as an argument (`--permission-mode`), so the settings of Claude are not changed, and its
worktrees have it too. _Start just this once in mode_ takes another without keeping it. When Claude
enters in another one, as with an account that has no automatic mode, a notice says so. Tasks and
flows keep a mode of their own.

`icon`, `color` (an accent such as `blue`, or `#rrggbb`) and `avatar` can be named too, and
`mark` (`icon` or `avatar`) says which of the two it is told by, in the lists and in its tabs.
`harnessOverrides` in the settings, by the path of the harness, changes the same things
per person, without touching its repository: it is what the gear of a harness writes.
`pinnedHarnesses` lists the pinned ones, and `shellOrder` the ids of the shell profiles,
both in order. See `fixtures/harnesses` for an example.

### Panels

An agent can show a small interface of its own beside its terminal: a review board,
a monitor. A harness names it in its `vektora.json`:

```json
{ "panel": { "title": "Review board", "file": "report/index.html" } }
```

or an agent, or a tool of its harness, names one while it runs by writing the same
thing to the file the `VEKTORA_PANEL_FILE` environment variable points at:

```json
{ "title": "Monitor", "url": "http://127.0.0.1:8766" }
```

A panel is a page inside the harness (served by the app, with the files beside it,
and loaded again when they change) or a server on this machine. Anything else is
refused. The page runs in a frame apart from the app: it can use the network, and none of the
commands of the app. What it keeps in the browser (`localStorage`) lasts while it is shown; a
server keeps its own.

Known limit: a server that keeps its session in a `SameSite=Strict` cookie does not
get that cookie inside the frame; use _Open in the browser_ on the panel for those.

### HTML pages, what they can and cannot

The core serves a page and what is beside it from its repository, or from its folder, and never
`.git`, `.env` files or keys. Scripts run with an origin of their own, so none of them reads another
file as text; they can load the `.js` files of that same folder, as in any site. With no network
allowed, two things still get out, and neither takes anything of yours but what the page itself
says: a page can have the browser look up or greet a machine (`preconnect`), and go to an address
of this computer, whose answer is not shown.

### Creating agents

_New_ in the agents panel creates an agent the way a **strategy** says. A strategy is
settings, not code: which tool to start, where, and what to tell it. Two ship:

- **Describe it**: name the agent and say what it is for. Vektora writes a minimal
  harness (`AGENTS.md`, `CLAUDE.md`, `vektora.json`) in the folder you
  choose and starts the AI tool there with a prompt to write the rest.
- **Harness factory**: runs `/create-harness <description>` in your own scaffold
  repository (`scaffoldPath` in the settings).

Add your own under `strategies` in the settings file:

```jsonc
{
	"strategies": [
		{
			"id": "team-template",
			"label": "Team template",
			"cwd": "{newDir}",
			"template": "~/templates/harness", // copied; {name} and {description} are filled in
			"prompt": "Finish the harness {name}: {description}",
		},
	],
}
```

### Files and commands, as they are named

What Claude offers in a terminal while `@` or `/` is typed shows in a menu beside the cursor,
over its own list. Claude goes on looking for them and writing them: the keys are the same, and a
click chooses too, without sending the message.
_Settings › Terminal › Menu while naming files and commands_
(`"terminal": { "claudeOffers": true }`, on by default) turns it off.

### What runs in the background

The bar of an agent counts the commands and subagents it left running. Its button lists them, with
the ones that ended, how long each took and what it writes, as it writes it; that can be copied, or
opened as a tab. So does a click on the `1 shell` Claude says under its box. One is stopped from
the list of Claude, which _Manage in Claude_ opens. A command in the background does not make its agent
count as working. In a Claude opened by hand it takes the plugin.

### When an agent ends

An agent that ends by itself (you leave Claude with `/exit` or Ctrl+D) leaves its tab open, with
your default shell in the same folder, in the place the agent had among the tabs.
That shell is started a few seconds after the agent, out of sight, so it is there at once and not
after its profile is read. There is one for the window, behind the agent in use.
_Settings › Agents › At work › Leave a shell when the agent ends_
(`"agents": { "shellAfterExit": true }`, on by default) turns it off, and then the tab closes as
before. An agent that fails keeps its tab either way, with what it said.

### Plans and questions

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/plan-dark.webp" />
	<img src="assets/plan-light.webp" alt="A plan of Claude in a card over its terminal, laid out as a document, with buttons to reject it, ask for changes or approve it" width="100%" />
</picture>

The plan Claude asks you to review and its questions are written in the size of the terminal
beside them, between 12 and 15 px, and follow it when it changes; the zoom of documents does not
reach them.

With the integration on, every question has a card over its terminal. Creating or editing a file
has one beside its differences: answering either answers both, once, and closing the differences
leaves the card. What Claude Code asks by itself (as _Switch model?_) is read from its screen;
before a key is typed the screen is read again, and nothing is typed if it asks something else.

### Agent status

Claude Code is started with hooks (`--settings`) that run `vektora hook <file> <state>`:
the app watches that file. Nothing listens on the network, and a tool without hooks
simply shows as running.

The states, and what takes an agent from one to the next:

```mermaid
stateDiagram-v2
    [*] --> Ready: it starts
    Ready --> Working: you write to it
    Working --> Waiting: it asks you something
    Waiting --> Working: you answer
    Working --> Ready: its turn ends
    Ready --> Ended: it is closed
    Working --> Ended: its process ends
    Ended --> [*]
```

Each agent has an avatar that tells its state at a glance (working, and on what:
reading, writing text or code, running a command, testing, with Git, searching, on the
web, leading other agents, thinking; waiting for you; ready; ended). What it is at is told by the
tool Claude says it uses, only its kind: never the command nor the path. Claude does not tell
apart thinking and writing its answer, so both are thinking. It is shown in
the panel, on the tab and on a corner of the terminal (_Settings › At work_ hides
that one). Avatars are bots, one for each of 16 roles, or one of 155 figures to choose from
(58 robots, animals, creatures, characters, pixel art and objects). The role is told by the name of the harness
or of the step of a flow (`PrReview` is a reviewer, _Tester_ tests, _Ficha clínica_ is
clinical; a general one when the name tells none). A harness names its own in
`vektora.json` (`"avatar": "reviewer"`), and the form of a harness (_Configure…_, in the
menu of an agent) changes it for you. A tab takes its own from its menu, under _Icon_: an
icon, or an avatar. One you choose always shows; the one of its role, while an agent or Claude is
open in it.

The menu beside the new tab button opens what you choose: a terminal of one of the
profiles, or an agent of one of the harnesses (the ones used last first; with many,
the rest are in the panel of agents). A terminal is saved as a profile from the menu
of its tab or of its pane, **Save as a profile…**: the form of a profile opens with
what the terminal runs, the folder it is in now, and the name, the colour and the
icon of its tab, and what is saved is one more profile, in that menu and in the
settings.

Under the terminal of an agent of Claude Code, a bar shows what its session runs with,
as the tool itself tells it through its hooks: the model, the reasoning and the mode
of permissions. They are in one button, which opens a column for each. Choosing a model or
a reasoning changes it for that session alone: Vektora goes through Claude's own `/model` and
`/effort` lists and picks _use this session only_, so neither the other agents nor the settings of
Claude change (a Claude with no such choice keeps it for every new session, and you are told).
_Set as default_, under the columns, keeps the model and the reasoning for what is opened in that
folder from then on; choosing a mode presses Shift+Tab until it is there; the menu _More_ turns the fast mode on or off, compacts or
clears the conversation (clearing asks first) and goes to plan mode. All of it waits
for the agent to be ready: what is typed to an agent that works or asks something
would answer it. Folders and agents with nothing of their own start with what _Settings › Agents_
says (`agents.startWith`); empty, that is what Claude has. A plain terminal where Claude runs has the bar too, and
_End the session_ leaves Claude without closing the terminal.

Beside it are the shortcuts of its harness, up to twelve: each writes a command or a text, and
sends it, asks before it does, or leaves it written to be completed. The button with a plus adds one, the right click on
one edits it or takes it out, and the settings of the harness have them all, in order. One with no
icon shows the initials of its name, and those with no room go behind a button. The ones of the
person (`harnessOverrides`) take the place of the ones in `vektora.json`.

_Settings › At work › When an agent is opened_ chooses between starting Claude and only a
terminal in the folder of the harness; the menu of a harness offers the other one.
_How Claude looks_ changes what Claude Code draws in the agents opened from then on: its
colours, no grounds of its own (so the material of the window shows), less motion, no tips,
no folder. It is given to each agent as it starts: the settings of Claude are not touched.

Its _Colours_ are, unless you choose otherwise, the ones of Vektora: Claude is light or dark
as the app is, and marks what you write with a wash of the accent. For that Vektora keeps
one file of its own in the folder of Claude, `themes/vektora.json` (a
[theme of Claude Code](https://code.claude.com/docs/en/terminal-config#create-a-custom-theme)),
written when an agent starts and again as the theme of the app changes, so the agents that
run follow it. Choose _The ones of Claude_ and it is written no more; the file can then be
deleted. _The 16 of the terminal_ draws Claude with the palette of the terminal instead.
A Claude started by hand in a terminal is not given settings by the app: _Settings › Claude ›
Options › Its theme › As the terminal_ has it follow the light or the dark of the app.

When an agent needs you, finishes or fails while you look elsewhere, its tab blinks in
an alert colour until you look at it, and the window blinks in the task bar when it
is not the one in front. _Settings › Notifications › When an agent needs you_ also has a
notice of the system, with what the agent says (the message of its notification hook),
and a short sound; both are off until turned on.

A subagent that ends is not its agent being done, and is told apart. An agent that ends its
turn with subagents at work is still working: it calls once, when all of them are done and it
is too, with the last it said. Each subagent that ends is one line of the notices, under its
agent, and calls for nothing; _When a subagent ends_ can give it the sound and the notice of
the system too, or leave it out. _Sound of subagents too_, off, keeps them quiet also when one
asks for something: only the main agent sounds. While they work, their agent wears the crown (unless you
chose its bot), and its tab card and the agents of the status bar list them with what each is
for.

The tab also carries a mark of why, until it is looked at: needs you, failed or done
(a folded group shows the sign of its tabs). A plain terminal marks its tab too, with
what its program sends: the bell or a notice (OSC 9, 777 or 99) means it needs you; a
command that took more than ten seconds marks it done or failed when it ends (the
shell integration of PowerShell tells how it ended), and so does a shell that ends
with an error. That is what Claude Code typed by hand in a terminal can tell, and only
if its notifications ring the bell: started as an agent from Vektora it tells its
state exactly. _Settings › Notifications › When an agent needs you › Plain terminals too_
turns it off.

### Flows

<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/flows-dark.webp" />
	<img src="assets/flows-light.webp" alt="A flow that waits: a developer, then a tester and a security review at the same time, and a gate that asks before the pull request is opened" width="100%" />
</picture>

A flow has several agents work toward one goal, stage after stage: one writes the
change, two look at it at the same time, you approve, one opens the pull request,
one reviews it. _Flows_, in the icon rail or the title bar, opens the window of the flows: the last
ones, and the templates to start from, or an empty one. A flow opens in a tab with its graph above and the terminal of the chosen step below.

```mermaid
flowchart LR
    goal(["Your goal"]) --> dev["Developer"]
    subgraph together ["At the same time"]
        test["Tester"]
        sec["Security"]
    end
    dev --> test & sec
    test & sec --> gate{"Your approval"}
    test -. "it fails: back, with why" .-> dev
    sec -. "it fails" .-> dev
    gate -- "Approve" --> pr["Open the PR"]
    pr --> review["Reviewer"]
```

- **Stages.** A flow is a row of stages; the steps of a stage run at the same time.
  A stage goes on when all its steps are done, or with the first one (its chip
  switches between the two). Drag a harness (or _Agent_, or _Human gate_) onto a
  stage to run beside its steps, or between two stages for a step of its own; drag a
  card to move it. Nothing can be dragged or configured while the flow runs.
- **Steps.** _⋯ › Configure…_ on a card: its harness and command, what it is asked,
  base instructions, AI tool, model, reasoning, permissions (never a bypass mode),
  the tools it uses without asking, and whether it runs in a tab or with no
  terminal. A step takes the choices of its flow (_⋯ Flow › Flow settings…_) where
  it makes none. `{goal}`, `{folder}`, `{delivery}` (what the stage before
  delivered), `{reason}` (why it is run again) and `{round}` are replaced in its
  texts.
- **Done.** A step is done when its agent says so, when a command passes after that
  (exit 0, run by Vektora in the folder of the flow), or when you confirm it. The agent
  says so by running `vektora-cli flow done --ok --summary "…"` or `--fail "why"`: it
  is told to, that command is the one thing of the shell it may run unasked, and it
  writes a line to a file the app watches (nothing listens on the network). An agent
  that ends its turn without a word has its card ask you: mark it, or ask it again.
- **Iterations.** A step that fails stops the flow and tells you, is tried again, or
  sends the flow back to an earlier step with why; each up to a number of tries, and
  the flow goes back up to a number of rounds. Past them it waits for you.
- **You.** A gate asks in its card (_Approve_ / _Not yet_). What an agent itself
  asks (a permission, whether a folder is trusted) is answered in its terminal, by
  you: Vektora never answers it. A card that needs you is listed over the graph, in the
  panel and among the notifications.

Each agent step is a session of your AI tool and spends its tokens. Steps of a stage
share the folder of the flow: the editor warns when two of them accept edits. With no
harness a step runs in the folder of the flow; with one, from the harness with that
folder added (`--add-dir`). The runs of this window are kept; a flow cut short by
closing the app is shown as stopped.

## Memory

Measured on Windows 11 as private working set (what Task Manager shows), release
build, one idle PowerShell terminal, right after it starts. _App_ is Vektora itself (core
and web view); the shells running in the terminals are counted apart, and cost the
same in any terminal.

| Interface                           | App, `dom` renderer | App, `webgl` renderer |
| ----------------------------------- | ------------------- | --------------------- |
| Default (a GPU process of its own)  | 160 MB              | 177 MB                |
| _Memory saver_ (shared GPU process) | 108 MB              | 136 MB                |

The default draws on a GPU process of its own: the interface answers in a frame
(settings open in under 10 ms, no frame over 16 ms). _Settings › Startup and session › Memory
saver_ gives those 50 MB back and turns the glass effect off, for a slower interface.
While dialogs and menus are opened the GPU process caches what it draws and grows for
a while; it gives that back when the app rests.

Each window a tab is taken out to is one more web view: about 90 MB while it is open,
given back when it closes. It starts with its side bars closed.

Reproduce with `e2e/memory-check.py`, `e2e/memory-terminals.mjs` and
`e2e/perf-check.mjs`.
