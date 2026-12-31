//! Calls to the methods of a gRPC server: one message or many, each way.
//!
//! What a method takes and gives is read from `.proto` files or asked to the server
//! itself, and is written as JSON on this side.

use std::collections::BTreeMap;
use std::time::Duration;

use futures_util::future::BoxFuture;
use hyper::client::conn::http2::{Builder, SendRequest};
use hyper::http::uri::PathAndQuery;
use hyper::http::{HeaderMap, HeaderName, HeaderValue, Request, Response, Uri};
use hyper_util::rt::{TokioExecutor, TokioIo};
use prost_reflect::prost::bytes::Buf;
use prost_reflect::prost::Message as _;
use prost_reflect::prost_types::field_descriptor_proto::{Label, Type};
use prost_reflect::prost_types::{
    DescriptorProto, EnumDescriptorProto, EnumOptions, FieldOptions, FileDescriptorProto,
    MessageOptions,
};
use prost_reflect::{
    DescriptorPool, DynamicMessage, MessageDescriptor, MethodDescriptor, SerializeOptions,
};
use protox::file::{File, FileResolver, GoogleFileResolver};
use tokio::sync::mpsc;
use tonic::body::Body;
use tonic::codec::{Codec, DecodeBuf, Decoder, EncodeBuf, Encoder};
use tonic::metadata::MetadataMap;
use tonic::{Code, Status};
use tower_service::Service as CallService;

use super::net::{Net, Place};
use super::proto::{self, Service, Source};
use super::{Act, By, Details, End, Given, Io, Kind, Order, Way, MAX_TAKEN};
use crate::broker::Prepared;

/// How long a call of one message each way may take, when it does not say.
const TIMEOUT: Duration = Duration::from_secs(60);
/// How many messages may wait for the server to take them.
const WAITING: usize = 16;
/// How much a server may tell of its services.
const MAX_TOLD: usize = 32 * 1024 * 1024;
/// How many files its services may be told in.
const MAX_FILES: usize = 1000;

/// How a server is asked what its services are. The two versions say the same.
const REFLECTION: &str = r#"syntax = "proto3";
package grpc.reflection.VERSION;
service ServerReflection {
  rpc ServerReflectionInfo(stream ServerReflectionRequest) returns (stream ServerReflectionResponse);
}
message ServerReflectionRequest {
  string host = 1;
  oneof message_request {
    string file_by_filename = 3;
    string file_containing_symbol = 4;
    string list_services = 7;
  }
}
message ServerReflectionResponse {
  oneof message_response {
    FileDescriptorResponse file_descriptor_response = 4;
    ListServiceResponse list_services_response = 6;
    ErrorResponse error_response = 7;
  }
}
message FileDescriptorResponse { repeated bytes file_descriptor_proto = 1; }
message ListServiceResponse { repeated ServiceResponse service = 1; }
message ServiceResponse { string name = 1; }
message ErrorResponse { int32 error_code = 1; string error_message = 2; }
"#;

/// Writes and reads the messages of a type known only now.
#[derive(Clone)]
struct Messages(MessageDescriptor);

impl Encoder for Messages {
    type Item = DynamicMessage;
    type Error = Status;

    fn encode(&mut self, message: DynamicMessage, out: &mut EncodeBuf<'_>) -> Result<(), Status> {
        out.reserve(message.encoded_len());
        message
            .encode(out)
            .map_err(|error| Status::internal(error.to_string()))
    }
}

impl Decoder for Messages {
    type Item = DynamicMessage;
    type Error = Status;

    fn decode(&mut self, data: &mut DecodeBuf<'_>) -> Result<Option<DynamicMessage>, Status> {
        let data = data.copy_to_bytes(data.remaining());

        DynamicMessage::decode(self.0.clone(), data)
            .map(Some)
            .map_err(|error| {
                Status::internal(format!("the message is not one of its type: {error}"))
            })
    }
}

/// What a method takes, and what it gives.
struct Both(MethodDescriptor);

impl Codec for Both {
    type Encode = DynamicMessage;
    type Decode = DynamicMessage;
    type Encoder = Messages;
    type Decoder = Messages;

    fn encoder(&mut self) -> Messages {
        Messages(self.0.input())
    }

    fn decoder(&mut self) -> Messages {
        Messages(self.0.output())
    }
}

/// A connection calls are made over.
#[derive(Clone)]
struct Http2(SendRequest<Body>);

impl CallService<Request<Body>> for Http2 {
    type Response = Response<hyper::body::Incoming>;
    type Error = hyper::Error;
    type Future = BoxFuture<'static, Result<Self::Response, Self::Error>>;

    fn poll_ready(
        &mut self,
        context: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Result<(), Self::Error>> {
        self.0.poll_ready(context)
    }

    fn call(&mut self, request: Request<Body>) -> Self::Future {
        Box::pin(self.0.send_request(request))
    }
}

/// What moves the bytes of a connection, for as long as it is held.
struct Driver(tokio::task::JoinHandle<()>);

impl Drop for Driver {
    fn drop(&mut self) {
        self.0.abort();
    }
}

struct Client {
    http: Http2,
    origin: Uri,
    metadata: HeaderMap,
    _driver: Driver,
}

/// What a call says besides its messages, from the headers of the request.
fn metadata_of(headers: &[(String, String)]) -> Result<HeaderMap, crate::error::AppError> {
    let mut metadata = HeaderMap::new();

    metadata.insert("user-agent", HeaderValue::from_static("vektora"));

    for (name, value) in headers {
        let name = HeaderName::try_from(name.as_str())
            .map_err(|_| crate::error::AppError::new(
                "grpc.bad_metadata_name",
                format!("`{name}` is not a name for a metadata"),
            )
            .with("name", name.to_string()))?;

        match name.as_str() {
            // every call has them
            "content-type" | "te" => continue,
            "connection" | "host" | "keep-alive" | "proxy-connection" | "transfer-encoding"
            | "upgrade" => return Err(crate::error::AppError::new(
                "grpc.header_refused",
                format!("the header {name} has no place in gRPC"),
            )
            .with("name", name.to_string())),
            own if own.starts_with("grpc-") => {
                return Err(format!(
                    "{name} is written by the connection: a deadline goes as # @timeout"
                ).into());
            }
            _ => {}
        }

        let value = HeaderValue::try_from(value.as_str())
            .map_err(|_| crate::error::AppError::new(
                "grpc.bad_metadata_value",
                format!("the metadata {name} has a character it may not"),
            )
            .with("name", name.to_string()))?;

        if name == "user-agent" {
            metadata.insert(name, value);
        } else {
            metadata.append(name, value);
        }
    }

    Ok(metadata)
}

impl Client {
    async fn connect(net: &Net, prepared: &Prepared, place: &Place) -> Result<Self, String> {
        let metadata = metadata_of(&prepared.headers)?;
        let address = url::Url::parse(&prepared.url)
            .map_err(|error| crate::error::AppError::new(
                "http.bad_address",
                format!("it is not an address: {error}"),
            ))?;
        // only the server: the method is told by each call
        let origin: Uri = address
            .origin()
            .ascii_serialization()
            .parse()
            .map_err(|_| crate::error::AppError::new("http.bad_address", "it is not an address"))?;
        let wire = net.connect(place, &[b"h2"]).await?;
        let (http, connection) = Builder::new(TokioExecutor::new())
            .handshake(TokioIo::new(wire))
            .await
            .map_err(|error| crate::error::AppError::new(
                "grpc.not_grpc",
                format!("the server does not speak gRPC: {error}"),
            ))?;
        let driver = tokio::spawn(async move {
            let _ = connection.await;
        });

        Ok(Self {
            http: Http2(http),
            origin,
            metadata,
            _driver: Driver(driver),
        })
    }

    /// Calls a method with the messages of a channel, until it is dropped.
    async fn call(
        &self,
        method: &MethodDescriptor,
        messages: mpsc::Receiver<DynamicMessage>,
        timeout: Option<Duration>,
    ) -> Result<tonic::Response<tonic::Streaming<DynamicMessage>>, Status> {
        let path = format!("/{}/{}", method.parent_service().full_name(), method.name());
        let path = PathAndQuery::try_from(path)
            .map_err(|error| Status::invalid_argument(error.to_string()))?;
        let messages = futures_util::stream::unfold(messages, |mut messages| async {
            messages.recv().await.map(|message| (message, messages))
        });
        let mut request = tonic::Request::new(messages);

        *request.metadata_mut() = MetadataMap::from_headers(self.metadata.clone());
        if let Some(timeout) = timeout {
            request.set_timeout(timeout);
        }

        let mut client =
            tonic::client::Grpc::with_origin(self.http.clone(), self.origin.clone())
                .max_decoding_message_size(MAX_TAKEN);

        client
            .ready()
            .await
            .map_err(|error| Status::unavailable(error.to_string()))?;
        client.streaming(request, path, Both(method.clone())).await
    }
}

/// What a failed call says.
fn say(status: &Status) -> String {
    match status.message() {
        "" => format!("{:?}", status.code()),
        message => format!("{:?}: {message}", status.code()),
    }
}

/// A conversation with what tells of the services of a server.
struct Reflection {
    ask: mpsc::Sender<DynamicMessage>,
    answers: tonic::Streaming<DynamicMessage>,
    question: MessageDescriptor,
    told: usize,
    /// Whether the first question went with the call, and its answer is to be read.
    is_asked: bool,
}

/// A question about the services of a server.
fn asking(kind: &MessageDescriptor, field: &str, value: &str) -> DynamicMessage {
    let mut question = DynamicMessage::new(kind.clone());

    question.set_field_by_name(field, prost_reflect::Value::String(value.into()));
    question
}

impl Reflection {
    /// Begins it, with the version the server knows. Its first question goes with the
    /// call: the servers of Go, Java and .NET say nothing, not even that they took it,
    /// until they have one.
    async fn open(client: &Client, field: &str, value: &str) -> Result<Self, String> {
        let mut last = Status::unimplemented("");

        for version in ["v1", "v1alpha"] {
            let name = format!("grpc.reflection.{version}.ServerReflection");
            let file = File::from_source(
                "reflection.proto",
                &REFLECTION.replace("VERSION", version),
            )
            .map_err(|error| error.to_string())?;
            let mut pool = DescriptorPool::new();

            pool.add_file_descriptor_proto(file.file_descriptor_proto().clone())
                .map_err(|error| error.to_string())?;

            let method = proto::method(&pool, &name, "ServerReflectionInfo")?;
            let (ask, questions) = mpsc::channel(1);

            ask.send(asking(&method.input(), field, value))
                .await
                .map_err(|_| "the server cannot be asked")?;

            match client.call(&method, questions, None).await {
                Ok(answers) => {
                    return Ok(Self {
                        ask,
                        answers: answers.into_inner(),
                        question: method.input(),
                        told: 0,
                        is_asked: true,
                    });
                }
                Err(status) if status.code() == Code::Unimplemented => last = status,
                Err(status) => {
                    return Err(format!(
                        "the server did not tell of its services: {}",
                        say(&status)
                    ));
                }
            }
        }

        Err(format!(
            "the server does not tell of its services ({}): name its .proto with # @proto",
            say(&last)
        ))
    }

    async fn ask(&mut self, field: &str, value: &str) -> Result<DynamicMessage, String> {
        let failed = "the server stopped telling of its services";

        if !std::mem::take(&mut self.is_asked) {
            self.ask
                .send(asking(&self.question, field, value))
                .await
                .map_err(|_| failed)?;
        }

        let answer = self
            .answers
            .message()
            .await
            .map_err(|status| format!("{failed}: {}", say(&status)))?
            .ok_or(failed)?;

        self.told += answer.encoded_len();
        if self.told > MAX_TOLD {
            return Err("the server tells too much of its services".into());
        }

        if answer.has_field_by_name("error_response") {
            let error = answer.get_field_by_name("error_response");
            let error = error.as_deref().and_then(|error| error.as_message());
            let text = error
                .and_then(|error| error.get_field_by_name("error_message"))
                .and_then(|text| text.as_str().map(String::from))
                .unwrap_or_default();

            return Err(format!("the server does not know {value}: {text}"));
        }

        Ok(answer)
    }

    /// The files an answer has.
    async fn files(&mut self, field: &str, value: &str) -> Result<Vec<FileDescriptorProto>, String> {
        let answer = self.ask(field, value).await?;
        let files = answer.get_field_by_name("file_descriptor_response");

        files
            .as_deref()
            .and_then(|files| files.as_message())
            .and_then(|files| files.get_field_by_name("file_descriptor_proto"))
            .iter()
            .filter_map(|files| files.as_list())
            .flatten()
            .filter_map(|file| file.as_bytes())
            .map(|file| {
                FileDescriptorProto::decode(file.clone())
                    .map_err(|error| format!("the server told of {value} badly: {error}"))
            })
            .collect()
    }

    async fn services(&mut self) -> Result<Vec<String>, String> {
        let answer = self.ask("list_services", "").await?;
        let list = answer.get_field_by_name("list_services_response");

        Ok(list
            .as_deref()
            .and_then(|list| list.as_message())
            .and_then(|list| list.get_field_by_name("service"))
            .iter()
            .filter_map(|services| services.as_list())
            .flatten()
            .filter_map(|service| service.as_message()?.get_field_by_name("name"))
            .filter_map(|name| name.as_str().map(String::from))
            .collect())
    }
}

/// What a server tells of a service, or of all of them, with all that they need.
async fn reflect(client: &Client, service: Option<&str>) -> Result<DescriptorPool, String> {
    // the first thing asked below: it goes with the call
    let mut server = match service {
        Some(name) => Reflection::open(client, "file_containing_symbol", name).await?,
        None => Reflection::open(client, "list_services", "").await?,
    };
    let names = match service {
        Some(name) => vec![name.to_string()],
        None => server
            .services()
            .await?
            .into_iter()
            // what tells of the others says nothing of itself
            .filter(|name| !name.starts_with("grpc.reflection."))
            .collect(),
    };
    let mut files: BTreeMap<String, FileDescriptorProto> = BTreeMap::new();
    let mut waiting = Vec::new();

    for name in names {
        waiting.extend(server.files("file_containing_symbol", &name).await?);
    }

    while let Some(file) = waiting.pop() {
        if files.contains_key(file.name()) {
            continue;
        }

        let needs = file.dependency.clone();

        files.insert(file.name().to_string(), file);
        if files.len() > MAX_FILES {
            return Err("the server tells of too many files".into());
        }

        for name in needs {
            if files.contains_key(&name) || waiting.iter().any(|file| file.name() == name) {
                continue;
            }

            // the ones that come with this program need not be asked for
            match GoogleFileResolver::new().open_file(&name) {
                Ok(file) => waiting.push(file.file_descriptor_proto().clone()),
                Err(_) => waiting.extend(server.files("file_by_filename", &name).await?),
            }
        }
    }

    pool_of(files.into_values())
}

fn pool_of(files: impl IntoIterator<Item = FileDescriptorProto>) -> Result<DescriptorPool, String> {
    let mut pool = DescriptorPool::new();
    let files = files
        .into_iter()
        .map(fit)
        .collect::<Result<Vec<_>, String>>()?;

    pool.add_file_descriptor_protos(files)
        .map_err(|error| format!("the server told of its services badly: {error}"))?;

    Ok(pool)
}

/// Leaves in a file of a server only what a call needs of it. What reads it was made for
/// files that were compiled, and ends the program with some that never could be.
fn fit(mut file: FileDescriptorProto) -> Result<FileDescriptorProto, String> {
    if !matches!(file.syntax(), "" | "proto2" | "proto3") {
        return Err(format!(
            "{} is written in {}, and only proto2 and proto3 are read",
            file.name(),
            file.syntax()
        ));
    }

    file.source_code_info = None;
    file.options = None;
    file.extension.clear();
    file.message_type.iter_mut().try_for_each(fit_message)?;
    file.enum_type.iter_mut().try_for_each(fit_enum)?;
    for service in &mut file.service {
        service.options = None;
        for method in &mut service.method {
            method.options = None;
        }
    }

    Ok(file)
}

fn fit_message(message: &mut DescriptorProto) -> Result<(), String> {
    let is_entry = message.options.as_ref().is_some_and(MessageOptions::map_entry);

    if is_entry && !is_entry_of_map(message) {
        return Err(format!("the map {} has no key or no value", message.name()));
    }
    message.options = is_entry.then(|| MessageOptions {
        map_entry: Some(true),
        ..MessageOptions::default()
    });
    message.extension.clear();
    for range in &mut message.extension_range {
        range.options = None;
    }
    for one in &mut message.oneof_decl {
        one.options = None;
    }
    for field in &mut message.field {
        field.options = field
            .options
            .as_ref()
            .and_then(|options| options.packed)
            .map(|packed| FieldOptions {
                packed: Some(packed),
                ..FieldOptions::default()
            });
    }
    message.enum_type.iter_mut().try_for_each(fit_enum)?;

    message.nested_type.iter_mut().try_for_each(fit_message)
}

/// Whether a message is what a map is made of: a key, that may be one, and a value.
fn is_entry_of_map(message: &DescriptorProto) -> bool {
    let [key, value] = &message.field[..] else {
        return false;
    };

    key.number() == 1
        && value.number() == 2
        && [key, value].iter().all(|field| {
            field.label() == Label::Optional && field.oneof_index.is_none() && field.r#type.is_some()
        })
        && !matches!(
            key.r#type(),
            Type::Double | Type::Float | Type::Bytes | Type::Enum | Type::Message | Type::Group
        )
}

fn fit_enum(one: &mut EnumDescriptorProto) -> Result<(), String> {
    if one.value.is_empty() {
        return Err(format!("the enum {} has no values", one.name()));
    }

    // two names of one number are told by an option, that is of use here
    let is_aliased = one.options.as_ref().is_some_and(EnumOptions::allow_alias);

    one.options = is_aliased.then(|| EnumOptions {
        allow_alias: Some(true),
        ..EnumOptions::default()
    });
    for value in &mut one.value {
        value.options = None;
    }

    Ok(())
}

/// Reads the `.proto` files apart: they may be many.
async fn read_protos(source: Source) -> Result<DescriptorPool, crate::error::AppError> {
    tauri::async_runtime::spawn_blocking(move || proto::read(&source))
        .await
        .map_err(|_| crate::error::AppError::new(
            "proto.no_read",
            "the .proto files could not be read",
        ))?
}

/// The services that may be called at an address.
pub async fn services(
    net: &Net,
    prepared: &Prepared,
    place: &Place,
    source: Source,
) -> Result<Vec<Service>, String> {
    let pool = if source.protos.is_empty() {
        reflect(&Client::connect(net, prepared, place).await?, None).await?
    } else {
        read_protos(source).await?
    };

    Ok(proto::describe_services(&pool))
}

/// The service and the method of an address.
fn path_of(url: &str) -> Result<(String, String), String> {
    const HOW: &str = "a gRPC address is host/package.Service/Method";

    let url = url::Url::parse(url).map_err(|_| HOW)?;
    let (service, method) = url.path()[1..].split_once('/').ok_or(HOW)?;

    if service.is_empty() || method.is_empty() || method.contains('/') || url.query().is_some() {
        return Err(HOW.into());
    }

    Ok((service.into(), method.into()))
}

/// A message of a method from its JSON.
fn read_message(order: &Order, kind: &MessageDescriptor) -> Result<DynamicMessage, crate::error::AppError> {
    if order.message.is_binary {
        return Err(crate::error::AppError::new(
            "grpc.not_json",
            "a gRPC message is written as JSON",
        ));
    }

    let text = match order.text()?.trim() {
        "" => "{}",
        text => text,
    };
    let failed = |error: serde_json::Error| {
        format!("the message is not a {}: {error}", kind.full_name())
    };
    let mut reader = serde_json::Deserializer::from_str(text);
    let message = DynamicMessage::deserialize(kind.clone(), &mut reader).map_err(failed)?;

    reader.end().map_err(failed)?;

    Ok(message)
}

fn write_message(message: &DynamicMessage) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let options = SerializeOptions::new().skip_default_fields(false);

    message
        .serialize_with_options(&mut serde_json::Serializer::new(&mut out), &options)
        .map_err(|error| format!("a message could not be read: {error}"))?;

    Ok(out)
}

fn details_of(metadata: MetadataMap) -> Details {
    metadata
        .into_headers()
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_string(),
                String::from_utf8_lossy(value.as_bytes()).into_owned(),
            )
        })
        .collect()
}

/// The name a code has in the protocol: `NOT_FOUND`.
fn code_name(code: Code) -> &'static str {
    match code {
        Code::Ok => "OK",
        Code::Cancelled => "CANCELLED",
        Code::Unknown => "UNKNOWN",
        Code::InvalidArgument => "INVALID_ARGUMENT",
        Code::DeadlineExceeded => "DEADLINE_EXCEEDED",
        Code::NotFound => "NOT_FOUND",
        Code::AlreadyExists => "ALREADY_EXISTS",
        Code::PermissionDenied => "PERMISSION_DENIED",
        Code::ResourceExhausted => "RESOURCE_EXHAUSTED",
        Code::FailedPrecondition => "FAILED_PRECONDITION",
        Code::Aborted => "ABORTED",
        Code::OutOfRange => "OUT_OF_RANGE",
        Code::Unimplemented => "UNIMPLEMENTED",
        Code::Internal => "INTERNAL",
        Code::Unavailable => "UNAVAILABLE",
        Code::DataLoss => "DATA_LOSS",
        Code::Unauthenticated => "UNAUTHENTICATED",
    }
}

fn end_of(status: Status) -> End {
    // one the server did not say has what broke behind it
    let by = if std::error::Error::source(&status).is_some() {
        By::Error
    } else {
        By::Server
    };

    End {
        details: details_of(status.metadata().clone()),
        ..End::new(by, code_name(status.code()), status.message())
    }
}

/// How the messages of a method go.
fn kind_of(method: &MethodDescriptor) -> &'static str {
    match (method.is_client_streaming(), method.is_server_streaming()) {
        (false, false) => "unary",
        (true, false) => "clientStreaming",
        (false, true) => "serverStreaming",
        (true, true) => "bidirectional",
    }
}

/// Calls the method of an address and tells what it says until it ends.
pub async fn talk(
    net: &Net,
    prepared: &Prepared,
    place: &Place,
    source: Source,
    timeout: Option<Duration>,
    mut io: Io,
) -> Result<End, crate::error::AppError> {
    let (service, name) = path_of(&prepared.url)?;
    let read = if source.protos.is_empty() {
        None
    } else {
        Some(read_protos(source).await?)
    };
    let client = Client::connect(net, prepared, place).await?;
    let pool = match read {
        Some(pool) => pool,
        None => reflect(&client, Some(&service)).await?,
    };
    let method = proto::method(&pool, &service, &name)?;
    let input = method.input();
    let (sender, messages) = mpsc::channel(WAITING);
    let mut sender = Some(sender);
    let outlet = io.outlet.clone();
    let tell_sent = |order: &Order| {
        outlet.message(Given::new(Way::Out, "", &order.data, false));
    };

    for order in io.orders.saved().filter(|order| order.message.act == Act::Send) {
        read_message(order, &input)?;
    }

    let mut first = None;

    if !method.is_client_streaming() {
        let mut saved = io.orders.take_saved();

        saved.retain(|saved| saved.order.message.act != Act::End);
        if saved.len() > 1 {
            return Err(crate::error::AppError::new(
                "grpc.one_message",
                format!("{name} takes one message, and there are {}", saved.len()),
            )
            .with("name", name.to_string()));
        }

        let mut order = saved.pop().unwrap_or_default().order;

        if order.data.is_empty() {
            order.data = b"{}".to_vec();
        }
        first = Some(order);
    }

    io.open(
        &prepared.url,
        vec![
            ("method".into(), format!("{service}/{name}")),
            ("kind".into(), kind_of(&method).into()),
        ],
    );

    if let Some(order) = first {
        let message = read_message(&order, &input)?;

        tell_sent(&order);
        // taken away with it: that one is all there is
        if let Some(sender) = sender.take() {
            let _ = sender.send(message).await;
        }
    }

    let is_plain = !method.is_client_streaming() && !method.is_server_streaming();
    let limit = timeout.or(is_plain.then_some(TIMEOUT));
    let heard = async {
        let answer = match client.call(&method, messages, limit).await {
            Ok(answer) => answer,
            Err(status) => return Ok(end_of(status)),
        };
        let (metadata, mut answers, _) = answer.into_parts();

        outlet.message(Given::control("metadata", "").with(details_of(metadata)));

        loop {
            match answers.message().await {
                Ok(Some(message)) => {
                    let text = write_message(&message)?;

                    outlet.message(Given {
                        kind: Kind::Text,
                        ..Given::new(Way::In, "", &text, false)
                    });
                }
                Ok(None) => {
                    let trailers = answers.trailers().await.ok().flatten().unwrap_or_default();

                    return Ok(End {
                        details: details_of(trailers),
                        ..End::new(By::Server, code_name(Code::Ok), "")
                    });
                }
                Err(status) => return Ok(end_of(status)),
            }
        }
    };
    let late = async {
        match limit {
            Some(limit) => tokio::time::sleep(limit).await,
            None => std::future::pending().await,
        }
    };
    let said = async {
        while let Some(sending) = io.orders.next().await {
            let result = match (sending.order.message.act, &sender) {
                (Act::End, _) => {
                    sender = None;

                    Ok(())
                }
                (Act::Subscribe | Act::Unsubscribe, _) => {
                    Err(crate::error::AppError::new(
                        "grpc.no_subscriptions",
                        "gRPC has no subscriptions: send a message",
                    ))
                }
                (Act::Send, None) if method.is_client_streaming() => {
                    Err(crate::error::AppError::new(
                        "grpc.sending_ended",
                        "it was said that nothing more would be sent",
                    ))
                }
                (Act::Send, None) => Err(crate::error::AppError::new(
                    "grpc.one_message",
                    format!("{name} takes one message"),
                )
                .with("name", name.to_string())),
                (Act::Send, Some(sender)) => match read_message(&sending.order, &input) {
                    Ok(message) => {
                        tell_sent(&sending.order);

                        sender
                            .send(message)
                            .await
                            .map_err(|_| crate::error::AppError::new(
                                "live.server_full_stop",
                                "the server takes no more messages",
                            ))
                    }
                    Err(error) => Err(error),
                },
            };

            sending.answer(result);
        }
    };

    tokio::select! {
        biased;
        end = heard => end,
        () = late => Ok(End::new(
            By::Timeout,
            code_name(Code::DeadlineExceeded),
            super::late(limit.unwrap_or_default()),
        )),
        // the call is broken by leaving it
        () = said => Ok(End::by_you()),
    }
}

#[cfg(test)]
mod tests {
    use std::convert::Infallible;
    use std::sync::Arc;
    use std::time::Instant;

    use futures_util::stream::{self, BoxStream};
    use futures_util::StreamExt;
    use parking_lot::Mutex;
    use prost_reflect::Value;
    use tonic::server::NamedService;
    use tonic::transport::server::TcpIncoming;
    use tonic::transport::Server;
    use tonic::Streaming;

    use super::super::bench::{assert_clean, block, details, serve, tls, Bench, TOKEN};
    use super::super::net::Net as TestNet;
    use super::super::{LiveEvent, LiveManager, Outgoing};
    use super::*;

    const GREETER: &str = r#"syntax = "proto3";
package greet.v1;
import "common/person.proto";
import "google/protobuf/timestamp.proto";
// Says hello.
service Greeter {
  rpc Hello(HelloRequest) returns (HelloReply);
  rpc Count(HelloRequest) returns (stream HelloReply);
  rpc Gather(stream HelloRequest) returns (HelloReply);
  rpc Chat(stream HelloRequest) returns (stream HelloReply);
  rpc Never(HelloRequest) returns (HelloReply);
  rpc Fail(HelloRequest) returns (HelloReply);
}
message HelloRequest { common.Person person = 1; int32 times = 2; google.protobuf.Timestamp at = 3; }
message HelloReply { string text = 1; int64 number = 2; }
"#;
    const PERSON: &str =
        "syntax = \"proto3\";\npackage common;\nmessage Person { string name = 1; }\n";

    type Seen = Arc<Mutex<Vec<String>>>;
    type Replies = BoxStream<'static, Result<DynamicMessage, Status>>;

    /// The other side of `Both`.
    struct Served(MethodDescriptor);

    impl Codec for Served {
        type Encode = DynamicMessage;
        type Decode = DynamicMessage;
        type Encoder = Messages;
        type Decoder = Messages;

        fn encoder(&mut self) -> Messages {
            Messages(self.0.output())
        }

        fn decoder(&mut self) -> Messages {
            Messages(self.0.input())
        }
    }

    /// A server that keeps what it is told of each call.
    #[derive(Clone)]
    struct Greeter {
        pool: DescriptorPool,
        seen: Seen,
    }

    impl NamedService for Greeter {
        const NAME: &'static str = "greet.v1.Greeter";
    }

    /// Says when it is dropped: that a call was left.
    struct Left(Seen);

    impl Drop for Left {
        fn drop(&mut self) {
            self.0.lock().push("left".into());
        }
    }

    fn name_of(message: &DynamicMessage) -> String {
        message
            .get_field_by_name("person")
            .and_then(|person| {
                person
                    .as_message()?
                    .get_field_by_name("name")?
                    .as_str()
                    .map(String::from)
            })
            .unwrap_or_default()
    }

    struct Call {
        greeter: Greeter,
        method: MethodDescriptor,
    }

    impl CallService<tonic::Request<Streaming<DynamicMessage>>> for Call {
        type Response = tonic::Response<Replies>;
        type Error = Status;
        type Future = BoxFuture<'static, Result<Self::Response, Status>>;

        fn poll_ready(
            &mut self,
            _: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Status>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn call(&mut self, request: tonic::Request<Streaming<DynamicMessage>>) -> Self::Future {
            let output = self.method.output();
            let name = self.method.name().to_string();
            let seen = self.greeter.seen.clone();
            let reply = move |text: String, number: i64| {
                let mut reply = DynamicMessage::new(output.clone());

                reply.set_field_by_name("text", Value::String(text));
                reply.set_field_by_name("number", Value::I64(number));

                reply
            };

            Box::pin(async move {
                let metadata = request.metadata().clone();
                let mut messages = request.into_inner();
                let said = |key: &str| {
                    metadata
                        .get(key)
                        .and_then(|value| value.to_str().ok())
                        .unwrap_or("none")
                        .to_string()
                };

                for key in ["authorization", "grpc-timeout", "x-many"] {
                    seen.lock().push(format!("{key}: {}", said(key)));
                }

                let replies: Replies = match name.as_str() {
                    "Chat" => messages
                        .flat_map(move |message| {
                            let name = name_of(&message.unwrap());
                            let texts = match name.strip_prefix("split ") {
                                Some(text) => {
                                    let (first, second) = text.split_at(text.len() / 2);

                                    vec![first.to_string(), second.to_string()]
                                }
                                None => vec![name],
                            };

                            stream::iter(texts.into_iter().map(|text| Ok(reply(text, 0))).collect::<Vec<_>>())
                        })
                        .boxed(),
                    "Gather" => {
                        let mut names = Vec::new();

                        while let Some(message) = messages.message().await? {
                            names.push(name_of(&message));
                        }

                        stream::iter([Ok(reply(names.join("+"), names.len() as i64))]).boxed()
                    }
                    _ => {
                        let message = messages.message().await?.unwrap();
                        let person = name_of(&message);

                        // that nothing more comes after the only one
                        assert!(messages.message().await?.is_none());
                        match name.as_str() {
                            "Never" => {
                                let _left = Left(seen.clone());

                                std::future::pending().await
                            }
                            "Fail" => {
                                let mut more = MetadataMap::new();

                                more.insert("x-why", "asked".parse().unwrap());

                                return Err(Status::with_metadata(
                                    Code::NotFound,
                                    format!("no {person}, with {}", said("authorization")),
                                    more,
                                ));
                            }
                            "Count" => {
                                let times = message
                                    .get_field_by_name("times")
                                    .and_then(|times| times.as_i32())
                                    .unwrap_or_default();

                                stream::iter(1..=i64::from(times))
                                    .map(move |number| Ok(reply(person.clone(), number)))
                                    .boxed()
                            }
                            _ => stream::iter([Ok(reply(format!("hello {person}"), 0))]).boxed(),
                        }
                    }
                };
                let mut answer = tonic::Response::new(replies);

                answer
                    .metadata_mut()
                    .insert("x-saw", said("authorization").parse().unwrap());

                Ok(answer)
            })
        }
    }

    impl CallService<Request<Body>> for Greeter {
        type Response = Response<Body>;
        type Error = Infallible;
        type Future = BoxFuture<'static, Result<Response<Body>, Infallible>>;

        fn poll_ready(
            &mut self,
            _: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Infallible>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn call(&mut self, request: Request<Body>) -> Self::Future {
            let greeter = self.clone();

            Box::pin(async move {
                let path = request.uri().path().to_string();
                let name = path.strip_prefix("/greet.v1.Greeter/").unwrap().to_string();
                let method = proto::method(&greeter.pool, Self::NAME, &name).unwrap();
                let call = Call {
                    greeter,
                    method: method.clone(),
                };

                Ok(tonic::server::Grpc::new(Served(method)).streaming(call, request).await)
            })
        }
    }

    /// One that tells of its services as those of Go do: it takes the call with its first
    /// answer, once it has a question, and says nothing before.
    #[derive(Clone)]
    struct Shy(DescriptorPool);

    impl NamedService for Shy {
        const NAME: &'static str = "grpc.reflection.v1.ServerReflection";
    }

    impl CallService<Request<Body>> for Shy {
        type Response = Response<Body>;
        type Error = Infallible;
        type Future = BoxFuture<'static, Result<Response<Body>, Infallible>>;

        fn poll_ready(
            &mut self,
            _: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Infallible>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn call(&mut self, request: Request<Body>) -> Self::Future {
            let shy = self.clone();

            Box::pin(async move {
                let file =
                    File::from_source("reflection.proto", &REFLECTION.replace("VERSION", "v1"))
                        .unwrap();
                let mut own = DescriptorPool::new();

                own.add_file_descriptor_proto(file.file_descriptor_proto().clone())
                    .unwrap();

                let method = proto::method(&own, Self::NAME, "ServerReflectionInfo").unwrap();
                let call = ShyCall(shy.0, method.output());

                Ok(tonic::server::Grpc::new(Served(method)).streaming(call, request).await)
            })
        }
    }

    struct ShyCall(DescriptorPool, MessageDescriptor);

    impl CallService<tonic::Request<Streaming<DynamicMessage>>> for ShyCall {
        type Response = tonic::Response<Replies>;
        type Error = Status;
        type Future = BoxFuture<'static, Result<Self::Response, Status>>;

        fn poll_ready(
            &mut self,
            _: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Result<(), Status>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn call(&mut self, request: tonic::Request<Streaming<DynamicMessage>>) -> Self::Future {
            let (pool, output) = (self.0.clone(), self.1.clone());
            let reply = move |question: &DynamicMessage| {
                let mut reply = DynamicMessage::new(output.clone());
                let part = |name: &str| {
                    let field = output.get_field_by_name(name).unwrap();

                    DynamicMessage::new(field.kind().as_message().unwrap().clone())
                };

                if question.has_field_by_name("list_services") {
                    let mut list = part("list_services_response");
                    let kind = output.get_field_by_name("list_services_response").unwrap();
                    let kind = kind.kind().as_message().unwrap().get_field_by_name("service").unwrap();
                    let mut one = DynamicMessage::new(kind.kind().as_message().unwrap().clone());

                    one.set_field_by_name("name", Value::String(Greeter::NAME.into()));
                    list.set_field_by_name("service", Value::List(vec![Value::Message(one)]));
                    reply.set_field_by_name("list_services_response", Value::Message(list));
                } else {
                    let mut files = part("file_descriptor_response");

                    files.set_field_by_name(
                        "file_descriptor_proto",
                        Value::List(
                            pool.file_descriptor_protos()
                                .map(|file| Value::Bytes(file.encode_to_vec().into()))
                                .collect(),
                        ),
                    );
                    reply.set_field_by_name("file_descriptor_response", Value::Message(files));
                }

                reply
            };

            Box::pin(async move {
                let mut messages = request.into_inner();
                let first = messages.message().await?.unwrap();
                let rest = {
                    let reply = reply.clone();

                    messages.map(move |question| question.map(|question| reply(&question)))
                };

                Ok(tonic::Response::new(
                    stream::iter([Ok(reply(&first))]).chain(rest).boxed(),
                ))
            })
        }
    }

    fn write_protos(bench: &Bench) {
        let protos = bench.dir.path().join("protos");

        std::fs::create_dir_all(protos.join("common")).unwrap();
        std::fs::write(protos.join("greeter.proto"), GREETER).unwrap();
        std::fs::write(protos.join("common/person.proto"), PERSON).unwrap();
    }

    /// Starts the server, which tells of its services in one version of how to, or in none.
    async fn greeter(bench: &Bench, tells: &str) -> (u16, Seen) {
        write_protos(bench);

        let pool = proto::read(&Source {
            protos: vec!["protos/greeter.proto".into()],
            paths: Vec::new(),
            folder: Some(bench.dir.path().into()),
        })
        .unwrap();
        let set = pool.encode_to_vec();
        let seen = Seen::default();
        let incoming = TcpIncoming::bind("127.0.0.1:0".parse().unwrap()).unwrap();
        let port = incoming.local_addr().unwrap().port();
        let router = Server::builder().add_service(Greeter {
            pool: pool.clone(),
            seen: seen.clone(),
        });
        let builder = || {
            tonic_reflection::server::Builder::configure()
                .register_encoded_file_descriptor_set(&set)
        };
        let router = match tells {
            "v1" => router.add_service(builder().build_v1().unwrap()),
            "v1alpha" => router.add_service(builder().build_v1alpha().unwrap()),
            "shy" => router.add_service(Shy(pool)),
            _ => router,
        };

        tokio::spawn(router.serve_with_incoming(incoming));

        (port, seen)
    }

    fn ask(port: u16, method: &str, rest: &str) -> String {
        format!("# @proto protos/greeter.proto\nGRPC 127.0.0.1:{port}/greet.v1.Greeter/{method}\n{rest}")
    }

    #[test]
    fn a_method_of_one_message_each_way_is_called() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = greeter(&bench, "").await;
            let told = bench
                .open(&ask(
                    port,
                    "Hello",
                    "Authorization: Bearer {{secret:TOKEN}}\nX-Many: a\n\n{\"person\": {\"name\": \"Ana\"}, \"at\": \"2026-01-02T03:04:05Z\"}",
                ))
                .await
                .unwrap();
            let end = told.end().await;

            assert_eq!((end.by, end.code.as_str()), (By::Server, "OK"));
            assert_eq!(told.came(1).await, [r#"{"text":"hello Ana","number":"0"}"#]);
            assert_eq!(details(&told.events()[0])["kind"], "unary");
            // the server had the secret, and what it said of it is out
            assert!(seen.lock().contains(&format!("authorization: Bearer {TOKEN}")));
            assert!(seen.lock().contains(&"x-many: a".to_string()));
            assert!(told.events().iter().any(|event| {
                details(event).get("x-saw").is_some_and(|saw| saw == "Bearer [secret:TOKEN]")
            }));
            assert_clean(&told);
            assert_eq!(bench.manager.count(), 0);
        });
    }

    #[test]
    fn the_messages_of_a_stream_come_one_by_one() {
        block(async {
            let bench = Bench::new();
            let (port, _) = greeter(&bench, "").await;
            let told = bench
                .open(&ask(port, "Count", "\n{\"person\": {\"name\": \"a\"}, \"times\": 3}"))
                .await
                .unwrap();

            assert_eq!(told.end().await.code, "OK");
            assert_eq!(
                told.came(3).await,
                [1, 2, 3].map(|number| format!(r#"{{"text":"a","number":"{number}"}}"#))
            );
        });
    }

    #[test]
    fn many_messages_go_until_it_is_said_that_no_more_will() {
        block(async {
            let bench = Bench::new();
            let (port, _) = greeter(&bench, "").await;
            let one = |name: &str| format!(r#"{{"person":{{"name":"{name}"}}}}"#);
            let told = bench
                .open(&ask(port, "Gather", &format!("\n{}\n===\n{}", one("a"), one("b"))))
                .await
                .unwrap();

            bench.say(&one("c")).await.unwrap();
            assert!(bench.say("{\"nobody\": 1}").await.unwrap_err().contains("nobody"));
            bench
                .send(Outgoing {
                    act: Act::End,
                    ..Outgoing::default()
                })
                .await
                .unwrap();

            assert_eq!(told.end().await.code, "OK");
            assert_eq!(told.came(1).await, [r#"{"text":"a+b+c","number":"3"}"#]);

            // and the end may be written in the file
            let told = bench
                .open(&ask(port, "Gather", &format!("\n{}\n=== end", one("d"))))
                .await
                .unwrap();

            assert_eq!(told.end().await.code, "OK");
            assert_eq!(told.came(1).await, [r#"{"text":"d","number":"1"}"#]);
        });
    }

    #[test]
    fn both_speak_and_a_secret_cut_between_two_messages_is_out() {
        block(async {
            let bench = Bench::new();
            let (port, _) = greeter(&bench, "").await;
            let told = bench
                .open(&ask(
                    port,
                    "Chat",
                    "\n{\"person\": {\"name\": \"split {{secret:TOKEN}}\"}}\n=== wait-for-server\n{\"person\": {\"name\": \"after\"}}",
                ))
                .await
                .unwrap();
            let came = told.came(3).await;

            assert!(came[2].contains("after"), "{came:?}");
            assert!(came[..2].iter().all(|text| text.contains("[secret:TOKEN]")), "{came:?}");
            assert_clean(&told);

            bench.close();
            assert_eq!(told.end().await.by, By::You);
        });
    }

    #[test]
    fn what_a_call_failed_with_is_told_without_its_secrets() {
        block(async {
            let bench = Bench::new();
            let (port, _) = greeter(&bench, "").await;
            let told = bench
                .open(&ask(
                    port,
                    "Fail",
                    "Authorization: {{secret:TOKEN}}\n\n{\"person\": {\"name\": \"Ana\"}}",
                ))
                .await
                .unwrap();
            let end = told.end().await;

            assert_eq!((end.by, end.code.as_str()), (By::Server, "NOT_FOUND"));
            assert_eq!(end.text, "no Ana, with [secret:TOKEN]");
            assert!(end.details.contains(&("x-why".into(), "asked".into())));
            assert_clean(&told);
        });
    }

    #[test]
    fn a_server_that_never_answers_is_left_at_its_deadline_or_when_it_is_closed() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = greeter(&bench, "").await;
            let started = Instant::now();
            let told = bench
                .open(&format!("# @timeout 300\n{}", ask(port, "Never", "")))
                .await
                .unwrap();
            let end = told.end().await;

            assert_eq!(end.code, "DEADLINE_EXCEEDED");
            assert!(started.elapsed() < Duration::from_secs(3));
            assert!(seen.lock().iter().any(|line| line.starts_with("grpc-timeout: 300")));

            let told = bench.open(&ask(port, "Never", "")).await.unwrap();

            tokio::time::sleep(Duration::from_millis(200)).await;
            bench.close();
            assert_eq!(told.end().await.by, By::You);

            // the server knows of both
            for _ in 0..400 {
                if seen.lock().iter().filter(|line| *line == "left").count() == 2 {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            panic!("the calls go on: {:?}", seen.lock());
        });
    }

    #[test]
    fn one_that_takes_the_connection_and_says_nothing_is_given_up_on() {
        block(async {
            let bench = Bench::new();

            write_protos(&bench);

            let port = serve(|stream| async move {
                let _held = stream;

                std::future::pending::<()>().await;
            })
            .await;

            for head in ["# @proto protos/greeter.proto\n", ""] {
                let result = bench
                    .open(&format!(
                        "# @timeout 300\n{head}GRPC 127.0.0.1:{port}/greet.v1.Greeter/Hello"
                    ))
                    .await;

                match result {
                    // with its .proto it is open before the server says anything
                    Ok(told) => assert_eq!(told.end().await.code, "DEADLINE_EXCEEDED"),
                    Err(error) => assert!(error.contains("no answer in 0.3 s"), "{error}"),
                }
            }
            assert_eq!(bench.manager.count(), 0);
        });
    }

    #[test]
    fn a_server_tells_of_its_own_services_in_both_versions() {
        block(async {
            for version in ["v1", "v1alpha", "shy"] {
                let bench = Bench::new();
                let (port, _) = greeter(&bench, version).await;
                let text = format!(
                    "GRPC 127.0.0.1:{port}/greet.v1.Greeter/Hello\n\n{{\"person\": {{\"name\": \"Ana\"}}}}"
                );
                let told = bench.open(&text).await.unwrap();

                assert_eq!(told.end().await.code, "OK", "{version}");
                assert_eq!(told.came(1).await, [r#"{"text":"hello Ana","number":"0"}"#]);

                // the address may be only the server, to choose what to call
                let (_, asked) = tokio::task::block_in_place(|| {
                    bench.read(&format!("GRPC 127.0.0.1:{port}"))
                });
                let services = bench.manager.services(asked.unwrap()).await.unwrap();

                assert_eq!(services.len(), 1, "{services:?}");
                assert_eq!(services[0].name, "greet.v1.Greeter");
                assert_eq!(services[0].methods.len(), 6);

                let count = &services[0].methods[1];

                assert!(count.is_server_streaming && !count.is_client_streaming);
                assert_eq!(count.path, "greet.v1.Greeter/Count");
                assert!(count.sample.contains("\"person\""), "{}", count.sample);
            }

            let bench = Bench::new();
            let (port, _) = greeter(&bench, "").await;
            let error = bench
                .open(&format!("GRPC 127.0.0.1:{port}/greet.v1.Greeter/Hello"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("# @proto"), "{error}");
        });
    }

    /// A server that is not of this program, when one is said: `VEKTORA_GRPC`, as
    /// `127.0.0.1:9000`. `cargo test --lib a_real_server_tells -- --ignored --nocapture`
    #[test]
    #[ignore = "needs a real server of gRPC, said by VEKTORA_GRPC"]
    fn a_real_server_tells_of_its_services() {
        let server = std::env::var("VEKTORA_GRPC").expect("the server");

        block(async {
            let bench = Bench::new();
            let (_, asked) = tokio::task::block_in_place(|| bench.read(&format!("GRPC {server}")));
            let services = bench.manager.services(asked.unwrap()).await.unwrap();

            for service in &services {
                println!("{}: {} methods", service.name, service.methods.len());
            }
            assert!(services.iter().any(|service| !service.methods.is_empty()));
        });
    }

    #[test]
    fn a_flood_does_not_stop_the_call_and_what_is_lost_is_said() {
        const COUNT: usize = 30_000;

        block(async {
            let bench = Bench::new();
            let (port, _) = greeter(&bench, "").await;
            let told = bench
                .open(&ask(port, "Count", &format!("\n{{\"times\": {COUNT}}}")))
                .await
                .unwrap();

            assert_eq!(told.end().await.code, "OK");

            let lost: usize = told
                .events()
                .iter()
                .map(|event| match event {
                    LiveEvent::Dropped { messages, .. } => *messages,
                    _ => 0,
                })
                .sum();

            assert!(lost > 0);
            assert!(told.came(1).await.last().unwrap().contains(&format!("\"{COUNT}\"")));
            // the one that was sent, and the metadata, are of the count
            assert_eq!(told.messages().len() + lost, COUNT + 2);
        });
    }

    #[test]
    fn over_tls_only_with_a_certificate_that_is_trusted() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = greeter(&bench, "").await;
            let (acceptor, config) = tls(&[b"h2"]);
            // what is under the TLS is the same server
            let outside = serve(move |stream| {
                let acceptor = acceptor.clone();

                async move {
                    if let Ok(mut stream) = acceptor.accept(stream).await {
                        let mut inner = tokio::net::TcpStream::connect(("127.0.0.1", port))
                            .await
                            .unwrap();
                        let _ = tokio::io::copy_bidirectional(&mut stream, &mut inner).await;
                    }
                }
            })
            .await;
            let text = format!(
                "# @proto protos/greeter.proto\nGRPC grpcs://127.0.0.1:{outside}/greet.v1.Greeter/Hello\nAuthorization: {{{{secret:TOKEN}}}}"
            );
            let error = bench.open(&text).await.err().unwrap();

            assert!(error.contains("could not connect"), "{error}");
            assert!(seen.lock().is_empty());

            let bench = Bench::with(LiveManager::with_net(TestNet::trusting(config)));

            write_protos(&bench);

            let told = bench.open(&text).await.unwrap();

            assert_eq!(told.end().await.code, "OK");
            assert!(seen.lock().contains(&format!("authorization: {TOKEN}")));
        });
    }

    #[test]
    fn what_may_not_go_does_not() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = greeter(&bench, "").await;

            for rest in [
                "Authorization: {{secret:OTHER}}",
                "\n{\"person\": {\"name\": \"{{secret:OTHER}}\"}}",
            ] {
                assert!(bench
                    .refused(&ask(port, "Hello", rest))
                    .contains("may not be sent to 127.0.0.1"));
            }
            assert!(bench
                .refused("GRPC http://api.example.com/a.B/C\nX: {{secret:OTHER}}")
                .contains("without TLS"));

            let told = bench.open(&ask(port, "Chat", "")).await.unwrap();
            let error = bench
                .say("{\"person\": {\"name\": \"{{secret:OTHER}}\"}}")
                .await
                .unwrap_err();

            assert!(error.contains("may not be sent"), "{error}");
            assert_eq!(told.messages().len(), 0);
            bench.close();
            told.end().await;
            assert!(!seen.lock().iter().any(|line| line.contains("other-secret")));

            // two messages for a method of one, metadata that is of the connection, no method
            for (text, why) in [
                (ask(port, "Hello", "\n{}\n===\n{}"), "takes one message"),
                (ask(port, "Hello", "grpc-timeout: 1S"), "# @timeout"),
                (ask(port, "Nothing", ""), "Nothing"),
                (ask(port, "Chat", "\n{\"nobody\": 1}"), "nobody"),
                (format!("GRPC 127.0.0.1:{port}/one"), "host/package.Service/Method"),
                (
                    format!("# @proto ../../x.proto\nGRPC 127.0.0.1:{port}/a.B/C"),
                    "x.proto",
                ),
            ] {
                let error = bench.open(&text).await.err().unwrap();

                assert!(error.contains(why), "{why}: {error}");
            }
        });
    }

    #[test]
    fn nonsense_of_a_server_is_an_error_and_nothing_worse() {
        let mut roll = super::super::bench::dice();
        let bench = Bench::new();

        write_protos(&bench);

        const MORE: &str = r#"syntax = "proto2"; package m;
            message Tree {
                map<string, Tree> by_name = 1; map<int32, Kind> kinds = 2; oneof one { string a = 3; Kind b = 4; }
                optional group Part = 5 { repeated int32 n = 1 [packed = true]; }
                enum Kind { option allow_alias = true; X = 0; Y = 1; Z = 1; }
                required Kind kind = 6 [default = Y]; optional bytes raw = 7 [default = "a"]; extensions 100 to 200;
                reserved 9; reserved "old";
            }
            extend Tree { optional int32 more = 100; }
            service T { rpc M (Tree) returns (stream Tree.Part); }"#;

        std::fs::write(bench.dir.path().join("protos/more.proto"), MORE).unwrap();

        let pool = proto::read(&Source {
            protos: vec!["protos/greeter.proto".into(), "protos/more.proto".into()],
            paths: Vec::new(),
            folder: Some(bench.dir.path().into()),
        })
        .unwrap();
        let files: Vec<Vec<u8>> = pool
            .file_descriptor_protos()
            .map(|file| file.encode_to_vec())
            .collect();
        let whole = files.iter().map(|file| FileDescriptorProto::decode(&file[..]).unwrap());

        // as they are, they are good
        assert_eq!(proto::describe_services(&pool_of(whole).unwrap()).len(), 2);

        let reply = pool.get_message_by_name("greet.v1.HelloRequest").unwrap();
        let mut message = Vec::from([0x0a, 5, 0x0a, 3, b'A', b'n', b'a', 0x10, 7, 0x1a, 2, 8, 9]);
        let mut read = 0;

        // more of them when it is asked for: a change of version is worth many
        let turns = std::env::var("VEKTORA_NONSENSE")
            .ok()
            .and_then(|turns| turns.parse().ok())
            .unwrap_or(4_000);

        for turn in 0..turns {
            let mut told = files.clone();
            let one = turn % told.len();

            for _ in 0..=roll(2) {
                let at = roll(told[one].len());

                told[one][at] = u8::try_from(roll(256)).unwrap();
            }

            let at = roll(message.len());

            message[at] = u8::try_from(roll(256)).unwrap();

            let data = message.clone();
            let kind = reply.clone();
            let result = std::panic::catch_unwind(move || {
                if let Ok(message) = DynamicMessage::decode(kind, &data[..]) {
                    let _ = write_message(&message);
                }

                let files: Result<Vec<_>, _> = told
                    .iter()
                    .map(|file| FileDescriptorProto::decode(&file[..]))
                    .collect();

                files
                    .ok()
                    .and_then(|files| pool_of(files).ok())
                    .map(|pool| {
                        proto::describe_services(&pool);

                        // and what it would say with them
                        for method in pool.services().flat_map(|one| one.methods().collect::<Vec<_>>()) {
                            for kind in [method.input(), method.output()] {
                                let sample = proto::sample(&kind);
                                let mut reader = serde_json::Deserializer::from_str(&sample);
                                let made = DynamicMessage::deserialize(kind.clone(), &mut reader);
                                let bytes = made.map_or(data.clone(), |one| one.encode_to_vec());

                                if let Ok(message) = DynamicMessage::decode(kind, &bytes[..]) {
                                    let _ = write_message(&message);
                                }
                            }
                        }
                    })
                    .is_some()
            });

            assert!(result.is_ok(), "at {turn}");
            read += usize::from(result.unwrap());
        }
        // not all of them were refused at the door
        assert!(read > 100, "{read}");
    }

    #[test]
    fn a_file_of_an_edition_is_said_not_to_be_read() {
        let error = pool_of([FileDescriptorProto {
            name: Some("a.proto".into()),
            syntax: Some("editions".into()),
            ..FileDescriptorProto::default()
        }])
        .unwrap_err();

        assert!(error.contains("only proto2 and proto3"), "{error}");
    }

    #[test]
    fn what_a_server_tells_of_itself_may_be_a_lie() {
        // a pool made of what does not fit is an error, and not the end of the program
        let file = |name: &str, needs: &str| FileDescriptorProto {
            name: Some(name.into()),
            dependency: vec![needs.into()],
            ..FileDescriptorProto::default()
        };

        for files in [
            vec![file("a.proto", "a.proto")],
            vec![file("a.proto", "b.proto"), file("b.proto", "a.proto")],
        ] {
            let pool = pool_of(files);

            assert!(pool.is_err() || proto::describe_services(&pool.unwrap()).is_empty());
        }
        assert!(pool_of(vec![file("a.proto", "b.proto")]).is_err());
    }
}
