<p align="center">
	<a href="#quick-start"><img src="docs/assets/hero.png" alt="Vektora: a light terminal and a workbench for the agents you already use. Terminal, agents, Git, API and databases." width="100%" /></a>
</p>

<p align="center">
	<strong>Terminals, Claude Code, Git, APIs and databases in one desktop app that stays light.</strong>
</p>

<p align="center">
	<img src="https://img.shields.io/badge/version-0.3.1-3f6df0?style=flat" alt="Version 0.3.1" />
	<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT--0-12b5a6?style=flat" alt="License MIT-0" /></a>
	<img src="https://img.shields.io/badge/Windows-10%20%7C%2011-30333c?style=flat" alt="Windows 10 and 11" />
	<img src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat&logo=tauri&logoColor=white" alt="Tauri 2" />
	<img src="https://img.shields.io/badge/Rust-core-b7410e?style=flat&logo=rust&logoColor=white" alt="Rust" />
	<img src="https://img.shields.io/badge/React-19-087ea4?style=flat&logo=react&logoColor=white" alt="React 19" />
</p>

<p align="center">
	<a href="docs/guide.md">Guide</a> ·
	<a href="docs/development.md">Development</a> ·
	<a href="docs/history.md">History</a> ·
	<a href="THIRD-PARTY.md">Third-party credits</a>
</p>

> [!IMPORTANT]
> Vektora is a personal tool, shared as it is. There is no promise of maintenance, support or
> fixes, and you use it at your own risk. Pull requests are not accepted. Fork it, change it or
> sell it: [you need no permission](#license).

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/assets/plan-dark.webp" />
		<img src="docs/assets/plan-light.webp" alt="An agent waiting for an answer: its plan is laid out in a card over the terminal, with buttons to reject it, ask for changes or approve it" width="100%" />
	</picture>
</p>

**Contents**:
[What it is](#what-it-is) ·
[What it does](#what-it-does) ·
[Install](#install) ·
[Quick start](#quick-start) ·
[Shortcuts](#shortcuts) ·
[Settings](#settings) ·
[Privacy and safety](#privacy-and-safety) ·
[Memory](#memory) ·
[Build it](#build-it) ·
[Limits](#limits) ·
[License](#license)

## What it is

The name comes from _vector_: something with a direction. Vektora is three things at once:

- **A terminal** with tabs, groups, splits and profiles for PowerShell, Command Prompt, Git Bash,
  WSL, Bash and Zsh.
- **A place to work with Claude Code**, with the subscription you are already signed in with.
  Vektora runs the official tool and never reads its credentials.
- **A panel for your agents.** Point it at your _harnesses_, folders with an `AGENTS.md` or a
  `CLAUDE.md` and their commands. Each agent starts in its own tab, and the panel tells which one
  works, which one waits for you and which one is done.

Around them is what is usually in four other windows: Git, a code editor, an API client and a
database client.

## What it does

| Area | What you get |
| --- | --- |
| **Terminal** | Up to four panes a tab, groups with a name and a colour, profiles, ligatures, search in what was printed, images pasted as files, sessions that come back, suggestions as you type, and output that opens: files, tables and JSON |
| **Agents** | State of each one at a glance, a card for every permission, question and plan, model and reasoning for each agent, several Claude accounts, prompts saved for later |
| **Flows and tasks** | Agents in stages toward a goal, with gates between them, and headless runs on a schedule with their history |
| **Git** | Changes side by side or among the lines, staging by parts, commit graph, conflicts, stashes, worktrees, blame, sync in one press |
| **Files** | Code editor, Markdown, notebooks, CSV as a table, PDF, HTML, images, diagrams of Mermaid and BPMN, and a DBML designer |
| **API client** | HTTP, gRPC, WebSocket, server events, Socket.IO and MQTT, collections in `.http` files, OAuth 2, scripts and tests |
| **Databases** | PostgreSQL, MySQL, SQL Server, SQLite, InterSystems IRIS, MongoDB, Redis, and any other by ODBC or JDBC, read only until you say otherwise. Rows are changed in the grid |
| **Look** | Light and dark themes, densities, flat or raised style, Mica and Acrylic, English and Spanish |

<table>
	<tr>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/changes-dark.webp" />
				<img src="docs/assets/changes-light.webp" alt="A change of a file, before and after side by side, next to the Git panel" />
			</picture>
		</td>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/databases-dark.webp" />
				<img src="docs/assets/databases-light.webp" alt="The rows of a table under the query that brought them, next to the tree of connections" />
			</picture>
		</td>
	</tr>
	<tr>
		<td align="center">Changes, each line across from its own</td>
		<td align="center">Queries, with keys that lead to their row</td>
	</tr>
	<tr>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/flows-dark.webp" />
				<img src="docs/assets/flows-light.webp" alt="A flow: a developer, a tester and a security review at the same time, and a gate that waits for a person" />
			</picture>
		</td>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/designer-dark.webp" />
				<img src="docs/assets/designer-light.webp" alt="The DBML designer, with tables, a view and a procedure joined by lines" />
			</picture>
		</td>
	</tr>
	<tr>
		<td align="center">Flows, with a gate that waits for you</td>
		<td align="center">Databases drawn, and written as text</td>
	</tr>
	<tr>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/api-dark.webp" />
				<img src="docs/assets/api-light.webp" alt="A request and the JSON it brought, with its status and time" />
			</picture>
		</td>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/settings-dark.webp" />
				<img src="docs/assets/settings-light.webp" alt="The settings, with two changes that wait to be applied" />
			</picture>
		</td>
	</tr>
	<tr>
		<td align="center">Requests, kept in <code>.http</code> files</td>
		<td align="center">Settings that wait for <em>Apply</em></td>
	</tr>
</table>

And in the terminal itself:

<table>
	<tr>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/autocomplete-dark.webp" />
				<img src="docs/assets/autocomplete-light.webp" alt="The branches of the repository offered beside the cursor, for git switch" />
			</picture>
		</td>
		<td width="50%">
			<picture>
				<source media="(prefers-color-scheme: dark)" srcset="docs/assets/output-dark.webp" />
				<img src="docs/assets/output-light.webp" alt="A command with its corner: copy what it wrote, open it as a table, run it again" />
			</picture>
		</td>
	</tr>
	<tr>
		<td align="center">Suggestions for commands, branches and paths</td>
		<td align="center">What a command wrote, copied or opened as a table</td>
	</tr>
</table>

Every feature is explained in the [guide](docs/guide.md), by topic:
[terminal](docs/guide.md#the-terminal) ·
[tabs](docs/guide.md#tabs-panes-and-bars) ·
[Git](docs/guide.md#git) ·
[files](docs/guide.md#files-and-the-editor) ·
[diagrams](docs/guide.md#documents-and-diagrams) ·
[API client](docs/guide.md#api-client) ·
[databases](docs/guide.md#databases) ·
[agents](docs/guide.md#agents-at-work) ·
[flows](docs/guide.md#flows)

### How it fits together

```mermaid
flowchart LR
    ui["Interface<br/>React, in the web view"] <--> core["Core<br/>Rust"]
    core <--> shells["Shells<br/>PowerShell, cmd, Bash, WSL"]
    shells --- claude["Claude Code<br/>its own sign in"]
    claude -. "asks, on this computer" .-> core
    core --> git["Git<br/>the one you have"]
    core --> data[("Databases<br/>native, ODBC or JDBC")]
    core --> api["APIs"]
    core --> vault["Credential store<br/>of the system"]
```

## Install

Take the file of your system from the [last version](https://github.com/calvear93/vektora/releases/latest).

| System | File | State |
| --- | --- | --- |
| **Windows 10 and 11** | `x64-setup.exe`, or `x64-portable.zip`, which installs nothing | The one it is made for and used on. It installs for the current user, with no administrator rights |
| **Linux**, x64 | `amd64.deb`, or `amd64.AppImage` | Tried in a container of Ubuntu 22.04, not on a real desktop |
| **macOS** | `aarch64.dmg` for Apple Silicon, `x64.dmg` for Intel | Built, and tried by nobody by hand |

The files are not signed with a paid certificate, so the system warns the first time:

- **Windows**: SmartScreen says it does not know the app. _More info_ › _Run anyway_.
- **macOS**: it says it cannot check who made it. Try to open it once, and then _System Settings_ ›
  _Privacy & Security_ › _Open Anyway_.

You can check that a file was built by GitHub from this code, with
`gh attestation verify <file> --repo calvear93/vektora`. Windows 10 also needs WebView2, which the
installer fetches. More in the [guide](docs/guide.md#install).

## Quick start

1. **Open a terminal** with `Ctrl+Shift+T`, or drop a folder on the window.
2. **Start Claude** from the right click of a tab, in the folder it is in. You need
   [Claude Code](https://code.claude.com/docs) installed and signed in.
3. **Add your harnesses** in _Settings › Harnesses_. Their agents show in the panel, ready to start.
4. **Answer from cards**: turn on _Settings › Claude › Integration_ and permissions, questions and
   plans come up over the terminal, or are answered with `Ctrl+Shift+Y`.
5. **Look for anything** with `Ctrl+Shift+K`: tabs, files, commands, settings, text and Git.

## Shortcuts

| Keys | What they do |
| --- | --- |
| `Ctrl+Shift+T` | New terminal |
| `Ctrl+Shift+D` | Split to the right |
| `Ctrl+Shift+W` | Close the pane |
| `Ctrl+Shift+K` | Search everything |
| `Ctrl+P` | Search files |
| `Ctrl+R` | Folders used last |
| `Ctrl+Tab` | Switch tabs, the last used first |
| `Ctrl+Shift+Y` | Go to the next thing that waits for you |
| `Ctrl+Shift+U` | Open the last tab closed |

All of them can be changed in _Settings › Keyboard_.

## Settings

They live in one JSON file, with a schema for your editor, that holds only what differs from the
defaults. The settings window writes the same file.

```jsonc
{
	"terminal": {
		"fontFamily": "\"Cascadia Code\", monospace",
		"fontLigatures": true,
	},
	"harnessRoots": [{ "path": "~/harnesses" }],
}
```

## Privacy and safety

- **Claude signs in by itself.** Vektora never reads or keeps its credentials.
- **Secrets go to the credential store of the system**, not to the settings file.
- **Nothing is allowed by itself.** If a card fails, Claude asks in the terminal, as always.
- **Agents have no access to your databases**, and a connection starts as read only.
- **What Claude may do in Vektora is limited**: it cannot close tabs, change the settings, see
  secrets or answer a permission.

These are helps, not guarantees. The [known limits](docs/guide.md#integration-with-claude) are written
down: read them before you trust the app with something that matters.

## Memory

Private working set on Windows 11, release build, with one idle PowerShell. The shells are apart.

| Interface | Memory of the app |
| --- | ---: |
| Default, with a GPU process of its own | 160 MB |
| Memory saver | 108 MB |

How it was measured is in the [guide](docs/guide.md#memory).

## Build it

You need [Rust](https://rustup.rs) with the tools of your platform (MSVC Build Tools on Windows)
and [Bun](https://bun.sh).

```sh
bun install
bun run app:dev      # the app, with hot reload
bun run dev          # the interface alone in a browser, on an imitated core
bun run app:build    # the installer, in src-tauri/target/release/bundle/
bun run app:portable # the portable zip, from that build
```

```
src-tauri/         the core, in Rust: terminals, Git, agents, databases, API client
src/app/           the interface, in React and TypeScript
src/libs/ui-core/  the UI kit: tokens, themes and components
e2e/               checks in a real browser and in the real app
docs/              the guide, development and history
```

The checks and where each thing is are in [development](docs/development.md).

## Limits

- Claude inside WSL or over SSH does not reach the cards.
- PostgreSQL, MySQL, SQL Server, IRIS and SQLite were tried against real servers. MongoDB, Redis,
  and what comes by ODBC or by JDBC (Oracle, DB2, Snowflake) wait for theirs.
- Rows are edited in the table with PostgreSQL, MySQL, SQL Server, IRIS by JDBC and SQLite, when the
  whole primary key is on show. Not in views nor in joins, and not in the other engines.
- Some of the connection with Claude uses channels it does not document: a new version of Claude
  Code may leave a part without effect.

## License

[MIT-0](LICENSE): do what you want with it. Use it, copy it, fork it, sell it or build another app
on it, without asking and without giving credit. It comes as is, with no warranty of any kind, and
nobody answers for what happens with it.

That covers the code of Vektora. The fonts, icons, themes, dictionaries and libraries of others
keep their own licences: see the [third-party credits](THIRD-PARTY.md).

[Contributing](CONTRIBUTING.md) says why pull requests are closed, and what to do instead.
