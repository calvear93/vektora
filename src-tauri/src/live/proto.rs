//! What the services of a gRPC server take and give: read from `.proto` files, or told by
//! the server itself. Nothing has to be installed to read them.
//!
//! A `.proto` may name others. They are read only from the folder of the first one or from
//! the ones the request names (`# @proto-path`), whatever the name says and wherever a
//! link leads.

use std::cell::{Cell, RefCell};
use std::path::{Component, Path, PathBuf};
use std::rc::Rc;

use prost_reflect::{
    DescriptorPool, EnumDescriptor, FieldDescriptor, Kind, MessageDescriptor, MethodDescriptor,
};
use protox::file::{File, FileResolver, GoogleFileResolver};
use serde::Serialize;

/// The largest `.proto` that is read.
const MAX_FILE: u64 = 4 * 1024 * 1024;
/// How many files a `.proto` may bring with it.
const MAX_FILES: usize = 1000;
/// How deep a message of example goes into the ones it holds.
const DEPTH: usize = 5;
/// How long a message of example may be.
const MAX_SAMPLE: usize = 64 * 1024;

/// Where the services are read from.
#[derive(Debug, Clone, Default)]
pub struct Source {
    /// The `.proto` files; with none, the server is asked.
    pub protos: Vec<String>,
    /// The folders where the ones they name are looked for, besides their own.
    pub paths: Vec<String>,
    /// The folder of the `.http` file.
    pub folder: Option<PathBuf>,
}

/// A service that may be called.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub name: String,
    pub methods: Vec<Method>,
}

/// A method of a service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Method {
    pub name: String,
    /// What is written after the host: `package.Service/Method`.
    pub path: String,
    /// The messages it takes and gives, by their full names.
    pub input: String,
    pub output: String,
    pub is_client_streaming: bool,
    pub is_server_streaming: bool,
    /// A message it may be called with, as JSON.
    pub sample: String,
}

/// Finds `.proto` files under some folders, and nowhere else.
struct Fence {
    /// With their links resolved.
    roots: Vec<PathBuf>,
    count: Cell<usize>,
    /// Why a file was not taken, when that says more than that it is not there.
    refused: Rc<RefCell<Option<crate::error::AppError>>>,
}

/// A folder or a file with its links resolved, on this machine.
fn real(path: &Path) -> Result<PathBuf, String> {
    let failed = |why: &dyn std::fmt::Display| format!("could not read {}: {why}", path.display());

    // looking at it would already tell another machine who is here
    if crate::git::is_network(path) {
        return Err(failed(&"it is on another machine"));
    }

    path.canonicalize().map_err(|error| failed(&error))
}

impl Fence {
    /// Where a file is, by the name another one gives it.
    fn find(&self, name: &str) -> Result<Option<PathBuf>, String> {
        let is_plain = !name.contains(['\\', ':'])
            && Path::new(name)
                .components()
                .all(|part| matches!(part, Component::Normal(_)));

        if !is_plain {
            return Err(format!(
                "`{name}` is out of the folders it may be read from: name them with # @proto-path"
            ));
        }

        for root in &self.roots {
            let path = root.join(name);

            if !path.is_file() {
                continue;
            }

            let path = real(&path)?;

            if !path.starts_with(root) {
                return Err(format!(
                    "`{name}` leads out of {}: it is not read",
                    root.display()
                ));
            }

            return Ok(Some(path));
        }

        Ok(None)
    }

    fn read(&self, name: &str) -> Result<Option<File>, crate::error::AppError> {
        let Some(path) = self.find(name)? else {
            return Ok(None);
        };

        self.count.set(self.count.get() + 1);
        if self.count.get() > MAX_FILES {
            return Err(crate::error::AppError::new(
                "proto.too_many",
                "the .proto files name too many others",
            ));
        }

        let length = std::fs::metadata(&path).map_or(0, |data| data.len());

        if length > MAX_FILE {
            return Err(crate::error::AppError::new(
                "files.too_large",
                format!("{name} is too large to be read"),
            )
            .with("name", name.to_string()));
        }

        File::open(name, &path)
            .map(Some)
            .map_err(|error| describe(&error).into())
    }
}

/// What is wrong with a `.proto`, with where it is when that is known.
fn describe(error: &protox::Error) -> String {
    // its reader says the same of a wrong import, the usual of the two
    let text = error.to_string().replace(
        "invalid group name",
        "a wrong name of an import (it has no `.`, `..` or `\\`: name its folder with # @proto-path) or of a group",
    );

    match error.file() {
        Some(file) if !text.contains(file) => format!("{file}: {text}"),
        _ => text,
    }
}

impl FileResolver for Fence {
    fn open_file(&self, name: &str) -> Result<File, protox::Error> {
        // the ones every project may name come with this program
        if name.starts_with("google/protobuf/") {
            if let Ok(file) = GoogleFileResolver::new().open_file(name) {
                return Ok(file);
            }
        }

        match self.read(name) {
            Ok(Some(file)) => Ok(file),
            Ok(None) => Err(protox::Error::file_not_found(name)),
            Err(why) => {
                self.refused.borrow_mut().get_or_insert(why);

                Err(protox::Error::file_not_found(name))
            }
        }
    }
}

/// Reads the `.proto` files of a request.
pub fn read(source: &Source) -> Result<DescriptorPool, crate::error::AppError> {
    let base = source
        .folder
        .as_deref()
        .ok_or(crate::error::AppError::new(
            "proto.unsaved",
            "save the file first: its .proto files are looked for from its folder",
        ))?;
    let named: Vec<PathBuf> = source
        .paths
        .iter()
        .map(|path| real(&base.join(path)))
        .collect::<Result<_, _>>()?;
    let mut roots = named.clone();
    let mut files = Vec::new();

    for proto in &source.protos {
        let path = real(&base.join(proto))?;
        let own = path
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| crate::error::AppError::new(
                "files.not_file",
                format!("{proto} is not a file"),
            )
            .with("name", proto.to_string()))?;

        if !path.extension().is_some_and(|kind| kind == "proto") {
            return Err(crate::error::AppError::new(
                "proto.not_proto",
                format!("{proto} is not a .proto file"),
            )
            .with("name", proto.to_string()));
        }
        if !roots.contains(&own) {
            roots.push(own.clone());
        }
        // by the name the others would give it, so that it is not read twice
        let root = named
            .iter()
            .find(|root| path.starts_with(root))
            .unwrap_or(&own);
        let name = path
            .strip_prefix(root)
            .map_err(|error| error.to_string())?
            .components()
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");

        files.push(name);
    }

    let refused = Rc::default();
    let mut compiler = protox::Compiler::with_file_resolver(Fence {
        roots,
        count: Cell::new(0),
        refused: Rc::clone(&refused),
    });

    compiler.include_imports(true);

    for file in &files {
        compiler.open_file(file).map_err(|error| {
            refused
                .borrow_mut()
                .take()
                .unwrap_or_else(|| describe(&error).into())
        })?;
    }

    Ok(compiler.descriptor_pool())
}

/// The method a path names: `package.Service/Method`.
pub fn method(pool: &DescriptorPool, service: &str, name: &str) -> Result<MethodDescriptor, String> {
    let found = pool
        .get_service_by_name(service)
        .ok_or_else(|| crate::error::AppError::new(
            "proto.no_service",
            format!("there is no service called {service}"),
        )
        .with("name", service.to_string()))?;
    let method = found.methods().find(|method| method.name() == name);

    method.ok_or_else(|| {
        let names: Vec<String> = found
            .methods()
            .map(|method| method.name().to_string())
            .collect();

        format!(
            "{service} has no method called {name}: it has {}",
            names.join(", ")
        )
    })
}

/// What the services of a pool are, with a message to call each method with.
pub fn describe_services(pool: &DescriptorPool) -> Vec<Service> {
    let mut services: Vec<Service> = pool
        .services()
        .map(|service| Service {
            name: service.full_name().to_string(),
            methods: service
                .methods()
                .map(|method| Method {
                    name: method.name().to_string(),
                    path: format!("{}/{}", service.full_name(), method.name()),
                    input: method.input().full_name().to_string(),
                    output: method.output().full_name().to_string(),
                    is_client_streaming: method.is_client_streaming(),
                    is_server_streaming: method.is_server_streaming(),
                    sample: sample(&method.input()),
                })
                .collect(),
        })
        .collect();

    services.sort_by(|a, b| a.name.cmp(&b.name));

    services
}

/// A message of a type as JSON, with every field it may have and something in each.
pub fn sample(message: &MessageDescriptor) -> String {
    let mut out = String::new();

    write_message(&mut out, message, 0, &mut Vec::new());

    out
}

fn indent(out: &mut String, depth: usize) {
    out.push('\n');
    out.push_str(&"  ".repeat(depth));
}

/// The value of the types that JSON writes in a way of their own.
fn known(name: &str) -> Option<&'static str> {
    Some(match name {
        "google.protobuf.Timestamp" => "\"2026-01-01T00:00:00Z\"",
        "google.protobuf.Duration" => "\"1s\"",
        "google.protobuf.FieldMask" => "\"\"",
        "google.protobuf.Struct" | "google.protobuf.Empty" => "{}",
        // the second has to say which type it holds, which is not known
        "google.protobuf.Value" | "google.protobuf.Any" => "null",
        "google.protobuf.ListValue" => "[]",
        "google.protobuf.StringValue" | "google.protobuf.BytesValue" => "\"\"",
        "google.protobuf.Int64Value" | "google.protobuf.UInt64Value" => "\"0\"",
        "google.protobuf.BoolValue" => "false",
        "google.protobuf.DoubleValue"
        | "google.protobuf.FloatValue"
        | "google.protobuf.Int32Value"
        | "google.protobuf.UInt32Value" => "0",
        _ => return None,
    })
}

fn write_message(
    out: &mut String,
    message: &MessageDescriptor,
    depth: usize,
    path: &mut Vec<String>,
) {
    let name = message.full_name().to_string();

    // one that holds itself, or goes too deep, is left empty
    if path.contains(&name) || path.len() >= DEPTH || out.len() > MAX_SAMPLE {
        out.push_str("{}");

        return;
    }
    path.push(name);
    out.push('{');

    let mut is_first = true;

    for field in message.fields() {
        // of the ones only one may be of, the first
        let is_other = field.containing_oneof().is_some_and(|one| {
            one.fields().next().map(|first| first.number()) != Some(field.number())
        });

        if is_other {
            continue;
        }
        if !std::mem::take(&mut is_first) {
            out.push(',');
        }
        indent(out, depth + 1);
        out.push_str(&serde_json::json!(field.json_name()).to_string());
        out.push_str(": ");
        write_field(out, &field, depth + 1, path);
    }

    path.pop();
    if !is_first {
        indent(out, depth);
    }
    out.push('}');
}

fn write_field(out: &mut String, field: &FieldDescriptor, depth: usize, path: &mut Vec<String>) {
    let is_any = |kind: &Kind| matches!(kind, Kind::Message(message) if message.full_name() == "google.protobuf.Any");

    if field.is_list() && is_any(&field.kind()) {
        out.push_str("[]");
    } else if field.is_map() {
        if let Kind::Message(entry) = field.kind() {
            if is_any(&entry.map_entry_value_field().kind()) {
                out.push_str("{}");

                return;
            }

            out.push('{');
            indent(out, depth + 1);
            out.push_str(match entry.map_entry_key_field().kind() {
                Kind::String => "\"key\": ",
                Kind::Bool => "\"true\": ",
                _ => "\"1\": ",
            });
            write_kind(out, &entry.map_entry_value_field().kind(), depth + 1, path);
            indent(out, depth);
            out.push('}');
        }
    } else if field.is_list() {
        out.push('[');
        indent(out, depth + 1);
        write_kind(out, &field.kind(), depth + 1, path);
        indent(out, depth);
        out.push(']');
    } else {
        write_kind(out, &field.kind(), depth, path);
    }
}

fn write_kind(out: &mut String, kind: &Kind, depth: usize, path: &mut Vec<String>) {
    match kind {
        Kind::Message(message) => match known(message.full_name()) {
            Some(value) => out.push_str(value),
            None => write_message(out, message, depth, path),
        },
        Kind::Enum(kind) => out.push_str(&enum_value(kind)),
        Kind::String | Kind::Bytes => out.push_str("\"\""),
        Kind::Bool => out.push_str("false"),
        // JSON has no numbers this large: they are written as text
        Kind::Int64 | Kind::Uint64 | Kind::Sint64 | Kind::Fixed64 | Kind::Sfixed64 => {
            out.push_str("\"0\"");
        }
        _ => out.push('0'),
    }
}

/// A name of an enum: the first that is not the one that says nothing.
fn enum_value(kind: &EnumDescriptor) -> String {
    let value = kind
        .values()
        .find(|value| value.number() != 0)
        .unwrap_or_else(|| kind.default_value());

    // the only value of this one
    if kind.full_name() == "google.protobuf.NullValue" {
        return "null".into();
    }

    serde_json::json!(value.name()).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use prost_reflect::DynamicMessage;
    use std::fs;
    use tempfile::TempDir;

    fn folder(files: &[(&str, &str)]) -> TempDir {
        let dir = TempDir::new().unwrap();

        for (name, text) in files {
            let path = dir.path().join(name);

            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }

        dir
    }

    fn source(dir: &TempDir, protos: &[&str], paths: &[&str]) -> Source {
        Source {
            protos: protos.iter().map(ToString::to_string).collect(),
            paths: paths.iter().map(ToString::to_string).collect(),
            folder: Some(dir.path().join("api")),
        }
    }

    const PLAIN: &str = "syntax = \"proto3\"; message Outside { string a = 1; }";

    #[test]
    fn a_proto_names_others_of_its_folder_and_of_the_ones_given() {
        let dir = folder(&[
            (
                "api/protos/a.proto",
                "syntax = \"proto3\"; import \"sub/b.proto\"; import \"common/c.proto\"; import \"google/protobuf/empty.proto\";
                 service S { rpc M (B) returns (google.protobuf.Empty); rpc N (C) returns (C); }",
            ),
            ("api/protos/sub/b.proto", "syntax = \"proto3\"; message B { string b = 1; }"),
            ("shared/common/c.proto", "syntax = \"proto3\"; message C { string c = 1; }"),
        ]);
        let error = read(&source(&dir, &["protos/a.proto"], &[])).unwrap_err();

        assert!(error.detail.contains("common/c.proto"), "{error}");

        let pool = read(&source(&dir, &["protos/a.proto"], &["../shared"])).unwrap();

        assert!(method(&pool, "S", "M").is_ok());
        assert!(method(&pool, "S", "X").unwrap_err().contains("M, N"));
        assert!(method(&pool, "T", "X").is_err());
    }

    #[test]
    fn a_file_named_by_one_of_its_own_folder_is_not_read_twice() {
        let dir = folder(&[
            (
                "api/acme/a.proto",
                "syntax = \"proto3\"; package acme; import \"acme/b.proto\"; service S { rpc M (B) returns (B); }",
            ),
            ("api/acme/b.proto", "syntax = \"proto3\"; package acme; message B {}"),
        ]);

        assert!(read(&source(&dir, &["acme/a.proto", "acme/b.proto"], &["."])).is_ok());
    }

    #[test]
    fn an_import_does_not_leave_its_folders() {
        let dir = folder(&[("outside.proto", PLAIN), ("api/x.proto", "")]);
        let whole = dir
            .path()
            .join("outside.proto")
            .to_string_lossy()
            .replace('\\', "/");

        for name in [
            "../outside.proto",
            "sub/../../outside.proto",
            "./../outside.proto",
            "..\\\\outside.proto",
            whole.as_str(),
            "//server/share/outside.proto",
        ] {
            fs::write(
                dir.path().join("api/x.proto"),
                format!("syntax = \"proto3\"; import \"{name}\"; message X {{ Outside o = 1; }}"),
            )
            .unwrap();

            let error = read(&source(&dir, &["x.proto"], &[])).unwrap_err();

            assert!(error.detail.contains("@proto-path") || error.detail.contains("not found"), "{name}: {error}");
        }
    }

    #[test]
    fn a_link_does_not_lead_out_of_the_folders() {
        let dir = folder(&[
            ("secret/outside.proto", PLAIN),
            (
                "api/x.proto",
                "syntax = \"proto3\"; import \"sub/outside.proto\"; message X { Outside o = 1; }",
            ),
        ]);
        let link = dir.path().join("api").join("sub");
        let to = dir.path().join("secret");

        // a junction needs no permission, unlike a link
        #[cfg(windows)]
        let is_made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([&link, &to])
            .output()
            .is_ok_and(|output| output.status.success());
        #[cfg(unix)]
        let is_made = std::os::unix::fs::symlink(&to, &link).is_ok();

        assert!(is_made);

        let error = read(&source(&dir, &["x.proto"], &[])).unwrap_err();

        assert!(error.detail.contains("leads out of"), "{error}");
        // the same folder, named by the request, is one it may be read from
        assert!(read(&source(&dir, &["x.proto"], &["sub"])).is_err());

        fs::write(
            dir.path().join("api/x.proto"),
            "syntax = \"proto3\"; import \"outside.proto\"; message X { Outside o = 1; }",
        )
        .unwrap();
        assert!(read(&source(&dir, &["x.proto"], &["../secret"])).is_ok());
    }

    #[test]
    fn what_is_not_a_proto_is_not_read_as_one() {
        let dir = folder(&[("api/key.pem", "PRIVATE"), ("api/bad.proto", "syntax = PRIVATE")]);

        assert!(read(&source(&dir, &["key.pem"], &[]))
            .unwrap_err()
            .detail.contains("not a .proto"));
        assert!(read(&source(&dir, &["bad.proto"], &[])).is_err());
        assert!(read(&source(&dir, &["none.proto"], &[])).is_err());
        assert!(read(&Source {
            protos: vec!["a.proto".into()],
            ..Source::default()
        })
        .is_err());
    }

    #[test]
    fn a_message_of_example_is_one_of_its_type() {
        let dir = folder(&[(
            "api/a.proto",
            r#"syntax = "proto3";
            import "google/protobuf/timestamp.proto";
            import "google/protobuf/duration.proto";
            import "google/protobuf/wrappers.proto";
            import "google/protobuf/struct.proto";
            import "google/protobuf/any.proto";
            import "google/protobuf/field_mask.proto";
            enum Color { COLOR_UNSPECIFIED = 0; RED = 1; }
            message Leaf { int64 large = 1; bytes raw = 2; double ratio = 3; bool on = 4; }
            message Tree {
                string first_name = 1;
                Color color = 2;
                repeated Leaf leaves = 3;
                map<string, Leaf> by_name = 4;
                map<int32, string> by_number = 5;
                map<bool, int32> by_flag = 6;
                Tree parent = 7;
                oneof choice { string text = 8; Leaf leaf = 9; }
                google.protobuf.Timestamp at = 10;
                google.protobuf.Duration lasts = 11;
                google.protobuf.Int64Value count = 12;
                google.protobuf.Struct extra = 13;
                google.protobuf.Value any_value = 14;
                google.protobuf.ListValue list = 15;
                google.protobuf.FieldMask mask = 16;
                google.protobuf.NullValue nothing = 17;
                optional uint32 maybe = 18;
                google.protobuf.Any any = 19;
                repeated google.protobuf.Any anys = 20;
                map<string, google.protobuf.Any> any_by_name = 21;
            }
            service S { rpc M (Tree) returns (stream Leaf); }"#,
        )]);
        let pool = read(&source(&dir, &["a.proto"], &[])).unwrap();
        let services = describe_services(&pool);
        let method = &services[0].methods[0];
        let message = pool.get_message_by_name("Tree").unwrap();
        let mut reader = serde_json::Deserializer::from_str(&method.sample);
        let read = DynamicMessage::deserialize(message, &mut reader);

        assert_eq!(method.path, "S/M");
        assert!(method.is_server_streaming && !method.is_client_streaming);
        assert!(read.is_ok(), "{read:?}\n{}", method.sample);
        assert!(method.sample.starts_with("{\n  \"firstName\": \"\",\n  \"color\": \"RED\",\n  \"leaves\": [\n    {\n      \"large\": \"0\","));
        assert!(method.sample.contains("\"parent\": {}"));
        assert!(!method.sample.contains("\"leaf\":"));
    }
}
