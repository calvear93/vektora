//! What the program does when it is run with words after its name, with no window:
//! `vektora http …` makes a request through the broker, for an agent that may name a
//! secret and must not hold it; `vektora run … -- command` runs one command with secrets
//! and variables in its environment, for a tool that takes them no other way.

use std::collections::{BTreeMap, HashMap};

use crate::broker::{self, Request};
use crate::http_cookies::without_value;
use crate::http_net::Network;
use crate::vault::{KeyringStore, Vault};

/// The word after the name of the program that asks for a request.
pub const HTTP_COMMAND: &str = "http";

/// The word after the name of the program that runs a command with secrets.
pub const RUN_COMMAND: &str = "run";

/// The word after the name of the program that tells the environments.
pub const ENV_COMMAND: &str = "env";

const ENV_USAGE: &str = "usage: vektora env [name]

Tells the environments of the settings and their variables, and the names of the
secrets with where each may be sent. The value of a secret is never told: name it
{{secret:NAME}} in a request.";

const RUN_USAGE: &str =
    "usage: vektora run [--secret NAME[=VARIABLE]]... [--env name] -- <command> [arguments]...

Runs one command with secrets in its environment, for a tool that takes them no
other way. --secret NAME puts the secret in a variable of the same name, or in the
one written after =. --env puts the values of an environment of the settings in
variables of their names. Only that command gets them.

A secret given this way is out of the hands of Vektora: the command can print it or
send it anywhere, and nothing is taken out of what it prints. For an HTTP request,
vektora http keeps the secret where it is.";

/// The program of the console that runs these commands, next to the app.
pub const CLI_PROGRAM: &str = "vektora-cli";

/// The word after the name of the program that serves the tools of the person.
pub const MCP_COMMAND: &str = "mcp";

const MCP_USAGE: &str = "usage: vektora mcp --root <folder>
       vektora mcp --app

Serves the tools of the person to an agent of the harness in that folder, by the
protocol of MCP over its input and output. Vektora sets it up by itself for the
harnesses with a tool turned on. With --app it serves what the app itself does for the
Claude of one of its terminals; anywhere else it has no tools.";

/// What the program of the console says when it is asked for nothing it does.
pub const COMMANDS: &str = "usage: vektora-cli http …   a request through the broker, or one of a .http file
       vektora-cli env …    the environments, their variables and the names of secrets
       vektora-cli run …    a command with secrets in its environment
       vektora-cli flow …   how the step of a flow went
       vektora-cli mcp …    the tools of the person, for an agent

Each says more with --help.";

/// Does what the words ask, when they ask for a command: `http` or `run`. Gives the
/// code the program ends with; `None` when the words are not a command.
pub fn command(args: &[String]) -> Option<i32> {
    match args.first().map(String::as_str) {
        Some(HTTP_COMMAND) => Some(http(&args[1..])),
        Some(ENV_COMMAND) => Some(env(&args[1..])),
        Some(RUN_COMMAND) => Some(run(&args[1..])),
        Some(MCP_COMMAND) => Some(mcp(&args[1..])),
        Some(LINK_COMMAND) => {
            if let Some(told) = crate::link::hook(&args[1..], crate::link::hook_input) {
                println!("{told}");
            }

            // whatever happened, Claude goes on
            Some(0)
        }
        Some(crate::flow::FLOW_COMMAND) => Some(flow(&args[1..])),
        _ => None,
    }
}

/// The program a terminal of the app is told to run commands with: the one of the
/// console next to the app, which a shell waits for, or the app itself without it.
pub fn program(app: &std::path::Path) -> std::path::PathBuf {
    let beside = app.with_file_name(format!("{CLI_PROGRAM}{}", std::env::consts::EXE_SUFFIX));

    if beside.is_file() {
        beside
    } else {
        app.to_path_buf()
    }
}

/// The first argument of what the hooks of the plugin of Claude run.
pub const LINK_COMMAND: &str = "link";

/// The variable a terminal of the app finds the program in.
pub const CLI_ENV: &str = "VEKTORA_CLI";

const USAGE: &str = "usage: vektora http <METHOD> <URL> [-H \"Name: value\"]... [-d body | -d @file] [--var name=value]... [--env name]
       vektora http run <file.http> [request] [--var name=value]... [--env name]
       vektora http run <folder | file.http> [--request name]... [--var name=value]... [--env name]
                [--repeat n] [--pause ms] [--data rows.csv | rows.json] [--bail]
                [--failed report.json] [--json file] [--junit file] [--trust]
       vektora http list <file.http>

A secret is named, never written: {{secret:NAME}} in the URL, a header or the body.
{{name}} takes its value from --var, or from the environment: the one --env names,
the one of the task that runs it, or the one that is active in the settings.
The answer is printed with the secrets taken out.

`run` makes a request of a file, by its name or title, after the ones it depends on
and with its scripts; every one of the file when none is named. It ends with 1 when a
test failed or a request did not go well. `list` tells the requests a file has.

With a folder, or with any of the options of its second line on, `run` goes over the
requests one after the other and tells each in a line, with no answers. The files of a
folder go by their paths; --request picks some, in the order they are named.
  --repeat n      runs all of it n times
  --pause ms      waits between a request and the next
  --data file     runs all of it once for each row: its columns are variables
  --bail          stops at the first that fails
  --failed file   runs only what failed in a report of --json
  --json file     writes how it went as JSON, or prints it when the file is -
  --junit file    writes how it went as the XML of JUnit, or prints it when it is -
  --trust         lets the files of a folder run their scripts and send files
There a request with tests goes well when they pass, whatever its status. No report has
bodies, nor the value of a secret. It ends with 0 when all went well, 1 when something
failed, and 2 when it could not be run.";

/// What the words of a request ask for.
#[derive(Debug, Default)]
pub struct Call {
    pub request: Request,
    /// The environment named with `--env`; the active one when not given.
    pub environment: Option<String>,
}

impl Call {
    /// The request with the values of its environment under the ones it was given.
    pub fn resolved(mut self, http: &crate::config::HttpConfig) -> Result<Request, String> {
        for (name, value) in http.variables(self.environment.as_deref())? {
            self.request.variables.entry(name).or_insert(value);
        }

        Ok(self.request)
    }
}

/// Reads the words of a request. `read` gives the text of a file, for `-d @file`.
pub fn parse_http(
    args: &[String],
    read: impl Fn(&str) -> Result<String, String>,
) -> Result<Call, String> {
    let mut request = Request::default();
    let mut environment = None;
    let mut plain = Vec::new();
    let mut words = args.iter();

    while let Some(word) = words.next() {
        let mut value = |flag: &str| {
            words
                .next()
                .cloned()
                .ok_or_else(|| format!("{flag} needs something after it"))
        };

        match word.as_str() {
            "-H" | "--header" => {
                let header = value(word)?;
                let (name, text) = header
                    .split_once(':')
                    .ok_or_else(|| format!("`{header}` is not a header: write `Name: value`"))?;

                request
                    .headers
                    .push((name.trim().to_string(), text.trim().to_string()));
            }
            "-d" | "--data" => {
                let body = value(word)?;

                request.body = Some(match body.strip_prefix('@') {
                    Some(file) => read(file)?,
                    None => body,
                });
            }
            "--var" => {
                let pair = value(word)?;
                let (name, text) = pair
                    .split_once('=')
                    .ok_or_else(|| format!("`{pair}` is not a variable: write `name=value`"))?;

                request
                    .variables
                    .insert(name.trim().to_string(), text.to_string());
            }
            "--env" => environment = Some(value(word)?),
            flag if flag.starts_with('-') && flag.len() > 1 => {
                return Err(format!("`{flag}` is not something the broker knows"));
            }
            _ => plain.push(word.clone()),
        }
    }

    match plain.as_slice() {
        [method, url] => {
            request.method.clone_from(method);
            request.url.clone_from(url);
        }
        // a request with only an address reads
        [url] => {
            request.method = "GET".into();
            request.url.clone_from(url);
        }
        _ => return Err("a request is a method and an address".into()),
    }

    Ok(Call {
        request,
        environment,
    })
}

/// What the words of `vektora http run` ask for.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct FileCall {
    pub file: String,
    /// The request to run; every one of the file when none is named.
    pub name: Option<String>,
    pub environment: Option<String>,
    pub variables: BTreeMap<String, String>,
    /// What is asked of a run of many requests; nothing for one as it always was.
    pub collection: Option<CollectionCall>,
}

/// What the words of `vektora http run` ask for when it is of many requests.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct CollectionCall {
    pub requests: Vec<String>,
    pub repeat: usize,
    pub pause_ms: u64,
    pub data: Option<String>,
    pub stop_on_failure: bool,
    /// The report whose failures are run again.
    pub failed: Option<String>,
    /// Where the report is written, `-` to print it.
    pub json: Option<String>,
    pub junit: Option<String>,
    pub trusted: bool,
}

/// Reads one of the words that are only of a run of many requests. Says whether it was one.
fn read_collection_word<'a>(
    call: &mut FileCall,
    word: &str,
    words: &mut impl Iterator<Item = &'a String>,
) -> Result<bool, String> {
    let mut asked = call.collection.take().unwrap_or_default();
    let mut value = || {
        words
            .next()
            .cloned()
            .ok_or_else(|| format!("{word} needs something after it"))
    };
    let number = |text: String| {
        text.parse::<u64>()
            .map_err(|_| format!("{word} needs a number, not `{text}`"))
    };

    match word {
        "--request" => asked.requests.push(value()?),
        "--repeat" => {
            asked.repeat = usize::try_from(number(value()?)?).unwrap_or(usize::MAX);
            if asked.repeat == 0 {
                return Err("--repeat needs one at least".into());
            }
        }
        "--pause" => asked.pause_ms = number(value()?)?,
        "--data" => asked.data = Some(value()?),
        "--bail" => asked.stop_on_failure = true,
        "--failed" => asked.failed = Some(value()?),
        "--json" => asked.json = Some(value()?),
        "--junit" => asked.junit = Some(value()?),
        "--trust" => asked.trusted = true,
        _ => return Ok(false),
    }
    call.collection = Some(asked);

    Ok(true)
}

/// Reads the words after `vektora http run`.
pub fn parse_file_call(args: &[String]) -> Result<FileCall, String> {
    let mut call = FileCall::default();
    let mut plain = Vec::new();
    let mut words = args.iter();

    while let Some(word) = words.next() {
        match word.as_str() {
            "--env" => {
                call.environment = Some(words.next().cloned().ok_or("--env needs a name")?);
            }
            "--var" => {
                let pair = words.next().ok_or("--var needs `name=value`")?;
                let (name, value) = pair
                    .split_once('=')
                    .ok_or_else(|| format!("`{pair}` is not a variable: write `name=value`"))?;

                call.variables.insert(name.trim().into(), value.into());
            }
            flag if flag.starts_with("--") => {
                if !read_collection_word(&mut call, flag, &mut words)? {
                    return Err(format!("`{flag}` is not understood"));
                }
            }
            _ => plain.push(word.clone()),
        }
    }

    let mut plain = plain.into_iter();

    call.file = plain.next().ok_or("name the .http file")?;
    call.name = plain.next();

    if plain.next().is_some() {
        return Err("a name with spaces goes between quotes".into());
    }
    if let Some(asked) = &call.collection {
        if asked.json.as_deref() == Some("-") && asked.junit.as_deref() == Some("-") {
            return Err("only one of --json and --junit may be printed".into());
        }
    }

    Ok(call)
}

/// What is printed for a request of a file: what it depended on in a line, itself with
/// its answer, and how its tests went.
fn render_steps(steps: &[crate::http_run::Step]) -> String {
    let mut out = String::new();

    for (index, step) in steps.iter().enumerate() {
        let is_last = index + 1 == steps.len();

        out.push_str(&format!("### {}\n", step.name));

        match &step.response {
            Some(response) if is_last => out.push_str(&(render(response) + "\n")),
            Some(response) => out.push_str(&format!(
                "HTTP {}{}\n",
                response.status,
                if step.reused { " (it was still good)" } else { "" }
            )),
            None => {}
        }
        for log in &step.logs {
            out.push_str(&format!("log: {log}\n"));
        }
        for test in &step.tests {
            out.push_str(&if test.passed {
                format!("passed: {}\n", test.name)
            } else {
                format!("FAILED: {}: {}\n", test.name, test.error)
            });
        }
        if let Some(error) = &step.error {
            out.push_str(&format!("error: {error}\n"));
        }
    }

    out
}

/// The environment a command uses when it names none: the one of the task that runs it.
fn task_environment() -> Option<String> {
    std::env::var(crate::schedule::HTTP_ENV)
        .ok()
        .filter(|name| !name.is_empty())
}

fn read_text(file: &str) -> Result<String, String> {
    std::fs::read_to_string(file).map_err(|error| format!("could not read {file}: {error}"))
}

fn settings() -> Result<crate::config::Config, String> {
    crate::config::load(
        &crate::config::config_dir(),
        &crate::config::Config::default(),
    )
    .map_err(|error| error.to_string())
}

/// What a run of many requests does, out of what the words ask for. The folder it is
/// of is read here, and what it has is refused before anything is sent.
fn collection_plan(
    asked: &FileCall,
    collection: &CollectionCall,
) -> Result<crate::http_collection::Plan, String> {
    use crate::http_collection as runner;

    let path = std::path::Path::new(&asked.file);
    let sources = runner::sources_at(path, collection.trusted)?;
    // the name of one request may be given as it is for a file alone
    let names: Vec<String> = asked
        .name
        .iter()
        .chain(&collection.requests)
        .cloned()
        .collect();
    let only = match &collection.failed {
        Some(file) => Some(runner::failed_in(&read_text(file)?, &sources)?),
        None => None,
    };

    if only.as_ref().is_some_and(Vec::is_empty) {
        return Err("nothing failed in that report".into());
    }

    Ok(runner::Plan {
        name: path
            .canonicalize()
            .ok()
            .and_then(|whole| Some(whole.file_name()?.to_string_lossy().into_owned()))
            .unwrap_or_else(|| asked.file.clone()),
        picks: runner::picks_named(&sources, &names)?,
        sources,
        repeat: collection.repeat,
        pause: std::time::Duration::from_millis(collection.pause_ms),
        stop_on_failure: collection.stop_on_failure,
        rows: match &collection.data {
            Some(file) => runner::read_data(std::path::Path::new(file))?,
            None => Vec::new(),
        },
        only,
        environment: asked.environment.clone().or_else(task_environment),
        variables: asked.variables.clone(),
        with_answers: false,
    })
}

/// Runs many requests, tells each as it ends and writes the reports. Gives whether all
/// went well.
fn http_collection(asked: &FileCall, collection: &CollectionCall) -> Result<bool, String> {
    use crate::http_collection as runner;

    let plan = collection_plan(asked, collection)?;
    let around = runner::Around {
        http: std::sync::Arc::new(settings()?.http),
        vault: std::sync::Arc::new(Vault::new(
            &crate::config::config_dir(),
            Box::new(KeyringStore),
        )),
        session: std::sync::Arc::default(),
    };
    let reports = [
        (&collection.json, runner::Format::Json),
        (&collection.junit, runner::Format::Junit),
    ];
    // a report that is printed is all there is in what the program prints
    let is_printed = reports
        .iter()
        .any(|(file, _)| file.as_deref() == Some("-"));
    let say = |text: &str| {
        if is_printed {
            eprintln!("{text}");
        } else {
            println!("{text}");
        }
    };
    let report = runner::run(&plan, &around, &std::sync::Arc::default(), |event| {
        if let runner::Event::Finished { result, .. } = event {
            say(&runner::line_of(&result));
        }
    })?;

    say(&format!("\n{}", runner::summary(&report)));

    for (file, format) in reports {
        let Some(file) = file else { continue };
        let text = runner::write_report(&report, format);

        if file == "-" {
            println!("{text}");
        } else {
            std::fs::write(file, text)
                .map_err(|error| format!("could not write {file}: {error}"))?;
        }
    }

    Ok(report.failed == 0)
}

/// Runs the requests of a file the words ask for. Gives whether all went well.
fn http_file(args: &[String]) -> Result<bool, String> {
    let asked = parse_file_call(args)?;

    if let Some(collection) = &asked.collection {
        return http_collection(&asked, collection);
    }
    if std::path::Path::new(&asked.file).is_dir() {
        return http_collection(&asked, &CollectionCall::default());
    }

    let file = crate::http_file::parse(&read_text(&asked.file)?);
    let http = settings()?.http;
    let vault = std::sync::Arc::new(Vault::new(
        &crate::config::config_dir(),
        Box::new(KeyringStore),
    ));
    let session = parking_lot::Mutex::default();
    let indexes = match &asked.name {
        Some(name) => vec![crate::http_run::find_request(&file, name)?],
        None => (0..file.requests.len()).collect(),
    };
    let mut is_good = true;

    if indexes.is_empty() {
        return Err(format!("{} has no requests", asked.file));
    }

    for index in indexes {
        let steps = crate::http_run::run(
            &file,
            &crate::http_run::Call {
                folder: std::path::Path::new(&asked.file)
                    .parent()
                    .map(std::path::Path::to_path_buf),
                file: asked.file.clone(),
                index,
                environment: asked.environment.clone().or_else(task_environment),
                variables: asked.variables.clone(),
                fresh: false,
            },
            &http,
            &vault,
            &session,
            &std::sync::atomic::AtomicBool::new(false),
        )?;

        println!("{}", render_steps(&steps));
        is_good &= steps.iter().all(|step| {
            step.error.is_none()
                && step.tests.iter().all(|test| test.passed)
                && step
                    .response
                    .as_ref()
                    .is_some_and(|response| response.status < 400)
        });
    }

    Ok(is_good)
}

/// The requests of a file, one to a line.
fn list_file(args: &[String]) -> Result<bool, String> {
    let [file] = args else {
        return Err("name the .http file".into());
    };

    for request in crate::http_file::parse(&read_text(file)?).requests {
        let needs = if request.depends.is_empty() {
            String::new()
        } else {
            format!("  (after {})", request.depends.join(", "))
        };

        println!(
            "{}\t{} {}{needs}",
            if request.id.is_empty() {
                &request.name
            } else {
                &request.id
            },
            request.method,
            request.url
        );
    }

    Ok(true)
}

/// What is told of the environments and the secrets: never a value of these.
pub fn render_env(
    http: &crate::config::HttpConfig,
    secrets: &[crate::vault::SecretInfo],
    named: Option<&str>,
) -> Result<String, String> {
    let mut out = String::new();
    let mut tell = |title: &str, variables: &BTreeMap<String, String>| {
        out.push_str(&format!("[{title}]\n"));
        for (name, value) in variables {
            out.push_str(&format!("{name} = {value}\n"));
        }
        out.push('\n');
    };

    if let Some(name) = named {
        tell(name, &http.variables(Some(name))?);
    } else {
        if !http.variables.is_empty() {
            tell("every environment", &http.variables);
        }
        for environment in &http.environments {
            let is_active = environment.name == http.active_environment;

            tell(
                &format!(
                    "{}{}",
                    environment.name,
                    if is_active { ", active" } else { "" }
                ),
                &environment.variables,
            );
        }
    }

    out.push_str("[secrets]\n");
    for one in secrets {
        out.push_str(&format!(
            "{{{{secret:{}}}}} for {}\n",
            one.secret.name,
            one.secret.allowed_hosts.join(", ")
        ));
    }

    Ok(out)
}

/// Tells the environments, for an agent to know what it may name.
pub fn env(args: &[String]) -> i32 {
    attach_console();

    if args.iter().any(|word| word == "--help" || word == "-h") {
        println!("{ENV_USAGE}");

        return 0;
    }

    let told = settings().and_then(|config| {
        let secrets = Vault::new(&crate::config::config_dir(), Box::new(KeyringStore)).list()?;

        render_env(&config.http, &secrets, args.first().map(String::as_str))
    });

    match told {
        Ok(text) => {
            print!("{text}");

            0
        }
        Err(reason) => {
            eprintln!("vektora env: {reason}");

            2
        }
    }
}

/// What is printed for an answer: its status, its headers, a line, its body.
pub fn render(response: &broker::Response) -> String {
    let mut out = format!("HTTP {}\n", response.status);

    for (name, value) in &response.headers {
        // who reads this may keep it: the value of a cookie opens what a password does
        if name.eq_ignore_ascii_case("set-cookie") {
            out.push_str(&format!("{name}: {}\n", without_value(value)));
        } else {
            out.push_str(&format!("{name}: {value}\n"));
        }
    }

    out.push('\n');
    out.push_str(&response.body);

    if response.truncated {
        out.push_str("\n[the answer is longer: only its start is given]");
    }
    if response.is_insecure {
        out.push_str("\n[the certificate of the site was not checked: the settings say so]");
    }

    out
}

/// A program with a window has no console of its own: it writes in the one it was
/// run from, when there is one.
#[cfg(windows)]
fn attach_console() {
    #[link(name = "kernel32")]
    extern "system" {
        fn AttachConsole(process: u32) -> i32;
    }

    const PARENT: u32 = u32::MAX;

    // SAFETY: the call takes no pointer and may fail freely: with what it writes
    // already sent elsewhere (a pipe, a file) there is nothing to attach
    unsafe {
        AttachConsole(PARENT);
    }
}

#[cfg(not(windows))]
fn attach_console() {}

/// Serves the tools of the person until the agent goes away. Gives the code the program
/// ends with.
fn mcp(args: &[String]) -> i32 {
    use std::io::{BufRead, Write};

    if args == ["--app"] {
        return mcp_app();
    }

    let [flag, root] = args else {
        println!("{MCP_USAGE}");

        return 2;
    };

    if flag != "--root" {
        println!("{MCP_USAGE}");

        return 2;
    }

    let dir = crate::config::config_dir();
    let vault = std::sync::Arc::new(Vault::new(&dir, Box::new(KeyringStore)));
    // read each time: what the person takes back is taken back at once
    let tools = || {
        settings()
            .map(|config| crate::tools::given(&crate::tools::folder(), &config.agents, root))
            .unwrap_or_default()
    };
    let around = || {
        let http = settings().map(|config| config.http).unwrap_or_default();

        crate::tools::Around {
            root: std::path::PathBuf::from(root),
            secrets: vault.clone(),
            variables: http
                .variables(task_environment().as_deref())
                .unwrap_or_default(),
            network: std::sync::Arc::new(Network::with_no_identity(&http.network, &vault)),
        }
    };
    let mut out = std::io::stdout().lock();

    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };

        if line.trim().is_empty() {
            continue;
        }

        let answer = match serde_json::from_str(&line) {
            Ok(message) => crate::tools::answer(&message, tools, around),
            Err(_) => Some(serde_json::json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32700, "message": "it is not JSON" },
            })),
        };

        if let Some(answer) = answer {
            if writeln!(out, "{answer}").and_then(|()| out.flush()).is_err() {
                break;
            }
        }
    }

    0
}

/// The tools of the app, for the Claude of one of its terminals. The app has them and
/// asks the person; this only carries the words.
struct Apps {
    /// What breaks the wait of the call it is for.
    line: std::sync::Arc<parking_lot::Mutex<Option<std::net::TcpStream>>>,
}

impl crate::tools::Served for Apps {
    fn told(&self) -> serde_json::Value {
        crate::link::say(serde_json::json!({ "kind": "tools" }))
            .filter(serde_json::Value::is_array)
            .unwrap_or_else(|| serde_json::json!([]))
    }

    fn used(&self, name: &str, input: serde_json::Value) -> Option<(String, bool)> {
        let said = serde_json::json!({ "kind": "use", "name": name, "input": input });
        let answer = crate::link::say_until(said, |line| *self.line.lock() = Some(line));
        let text = |field: &str| {
            answer
                .as_ref()?
                .get(field)?
                .as_str()
                .map(ToString::to_string)
        };

        Some(match (text("text"), text("error")) {
            (Some(text), _) => (text, false),
            (_, Some(error)) => (error, true),
            _ => ("Vektora did not answer".into(), true),
        })
    }
}

/// Serves the tools of the app. A call may wait for the person: each has its own thread,
/// and one Claude gives up on stops waiting there too.
fn mcp_app() -> i32 {
    use std::io::{BufRead, Write};

    type Line = std::sync::Arc<parking_lot::Mutex<Option<std::net::TcpStream>>>;

    let calls: std::sync::Arc<parking_lot::Mutex<HashMap<String, Line>>> =
        std::sync::Arc::default();
    let write = |answer: &serde_json::Value| {
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{answer}").and_then(|()| out.flush());
    };

    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let Ok(message) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };

        if message["method"] == "notifications/cancelled" {
            let call = calls
                .lock()
                .remove(&message["params"]["requestId"].to_string());

            if let Some(line) = call.and_then(|line| line.lock().take()) {
                let _ = line.shutdown(std::net::Shutdown::Both);
            }

            continue;
        }

        let id = message["id"].to_string();
        let served = Apps {
            line: Line::default(),
        };
        let calls = calls.clone();

        calls.lock().insert(id.clone(), served.line.clone());
        std::thread::spawn(move || {
            let answer = crate::tools::serve(&message, &served);

            // one that was given up on has nobody to answer
            if calls.lock().remove(&id).is_some() {
                if let Some(answer) = answer {
                    write(&answer);
                }
            }
        });
    }

    0
}

/// Makes the request the words ask for and prints its answer. Gives the code the
/// program ends with: 0 with an answer, 2 when the request was not made.
pub fn http(args: &[String]) -> i32 {
    use std::io::Write;

    attach_console();

    let wants_help = args.is_empty() || args.iter().any(|word| word == "--help" || word == "-h");

    if wants_help {
        println!("{USAGE}");

        return 0;
    }

    // a file is asked for by a word that is no method
    let of_file = match args[0].as_str() {
        "run" => Some(http_file(&args[1..])),
        "list" => Some(list_file(&args[1..])),
        _ => None,
    };

    if let Some(done) = of_file {
        return match done {
            Ok(true) => 0,
            Ok(false) => 1,
            Err(reason) => {
                eprintln!("vektora http: {reason}");

                2
            }
        };
    }

    let dir = crate::config::config_dir();
    let vault = std::sync::Arc::new(Vault::new(&dir, Box::new(KeyringStore)));
    let answer = parse_http(args, read_text)
    .and_then(|mut call| {
        // a task that runs with no terminal says which environment is its own
        call.environment = call.environment.or_else(task_environment);

        // settings that cannot be read are told: a request is not made against
        // somewhere the person did not choose
        let http = settings()?.http;
        let mut request = call.resolved(&http)?;

        request.way.network = std::sync::Arc::new(Network::new(&http.network, &vault));

        Ok(request)
    })
    .and_then(|request| broker::send(&request, &*vault).map_err(String::from));

    match answer {
        Ok(response) => {
            let mut out = std::io::stdout().lock();

            writeln!(out, "{}", render(&response)).ok();
            out.flush().ok();

            0
        }
        Err(reason) => {
            eprintln!("vektora http: {reason}");

            2
        }
    }
}

/// Tells the app how the step of a flow went, for the agent that ran it. Gives the
/// code the program ends with: 0 when it was told, 2 when it was not.
pub fn flow(args: &[String]) -> i32 {
    attach_console();

    if args.iter().any(|word| word == "--help" || word == "-h") {
        println!("{}", crate::flow::USAGE);

        return 0;
    }

    match crate::flow::command(args, std::env::var(crate::flow::FLOW_ENV).ok()) {
        Ok(()) => 0,
        Err(reason) => {
            eprintln!("{reason}");

            2
        }
    }
}

/// What the words of `vektora run` ask for.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct RunCall {
    /// The environment of the settings whose values the command gets.
    pub environment: Option<String>,
    /// Each secret and the variable it is put in.
    pub secrets: Vec<(String, String)>,
    /// The command and its arguments, as they were written.
    pub command: Vec<String>,
}

/// Whether a name can be the name of a variable of the environment of a process.
fn is_variable(name: &str) -> bool {
    name.starts_with(|first: char| first.is_ascii_alphabetic() || first == '_')
        && name
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || letter == '_')
}

/// Reads the words of `vektora run`: what comes before `--` says what the command gets,
/// what comes after is the command, untouched.
pub fn parse_run(args: &[String]) -> Result<RunCall, String> {
    let split = args
        .iter()
        .position(|word| word == "--")
        .ok_or("write -- before the command to run")?;
    let mut call = RunCall {
        command: args[split + 1..].to_vec(),
        ..RunCall::default()
    };
    let mut words = args[..split].iter();

    if call.command.is_empty() {
        return Err("there is no command after --".into());
    }

    while let Some(word) = words.next() {
        let mut value = |what: &str| {
            words
                .next()
                .cloned()
                .ok_or_else(|| format!("{word} needs {what}"))
        };

        match word.as_str() {
            "--secret" => {
                let named = value("the name of a secret")?;
                let (secret, variable) = named.split_once('=').unwrap_or((&named, &named));

                if !crate::vault::is_name(secret) {
                    return Err(format!("`{secret}` is not the name of a secret"));
                }
                if !is_variable(variable) {
                    return Err(format!("`{variable}` is not a name for a variable"));
                }

                call.secrets
                    .push((secret.to_string(), variable.to_string()));
            }
            "--env" => call.environment = Some(value("the name of an environment")?),
            other => return Err(format!("{other} is not understood before --")),
        }
    }

    Ok(call)
}

/// The secret a value stands for, when it is `{{secret:NAME}}` and nothing else: how
/// a value of an environment is kept in the store of the system.
fn secret_reference(value: &str) -> Option<&str> {
    let name = value
        .trim()
        .strip_prefix("{{")?
        .strip_suffix("}}")?
        .trim()
        .strip_prefix("secret:")?
        .trim();

    crate::vault::is_name(name).then_some(name)
}

/// The value of a secret, for a command: only of one the person said a command may
/// have. What says so is kept with the value, in the store of the system.
fn released(vault: &Vault, name: &str) -> Result<String, String> {
    let (secret, value) = vault.value(name)?;

    if !secret.allow_run {
        return Err(format!(
            "the secret {name} is not given to commands: allow it in the settings of Vektora"
        ));
    }

    Ok(value)
}

/// What the command gets in its environment: the values of the environment it named,
/// the ones whose names can be variables, and over them the secrets it asked for.
pub fn run_variables(
    call: &RunCall,
    http: &crate::config::HttpConfig,
    vault: &Vault,
) -> Result<BTreeMap<String, String>, String> {
    let mut given = BTreeMap::new();

    if let Some(environment) = &call.environment {
        given.extend(
            http.variables(Some(environment))?
                .into_iter()
                .filter(|(name, _)| is_variable(name)),
        );
    }

    // a value of the environment that names a secret is that secret
    for value in given.values_mut() {
        if let Some(secret) = secret_reference(value) {
            *value = released(vault, secret)?;
        }
    }

    for (secret, variable) in &call.secrets {
        given.insert(variable.clone(), released(vault, secret)?);
    }

    Ok(given)
}

/// What the command reads and writes: what this program does, or the console it was
/// run from when this program, having a window, was given none of its own.
#[cfg(windows)]
fn stream(which: u32, console: &str, writes: bool) -> std::process::Stdio {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(which: u32) -> isize;
    }

    // SAFETY: the call takes no pointer; what it gives is only compared
    let held = unsafe { GetStdHandle(which) };

    if held != 0 && held != -1 {
        return std::process::Stdio::inherit();
    }

    std::fs::OpenOptions::new()
        .read(true)
        .write(writes)
        .open(console)
        .map_or_else(|_| std::process::Stdio::null(), std::process::Stdio::from)
}

/// Runs the command the words ask for, with what they give it in its environment,
/// and waits for it. Gives the code the program ends with: the one of the command,
/// or 2 when it was not run.
pub fn run(args: &[String]) -> i32 {
    attach_console();

    if args.is_empty() || matches!(args[0].as_str(), "--help" | "-h") {
        println!("{RUN_USAGE}");

        return 0;
    }

    let dir = crate::config::config_dir();
    let started = parse_run(args).and_then(|call| {
        let config = crate::config::load(&dir, &crate::config::Config::default())
            .map_err(|error| error.to_string())?;
        let vault = Vault::new(&dir, Box::new(KeyringStore));
        let given = run_variables(&call, &config.http, &vault)?;
        // found as a terminal finds it: a `.cmd` on the path is a command too
        let program = which::which(&call.command[0])
            .map_err(|_| format!("{} was not found", call.command[0]))?;
        let mut command = std::process::Command::new(program);

        command.args(&call.command[1..]).envs(given);

        #[cfg(windows)]
        command
            .stdin(stream(-10_i32 as u32, "CONIN$", false))
            .stdout(stream(-11_i32 as u32, "CONOUT$", true))
            .stderr(stream(-12_i32 as u32, "CONOUT$", true));

        command
            .status()
            .map_err(|error| format!("{} could not be run: {error}", call.command[0]))
    });

    match started {
        // a command ended by a signal gave no code of its own
        Ok(status) => status.code().unwrap_or(1),
        Err(reason) => {
            eprintln!("vektora run: {reason}");

            2
        }
    }
}

/// What a request named, for a variable map in a test or a caller.
pub fn variables(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs
        .iter()
        .map(|(name, value)| ((*name).to_string(), (*value).to_string()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &[&str]) -> Vec<String> {
        text.iter().map(ToString::to_string).collect()
    }

    fn no_file(file: &str) -> Result<String, String> {
        Err(format!("no file {file}"))
    }

    #[test]
    fn a_terminal_is_given_the_program_of_the_console_when_it_is_there() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir
            .path()
            .join(format!("vektora{}", std::env::consts::EXE_SUFFIX));
        let console = dir
            .path()
            .join(format!("{CLI_PROGRAM}{}", std::env::consts::EXE_SUFFIX));

        assert_eq!(program(&app), app);
        std::fs::write(&console, "").unwrap();
        assert_eq!(program(&app), console);

        // only the words of a command are one
        assert_eq!(command(&words(&["hook", "x"])), None);
        assert_eq!(command(&[]), None);
    }

    #[test]
    fn the_words_of_a_run_are_read_up_to_the_command() {
        let call = parse_run(&words(&[
            "--secret",
            "DB_PASSWORD=PGPASSWORD",
            "--secret",
            "API_TOKEN",
            "--env",
            "qa",
            "--",
            "psql",
            "--secret",
            "-h",
            "db",
        ]))
        .unwrap();

        assert_eq!(
            call,
            RunCall {
                environment: Some("qa".into()),
                secrets: vec![
                    ("DB_PASSWORD".into(), "PGPASSWORD".into()),
                    ("API_TOKEN".into(), "API_TOKEN".into()),
                ],
                // what follows -- is the command's own, whatever it looks like
                command: words(&["psql", "--secret", "-h", "db"]),
            }
        );

        for (wrong, why) in [
            (vec!["psql"], "write -- before"),
            (vec!["--secret", "API_TOKEN", "--"], "no command"),
            (
                vec!["--secret", "lower", "--", "x"],
                "not the name of a secret",
            ),
            (
                vec!["--secret", "A_B=1BAD", "--", "x"],
                "not a name for a variable",
            ),
            (
                vec!["--secret", "A_B=PATH=x", "--", "x"],
                "not a name for a variable",
            ),
            (vec!["--secret", "--", "x"], "needs the name of a secret"),
            (vec!["--all", "--", "x"], "not understood"),
        ] {
            let said = parse_run(&words(&wrong)).unwrap_err();

            assert!(said.contains(why), "{wrong:?} gave {said}");
        }
    }

    #[test]
    fn a_run_gets_its_secrets_and_the_values_of_the_environment_it_names() {
        use crate::config::{HttpConfig, HttpEnvironment};
        use crate::vault::{MemoryStore, Secret};

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());
        let http = HttpConfig {
            environments: vec![HttpEnvironment {
                name: "qa".into(),
                variables: [
                    ("host", "qa.example.com"),
                    ("API_TOKEN", "plain"),
                    ("DB_PASSWORD", "{{ secret:QA_DB_PASSWORD }}"),
                    ("not-a-variable", "left out"),
                ]
                .into_iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect(),
                ..Default::default()
            }],
            active_environment: "qa".into(),
            ..Default::default()
        };

        let keep = |name: &str, value: &str, allow_run: bool| {
            vault
                .save(
                    Secret {
                        name: name.into(),
                        allowed_hosts: vec!["api.example.com".into()],
                        note: String::new(),
                        allow_run,
                    },
                    Some(value),
                )
                .unwrap();
        };

        keep("API_TOKEN", "s3cret-value", true);
        keep("QA_DB_PASSWORD", "db-s3cret", true);
        keep("ONLY_HTTP", "http-only-value", false);

        let call = |text: &[&str]| parse_run(&words(text)).unwrap();
        let given = run_variables(
            &call(&["--env", "qa", "--secret", "API_TOKEN", "--", "x"]),
            &http,
            &vault,
        )
        .unwrap();

        // the secret wins over a value of the same name
        assert_eq!(
            given.into_iter().collect::<Vec<_>>(),
            [
                ("API_TOKEN".to_string(), "s3cret-value".to_string()),
                // a value of the environment that is kept as a secret
                ("DB_PASSWORD".to_string(), "db-s3cret".to_string()),
                ("host".to_string(), "qa.example.com".to_string()),
            ]
        );
        // a secret the person did not allow for commands stays with the broker
        assert!(
            run_variables(&call(&["--secret", "ONLY_HTTP", "--", "x"]), &http, &vault)
                .unwrap_err()
                .contains("not given to commands")
        );
        // and turning it on is done where the value is, not in the file
        keep("QA_DB_PASSWORD", "db-s3cret", false);
        assert!(
            run_variables(&call(&["--env", "qa", "--", "x"]), &http, &vault)
                .unwrap_err()
                .contains("QA_DB_PASSWORD is not given to commands")
        );
        // nothing is given that was not asked for: not even the active environment
        assert!(run_variables(&call(&["--", "x"]), &http, &vault)
            .unwrap()
            .is_empty());
        assert!(
            run_variables(&call(&["--secret", "OTHER", "--", "x"]), &http, &vault)
                .unwrap_err()
                .contains("no secret called OTHER")
        );
        assert!(
            run_variables(&call(&["--env", "prod", "--", "x"]), &http, &vault)
                .unwrap_err()
                .contains("no environment `prod`")
        );
    }

    #[test]
    fn the_words_of_a_request_are_read() {
        let request = parse_http(
            &words(&[
                "post",
                "https://api.example.com/users",
                "-H",
                "Authorization: Bearer {{secret:API_TOKEN}}",
                "--header",
                "Accept:application/json",
                "-d",
                "@body.json",
                "--var",
                "env=qa=1",
            ]),
            |file| Ok(format!("text of {file}")),
        )
        .unwrap()
        .request;

        assert_eq!(request.method, "post");
        assert_eq!(request.url, "https://api.example.com/users");
        assert_eq!(
            request.headers,
            [
                (
                    "Authorization".to_string(),
                    "Bearer {{secret:API_TOKEN}}".to_string()
                ),
                ("Accept".to_string(), "application/json".to_string()),
            ]
        );
        assert_eq!(request.body.as_deref(), Some("text of body.json"));
        assert_eq!(request.variables, variables(&[("env", "qa=1")]));
    }

    #[test]
    fn an_address_alone_is_read_and_what_is_not_a_request_is_said() {
        let request = parse_http(&words(&["https://example.com/"]), no_file)
            .unwrap()
            .request;

        assert_eq!(request.method, "GET");

        for bad in [
            vec![],
            vec!["GET", "a", "b"],
            vec!["GET", "https://x", "-H"],
            vec!["GET", "https://x", "-H", "no colon"],
            vec!["GET", "https://x", "--var", "novalue"],
            vec!["GET", "https://x", "--output", "file"],
            vec!["GET", "https://x", "-d", "@missing"],
            vec!["GET", "https://x", "--env"],
        ] {
            assert!(parse_http(&words(&bad), no_file).is_err(), "{bad:?}");
        }
    }

    fn environments() -> crate::config::HttpConfig {
        let environment = |name: &str, host: &str| crate::config::HttpEnvironment {
            name: name.into(),
            variables: [
                ("host".to_string(), host.to_string()),
                ("page".to_string(), "1".to_string()),
            ]
            .into(),
            ..Default::default()
        };

        crate::config::HttpConfig {
            environments: vec![
                environment("dev", "dev.example.com"),
                environment("qa", "qa.example.com"),
            ],
            active_environment: "dev".into(),
            ..Default::default()
        }
    }

    #[test]
    fn a_request_takes_the_values_of_its_environment_under_its_own() {
        let call = |extra: &[&str]| {
            let mut all = vec!["GET", "https://{{host}}/users?page={{page}}"];

            all.extend_from_slice(extra);
            parse_http(&words(&all), no_file).unwrap()
        };

        // the active one, when none is named
        let request = call(&[]).resolved(&environments()).unwrap();
        assert_eq!(request.variables["host"], "dev.example.com");

        // the one named, with what the request says itself over it
        let request = call(&["--env", "qa", "--var", "page=7"])
            .resolved(&environments())
            .unwrap();
        assert_eq!(request.variables["host"], "qa.example.com");
        assert_eq!(request.variables["page"], "7");

        // one that does not exist is said, with the ones there are
        let error = call(&["--env", "prod"])
            .resolved(&environments())
            .unwrap_err();
        assert!(
            error.contains("prod") && error.contains("dev, qa"),
            "{error}"
        );

        // none active, none named: only what the request says
        let none = crate::config::HttpConfig::default();
        assert!(call(&[]).resolved(&none).unwrap().variables.is_empty());
    }

    #[test]
    fn an_answer_is_printed_as_a_person_reads_it() {
        let text = render(&broker::Response {
            status: 201,
            headers: vec![("content-type".into(), "application/json".into())],
            body: "{\"ok\":true}".into(),
            truncated: true,
            ..broker::Response::default()
        });

        assert!(text.starts_with("HTTP 201\ncontent-type: application/json\n\n{\"ok\":true}"));
        assert!(text.ends_with("only its start is given]"));
    }

    #[test]
    fn the_words_of_a_file_say_which_request() {
        let words = |text: &str| -> Vec<String> { text.split(' ').map(String::from).collect() };
        let call = parse_file_call(&words("a.http users --env qa --var id=7")).unwrap();

        assert_eq!(call.file, "a.http");
        assert_eq!(call.name.as_deref(), Some("users"));
        assert_eq!(call.environment.as_deref(), Some("qa"));
        assert_eq!(call.variables["id"], "7");
        assert!(parse_file_call(&[]).is_err());
        assert!(parse_file_call(&words("a.http --nope")).is_err());
        assert!(parse_file_call(&words("a.http two words")).is_err());
        // with none of the words of a collection it goes as it always did
        assert_eq!(call.collection, None);
    }

    #[test]
    fn the_words_of_a_collection_are_read() {
        let words = |text: &str| -> Vec<String> { text.split(' ').map(String::from).collect() };
        let call = parse_file_call(&words(
            "api --repeat 3 --pause 250 --data rows.csv --bail --request b --request a --failed old.json --json - --junit out.xml --trust --env qa",
        ))
        .unwrap();

        assert_eq!(call.file, "api");
        assert_eq!(call.environment.as_deref(), Some("qa"));
        assert_eq!(
            call.collection,
            Some(CollectionCall {
                requests: words("b a"),
                repeat: 3,
                pause_ms: 250,
                data: Some("rows.csv".into()),
                stop_on_failure: true,
                failed: Some("old.json".into()),
                json: Some("-".into()),
                junit: Some("out.xml".into()),
                trusted: true,
            })
        );

        for wrong in [
            "api --repeat",
            "api --repeat 0",
            "api --repeat x",
            "api --pause -1",
            "api --json - --junit -",
        ] {
            assert!(parse_file_call(&words(wrong)).is_err(), "{wrong}");
        }
    }

    #[test]
    fn the_environments_are_told_with_no_value_of_a_secret() {
        let http = crate::config::HttpConfig {
            environments: vec![crate::config::HttpEnvironment {
                name: "qa".into(),
                variables: BTreeMap::from([("host".into(), "qa.example.com".into())]),
                ..Default::default()
            }],
            active_environment: "qa".into(),
            variables: BTreeMap::from([("version".into(), "v1".into())]),
            ..Default::default()
        };
        let secrets = [crate::vault::SecretInfo {
            secret: crate::vault::Secret {
                name: "TOKEN".into(),
                allowed_hosts: vec!["qa.example.com".into()],
                ..Default::default()
            },
            has_value: true,
        }];
        let all = render_env(&http, &secrets, None).unwrap();

        assert!(all.contains("[qa, active]\nhost = qa.example.com"), "{all}");
        assert!(all.contains("version = v1"), "{all}");
        assert!(all.contains("{{secret:TOKEN}} for qa.example.com"), "{all}");
        // one alone has the values of every environment too
        assert!(render_env(&http, &[], Some("qa")).unwrap().contains("version = v1"));
        assert!(render_env(&http, &[], Some("nope")).is_err());
    }
}
