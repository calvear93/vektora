//! What the files of a project say of it: its scripts, its packages, its tasks. They are
//! read as text, a part of each at most, and nothing of them is run.

use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

use super::{Offer, Place};

/// The most of a file that is read, in bytes.
const FILE: u64 = 1024 * 1024;
/// How far down projects of a folder are looked for, and through how many folders.
const DEPTH: usize = 3;
const FOLDERS: usize = 400;

/// The folders nothing of the person is in.
const LEFT_OUT: [&str; 8] = [
    "node_modules", "target", "bin", "obj", "dist", "build", "__pycache__", "venv",
];

/// What Python brings that is run with `-m`, with what each one is for.
const MODULES: [&str; 12] = [
    "venv", "pip", "http.server", "json.tool", "pytest", "unittest", "pdb", "timeit", "cProfile",
    "zipfile", "ensurepip", "compileall",
];

/// What the files of a project offer. The names of its scripts and tasks are of whoever
/// wrote it: one with what a shell of Windows, or the `.cmd` that runs it, acts on inside of
/// quotes is left out.
pub fn of(module: &str, what: &str, place: &Place) -> Vec<Offer> {
    let mut found = looked(module, what, place);

    if matches!(module, "packages" | "runtimes" | "tasks") {
        found.retain(|one| !one.value.contains(['"', '&', '|', '<', '>', '^', '%', '`', '$']));
    }

    found
}

fn looked(module: &str, what: &str, place: &Place) -> Vec<Offer> {
    match (module, what) {
        ("packages", _) => packages(what, place.folder),
        ("runtimes", "deno") => deno(place.folder),
        ("python", "modules") => python_modules(place.folder),
        ("python", "installed") => python_installed(place.folder),
        ("python", "requirements") => requirements(place.folder),
        ("native", "projects") => dotnet_projects(place.folder),
        ("native", "profiles") => dotnet_profiles(place.folder),
        ("native", _) => cargo(what, place.folder),
        ("tasks", "make") => read_up(place.folder, &["GNUmakefile", "makefile", "Makefile"])
            .map(|(_, text)| make_targets(&text))
            .unwrap_or_default(),
        ("tasks", "just") => read_up(place.folder, &["justfile", "Justfile", ".justfile"])
            .map(|(_, text)| just_recipes(&text))
            .unwrap_or_default(),
        ("tasks", "services") => read_up(
            place.folder,
            &["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"],
        )
        .map(|(_, text)| children_of(&text, "services"))
        .unwrap_or_default(),
        ("ssh", "hosts") => machines(),
        _ => Vec::new(),
    }
}

/// The machines the person has in the settings of `ssh`.
pub fn machines() -> Vec<Offer> {
    dirs::home_dir()
        .map(|home| ssh_hosts(&home.join(".ssh"), "config", 0))
        .unwrap_or_default()
}

/// The text of a file, when it is one and is not too big.
pub fn text(path: &Path) -> Option<String> {
    // before anything that follows a link: asking for what is there is already a visit
    if crate::git::leads_to_network(path) {
        return None;
    }

    let meta = path.metadata().ok()?;

    if !meta.is_file() || meta.len() > FILE {
        return None;
    }

    let mut bytes = Vec::new();

    std::fs::File::open(path)
        .ok()?
        .take(FILE)
        .read_to_end(&mut bytes)
        .ok()?;

    Some(
        String::from_utf8_lossy(&bytes)
            .trim_start_matches('\u{feff}')
            .to_string(),
    )
}

/// What a folder holds; nothing when it leads to another machine, which is known before it
/// is looked at.
fn held_in(dir: &Path) -> impl Iterator<Item = std::fs::DirEntry> {
    (!crate::git::leads_to_network(dir))
        .then(|| std::fs::read_dir(dir).ok())
        .flatten()
        .into_iter()
        .flatten()
        .flatten()
}

fn is_file(path: &Path) -> bool {
    !crate::git::leads_to_network(path) && path.is_file()
}

/// Whether a folder a project names is one of its own: not one from the root of a drive, of
/// another machine or over it.
fn is_inside(path: &str) -> bool {
    Path::new(path)
        .components()
        .all(|part| matches!(part, Component::Normal(_) | Component::CurDir))
}

/// The nearest of some files, from a folder up.
fn read_up(folder: &Path, names: &[&str]) -> Option<(PathBuf, String)> {
    folder.ancestors().find_map(|place| {
        names
            .iter()
            .find_map(|name| Some((place.to_path_buf(), text(&place.join(name))?)))
    })
}

fn json_up(folder: &Path, name: &str) -> Option<(PathBuf, Value)> {
    let (place, text) = read_up(folder, &[name])?;

    Some((place, serde_json::from_str(&text).ok()?))
}

/// The entries of an object whose values are texts.
fn entries(value: &Value) -> Vec<Offer> {
    value
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, held)| Offer::new(name, held.as_str().unwrap_or_default()))
        .collect()
}

/// The names of the folders in one.
fn folders_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = held_in(dir)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();

    names.sort();
    names
}

fn packages(what: &str, folder: &Path) -> Vec<Offer> {
    let Some((place, package)) = json_up(folder, "package.json") else {
        return Vec::new();
    };

    match what {
        "scripts" => entries(&package["scripts"]),
        "dependencies" => ["dependencies", "devDependencies", "optionalDependencies"]
            .iter()
            .flat_map(|kind| entries(&package[*kind]))
            .collect(),
        "bins" => {
            let names: BTreeSet<String> = folder
                .ancestors()
                .map(|place| place.join("node_modules/.bin"))
                .flat_map(|bin| held_in(&bin))
                .map(|file| file.path())
                .filter_map(|path| Some(path.file_stem()?.to_string_lossy().into_owned()))
                .collect();

            names.into_iter().map(|name| Offer::new(name, "")).collect()
        }
        "workspaces" => workspaces(&place, &package),
        _ => Vec::new(),
    }
}

/// The packages of the workspace a folder is in.
fn workspaces(folder: &Path, package: &Value) -> Vec<Offer> {
    let of_package = |package: &Value| -> Vec<String> {
        let held = &package["workspaces"];
        let list = if held.is_object() { &held["packages"] } else { held };

        list.as_array()
            .into_iter()
            .flatten()
            .filter_map(|one| one.as_str().map(String::from))
            .collect()
    };
    let found = folder.ancestors().find_map(|place| {
        let globs = text(&place.join("pnpm-workspace.yaml"))
            .map(|text| items_of(&text, "packages"))
            .unwrap_or_else(|| {
                text(&place.join("package.json"))
                    .and_then(|text| serde_json::from_str(&text).ok())
                    .map(|held: Value| of_package(&held))
                    .unwrap_or_else(|| of_package(package))
            });

        (!globs.is_empty()).then_some((place, globs))
    });
    let Some((root, globs)) = found else {
        return Vec::new();
    };

    globs
        .iter()
        .filter(|glob| !glob.starts_with('!') && is_inside(glob))
        .flat_map(|glob| {
            let base = glob.trim_end_matches(['*', '/']);

            if base.contains('*') {
                Vec::new()
            } else if base.len() == glob.len() {
                vec![root.join(base)]
            } else {
                folders_in(&root.join(base))
                    .into_iter()
                    .map(|name| root.join(base).join(name))
                    .collect()
            }
        })
        .take(FOLDERS)
        .filter_map(|dir| {
            let held: Value = serde_json::from_str(&text(&dir.join("package.json"))?).ok()?;
            let at = dir.strip_prefix(root).ok()?.to_string_lossy().replace('\\', "/");

            Some(Offer::new(held["name"].as_str()?, at))
        })
        .collect()
}

fn deno(folder: &Path) -> Vec<Offer> {
    read_up(folder, &["deno.json", "deno.jsonc"])
        .and_then(|(_, text)| serde_json::from_str::<Value>(&text).ok())
        .map(|held| {
            held["tasks"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(name, task)| {
                    let line = task.as_str().or_else(|| task["command"].as_str());

                    Offer::new(name, line.unwrap_or_default())
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The folder of a virtual environment, where it usually is.
fn environment(folder: &Path) -> Option<PathBuf> {
    folder.ancestors().take(4).find_map(|place| {
        [".venv", "venv", "env"]
            .iter()
            .map(|name| place.join(name))
            .find(|dir| is_file(&dir.join("pyvenv.cfg")))
    })
}

fn python_installed(folder: &Path) -> Vec<Offer> {
    let Some(environment) = environment(folder) else {
        return Vec::new();
    };
    let mut places = vec![environment.join("Lib/site-packages")];

    places.extend(
        folders_in(&environment.join("lib"))
            .into_iter()
            .map(|name| environment.join("lib").join(name).join("site-packages")),
    );

    let packages: BTreeSet<(String, String)> = places
        .iter()
        .flat_map(|place| folders_in(place))
        .filter_map(|name| {
            let (name, version) = name.strip_suffix(".dist-info")?.rsplit_once('-')?;

            Some((name.replace('_', "-").to_lowercase(), version.to_string()))
        })
        .collect();

    packages
        .into_iter()
        .map(|(name, version)| Offer::new(name, version))
        .collect()
}

fn python_modules(folder: &Path) -> Vec<Offer> {
    let own = folders_in(folder)
        .into_iter()
        .filter(|name| is_file(&folder.join(name).join("__main__.py")));

    own.map(|name| Offer::new(name, "").of("own"))
        .chain(MODULES.iter().map(|name| Offer::new(*name, "")))
        .collect()
}

fn requirements(folder: &Path) -> Vec<Offer> {
    let mut found: Vec<Offer> = held_in(folder)
        .map(|file| file.path())
        .filter_map(|path| {
            let name = path.file_name()?.to_string_lossy().into_owned();

            if !name.starts_with("requirements") || !name.ends_with(".txt") {
                return None;
            }

            let count = text(&path)?
                .lines()
                .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with(['#', '-']))
                .count();

            Some(Offer::new(name, count.to_string()).of("requirements"))
        })
        .collect();

    found.sort_by_key(|one| one.value.len());
    found
}

/// The sections of a file of Cargo, with their keys and what each one is given.
fn toml_sections(text: &str) -> Vec<(String, Vec<(String, String)>)> {
    let mut sections = vec![(String::new(), Vec::new())];

    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            let name = line.split(']').next().unwrap_or_default();

            sections.push((name.trim_matches(['[', ' ']).to_string(), Vec::new()));
        } else if let Some((key, value)) = line.split_once('=') {
            if !key.starts_with('#') {
                let value = value.split(" #").next().unwrap_or_default();

                if let Some((_, held)) = sections.last_mut() {
                    held.push((
                        key.trim().trim_matches('"').to_string(),
                        value.trim().trim_matches('"').to_string(),
                    ));
                }
            }
        }
    }

    sections
}

fn cargo(what: &str, folder: &Path) -> Vec<Offer> {
    let Some((place, text_of)) = read_up(folder, &["Cargo.toml"]) else {
        return Vec::new();
    };
    let sections = toml_sections(&text_of);
    let name_in = |sections: &[(String, Vec<(String, String)>)], section: &str| -> Vec<String> {
        sections
            .iter()
            .filter(|(name, _)| name == section)
            .flat_map(|(_, held)| held)
            .filter(|(key, _)| key == "name")
            .map(|(_, value)| value.clone())
            .collect()
    };
    let files_of = |dir: &str| -> Vec<String> {
        let mut names: Vec<String> = held_in(&place.join(dir))
            .filter(|file| {
                file.file_type().is_ok_and(|kind| kind.is_dir())
                    || file.path().extension().is_some_and(|one| one == "rs")
            })
            .filter_map(|file| Some(file.path().file_stem()?.to_string_lossy().into_owned()))
            .collect();

        names.sort();
        names
    };
    let names: Vec<String> = match what {
        "crates" => {
            let mut all = name_in(&sections, "package");

            for (dir, _) in below(&place, &|name| name == "Cargo.toml") {
                if let Some(text) = text(&dir.join("Cargo.toml")) {
                    all.extend(name_in(&toml_sections(&text), "package"));
                }
            }
            all
        }
        "features" => sections
            .iter()
            .filter(|(name, _)| name == "features")
            .flat_map(|(_, held)| held)
            .map(|(key, _)| key.clone())
            .collect(),
        "dependencies" => sections
            .iter()
            .filter(|(name, _)| name.ends_with("dependencies"))
            .flat_map(|(_, held)| held)
            .map(|(key, _)| key.split('.').next().unwrap_or_default().to_string())
            .collect(),
        "bins" => {
            let mut all = name_in(&sections, "bin");

            if is_file(&place.join("src/main.rs")) {
                all.extend(name_in(&sections, "package"));
            }
            all.extend(files_of("src/bin"));
            all
        }
        "examples" => files_of("examples"),
        "tests" => files_of("tests"),
        "benches" => files_of("benches"),
        _ => Vec::new(),
    };
    let mut told = BTreeSet::new();

    names
        .into_iter()
        .filter(|name| told.insert(name.clone()))
        .map(|name| Offer::new(name, ""))
        .collect()
}

/// The files of a folder and of the ones in it that are looked for, some levels down: the
/// folder each one is in, and its name.
fn below(folder: &Path, is_one: &dyn Fn(&str) -> bool) -> Vec<(PathBuf, String)> {
    let mut found = Vec::new();
    let mut waiting = vec![(folder.to_path_buf(), 0)];
    let mut seen = 0;

    while let Some((dir, depth)) = waiting.pop() {
        seen += 1;
        if seen > FOLDERS {
            break;
        }
        for entry in held_in(&dir) {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };

            if kind.is_dir() {
                if depth < DEPTH && !name.starts_with('.') && !LEFT_OUT.contains(&name.as_str()) {
                    waiting.push((entry.path(), depth + 1));
                }
            } else if kind.is_file() && is_one(&name) {
                found.push((dir.clone(), name));
            }
        }
    }

    found.sort();
    found
}

fn dotnet_projects(folder: &Path) -> Vec<Offer> {
    let mut found: Vec<Offer> = below(folder, &|name| {
        [".sln", ".slnx", ".csproj", ".fsproj", ".vbproj"]
            .iter()
            .any(|ending| name.ends_with(ending))
    })
    .into_iter()
    .filter_map(|(dir, name)| {
        let value = super::places::from(folder, &dir.join(&name))?;

        Some(Offer::new(value, "").of("project"))
    })
    .collect();

    found.sort_by_key(|one| one.value.matches('/').count());
    found
}

fn dotnet_profiles(folder: &Path) -> Vec<Offer> {
    text(&folder.join("Properties/launchSettings.json"))
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .map(|held| {
            held["profiles"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(name, profile)| {
                    let url = profile["applicationUrl"].as_str().unwrap_or_default();

                    Offer::new(name, url)
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The targets of a makefile a person asks for: not its patterns nor what is its own.
fn make_targets(text: &str) -> Vec<Offer> {
    let mut told = BTreeSet::new();

    text.lines()
        .filter(|line| !line.starts_with(['\t', ' ', '#', '.']))
        .filter_map(|line| {
            let (names, rest) = line.split_once(':')?;

            // `NAME := value` is a variable
            if rest.starts_with('=') || names.contains(['=', '%', '$', '(']) {
                return None;
            }

            let note = rest.split_once("##").map_or("", |(_, note)| note.trim());

            Some((names, note))
        })
        .flat_map(|(names, note)| names.split_whitespace().map(move |name| (name, note)))
        .filter(|(name, _)| told.insert(name.to_string()))
        .map(|(name, note)| Offer::new(name, note))
        .collect()
}

/// The recipes of a justfile, with what is said over each one.
fn just_recipes(text: &str) -> Vec<Offer> {
    let mut said = "";
    let mut found = Vec::new();

    for line in text.lines() {
        if let Some(note) = line.strip_prefix('#') {
            said = note.trim();
            continue;
        }
        // an attribute goes between what is said and its recipe
        if line.starts_with('[') {
            continue;
        }

        let is_recipe = !line.starts_with(char::is_whitespace) && !line.contains(":=");

        if let Some((names, _)) = line.split_once(':').filter(|_| is_recipe) {
            let name = names.split_whitespace().next().unwrap_or_default();
            let name = name.trim_start_matches('@');

            if !name.is_empty() && !name.starts_with('_') {
                found.push(Offer::new(name, said));
            }
        }
        said = "";
    }

    found
}

fn indent(line: &str) -> usize {
    line.len() - line.trim_start().len()
}

/// The lines under a key of the first level of a YAML, with no comments nor empty ones.
fn under<'a>(text: &'a str, key: &str) -> Vec<&'a str> {
    text.lines()
        .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'))
        .skip_while(|line| line.trim_end() != format!("{key}:"))
        .skip(1)
        .take_while(|line| indent(line) > 0 || line.starts_with('-'))
        .collect()
}

fn unquoted(text: &str) -> &str {
    text.trim().trim_matches(['"', '\''])
}

/// The names right under a key: the services of a compose file.
fn children_of(text: &str, key: &str) -> Vec<Offer> {
    let lines = under(text, key);
    let Some(first) = lines.first().map(|line| indent(line)) else {
        return Vec::new();
    };
    let mut found: Vec<Offer> = Vec::new();

    for line in lines {
        let said = line.trim();

        if indent(line) == first {
            if let Some((name, _)) = said.split_once(':') {
                found.push(Offer::new(unquoted(name), ""));
            }
        } else if let Some(image) = said.strip_prefix("image:") {
            if let Some(last) = found.last_mut().filter(|one| one.note.is_empty()) {
                last.note = unquoted(image).into();
            }
        }
    }

    found
}

/// The items of a list right under a key.
fn items_of(text: &str, key: &str) -> Vec<String> {
    under(text, key)
        .into_iter()
        .filter_map(|line| line.trim().strip_prefix('-'))
        .map(|item| unquoted(item.split(" #").next().unwrap_or_default()).to_string())
        .collect()
}

/// The machines the settings of SSH name, and where each one is. No key is ever read.
fn ssh_hosts(folder: &Path, file: &str, depth: usize) -> Vec<Offer> {
    let Some(text) = text(&folder.join(file)) else {
        return Vec::new();
    };
    let mut found: Vec<Offer> = Vec::new();
    let mut now = 0;

    for line in text.lines().map(str::trim) {
        let Some((key, value)) = line.split_once([' ', '\t', '=']) else {
            continue;
        };
        let value = value.trim().trim_start_matches('=').trim();

        match key.to_ascii_lowercase().as_str() {
            "host" => {
                now = found.len();
                found.extend(
                    value
                        .split_whitespace()
                        .filter(|name| !name.contains(['*', '?', '!']))
                        .map(|name| Offer::new(unquoted(name), "")),
                );
            }
            "hostname" => {
                for one in &mut found[now..] {
                    one.note = unquoted(value).into();
                }
            }
            // of its own folder, as it is usually written; a pattern is not followed
            "include" if depth < 3 && !value.contains(['*', '?', '~']) => {
                let inner = Path::new(value);

                if !inner.is_absolute() && !value.contains("..") {
                    found.extend(ssh_hosts(folder, value, depth + 1));
                    now = found.len();
                }
            }
            _ => {}
        }
    }

    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, name: &str, text: &str) {
        let path = dir.join(name);

        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn told(module: &str, what: &str, folder: &Path) -> Vec<(String, String)> {
        let place = Place {
            folder,
            word: "",
            path: None,
            trusted: &[],
            data: folder,
        };

        of(module, what, &place)
            .into_iter()
            .map(|one| (one.value, one.note))
            .collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(name, note)| (name.to_string(), note.to_string()))
            .collect()
    }

    #[test]
    fn a_project_does_not_have_another_machine_or_folder_looked_at() {
        for own in ["packages/*", "./apps/*", "tools"] {
            assert!(is_inside(own), "{own}");
        }
        for other in ["../x/*", "/etc/*", "a/../../b"] {
            assert!(!is_inside(other), "{other}");
        }
        if cfg!(windows) {
            for other in [r"\\host\share\*", "//host/share/*", "C:/Users/*", "C:x"] {
                assert!(!is_inside(other), "{other}");
            }
            for other in [r"\\host\share", "//host/share"] {
                assert_eq!(held_in(Path::new(other)).count(), 0);
                assert!(text(&Path::new(other).join("package.json")).is_none());
                assert!(!is_file(&Path::new(other).join("x")));
            }
        }
    }

    #[test]
    fn a_name_that_would_run_something_else_is_left_out() {
        let dir = tempfile::tempdir().unwrap();

        write(
            dir.path(),
            "package.json",
            r#"{"scripts":{"dev:web":"vite","x\"&calc&\"":"a","a&calc":"b","%PATH%":"c","$(x)":"d"}}"#,
        );

        assert_eq!(told("packages", "scripts", dir.path()), pairs(&[("dev:web", "vite")]));
    }

    #[test]
    fn a_package_tells_its_scripts_from_any_of_its_folders() {
        let dir = tempfile::tempdir().unwrap();

        write(
            dir.path(),
            "package.json",
            r#"{"scripts":{"dev":"vite","test":"vitest run"},"dependencies":{"react":"19.0.0"},"devDependencies":{"vite":"8"}}"#,
        );
        write(dir.path(), "src/a.ts", "");
        write(dir.path(), "node_modules/.bin/vite.cmd", "");
        write(dir.path(), "node_modules/.bin/vite", "");

        let inside = dir.path().join("src");

        assert_eq!(
            told("packages", "scripts", &inside),
            pairs(&[("dev", "vite"), ("test", "vitest run")])
        );
        assert_eq!(
            told("packages", "dependencies", &inside),
            pairs(&[("react", "19.0.0"), ("vite", "8")])
        );
        assert_eq!(told("packages", "bins", &inside), pairs(&[("vite", "")]));
    }

    #[test]
    fn a_workspace_tells_its_packages() {
        let dir = tempfile::tempdir().unwrap();

        write(dir.path(), "package.json", "{}");
        write(
            dir.path(),
            "pnpm-workspace.yaml",
            "packages:\n  - 'apps/*'\n  - tools # mine\n  - '!x'\nother:\n  - no\n",
        );
        write(dir.path(), "apps/web/package.json", r#"{"name":"@a/web"}"#);
        write(dir.path(), "tools/package.json", r#"{"name":"tools"}"#);

        assert_eq!(
            told("packages", "workspaces", &dir.path().join("apps/web")),
            pairs(&[("@a/web", "apps/web"), ("tools", "tools")])
        );
    }

    #[test]
    fn python_tells_its_environment_and_its_requirements() {
        let dir = tempfile::tempdir().unwrap();

        write(dir.path(), ".venv/pyvenv.cfg", "");
        write(dir.path(), ".venv/Lib/site-packages/Flask_Cors-4.0.1.dist-info/METADATA", "");
        write(dir.path(), "requirements-dev.txt", "pytest\n");
        write(dir.path(), "requirements.txt", "# web\nflask==3\n-r other.txt\n\nrich\n");
        write(dir.path(), "tool/__main__.py", "");

        assert_eq!(
            told("python", "installed", dir.path()),
            pairs(&[("flask-cors", "4.0.1")])
        );
        assert_eq!(
            told("python", "requirements", dir.path()),
            pairs(&[("requirements.txt", "2"), ("requirements-dev.txt", "1")])
        );
        assert_eq!(told("python", "modules", dir.path())[0].0, "tool");
    }

    #[test]
    fn cargo_and_dotnet_tell_what_they_build() {
        let dir = tempfile::tempdir().unwrap();

        write(
            dir.path(),
            "Cargo.toml",
            "[package]\nname = \"app\" # mine\nversion = \"1\"\n[features]\ndefault = []\nfast = []\n[[bin]]\nname = \"cli\"\n[dependencies]\nserde = \"1\"\n",
        );
        write(dir.path(), "src/main.rs", "");
        write(dir.path(), "examples/one.rs", "");
        write(dir.path(), "crates/core/Cargo.toml", "[package]\nname = \"core\"\n");
        write(dir.path(), "api/Api.csproj", "");
        write(dir.path(), "api/obj/Other.csproj", "");
        write(dir.path(), "All.sln", "");
        write(
            dir.path(),
            "Properties/launchSettings.json",
            r#"{"profiles":{"https":{"applicationUrl":"https://localhost:1"}}}"#,
        );

        let names = |what: &str| -> Vec<String> {
            told("native", what, dir.path())
                .into_iter()
                .map(|(name, _)| name)
                .collect()
        };

        assert_eq!(names("crates"), ["app", "core"]);
        assert_eq!(names("features"), ["default", "fast"]);
        assert_eq!(names("dependencies"), ["serde"]);
        assert_eq!(names("bins"), ["cli", "app"]);
        assert_eq!(names("examples"), ["one"]);
        assert_eq!(names("projects"), ["All.sln", "api/Api.csproj"]);
        assert_eq!(
            told("native", "profiles", dir.path()),
            pairs(&[("https", "https://localhost:1")])
        );
    }

    #[test]
    fn a_makefile_a_justfile_and_a_compose_file_tell_their_tasks() {
        let dir = tempfile::tempdir().unwrap();

        write(
            dir.path(),
            "Makefile",
            "CC := gcc\n.PHONY: all\nall: build ## Everything\nbuild clean:\n\techo x: y\n%.o: %.c\n",
        );
        write(
            dir.path(),
            "justfile",
            "set shell := [\"sh\"]\n# Runs the tests\n[private]\ntest filter='':\n  echo a: b\n_own:\n@lint:\n",
        );
        write(
            dir.path(),
            "compose.yml",
            "# x\nservices:\n  web:\n    image: \"nginx:1\"\n    ports:\n      - 80:80\n  db:\n    build: .\nvolumes:\n  data:\n",
        );

        assert_eq!(
            told("tasks", "make", dir.path()),
            pairs(&[("all", "Everything"), ("build", ""), ("clean", "")])
        );
        assert_eq!(
            told("tasks", "just", dir.path()),
            pairs(&[("test", "Runs the tests"), ("lint", "")])
        );
        assert_eq!(
            told("tasks", "services", dir.path()),
            pairs(&[("web", "nginx:1"), ("db", "")])
        );
    }

    #[test]
    fn ssh_tells_its_machines_and_not_its_keys() {
        let dir = tempfile::tempdir().unwrap();

        write(
            dir.path(),
            "config",
            "Include more\nHost web web2\n  HostName 10.0.0.1\n  IdentityFile ~/.ssh/id\nHost *\n  User x\nHost db\n",
        );
        write(dir.path(), "more", "Host lab\nHostName=lab.example\n");

        let hosts: Vec<_> = ssh_hosts(dir.path(), "config", 0)
            .into_iter()
            .map(|one| (one.value, one.note))
            .collect();

        assert_eq!(
            hosts,
            pairs(&[("lab", "lab.example"), ("web", "10.0.0.1"), ("web2", "10.0.0.1"), ("db", "")])
        );
    }
}
