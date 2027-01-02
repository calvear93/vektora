//! The settings of the app, in layers: what the app ships (`Config::defaults`) under
//! what the person wrote in `config.json`.
//!
//! The file only holds what differs from the defaults, so a new built-in (a shell, a
//! provider) reaches everyone, and a hand-written file stays short. Lists of things
//! with an `id` are merged by it: an entry of the file replaces the built-in of the
//! same id, a new id is added, and `"disabled": true` hides one.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const CONFIG_FILE: &str = "config.json";
/// Points the app at another settings folder (tests, a portable install).
pub const CONFIG_DIR_ENV: &str = "VEKTORA_CONFIG_DIR";

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("could not read {path}: {reason}")]
    Read { path: String, reason: String },
    #[error("{path} is not valid: {reason}")]
    Invalid { path: String, reason: String },
    #[error("could not write {path}: {reason}")]
    Write { path: String, reason: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub terminal: TerminalConfig,
    /// The shells a new terminal can run.
    pub shells: Vec<ShellProfile>,
    /// The ids of the shells in the order the person gave them; the others go after,
    /// as they come. Apart from the list, which is merged by id with the built-in one.
    pub shell_order: Vec<String>,
    /// The AI command-line tools the app can launch, each with its own login. Only
    /// Claude for now: an entry with another id is passed over.
    pub providers: Vec<ProviderProfile>,
    /// Where harnesses live.
    pub harness_roots: Vec<HarnessRoot>,
    /// The ways to create an agent.
    pub strategies: Vec<crate::strategies::CreationStrategy>,
    /// The repository of the person's own scaffold, for the strategies that use one.
    pub scaffold_path: String,
    /// What this person changes of a harness without touching its repository, by path.
    pub harness_overrides: BTreeMap<String, Value>,
    /// The paths of the harnesses that go first everywhere, in the order the person
    /// gave them; the others go by their last use.
    pub pinned_harnesses: Vec<String>,
    /// How the tabs opened in a folder look: its own, or the nearest one over it.
    pub folder_looks: Vec<FolderLook>,
    /// The keyboard shortcut of each action (`mod+shift+t`); empty for none.
    pub keybindings: BTreeMap<String, String>,
    pub window: WindowConfig,
    pub agents: AgentsConfig,
    pub git: GitConfig,
    pub editor: EditorConfig,
    pub spelling: SpellingConfig,
    /// The databases: how they are connected to, for every connection that says nothing
    /// else.
    pub data: DataConfig,
    /// The lists of what can be written next, in the whole app.
    pub suggest: SuggestConfig,
    pub history: HistoryConfig,
    pub http: HttpConfig,
    /// What agents do by themselves, on a schedule. Each run spends tokens.
    pub tasks: Vec<crate::schedule::Task>,
    pub schedule: crate::schedule::ScheduleConfig,
    /// Agents that work together toward a goal. Each step spends tokens.
    pub flows: Vec<crate::flow::Flow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct TerminalConfig {
    /// The id of the shell of a new terminal; the first one when empty or unknown.
    pub default_shell: String,
    /// A CSS list of fonts: the first one installed is used.
    pub font_family: String,
    pub font_size: f32,
    pub line_height: f32,
    /// Space added between characters, in pixels.
    pub letter_spacing: f32,
    /// The weight of plain text: `normal`, `bold` or `100` to `900`.
    pub font_weight: String,
    /// The weight of bold text.
    pub font_weight_bold: String,
    /// Joins sequences such as `=>` and `!=` into one glyph, with a font that has them.
    pub font_ligatures: bool,
    /// Lines kept above the screen, per terminal. Lower is lighter.
    pub scrollback: u32,
    pub cursor_blink: bool,
    /// The shape of the cursor: `block`, `bar` or `underline`.
    pub cursor_style: String,
    /// Copies the selection as soon as it is made.
    pub copy_on_select: bool,
    /// Pasting an image keeps it as a file and types its path: a program in a
    /// terminal (an AI tool) can then read it.
    pub paste_images: bool,
    /// A program of a terminal may put a text in the clipboard (OSC 52). Off, what it
    /// copies waits for the person to copy it.
    pub program_copies: bool,
    /// The box a person writes to Claude in is edited as any other field: the pointer
    /// and the usual keys select, cut, paste and drag what is in it.
    pub claude_field: bool,
    /// What Claude offers while a file or a command is being named is shown in a menu
    /// over its own list.
    pub claude_offers: bool,
    /// The files a program names are links.
    pub link_paths: bool,
    /// Those, and the addresses, open with a click alone, and not with `Ctrl`.
    pub link_on_click: bool,
    /// What each command wrote is copied, opened or run again from its corner.
    pub command_tools: bool,
    /// What draws a terminal: `webgl` (the GPU: fastest, more memory) or `dom`
    /// (lighter, slower with a lot of output).
    pub renderer: String,
    /// Asks the shells that keep their folder to themselves (PowerShell) to tell it,
    /// so that a tab and the git panel follow it. It wraps the prompt, which is kept.
    pub shell_integration: bool,
    /// A command that took at least this many seconds is news when it ends, for a
    /// terminal whose alerts are on.
    pub long_command_seconds: u32,
    /// Makes the colours of a program readable over the ground of the theme.
    pub readable_colors: bool,
    /// How many lines each step of the wheel moves, over the ones of the system.
    pub scroll_speed: f32,
    /// Where the shortcut of the last folders is of the app: `always`, or `outside`, only
    /// out of the terminals, whose shells look in their history with Ctrl+R.
    pub recent_key: String,
    /// What is suggested while a line is written at the prompt of a shell.
    pub completion: CompletionConfig,
}

/// How databases are connected to. Each connection may say something else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct DataConfig {
    /// How long a server is waited for, in seconds.
    pub connect_seconds: u32,
    /// How long a statement may take, in seconds, before it is stopped in the server; 0 for
    /// as long as it needs.
    pub statement_seconds: u32,
    /// How many minutes a connection stays open with nobody using it. The one of an editor
    /// stays half an hour at least: it may have a transaction open.
    pub idle_minutes: u32,
    /// Whether a new connection only reads.
    pub read_only: bool,
    /// Whether each thing that writes is asked about in a connection of production.
    pub confirm_production: bool,
    /// Whether an editor whose session was lost gets another by itself.
    pub reconnect: bool,
    /// Leaves out of the tree what a server has for itself.
    pub hide_system: bool,
    /// Puts apart the tables, the views and the routines of a schema.
    pub group_by_kind: bool,
    /// The filter a new connection begins with, by its id; empty for none.
    pub default_filter: String,
    /// What is seen of the objects of a database, each with its name.
    pub filters: Vec<ObjectFilter>,
    /// The filter of each connection, or of a branch of it, by the branch; empty for none.
    pub filter_of: std::collections::BTreeMap<String, String>,
    /// How many rows of a table are asked for at a time.
    pub page_rows: u32,
    /// How a date is read in the results: `iso`, as the server says it, or `dayFirst`.
    pub dates: String,
    /// How the absence of a value is read in the results.
    pub null_text: String,
    /// How much of a long value is brought to the results, in kilobytes.
    pub cell_kilobytes: u32,
    /// How a table is taken to a file when nothing else is said.
    pub export: ExportConfig,
    /// The drivers of JDBC, as another way than the native one.
    pub jdbc: JdbcConfig,
}

/// The drivers of JDBC: another way to a database, by a program of Java of its maker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct JdbcConfig {
    /// The engines that go by JDBC when their connection says nothing: `postgres`,
    /// `sqlserver`, `mysql`, `iris`.
    pub engines: Vec<String>,
    /// The Java they run with: its folder, or the program. The one that is found, for none.
    pub java: String,
    /// The most memory each connection takes, in megabytes.
    pub memory_megabytes: u32,
    /// Where drivers are downloaded from, in the order they are asked.
    pub sources: Vec<JdbcSource>,
    /// What is said of each driver, by its id.
    pub drivers: std::collections::BTreeMap<String, JdbcDriver>,
}

impl Default for JdbcConfig {
    fn default() -> Self {
        Self {
            engines: Vec::new(),
            java: String::new(),
            memory_megabytes: 256,
            sources: vec![JdbcSource {
                id: "central".into(),
                name: "Maven Central".into(),
                url: "https://repo1.maven.org/maven2".into(),
                is_on: true,
                user: String::new(),
            }],
            drivers: std::collections::BTreeMap::new(),
        }
    }
}

/// A repository of Maven. Its password is in the store of the system.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct JdbcSource {
    pub id: String,
    pub name: String,
    /// Its address, only over `https`.
    pub url: String,
    pub is_on: bool,
    pub user: String,
}

/// What is said of a driver. What is empty is what is usual.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct JdbcDriver {
    /// The name of one a person added.
    pub name: String,
    /// What it is called in a repository, as `group:name`.
    pub artifact: String,
    pub version: String,
    /// A jar of this machine, in the place of the ones that are downloaded.
    pub jar: String,
    /// The class of the driver, for a jar that does not say it.
    pub class: String,
}

/// How a table is taken to a file when nothing else is said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportConfig {
    /// `auto`, `key` or `stream`.
    pub strategy: String,
    /// How many rows are asked for at a time; what the server takes well, for a zero.
    pub page_rows: u32,
    /// How many times something that may pass is tried again.
    pub retries: u32,
    /// How long a page may take, in seconds.
    pub page_seconds: u32,
    pub format: crate::db::export::FileFormat,
    /// Where the files are left; the downloads of the person, when it is empty.
    pub folder: String,
    /// How many go at the same time; the others wait.
    pub at_once: u32,
    /// The ways to write a file that were given a name.
    pub presets: Vec<ExportPreset>,
}

impl Default for ExportConfig {
    fn default() -> Self {
        Self {
            strategy: "auto".into(),
            page_rows: 0,
            retries: 5,
            page_seconds: 120,
            format: crate::db::export::FileFormat::Csv,
            folder: String::new(),
            at_once: 2,
            presets: Vec::new(),
        }
    }
}

/// The columns of a file and how it is written, to be used again.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportPreset {
    pub name: String,
    pub columns: Vec<crate::db::export::ColumnTo>,
    pub writing: crate::db::export::Writing,
}

/// Which objects of a database are seen: the ones it includes, but for what it excludes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ObjectFilter {
    pub id: String,
    pub name: String,
    pub rules: Vec<ObjectRule>,
}

/// A rule of a filter. One that is off, or says nothing, does not count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ObjectRule {
    pub is_on: bool,
    pub is_included: bool,
    /// What is looked at: `name`, `schema`, `kind` or `all`, the schema with the name.
    pub of: String,
    /// `contains`, `starts`, `ends`, `oneOf`, `wildcard` or `regex`.
    pub by: String,
    pub text: String,
}

impl Default for ObjectRule {
    fn default() -> Self {
        Self {
            is_on: true,
            is_included: true,
            of: "name".into(),
            by: "contains".into(),
            text: String::new(),
        }
    }
}

impl Default for DataConfig {
    fn default() -> Self {
        Self {
            connect_seconds: 30,
            statement_seconds: 300,
            idle_minutes: 10,
            read_only: true,
            confirm_production: true,
            reconnect: true,
            hide_system: true,
            group_by_kind: true,
            default_filter: String::new(),
            filters: Vec::new(),
            filter_of: std::collections::BTreeMap::new(),
            page_rows: 200,
            dates: "iso".into(),
            null_text: "NULL".into(),
            cell_kilobytes: 64,
            export: ExportConfig::default(),
            jdbc: JdbcConfig::default(),
        }
    }
}

/// How the lists of what can be written next look, and where they come up by themselves.
/// The ones of a terminal have their own (`terminal.completion`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct SuggestConfig {
    /// `jetbrains`, `card`, `compact` or `panel`.
    pub style: String,
    /// Tells each kind by the colour of its icon.
    pub color: bool,
    /// Says where each thing comes from.
    pub origin: bool,
    /// Shows more of the one that is chosen, beside the list.
    pub panel: bool,
    /// In the editor of code and the one of queries, while one types.
    pub editor: bool,
    /// Offers the words the file already has.
    pub words: bool,
    /// Offers blocks with places to fill.
    pub snippets: bool,
    /// Offers files and folders after an `@`, where an agent is told something.
    pub mentions: bool,
    /// Also the tabs that are open.
    pub mention_open: bool,
    /// Also branches and commits.
    pub mention_git: bool,
    /// Also the tables of the databases: their names, never what they hold.
    pub mention_tables: bool,
}

impl Default for SuggestConfig {
    fn default() -> Self {
        Self {
            style: "jetbrains".into(),
            color: true,
            origin: true,
            panel: true,
            editor: true,
            words: true,
            snippets: true,
            mentions: true,
            mention_open: true,
            mention_git: true,
            mention_tables: true,
        }
    }
}

/// What a terminal suggests while a line is written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct CompletionConfig {
    pub enabled: bool,
    /// Shows what there is in a list beside the cursor.
    pub list: bool,
    /// Goes on with the line in grey, with the most likely.
    pub ghost: bool,
    /// Suggests while one types; otherwise, only with its key.
    pub while_typing: bool,
    /// The keys that take what is suggested. Enter always runs what is written.
    pub accept_tab: bool,
    pub accept_right: bool,
    /// Tab goes through the folders, when there is nothing else for it to take.
    pub paths: bool,
    /// Keeps what is run in each folder, on this computer, to offer it there.
    pub remember: bool,
    /// The modules that are not as they come: `docker: true`, `ssh: false`. The ones that
    /// ask a service or the network are off until they are here.
    pub modules: BTreeMap<String, bool>,
}

impl Default for CompletionConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            list: true,
            ghost: true,
            while_typing: true,
            accept_tab: true,
            accept_right: true,
            paths: true,
            remember: true,
            modules: BTreeMap::new(),
        }
    }
}

impl Default for TerminalConfig {
    fn default() -> Self {
        Self {
            default_shell: String::new(),
            // Cascadia Code comes with Windows; the fonts after it have the icons a
            // prompt draws, which it lacks
            font_family: "Cascadia Code, JetBrainsMono Nerd Font Mono, CaskaydiaCove Nerd Font, CaskaydiaMono Nerd Font, JetBrainsMono Nerd Font, MesloLGS NF, Cascadia Mono, Consolas, Menlo, monospace".into(),
            font_size: 14.0,
            line_height: 1.2,
            letter_spacing: 0.0,
            font_weight: "normal".into(),
            font_weight_bold: "bold".into(),
            font_ligatures: false,
            scrollback: 5000,
            cursor_blink: true,
            cursor_style: "block".into(),
            copy_on_select: false,
            paste_images: true,
            program_copies: true,
            claude_field: true,
            claude_offers: true,
            link_paths: true,
            link_on_click: false,
            command_tools: true,
            renderer: "dom".into(),
            shell_integration: true,
            long_command_seconds: 10,
            readable_colors: true,
            scroll_speed: 1.0,
            recent_key: "always".into(),
            completion: CompletionConfig::default(),
        }
    }
}

/// How the tabs opened in a folder look, and in the ones inside it. What is empty is not
/// said.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderLook {
    pub path: String,
    pub name: String,
    /// An accent (`blue`, `purple`, `pink`, `orange`, `green`, `graphite`) or `#rrggbb`.
    pub color: String,
    /// The name of an icon, or `letters:` and up to three letters.
    pub icon: String,
    /// The avatar its tabs show while Claude is open in them: a figure, or `auto` for the
    /// one the harness tells; as the settings say when empty.
    pub avatar: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ShellProfile {
    pub id: String,
    pub label: String,
    pub command: String,
    pub args: Vec<String>,
    /// The folder it starts in (`~` is the home folder); the app's own when empty.
    pub cwd: String,
    /// The icon of its tabs, by name; the one of a terminal when empty.
    pub icon: String,
    /// The colour of its tabs (`blue`, `purple`, `pink`, `orange`, `green`,
    /// `graphite`); none when empty.
    pub color: String,
    pub env: BTreeMap<String, String>,
    pub disabled: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ProviderProfile {
    pub id: String,
    pub label: String,
    /// The program, found in PATH or given whole.
    pub command: String,
    /// Arguments of every interactive session.
    pub interactive_args: Vec<String>,
    /// Arguments added when a session starts with a prompt; `{prompt}` is replaced.
    pub prompt_args: Vec<String>,
    /// Arguments of a run with no terminal; `{prompt}` is replaced.
    pub headless_args: Vec<String>,
    /// How the output of a headless run is read: `claude-stream-json` or `plain`.
    pub headless_parser: String,
    /// Arguments that set what a run with no terminal may do without asking;
    /// `{mode}` is replaced. Empty for a tool that has no such modes.
    pub permission_args: Vec<String>,
    /// The mode of permission in which the tool asks before each thing it does, as
    /// the tool names it. A step of a flow that asks for no other mode is given this
    /// one, whatever the person's own default is. Only a mode that asks is taken.
    pub ask_mode: String,
    /// Arguments that choose the model of a session; `{model}` is replaced. Empty for
    /// a tool that has no such choice.
    pub model_args: Vec<String>,
    /// The models offered for it.
    pub models: Vec<String>,
    /// Arguments that set how hard it thinks; `{effort}` is replaced.
    pub effort_args: Vec<String>,
    /// The efforts offered for it.
    pub efforts: Vec<String>,
    /// What is typed in a session that is open to change its model; `{model}` is
    /// replaced. Empty for a tool that cannot.
    pub live_model: String,
    /// What is typed to change how hard it thinks; `{effort}` is replaced.
    pub live_effort: String,
    /// What is typed to turn its fast mode on or off; `{fast}` is replaced by `on`
    /// or `off`.
    pub live_fast: String,
    /// The keys that take it to its next mode of permissions.
    pub live_mode_keys: String,
    /// What else can be typed in it from the bar under its terminal.
    pub live_actions: Vec<String>,
    /// Arguments that name the tools it may use without asking; `{tools}` is
    /// replaced by their names, with commas between.
    pub tools_args: Vec<String>,
    /// Arguments that add instructions to its own; `{instructions}` is replaced.
    pub instructions_args: Vec<String>,
    /// Arguments that let it work in a folder besides the one it runs in;
    /// `{folder}` is replaced.
    pub folder_args: Vec<String>,
    /// Arguments that take a session up again in a terminal; `{session}` is replaced
    /// by its id. Empty for a tool that cannot.
    pub resume_args: Vec<String>,
    /// Where a harness keeps the commands of this provider, from its root.
    pub commands_dir: String,
    /// How the tool tells what it is doing: `claude` for the hooks of Claude Code;
    /// empty for a tool that does not say.
    pub status_hooks: String,
    /// Arguments that print the version: how the app knows the tool is installed.
    pub detect_args: Vec<String>,
    /// What to tell someone who does not have the tool.
    pub install_hint: String,
    pub env: BTreeMap<String, String>,
    pub disabled: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct HarnessRoot {
    /// A folder whose sub-folders are harnesses.
    pub path: String,
    /// Which sub-folders count, as a glob on their name (`AI.Harness.*`); all when empty.
    pub pattern: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowConfig {
    /// The zoom of the whole interface (1 = 100%).
    pub zoom: f64,
    /// The zoom of what is worked on, over the one of the interface: the text of
    /// terminals and documents (1 = 100%).
    pub content_zoom: f64,
    /// The font of the interface, as a CSS list of fonts; the app's own when empty.
    pub font_family: String,
    /// Where the window buttons are drawn: `auto` follows the system.
    pub controls: String,
    /// Draws the interface from the main process of the web view instead of a GPU
    /// process of its own: some 55 MB less, measured, and an interface several times
    /// slower to draw. The glass of the interface is turned off with it. Read when
    /// the app starts.
    pub shared_gpu_process: bool,
    /// How much shows through the surfaces of the interface: `full` blurs what is
    /// behind a dialog or a menu, `reduced` draws them opaque.
    pub transparency: String,
    /// How its controls are drawn: `flat`, told by their fill or their line, or `raised`,
    /// lit a little from above.
    pub style: String,
    /// What the window itself is made of: `none` (opaque), or a material of the
    /// system that lets the desktop show through, `mica` or `acrylic`. Windows only.
    /// Read when the app starts.
    pub backdrop: String,
    /// Whether terminals and the workspace let that material through too. Nothing
    /// without a material.
    pub backdrop_content: bool,
    /// How see-through the material is, of 100: the interface keeps it readable.
    pub backdrop_transparency: u8,
    /// How see-through the menus are, of 100, whatever the window is.
    pub menu_transparency: u8,
    /// When the icons of the menus tell by their colour what kind of action each is:
    /// `always`, `hover` (where the pointer is) or `plain`, never.
    pub menu_icons: String,
    /// The room around what a terminal or an agent writes, in pixels.
    pub content_padding: u8,
    /// Where the tabs are: `rail`, as icons that open over the content, `side`, in a
    /// column with their names, or `top`, in the title bar.
    pub tabs: String,
    /// Whether the rail of icons opens while the pointer is over it.
    pub rail_hover: bool,
    /// Whether this person was already given the rail of icons, once. What they choose
    /// after it is theirs.
    pub rail_offered: bool,
    /// How the parts of the window are drawn: `frame`, in one block inside the bars, or
    /// `islands`, each on its own.
    pub surface: String,
    /// When the scroll bars show: `auto`, while the pointer is on what they scroll, or
    /// `always`.
    pub scrollbars: String,
    /// How a turn of the wheel moves things: `system` (as the web view does), `on`, gliding, or
    /// `off`, at once. The lists and the pages take it when the app starts.
    pub smooth_scroll: String,
    /// Where the links open: `outside`, in the browser of the person; `inside`, in a pane
    /// of the app; or `local`, in a pane only the ones of this computer.
    pub open_links: String,
    /// How the list of files is drawn.
    pub explorer: ExplorerConfig,
    /// When its buttons are seen: `hover`, with the pointer or the keyboard in it, or
    /// `always`.
    pub files_tools: String,
    /// Draws the icon of its program in the tab of a terminal, and the avatar of its
    /// agent in the one of an agent. A rail with room for nothing else keeps them.
    pub terminal_tab_icon: bool,
    pub agent_tab_icon: bool,
    /// The same avatar in the tab of a terminal where the person opened Claude: a tab may
    /// say otherwise.
    pub claude_tab_icon: bool,
    /// Whether the name, the colour, the icon or the avatar the person gives a tab is kept
    /// for its folder at once, with nothing to ask for.
    pub keep_tab_look: bool,
    /// Whether the tab of who wants the person shakes a little, besides blinking.
    pub tab_nudge: bool,
    /// The colour theme of the app while it is light, and while it is dark: the id of
    /// one of its own or of a file of the folder `themes`; the app's own when empty.
    pub theme_light: String,
    pub theme_dark: String,
    /// Opens the terminals of the last run again, with their names, colours and groups.
    pub restore_tabs: bool,
    /// When closing asks first: `running`, while something runs or many tabs are open,
    /// `always`, or `never`.
    pub confirm_close: String,
    /// Where the views of the bars live: `files`, `agents`, `git`, `http` and `data`, each
    /// in the left, the bottom or the right bar, in the order they are offered.
    pub layout: LayoutConfig,
    /// The views at the foot of the rail of icons: which ones are not shown, and whether
    /// they are folded into one button.
    pub rail: RailConfig,
    pub switcher: SwitcherConfig,
    pub status_bar: StatusBarConfig,
    /// The order the person gave to the buttons of each bar, by the name of the bar. A
    /// button that is not named goes where the app has it.
    pub tool_orders: BTreeMap<String, Vec<String>>,
}

/// How the status bar tells things. Which ones it has is chosen on the bar itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct StatusBarConfig {
    /// The memory in use: `together`, or `apart` (the app, and what its terminals run).
    pub memory: String,
    /// When the zoom is there: `always`, or `changed`, while it is not at its usual size.
    pub zoom: String,
    /// When the link with Claude is there: `problem`, while something is to be put right,
    /// or `always`.
    pub claude: String,
    /// Whether the folder of the current pane is beside its branch.
    pub folder: bool,
}

impl Default for StatusBarConfig {
    fn default() -> Self {
        Self {
            memory: "together".into(),
            zoom: "always".into(),
            claude: "problem".into(),
            folder: false,
        }
    }
}

/// How the list of files is drawn. The icons are the ones of a file wherever it is told: in
/// the tabs, in the changes of Git, in the search.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ExplorerConfig {
    /// The pack of icons: `symbols`, `material`, `catppuccin` or `vscode`; `line`, in one
    /// colour; or `none`, which leaves them out of the list and is `line` elsewhere.
    pub icons: String,
    /// The folders: `pack`, as the icons have them; `plain`, in one colour; `color`, by what
    /// they hold; `outline`; or `none`.
    pub folders: String,
    /// The arrow of what opens: `chevron`, `triangle`, `plus` or `none`.
    pub arrows: String,
    /// What Git says of a file: `badge`, `letter`, `icon` or `dot`.
    pub status: String,
    /// Whether the name takes the colour of what Git says.
    pub tint: bool,
    /// The lines of each level: `hover`, with the pointer over the list, `always`,
    /// `branches`, which end at the last of its level, or `none`.
    pub guides: String,
    /// How tall each row is: `roomy`, `normal` or `compact`.
    pub rows: String,
    /// The row chosen: `card`, with round corners, or `full`, from edge to edge.
    pub selection: String,
}

impl Default for ExplorerConfig {
    fn default() -> Self {
        Self {
            icons: "symbols".into(),
            folders: "pack".into(),
            arrows: "chevron".into(),
            status: "badge".into(),
            tint: true,
            guides: "hover".into(),
            rows: "roomy".into(),
            selection: "card".into(),
        }
    }
}

/// How the switcher of tabs looks (`Ctrl+Tab`, held).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct SwitcherConfig {
    /// `tiles`, `list`, `icons` (the name of the one chosen under them) or `preview` (a
    /// list, with what the one chosen has on it beside).
    pub style: String,
    /// `small`, `medium` or `large`.
    pub icon: String,
    /// Whether it says what each tab is at.
    pub doing: bool,
    /// Whether it says the folder of each tab.
    pub folder: bool,
}

impl Default for SwitcherConfig {
    fn default() -> Self {
        Self {
            style: "tiles".into(),
            icon: "medium".into(),
            doing: true,
            folder: true,
        }
    }
}

/// What the person chose of the views at the foot of the rail of icons.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct RailConfig {
    /// The views that are not shown: `files`, `git`, `http`, `data`, `agents`, `flows`.
    /// One of them still opens with its shortcut and from the search.
    pub hidden: Vec<String>,
    /// Whether they are folded into one button, which offers them in a menu.
    pub collapsed: bool,
    /// Whether they are put away over the button of the settings, and come out while the
    /// pointer or the keyboard is there. Not together with `collapsed`, which wins.
    pub auto_hide: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct LayoutConfig {
    pub bottom: Vec<String>,
    pub left: Vec<String>,
    pub right: Vec<String>,
}

impl Default for LayoutConfig {
    fn default() -> Self {
        Self {
            bottom: Vec::new(),
            left: vec![
                "files".into(),
                "git".into(),
                "http".into(),
                "data".into(),
            ],
            right: vec!["agents".into()],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentsConfig {
    /// The accounts of Claude besides the main one, each in a folder of its own. What is
    /// in it (the sign in too) is kept and read by Claude alone.
    pub accounts: Vec<ClaudeAccount>,
    /// Shows the avatar of an agent on its terminal, telling what it is doing.
    pub avatar_in_terminal: bool,
    /// How the person is told that an agent they are not looking at needs them,
    /// finished or failed.
    pub alerts: AgentAlerts,
    /// What opening an agent does when nothing else is said: `claude` starts it, and
    /// `terminal` only opens a terminal in its folder.
    pub open_with: AgentOpening,
    /// How Claude Code looks in the agents of the app; its own settings are not touched.
    pub look: ClaudeLook,
    /// The model and the effort the agents the person starts are given, by the id
    /// of their provider; what is empty is left to the tool.
    pub start_with: BTreeMap<String, StartWith>,
    /// What is opened in a folder starts with, by the folder. It goes before
    /// `startWith`, and what is empty is left to it.
    pub starts: BTreeMap<String, FolderStart>,
    /// MCP servers of the app, by name and as Claude writes them. Only the agents of a
    /// harness that asks for one are given it; the settings of Claude are not touched.
    pub servers: BTreeMap<String, Value>,
    /// What the agents of each harness may do, by its folder. It is added to what
    /// Claude is set to, for the agents of the app only.
    pub access: BTreeMap<String, HarnessAccess>,
    /// The tools the person said yes to, by the name of their file: the hash of the
    /// code they saw. With any other code the tool is off.
    pub approved_tools: BTreeMap<String, String>,
    /// What connects Claude to the app; off until the person turns it on.
    pub integration: ClaudeIntegration,
    /// Sends to the terminal on show what is written with the keyboard on nothing that
    /// is written in: a button, a list, a file that is only read.
    pub type_through: bool,
    /// Leaves the tab of an agent open when its tool ends well: a shell takes its
    /// place, in its folder. Off, the tab closes with it.
    pub shell_after_exit: bool,
    /// How much room is left at the sides of what Claude asks and of its plans:
    /// `tight`, `normal`, `wide` or `custom`, which is `cards_margin`.
    pub cards_padding: String,
    /// That room in pixels, for `custom`.
    pub cards_margin: u16,
    /// Keeps on this computer what the person asks the agents, to find it again.
    pub keep_prompts: bool,
    /// Leaves the last thing asked in sight, over the terminal of its agent.
    pub pin_prompt: bool,
    /// Where Claude asks how it is doing, and whether to give the session away: in a small
    /// `notice` of the app too, only in the `terminal`, or nowhere (`off`).
    pub surveys: String,
    /// Shows the avatar on a terminal where the person opened Claude themselves too.
    pub avatar_in_claude: bool,
    /// How what never ends moves (the avatars, the signs of the tabs, a loader): at the pace of the `screen`, sixty times a second (`steady`),
    /// which asks less of the computer, or not at all (`still`).
    pub avatar_motion: String,
    /// How often Claude is asked for its usage while the app is in front, in minutes: it
    /// is a command of the tool and spends no tokens. 0 to only take what agents tell.
    pub usage_minutes: u32,
}

/// The parts of the connection with Claude.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ClaudeIntegration {
    pub enabled: bool,
    /// Its permissions, questions and plans are answered in cards of the app too.
    pub cards: bool,
    /// Claude is given tools that show things in the app, or run them after asking. They
    /// take from its context: off unless asked for.
    pub drives: bool,
    /// Claude is told the file on show and what is selected in it, as an editor does.
    pub editor: bool,
}

impl Default for ClaudeIntegration {
    fn default() -> Self {
        Self {
            enabled: false,
            cards: true,
            drives: false,
            editor: false,
        }
    }
}

/// What a harness adds to the rules of Claude. What is forbidden anywhere stays so.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct HarnessAccess {
    /// What it does without asking: `Bash(npm run *)`, `mcp__github`.
    pub allow: Vec<String>,
    pub ask: Vec<String>,
    pub deny: Vec<String>,
    /// The folders it may use besides its own.
    pub folders: Vec<String>,
    /// The mode it enters in: `manual`, `plan`, `acceptEdits`, `auto` or `dontAsk`; empty
    /// to leave it to Claude. `default` is `manual`, as it was written before.
    pub mode: String,
    /// The servers of the app it is given, by name.
    pub servers: Vec<String>,
    /// The tools of the person it is given, by the name of their file.
    pub tools: Vec<String>,
}

/// What is kept for a folder; one of its folders of Git takes what the repository has.
fn of_folder<'a, T>(kept: &'a BTreeMap<String, T>, folder: &str) -> Option<&'a T> {
    let of = |folder: &str| {
        kept.iter()
            .find(|(path, _)| crate::claude_config::is_same_folder(path, folder))
            .map(|(_, value)| value)
    };

    if kept.is_empty() {
        return None;
    }

    of(folder).or_else(|| of(&crate::git::origin_of(Path::new(folder))?.to_string_lossy()))
}

impl AgentsConfig {
    /// What the harness of a folder adds, when it adds anything.
    /// One of its folders of Git may do what the harness may, and no more.
    pub fn access_of(&self, folder: &str) -> Option<&HarnessAccess> {
        of_folder(&self.access, folder)
    }

    /// What an agent of a provider starts with in a folder: what is kept for the folder,
    /// and what every new agent starts with for the rest.
    pub fn start_of(&self, provider: &str, folder: &str) -> StartWith {
        let own = of_folder(&self.starts, folder).cloned().unwrap_or_default();
        let usual = self.start_with.get(provider).cloned().unwrap_or_default();
        let or = |own: String, usual: String| if own.is_empty() { usual } else { own };

        StartWith {
            model: or(own.model, usual.model),
            effort: or(own.effort, usual.effort),
        }
    }
}

/// What is changed of how Claude Code looks, for the agents of the app only. Its
/// colours follow the theme of the app; the rest is nothing, until the person asks
/// for it. New agents take it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ClaudeLook {
    /// Draws it with a theme of its own made from the one of the app: light or dark as
    /// the app is, and its accent where Claude marks what the person wrote. The theme
    /// is a file in the folder of Claude (`themes/vektora.json`); its settings are
    /// not touched.
    pub follow_theme: bool,
    /// Draws it with the sixteen colours of the terminal, which are the ones of the
    /// theme of the app, instead of its own. It wins over `followTheme`.
    pub theme_colors: bool,
    /// Drops the grounds it paints, for the one of the terminal to show through.
    pub clear_ground: bool,
    /// Hides the tips it gives while it works.
    pub hide_tips: bool,
    /// Hides the folder it says it is in as it starts.
    pub hide_folder: bool,
    /// Has it move less: no shimmer, a still spinner.
    pub calm: bool,
}

impl Default for ClaudeLook {
    fn default() -> Self {
        Self {
            follow_theme: true,
            theme_colors: false,
            clear_ground: false,
            hide_tips: false,
            hide_folder: false,
            calm: false,
        }
    }
}

impl ClaudeLook {
    /// The theme of Claude Code that follows the one of the app, as its settings name it.
    pub fn own_theme() -> String {
        format!("custom:{}", crate::claude_theme::SLUG)
    }

    /// The settings of Claude Code that ask for it, by the names it documents.
    pub fn settings(&self, is_dark: bool) -> Map<String, Value> {
        let mut settings = Map::new();

        if self.theme_colors {
            let theme = if is_dark { "dark-ansi" } else { "light-ansi" };

            settings.insert("theme".into(), theme.into());
        } else if self.follow_theme {
            settings.insert("theme".into(), Self::own_theme().into());
        }
        if self.hide_tips {
            settings.insert("spinnerTipsEnabled".into(), false.into());
        }
        if self.calm {
            settings.insert("prefersReducedMotion".into(), true.into());
        }

        settings
    }
}

/// Another account of Claude: a folder where Claude keeps all of it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ClaudeAccount {
    pub id: String,
    pub label: String,
    /// The colour it is told by: one of the ones of the tabs.
    pub color: String,
    /// Its folder: a whole path, or one that starts with `~`.
    pub config_dir: String,
}

/// The variable that says the folder of the account.
pub const ACCOUNT_DIR: &str = "CLAUDE_CONFIG_DIR";

impl Config {
    /// The folder of an account, none for the main one. One that is not in the settings
    /// is an error and never the main one: what is asked of it is not for another.
    pub fn account_dir(
        &self,
        account: Option<&str>,
    ) -> Result<Option<std::path::PathBuf>, crate::error::AppError> {
        let Some(id) = account.filter(|id| !id.is_empty()) else {
            return Ok(None);
        };

        self.agents
            .accounts
            .iter()
            .find(|account| account.id == id)
            .map(|account| crate::harness::expand(&account.config_dir))
            .filter(|dir| dir.is_absolute())
            .map(Some)
            .ok_or_else(|| {
                crate::error::AppError::new(
                    "agents.no_account",
                    "that account of Claude is not in the settings any more",
                )
            })
    }

    /// A provider as an account runs it.
    pub fn as_account(
        &self,
        provider: &ProviderProfile,
        account: Option<&str>,
    ) -> Result<ProviderProfile, crate::error::AppError> {
        let mut provider = provider.clone();

        if let Some(dir) = self.account_dir(account)? {
            provider
                .env
                .insert(ACCOUNT_DIR.into(), dir.to_string_lossy().into_owned());
        }

        Ok(provider)
    }
}

/// What a tab of an agent starts with.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum AgentOpening {
    #[default]
    Claude,
    Terminal,
}

/// What new agents of a provider are started with.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct StartWith {
    pub model: String,
    pub effort: String,
}

/// What the agents and the terminals opened in a folder start with.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderStart {
    pub model: String,
    pub effort: String,
    /// The id of the account of Claude; the main one when empty.
    pub account: String,
    /// The id of the shell of its terminals; the usual one when empty.
    pub shell: String,
}

impl Default for AgentsConfig {
    fn default() -> Self {
        Self {
            accounts: Vec::new(),
            avatar_in_terminal: true,
            alerts: AgentAlerts::default(),
            open_with: AgentOpening::default(),
            look: ClaudeLook::default(),
            start_with: BTreeMap::new(),
            starts: BTreeMap::new(),
            servers: BTreeMap::new(),
            access: BTreeMap::new(),
            approved_tools: BTreeMap::new(),
            integration: ClaudeIntegration::default(),
            type_through: true,
            shell_after_exit: true,
            cards_padding: "normal".into(),
            cards_margin: 32,
            keep_prompts: true,
            pin_prompt: false,
            surveys: "notice".into(),
            avatar_in_claude: true,
            avatar_motion: "steady".into(),
            usage_minutes: 5,
        }
    }
}

/// How files are read and written in the app.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct EditorConfig {
    /// The font of the code; the one of the terminal when empty.
    pub font_family: String,
    /// In pixels.
    pub font_size: f64,
    /// How tall a line is, in times its letters.
    pub line_height: f64,
    /// The room between letters, in pixels.
    pub letter_spacing: f64,
    pub font_weight: u32,
    /// Draws the ligatures a font has (`=>`, `!=`).
    pub font_ligatures: bool,
    /// `bar`, `block` or `underline`.
    pub cursor_style: String,
    /// How wide the bar of the cursor is, in pixels.
    pub cursor_width: f64,
    /// `blink`, `smooth` or `solid`.
    pub cursor_blink: String,
    /// The room over the first line, in pixels.
    pub padding_top: u32,
    /// Marks the line the cursor is in.
    pub active_line: bool,
    /// Where what goes on of a line that is broken starts: `none`, at the edge; `same`,
    /// under the start of its line.
    pub wrap_indent: String,
    /// What is done to a text when it is saved: takes the spaces at the end of its lines.
    pub trim_trailing_whitespace: bool,
    /// Leaves no empty lines at its end.
    pub trim_final_newlines: bool,
    /// Ends it with a line break.
    pub insert_final_newline: bool,
    /// Shows what changed since the last stage among the lines: what went, too.
    pub inline_changes: bool,
    /// Folds the lines that were taken away, where changes are shown.
    pub fold_removed: bool,
    /// Says at the end of the line of the cursor who wrote it.
    pub author_in_line: bool,
    /// Says beside the lines who wrote them.
    pub author_column: bool,
    /// Shows each colour that is written beside it.
    pub color_swatches: bool,
    /// Marks the words of `anchor_words` where a comment has them.
    pub anchors: bool,
    pub anchor_words: Vec<String>,
    pub line_numbers: bool,
    /// How many columns a tab takes.
    pub tab_size: u32,
    /// Breaks the lines that do not fit; prose always is.
    pub wrap: bool,
    /// Colours each pair of brackets by how deep it is.
    pub rainbow_brackets: bool,
    /// Gives each column of a CSV a colour of its own, in its table and in its text.
    pub rainbow_columns: bool,
    /// Draws a line at each level of indentation.
    pub indent_guides: bool,
    /// Whether the list of files puts some under another (`a.spec.ts` under `a.ts`):
    /// `vscode`, as the `.vscode/settings.json` of the project says; `on`, always, with
    /// the usual patterns where the project has none; or `off`.
    pub nesting: String,
}

/// Where what is written is checked for spelling, and in which languages.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct SpellingConfig {
    /// Whether any of it is.
    pub enabled: bool,
    /// `es`, `en`: a word is right when it is in one of them.
    pub languages: Vec<String>,
    /// In files of Markdown and plain text.
    pub prose: bool,
    /// In the comments and the texts of code; never in its names.
    pub code: bool,
    /// In the message of a commit.
    pub commit: bool,
    /// In the messages to the agents.
    pub agents: bool,
}

impl Default for SpellingConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            languages: vec!["es".into(), "en".into()],
            prose: true,
            code: false,
            commit: true,
            agents: false,
        }
    }
}

impl Default for EditorConfig {
    fn default() -> Self {
        Self {
            font_family: String::new(),
            font_size: 13.5,
            line_height: 1.6,
            letter_spacing: 0.0,
            font_weight: 400,
            font_ligatures: true,
            cursor_style: "bar".into(),
            cursor_width: 1.2,
            cursor_blink: "blink".into(),
            padding_top: 12,
            active_line: true,
            wrap_indent: "none".into(),
            trim_trailing_whitespace: false,
            trim_final_newlines: false,
            insert_final_newline: false,
            inline_changes: false,
            fold_removed: true,
            author_in_line: false,
            author_column: false,
            color_swatches: false,
            anchors: false,
            anchor_words: ["TODO", "FIXME", "NOTE", "HACK", "ANCHOR"]
                .map(String::from)
                .to_vec(),
            line_numbers: true,
            tab_size: 4,
            wrap: false,
            rainbow_brackets: false,
            rainbow_columns: false,
            indent_guides: false,
            nesting: "vscode".into(),
        }
    }
}

/// The versions of the files that are kept on this computer, apart from Git.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryConfig {
    /// Keeps a version when a file is saved in the app, and before Claude edits one.
    pub enabled: bool,
    /// How many versions of each file are kept: the last ones.
    pub versions: u32,
    /// For how many days.
    pub days: u32,
    /// How the timeline under the list of files tells each version: `detail`, by day and
    /// with what it changed, or `compact`, in a line.
    pub timeline: String,
}

impl Default for HistoryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            versions: 50,
            days: 30,
            timeline: "detail".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentAlerts {
    /// Blinks the tab of the agent, and the window in the task bar when it is not
    /// the one in front.
    pub flash: bool,
    /// Has the system show a notice when the window is not the one in front.
    pub notify: bool,
    /// Plays a short sound.
    pub sound: bool,
    /// Marks the tab of a plain terminal too, when what runs in it rings the bell,
    /// sends a notice, or ends a long command.
    pub terminals: bool,
    /// What is told when an agent that another one started ends: `off` (nothing),
    /// `quiet` (it is listed among the notices) or `all` (the sound and the notice of
    /// the system too, as the others say).
    pub subagents: String,
    /// Whether what subagents do plays the sound too, when it is on: one that ends, or
    /// that asks for something.
    pub subagent_sound: bool,
}

impl Default for AgentAlerts {
    fn default() -> Self {
        Self {
            flash: true,
            notify: false,
            sound: false,
            terminals: true,
            subagents: "quiet".into(),
            subagent_sound: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct GitConfig {
    /// How commit messages are written: `gitmoji` (Conventional Commits with the
    /// emoji of each type, `feat(scope) ✨: summary`) or `plain` (without it).
    pub commit_style: String,
    /// What the AI tool is asked for a commit message; `{diff}` is replaced by the
    /// staged changes. The app's own when empty.
    pub commit_prompt: String,
    /// The repositories git may run the programs of: the ones whose own settings or
    /// hooks name programs, and that the person said they trust.
    pub trusted_repositories: Vec<String>,
    /// Whether an AI tool may be asked how to settle a conflict, each time by hand: it is
    /// sent that conflict and the lines around it.
    pub merge_proposals: bool,
    /// The branches the app says one is on, and says again at a commit: names, where `*`
    /// stands for anything (`release/*`). It never stops a commit; none turns it off.
    pub sensitive_branches: Vec<String>,
    /// How the branch and what is done with its remote are drawn: `text`, with their words
    /// and a colour, or `compact`, in as little room as they take.
    pub look: String,
}

impl Default for GitConfig {
    fn default() -> Self {
        Self {
            commit_style: "gitmoji".into(),
            commit_prompt: String::new(),
            trusted_repositories: Vec::new(),
            merge_proposals: false,
            sensitive_branches: ["main", "master", "develop", "release/*"].map(String::from).to_vec(),
            look: "text".into(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct HttpConfig {
    /// The places requests are made against (`dev`, `qa`, `prod`), each with the
    /// values `{{name}}` takes there. They are not secrets: a secret is kept in the
    /// vault and named `{{secret:NAME}}`.
    pub environments: Vec<HttpEnvironment>,
    /// The name of the environment requests use; none when empty or unknown.
    pub active_environment: String,
    /// The values `{{name}}` takes in every environment that does not say its own.
    pub variables: BTreeMap<String, String>,
    /// The tokens of OAuth 2 requests may go with (`# @auth oauth2 name`), in every
    /// environment that has none of the same name.
    pub auth: Vec<OauthConfig>,
    pub cookies: CookiesConfig,
    pub network: NetworkConfig,
}

/// A token of OAuth 2: who gives it and how it is asked for. The token itself is only in
/// the store of the system.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct OauthConfig {
    /// What requests name it by.
    pub name: String,
    /// How it is got: `authorizationCode` (in the browser, with PKCE),
    /// `clientCredentials` or `deviceCode`.
    pub grant: String,
    /// Where the person says yes, in the browser (`authorizationCode`).
    pub authorization_url: String,
    pub token_url: String,
    /// Where a code for the person is asked for (`deviceCode`).
    pub device_url: String,
    pub client_id: String,
    /// The secret of the client, always by its name: `{{secret:NAME}}`. Empty for none.
    pub client_secret: String,
    /// Where the client says who it is: `header` or `body`.
    pub credentials_in: String,
    pub scope: String,
    /// Where the browser comes back: `http://127.0.0.1` or `http://localhost`, with a port
    /// and a path when the server wants some. Empty for a port that is free.
    pub redirect_url: String,
    /// What else is asked with (`audience`, `resource`).
    pub parameters: BTreeMap<String, String>,
    /// The hosts the token may be sent to: a name, or `*.domain`.
    pub hosts: Vec<String>,
}

/// The cookies the sites give.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct CookiesConfig {
    /// Whether they are kept and sent back, for as long as the app is open.
    pub enabled: bool,
    /// Whether they are there the next time: they go to the store of the system.
    pub keep: bool,
}

impl Default for CookiesConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            keep: false,
        }
    }
}

/// How the requests leave this machine.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct NetworkConfig {
    pub proxy: ProxyConfig,
    /// The files with the certificate authorities that are trusted besides the ones of
    /// this machine. Each has to be accepted in the app.
    pub authorities: Vec<String>,
    /// The certificates that say who asks, by site.
    pub certificates: Vec<CertificateConfig>,
    /// The sites (`host` or `host:port`) whose certificate is not looked at. No secret, no
    /// token and no cookie is ever sent there.
    pub insecure_sites: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ProxyConfig {
    /// `system` (the variables of the environment and, in Windows, its settings), `none`
    /// or `manual`.
    pub mode: String,
    /// The one of `manual`: `http://host:port`, `https://…` or `socks5://…`.
    pub url: String,
    /// Who asks it. Its password is in the store of the system.
    pub user: String,
    /// The hosts that are gone to directly: a name, or `*.domain`. This machine always is.
    pub exclusions: Vec<String>,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            mode: "system".into(),
            url: String::new(),
            user: String::new(),
            exclusions: Vec::new(),
        }
    }
}

/// A certificate that says who asks. Its passphrase is in the store of the system.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct CertificateConfig {
    /// The site it is for: `host`, `host:port` or `*.domain`.
    pub site: String,
    /// Its file: PEM, or PKCS #12 (`.p12`, `.pfx`).
    pub file: String,
    /// The file of its key, when it is another one (PEM).
    pub key_file: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct HttpEnvironment {
    pub name: String,
    pub variables: BTreeMap<String, String>,
    /// The tokens of OAuth 2 requests may go with here.
    pub auth: Vec<OauthConfig>,
}

impl HttpConfig {
    /// A token of OAuth 2 by its name: that of an environment, or that of all of them.
    pub fn oauth(&self, environment: &str, name: &str) -> Option<&OauthConfig> {
        self.environments
            .iter()
            .filter(|one| one.name == environment)
            .flat_map(|one| &one.auth)
            .chain(&self.auth)
            .find(|one| one.name == name)
    }

    /// The values of an environment, over the ones of every environment: the one named,
    /// or the active one. Naming one that does not exist is an error; having none active is no values.
    pub fn variables(&self, named: Option<&str>) -> Result<BTreeMap<String, String>, String> {
        let wanted = named.unwrap_or(&self.active_environment);

        match self.environments.iter().find(|one| one.name == wanted) {
            Some(environment) => {
                let mut variables = self.variables.clone();

                variables.extend(environment.variables.clone());

                Ok(variables)
            }
            None if named.is_some() => {
                let known: Vec<&str> = self
                    .environments
                    .iter()
                    .map(|one| one.name.as_str())
                    .collect();

                Err(if known.is_empty() {
                    format!("there is no environment `{wanted}`: none is set up")
                } else {
                    format!(
                        "there is no environment `{wanted}`: there is {}",
                        known.join(", ")
                    )
                })
            }
            None => Ok(self.variables.clone()),
        }
    }
}

impl Default for WindowConfig {
    fn default() -> Self {
        Self {
            zoom: 1.0,
            content_zoom: 1.0,
            font_family: String::new(),
            controls: "auto".into(),
            shared_gpu_process: false,
            transparency: "full".into(),
            style: "flat".into(),
            backdrop: "none".into(),
            backdrop_content: false,
            backdrop_transparency: 40,
            menu_transparency: 28,
            menu_icons: "always".into(),
            content_padding: 8,
            tabs: "rail".into(),
            rail_hover: true,
            rail_offered: false,
            surface: "islands".into(),
            scrollbars: "auto".into(),
            smooth_scroll: "system".into(),
            open_links: "outside".into(),
            explorer: ExplorerConfig::default(),
            files_tools: "hover".into(),
            terminal_tab_icon: false,
            agent_tab_icon: true,
            claude_tab_icon: false,
            keep_tab_look: false,
            tab_nudge: true,
            theme_light: String::new(),
            theme_dark: String::new(),
            restore_tabs: true,
            confirm_close: "running".into(),
            layout: LayoutConfig::default(),
            rail: RailConfig::default(),
            switcher: SwitcherConfig::default(),
            status_bar: StatusBarConfig::default(),
            tool_orders: BTreeMap::new(),
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            terminal: TerminalConfig::default(),
            shells: Vec::new(),
            shell_order: Vec::new(),
            providers: builtin_providers(),
            harness_roots: Vec::new(),
            strategies: crate::strategies::builtin(),
            scaffold_path: String::new(),
            harness_overrides: BTreeMap::new(),
            pinned_harnesses: Vec::new(),
            folder_looks: Vec::new(),
            keybindings: builtin_keybindings(),
            window: WindowConfig::default(),
            agents: AgentsConfig::default(),
            git: GitConfig::default(),
            editor: EditorConfig::default(),
            spelling: SpellingConfig::default(),
            data: DataConfig::default(),
            suggest: SuggestConfig::default(),
            history: HistoryConfig::default(),
            http: HttpConfig::default(),
            tasks: Vec::new(),
            schedule: crate::schedule::ScheduleConfig::default(),
            flows: Vec::new(),
        }
    }
}

impl Config {
    /// What the app ships on this machine: the built-ins and the shells found here.
    pub fn defaults() -> Self {
        Self {
            shells: crate::shells::detect(),
            ..Self::default()
        }
    }

    /// The JSON Schema of `config.json`, for editors.
    pub fn schema() -> Value {
        serde_json::to_value(schemars::schema_for!(Config)).unwrap_or(Value::Null)
    }

    /// Puts the shells in the order of the person; a sort that keeps the others as
    /// they come.
    fn sort_shells(&mut self) {
        let order = &self.shell_order;

        self.shells.sort_by_key(|shell| {
            order
                .iter()
                .position(|id| *id == shell.id)
                .unwrap_or(usize::MAX)
        });
    }

    /// The shell of a new terminal.
    pub fn default_shell(&self) -> Option<&ShellProfile> {
        let enabled = || self.shells.iter().filter(|shell| !shell.disabled);

        enabled()
            .find(|shell| shell.id == self.terminal.default_shell)
            .or_else(|| enabled().next())
    }
}

/// The shortcuts the app ships. They leave the plain Ctrl combinations to the shell.
fn builtin_keybindings() -> BTreeMap<String, String> {
    [
        ("palette", "mod+shift+p"),
        ("openRecent", "mod+r"),
        ("findText", "mod+shift+f"),
        ("findAgents", "mod+alt+i"),
        ("goBack", "mod+alt+arrowleft"),
        ("goForward", "mod+alt+arrowright"),
        ("quickOpen", "mod+shift+k"),
        ("toggleGit", "mod+shift+g"),
        ("toggleHttp", "mod+shift+h"),
        ("toggleData", "mod+shift+x"),
        ("toggleFiles", "mod+shift+e"),
        ("goToFile", "mod+p"),
        ("toggleLeftBar", "mod+shift+b"),
        ("toggleBottomBar", "mod+shift+l"),
        ("zoomPane", "mod+shift+m"),
        ("scrollToEnd", "alt+end"),
        ("complete", "ctrl+ "),
        ("newTab", "mod+shift+t"),
        ("reopenTab", "mod+shift+u"),
        ("closePane", "mod+shift+w"),
        ("formatDocument", "shift+alt+f"),
        ("toggleChanges", "mod+alt+c"),
        ("toggleAuthors", "mod+alt+b"),
        ("nextChange", "alt+f3"),
        ("previousChange", "shift+alt+f3"),
        ("duplicate", "mod+d"),
        ("nextMatch", "mod+alt+d"),
        ("formatHere", "mod+alt+f"),
        ("fieldSelectAll", "mod+a"),
        ("fieldUndo", "mod+z"),
        ("newAgent", "mod+shift+n"),
        ("nextAgent", "mod+shift+j"),
        ("prompts", "mod+shift+r"),
        ("answerNext", "mod+shift+y"),
        ("compose", "mod+g"),
        ("tellAgent", "alt+k"),
        ("split", "mod+shift+d"),
        ("nextTab", "alt+arrowdown"),
        ("previousTab", "alt+arrowup"),
        ("nextTabAcross", "alt+arrowright"),
        ("previousTabAcross", "alt+arrowleft"),
        ("switchTab", "ctrl+tab"),
        ("switchTabBack", "ctrl+shift+tab"),
        ("goToTab1", "alt+1"),
        ("goToTab2", "alt+2"),
        ("goToTab3", "alt+3"),
        ("goToTab4", "alt+4"),
        ("goToTab5", "alt+5"),
        ("goToTab6", "alt+6"),
        ("goToTab7", "alt+7"),
        ("goToTab8", "alt+8"),
        ("goToTab9", "alt+9"),
        ("toggleAgents", "mod+shift+a"),
        ("settings", "mod+,"),
        ("zoomIn", "mod+="),
        ("zoomOut", "mod+-"),
        ("zoomReset", "mod+0"),
        ("copy", "mod+shift+c"),
        ("paste", "mod+shift+v"),
    ]
    .into_iter()
    .map(|(action, keys)| (action.to_string(), keys.to_string()))
    .collect()
}

/// The tool agents run with: the only one, for now.
pub const CLAUDE: &str = "claude";

fn builtin_providers() -> Vec<ProviderProfile> {
    let strings = |items: &[&str]| items.iter().map(|item| item.to_string()).collect();

    vec![
        ProviderProfile {
            id: CLAUDE.into(),
            label: "Claude".into(),
            command: "claude".into(),
            prompt_args: strings(&["{prompt}"]),
            headless_args: strings(&[
                "-p",
                "{prompt}",
                "--output-format",
                "stream-json",
                "--verbose",
            ]),
            headless_parser: "claude-stream-json".into(),
            permission_args: strings(&["--permission-mode", "{mode}"]),
            ask_mode: "manual".into(),
            model_args: strings(&["--model", "{model}"]),
            models: strings(&["haiku", "sonnet", "opus", "fable"]),
            effort_args: strings(&["--effort", "{effort}"]),
            efforts: strings(&["low", "medium", "high", "xhigh", "max"]),
            live_model: "/model {model}".into(),
            live_effort: "/effort {effort}".into(),
            live_fast: "/fast {fast}".into(),
            live_mode_keys: "\u{1b}[Z".into(),
            live_actions: strings(&["/compact", "/plan", "/clear"]),
            tools_args: strings(&["--allowedTools", "{tools}"]),
            instructions_args: strings(&["--append-system-prompt", "{instructions}"]),
            folder_args: strings(&["--add-dir", "{folder}"]),
            resume_args: strings(&["--resume", "{session}"]),
            commands_dir: ".claude/commands".into(),
            status_hooks: "claude".into(),
            detect_args: strings(&["--version"]),
            install_hint: "https://code.claude.com/docs/en/setup".into(),
            ..ProviderProfile::default()
        },
    ]
}

/// The file that, next to the program, makes it portable: its settings and what it
/// writes stay in a folder beside it, and nothing goes to the folders of the system.
pub const PORTABLE_MARK: &str = "vektora.portable";
/// The folder a portable program keeps everything in, next to itself.
pub const PORTABLE_DIR: &str = "vektora-data";

/// Where a portable program keeps everything: next to itself, when the mark is there.
pub fn portable_root(program: &Path) -> Option<PathBuf> {
    let folder = program.parent()?;

    folder
        .join(PORTABLE_MARK)
        .is_file()
        .then(|| folder.join(PORTABLE_DIR))
}

/// Where the web view keeps what it remembers (how the window was laid out, the
/// folders opened last) when the app runs on a folder of its own: in that folder
/// too, not in the one the system gives the app. A portable program, and a Vektora
/// started on other settings, then share nothing with the installed one.
pub fn webview_dir() -> Option<PathBuf> {
    Some(own_root()?.join("webview"))
}

/// The folder asked for with the variable, or the one of a portable program.
fn own_root() -> Option<PathBuf> {
    std::env::var_os(CONFIG_DIR_ENV)
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(|| portable_root(&std::env::current_exe().ok()?))
}

/// The folder of the settings of this person: the one they chose for them, when they did,
/// or the one the app starts with.
pub fn config_dir() -> PathBuf {
    let base = base_dir();

    crate::config_home::active(&base).unwrap_or(base)
}

/// The folder the app starts with: the one the system gives it, or its own when it is
/// portable. What says which folder the person chose is here.
pub fn base_dir() -> PathBuf {
    if let Some(dir) = own_root() {
        return dir;
    }

    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("vektora")
}

/// The name the system knows the app by (`identifier` in `tauri.conf.json`): the
/// folder its web view keeps its data in, which the uninstaller offers to delete.
const APP_ID: &str = "dev.vektora.app";

/// The folder of what the app writes by itself (runs, logs): in the folder of the
/// app's own data, never the one the program is installed in.
pub fn data_dir() -> PathBuf {
    if let Some(dir) = own_root() {
        return dir.join("data");
    }

    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(APP_ID)
        .join("data")
}

/// Reads the settings: the defaults with the file of the person over them.
///
/// A missing file is the defaults. A broken one is an error: the app says so and does
/// not overwrite what the person wrote.
pub fn load(dir: &Path, defaults: &Config) -> Result<Config, ConfigError> {
    let path = dir.join(CONFIG_FILE);
    let shown = path.display().to_string();

    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(defaults.clone());
        }
        Err(error) => {
            return Err(ConfigError::Read {
                path: shown,
                reason: error.to_string(),
            })
        }
    };

    let invalid = |reason: String| ConfigError::Invalid {
        path: shown.clone(),
        reason,
    };
    // a file saved by an editor may start with a byte order mark
    let user: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|error| invalid(error.to_string()))?;
    let mut merged = serde_json::to_value(defaults).map_err(|error| invalid(error.to_string()))?;

    merge(&mut merged, &user);

    let mut config: Config =
        serde_json::from_value(merged).map_err(|error| invalid(error.to_string()))?;

    // the settings can change how Claude is run, not add another tool
    config.providers.retain(|provider| provider.id == CLAUDE);
    config.sort_shells();
    Ok(config)
}

/// Whether the menu of the tray may show something else with other settings: it lists
/// the harnesses and the tasks. Most of what is saved (a size, a colour) leaves it as it is.
pub fn tray_differs(before: &Config, now: &Config) -> bool {
    before.harness_roots != now.harness_roots
        || before.providers != now.providers
        || before.harness_overrides != now.harness_overrides
        || before.pinned_harnesses != now.pinned_harnesses
        || before.tasks != now.tasks
        || before.schedule != now.schedule
}

/// Puts the file of the settings aside, as it is, before it is written over: one that
/// could not be read still holds what the person wrote (tasks, flows, profiles), and the
/// app runs on the defaults meanwhile. An older copy is never replaced.
pub fn keep_broken(dir: &Path) -> Option<std::path::PathBuf> {
    let path = dir.join(CONFIG_FILE);

    if !path.is_file() {
        return None;
    }

    let copy = (1..1000)
        .map(|count| {
            dir.join(if count == 1 {
                format!("{CONFIG_FILE}.broken")
            } else {
                format!("{CONFIG_FILE}.broken.{count}")
            })
        })
        .find(|copy| !copy.exists())?;

    std::fs::copy(&path, &copy).ok().map(|_| copy)
}

/// Writes the settings: only what differs from the defaults.
pub fn save(dir: &Path, defaults: &Config, config: &Config) -> Result<(), ConfigError> {
    let path = dir.join(CONFIG_FILE);
    let failed = |reason: String| ConfigError::Write {
        path: path.display().to_string(),
        reason,
    };

    let base = serde_json::to_value(defaults).map_err(|error| failed(error.to_string()))?;
    let value = serde_json::to_value(config).map_err(|error| failed(error.to_string()))?;
    let mut changes = diff(&base, &value).unwrap_or_else(|| Value::Object(Map::new()));

    if let Value::Object(map) = &mut changes {
        let mut with_schema = Map::new();
        with_schema.insert(
            "$schema".into(),
            Value::String("./config.schema.json".into()),
        );
        with_schema.append(map);
        *map = with_schema;
    }

    std::fs::create_dir_all(dir).map_err(|error| failed(error.to_string()))?;
    let text = serde_json::to_string_pretty(&changes).map_err(|error| failed(error.to_string()))?;
    // written whole beside the file, then renamed: a crash never leaves half a file
    let temporary = dir.join(format!("{CONFIG_FILE}.tmp"));
    crate::whole::write(&path, &temporary, &format!("{text}\n"))
        .map_err(|error| failed(error.to_string()))?;

    let schema = serde_json::to_string_pretty(&Config::schema())
        .map_err(|error| failed(error.to_string()))?;
    std::fs::write(dir.join("config.schema.json"), schema)
        .map_err(|error| failed(error.to_string()))
}

/// Whether every item of a list is an object with a text `id`.
fn keyed(items: &[Value]) -> bool {
    items
        .iter()
        .all(|item| item.get("id").is_some_and(Value::is_string))
}

/// Puts `over` on `base`: objects key by key, keyed lists id by id, the rest replaced.
pub fn merge(base: &mut Value, over: &Value) {
    match (base, over) {
        (Value::Object(base), Value::Object(over)) => {
            for (key, value) in over {
                match base.get_mut(key) {
                    Some(existing) => merge(existing, value),
                    None => {
                        base.insert(key.clone(), value.clone());
                    }
                }
            }
        }
        (Value::Array(base), Value::Array(over)) if keyed(base) && keyed(over) => {
            for item in over {
                match base
                    .iter_mut()
                    .find(|existing| existing["id"] == item["id"])
                {
                    Some(existing) => merge(existing, item),
                    None => base.push(item.clone()),
                }
            }
        }
        (base, over) => *base = over.clone(),
    }
}

/// What must be written over `base` to get `value`; `None` when they are equal.
pub fn diff(base: &Value, value: &Value) -> Option<Value> {
    match (base, value) {
        _ if base == value => None,
        (Value::Object(base), Value::Object(value)) => {
            let changes: Map<String, Value> = value
                .iter()
                .filter_map(|(key, item)| match base.get(key) {
                    Some(existing) => diff(existing, item).map(|change| (key.clone(), change)),
                    None => Some((key.clone(), item.clone())),
                })
                .collect();

            (!changes.is_empty()).then_some(Value::Object(changes))
        }
        (Value::Array(base), Value::Array(value)) if keyed(base) && keyed(value) => {
            let mut changes: Vec<Value> = value
                .iter()
                .filter_map(|item| {
                    match base.iter().find(|existing| existing["id"] == item["id"]) {
                        Some(existing) => diff(existing, item).map(|mut change| {
                            // a change of an entry names the entry it changes
                            change["id"] = item["id"].clone();
                            change
                        }),
                        None => Some(item.clone()),
                    }
                })
                .collect();

            // a built-in the person removed is kept out by `disabled`
            for existing in base {
                if !value.iter().any(|item| item["id"] == existing["id"]) {
                    changes.push(serde_json::json!({ "id": existing["id"], "disabled": true }));
                }
            }

            (!changes.is_empty()).then_some(Value::Array(changes))
        }
        _ => Some(value.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn defaults() -> Config {
        Config {
            shells: vec![
                ShellProfile {
                    id: "pwsh".into(),
                    label: "PowerShell".into(),
                    command: "pwsh.exe".into(),
                    ..ShellProfile::default()
                },
                ShellProfile {
                    id: "cmd".into(),
                    label: "Command Prompt".into(),
                    command: "cmd.exe".into(),
                    ..ShellProfile::default()
                },
            ],
            ..Config::default()
        }
    }

    #[test]
    fn an_account_runs_in_its_folder_and_one_that_is_gone_never_in_the_main_one() {
        let mut config = Config::default();
        let claude = config.providers[0].clone();

        config.agents.accounts = vec![
            ClaudeAccount {
                id: "work".into(),
                config_dir: "~/.claude-work".into(),
                ..ClaudeAccount::default()
            },
            ClaudeAccount {
                id: "loose".into(),
                config_dir: "claude-loose".into(),
                ..ClaudeAccount::default()
            },
        ];

        let dir = |id: Option<&str>| {
            config
                .as_account(&claude, id)
                .map(|provider| provider.env.get(ACCOUNT_DIR).cloned())
                .map_err(|_| ())
        };
        let work = crate::harness::expand("~/.claude-work");

        assert_eq!(dir(None), Ok(None));
        assert_eq!(dir(Some("")), Ok(None));
        assert_eq!(dir(Some("work")), Ok(Some(work.to_string_lossy().into_owned())));
        assert_eq!(dir(Some("gone")), Err(()));
        // it would be another folder each time the app starts from another place
        assert_eq!(dir(Some("loose")), Err(()));
    }

    #[test]
    fn what_the_app_writes_is_kept_apart_from_the_program() {
        // told where to keep everything, it keeps it there: not the case checked here
        if own_root().is_some() {
            return;
        }

        let dir = data_dir();

        // the installer puts the program in a folder called as the app is
        assert!(dir.ends_with(Path::new(APP_ID).join("data")), "{dir:?}");
        assert!(!dir
            .components()
            .any(|part| part.as_os_str().eq_ignore_ascii_case("vektora")));
    }

    #[test]
    fn a_program_is_portable_only_with_its_mark_next_to_it() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("vektora.exe");

        assert_eq!(portable_root(&program), None);

        // a folder of that name is not the mark
        std::fs::create_dir(dir.path().join(PORTABLE_MARK)).unwrap();
        assert_eq!(portable_root(&program), None);

        std::fs::remove_dir(dir.path().join(PORTABLE_MARK)).unwrap();
        std::fs::write(dir.path().join(PORTABLE_MARK), "").unwrap();
        assert_eq!(portable_root(&program), Some(dir.path().join(PORTABLE_DIR)));
    }

    #[test]
    fn a_missing_file_is_the_defaults() {
        let dir = tempfile::tempdir().unwrap();

        assert_eq!(load(dir.path(), &defaults()).unwrap(), defaults());
    }

    #[test]
    fn the_file_overrides_fields_and_merges_lists_by_id() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(CONFIG_FILE),
            json!({
                "terminal": { "fontSize": 15 },
                "shells": [
                    { "id": "cmd", "label": "CMD" },
                    { "id": "fish", "label": "Fish", "command": "fish" }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let config = load(dir.path(), &defaults()).unwrap();

        assert_eq!(config.terminal.font_size, 15.0);
        assert_eq!(
            config.terminal.scrollback, 5000,
            "what is not written stays"
        );
        let ids: Vec<_> = config
            .shells
            .iter()
            .map(|shell| shell.id.as_str())
            .collect();
        assert_eq!(ids, ["pwsh", "cmd", "fish"]);
        assert_eq!(config.shells[1].label, "CMD");
        assert_eq!(
            config.shells[1].command, "cmd.exe",
            "the built-in keeps the rest"
        );
    }

    #[test]
    fn a_setting_that_no_longer_exists_does_not_stop_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(CONFIG_FILE),
            json!({ "agents": { "avatarStyle": "animals", "avatarInTerminal": false } })
                .to_string(),
        )
        .unwrap();

        let config = load(dir.path(), &defaults()).unwrap();

        assert!(!config.agents.avatar_in_terminal);
    }

    #[test]
    fn a_file_from_before_has_the_new_shortcuts_and_keeps_its_own() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(CONFIG_FILE),
            json!({ "keybindings": { "split": "mod+r", "palette": "" } }).to_string(),
        )
        .unwrap();

        let config = load(dir.path(), &defaults()).unwrap();
        let keys = |action: &str| config.keybindings[action].as_str();

        assert_eq!(keys("split"), "mod+r");
        assert_eq!(keys("palette"), "");
        assert_eq!(keys("openRecent"), "mod+r");
        assert_eq!(keys("findText"), "mod+shift+f");
        assert_eq!(keys("findAgents"), "mod+alt+i");
        assert_eq!(keys("goBack"), "mod+alt+arrowleft");
        assert_eq!(config.terminal.recent_key, "always");
        assert!(!config.window.keep_tab_look);
        assert_eq!(config.window.explorer, ExplorerConfig::default());
        assert_eq!(config.window.files_tools, "hover");
        assert_eq!(config.window.switcher, SwitcherConfig::default());
        assert_eq!(config.window.status_bar, StatusBarConfig::default());
    }

    #[test]
    fn claude_is_the_only_tool_whatever_the_settings_add() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(CONFIG_FILE),
            json!({
                "providers": [
                    { "id": "codex", "label": "Codex", "command": "codex" },
                    { "id": "claude", "command": "C:/tools/claude.exe" }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let config = load(dir.path(), &defaults()).unwrap();

        assert_eq!(config.providers.len(), 1);
        assert_eq!(config.providers[0].command, "C:/tools/claude.exe");
    }

    #[test]
    fn claude_is_told_only_what_was_asked_of_its_look() {
        // with nothing asked, only its colours follow the app: by a theme of its own
        assert_eq!(
            Value::Object(ClaudeLook::default().settings(true)),
            json!({ "theme": "custom:vektora" }),
        );
        assert_eq!(
            ClaudeLook::default().settings(true),
            ClaudeLook::default().settings(false),
        );

        let plain = ClaudeLook {
            follow_theme: false,
            ..ClaudeLook::default()
        };

        assert!(plain.settings(true).is_empty());

        // the sixteen colours of the terminal win over the theme
        let look = ClaudeLook {
            theme_colors: true,
            hide_tips: true,
            calm: true,
            ..ClaudeLook::default()
        };

        assert_eq!(
            Value::Object(look.settings(false)),
            json!({
                "theme": "light-ansi",
                "spinnerTipsEnabled": false,
                "prefersReducedMotion": true
            })
        );
        assert_eq!(look.settings(true)["theme"], "dark-ansi");
    }

    #[test]
    fn a_broken_file_is_an_error_and_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE);
        std::fs::write(&path, "{ not json").unwrap();

        let error = load(dir.path(), &defaults()).unwrap_err();

        assert!(matches!(error, ConfigError::Invalid { .. }));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ not json");
    }

    #[test]
    fn the_tray_is_made_again_only_for_what_it_shows() {
        let before = Config::default();
        let mut sized = before.clone();

        sized.window.content_padding = 20;
        assert!(!tray_differs(&before, &sized));

        let mut rooted = before.clone();

        rooted.pinned_harnesses.push("incidents".into());
        assert!(tray_differs(&before, &rooted));

        let mut kept = before.clone();

        kept.schedule.keep_in_tray = !kept.schedule.keep_in_tray;
        assert!(tray_differs(&before, &kept));
    }

    #[test]
    fn a_broken_file_is_put_aside_before_it_is_written_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE);

        // nothing to keep where there is no file
        assert_eq!(keep_broken(dir.path()), None);

        std::fs::write(&path, "{ \"tasks\": [1, }").unwrap();

        let first = keep_broken(dir.path()).unwrap();

        save(dir.path(), &defaults(), &defaults()).unwrap();
        assert_eq!(std::fs::read_to_string(&first).unwrap(), "{ \"tasks\": [1, }");
        assert!(load(dir.path(), &defaults()).is_ok());

        // an older copy is not replaced by a newer one
        std::fs::write(&path, "{ again").unwrap();

        let second = keep_broken(dir.path()).unwrap();

        assert_ne!(first, second);
        assert_eq!(std::fs::read_to_string(&first).unwrap(), "{ \"tasks\": [1, }");
        assert_eq!(std::fs::read_to_string(&second).unwrap(), "{ again");
    }

    #[test]
    fn saving_writes_only_what_differs_and_reads_back_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let base = defaults();
        let mut config = base.clone();
        config.terminal.scrollback = 1000;
        config.shells[0].args = vec!["-NoLogo".into()];
        config.shells.remove(1);
        config.harness_roots.push(HarnessRoot {
            path: "D:/Harnesses".into(),
            pattern: "AI.Harness.*".into(),
        });

        save(dir.path(), &base, &config).unwrap();

        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.path().join(CONFIG_FILE)).unwrap())
                .unwrap();
        assert_eq!(written["terminal"], json!({ "scrollback": 1000 }));
        assert_eq!(
            written["shells"],
            json!([
                { "id": "pwsh", "args": ["-NoLogo"] },
                { "id": "cmd", "disabled": true }
            ])
        );
        assert!(
            written.get("providers").is_none(),
            "untouched built-ins are not written"
        );

        let read = load(dir.path(), &base).unwrap();
        assert_eq!(read.terminal.scrollback, 1000);
        assert_eq!(read.shells[0].args, ["-NoLogo"]);
        assert!(read.shells[1].disabled);
        assert_eq!(read.harness_roots, config.harness_roots);
    }

    #[test]
    fn the_shells_keep_the_order_the_person_gave_them() {
        let dir = tempfile::tempdir().unwrap();
        let base = defaults();
        let mut config = base.clone();

        config.shells.push(ShellProfile {
            id: "fish".into(),
            ..ShellProfile::default()
        });
        config.shells.rotate_right(1);
        config.shell_order = vec!["fish".into(), "gone".into(), "pwsh".into()];
        save(dir.path(), &base, &config).unwrap();

        let ids = |config: &Config| -> Vec<String> {
            config.shells.iter().map(|shell| shell.id.clone()).collect()
        };

        assert_eq!(
            ids(&load(dir.path(), &base).unwrap()),
            ["fish", "pwsh", "cmd"]
        );
    }

    #[test]
    fn the_default_shell_skips_disabled_and_unknown_ones() {
        let mut config = defaults();
        assert_eq!(config.default_shell().unwrap().id, "pwsh");

        config.terminal.default_shell = "cmd".into();
        assert_eq!(config.default_shell().unwrap().id, "cmd");

        config.shells[1].disabled = true;
        assert_eq!(config.default_shell().unwrap().id, "pwsh");
    }

    #[test]
    fn the_aids_of_the_editor_are_off_until_asked_for() {
        let editor = EditorConfig::default();

        assert!(!editor.rainbow_brackets && !editor.indent_guides);

        // settings written before there were any are read as they were
        let old: Config =
            serde_json::from_value(json!({ "editor": { "tabSize": 2, "wrap": true } })).unwrap();

        assert_eq!(old.editor.tab_size, 2);
        assert!(old.editor.wrap && old.editor.line_numbers);
        assert!(!old.editor.rainbow_brackets && !old.editor.indent_guides);
        assert!(!old.editor.rainbow_columns);
        // spelling is checked where a person writes to be read, and not in code
        assert!(old.spelling.enabled && old.spelling.prose && old.spelling.commit);
        assert!(!old.spelling.code && !old.spelling.agents);

        let chosen: Config = serde_json::from_value(
            json!({ "editor": { "rainbowBrackets": true, "indentGuides": true } }),
        )
        .unwrap();

        assert!(chosen.editor.rainbow_brackets && chosen.editor.indent_guides);

        let editor = &Config::schema()["$defs"]["EditorConfig"]["properties"];

        assert!(editor["rainbowBrackets"].is_object(), "{editor}");
        assert!(editor["indentGuides"].is_object(), "{editor}");
    }

    #[test]
    fn a_folder_starts_with_its_own_and_with_the_usual_for_the_rest() {
        let mut agents = defaults().agents;

        agents.start_with.insert(
            "claude".into(),
            StartWith { model: "opus".into(), effort: "high".into() },
        );
        agents.starts.insert(
            "D:/api".into(),
            FolderStart { model: "sonnet".into(), ..FolderStart::default() },
        );

        let own = agents.start_of("claude", "D:/api");
        let other = agents.start_of("claude", "D:/other");

        assert_eq!((own.model.as_str(), own.effort.as_str()), ("sonnet", "high"));
        assert_eq!((other.model.as_str(), other.effort.as_str()), ("opus", "high"));
        assert_eq!(agents.start_of("another", "D:/other"), StartWith::default());
    }

    #[test]
    fn the_schema_describes_the_settings() {
        let schema = Config::schema();

        assert!(schema["properties"]["terminal"].is_object());
        assert!(schema["properties"]["harnessRoots"].is_object());
    }
}
