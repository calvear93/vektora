//! Runs the scripts of a request: JavaScript in an engine with nothing around it. No
//! files, no network, no clock to wait on; a request of its own goes through the broker
//! as any other. It is stopped when it takes too long or too much memory.
//!
//! What a script is given and what it leaves is JSON: `prelude.js` makes of it the `pm`
//! that Postman has, and the `client` of JetBrains.

use std::cell::Cell;
use std::collections::BTreeMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::script_engine::{self, Job};

const PRELUDE: &str = include_str!("prelude.js");

const TIME: Duration = Duration::from_secs(2);

/// How many requests a script may make.
const REQUESTS: usize = 10;

/// A request as a script sees it: with the names of the secrets, never their values.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ScriptRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

/// An answer as a script sees it: with the secrets taken out.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResponse {
    pub code: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub response_time: u64,
}

/// What a script is given.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Input<'a> {
    pub name: &'a str,
    pub environment_name: &'a str,
    pub request: ScriptRequest,
    pub response: Option<ScriptResponse>,
    /// Every variable in use, whichever gives it.
    pub variables: BTreeMap<String, String>,
}

/// How a test of a script went.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Test {
    pub name: String,
    pub passed: bool,
    pub error: String,
}

/// A secret a script asks to keep, until the app is closed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewSecret {
    pub name: String,
    pub value: String,
    pub hosts: Vec<String>,
}

/// What a script leaves. A variable with no value is one it took away.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Output {
    pub request: ScriptRequest,
    /// What lasts for this run only.
    pub variables: BTreeMap<String, Option<String>>,
    /// What lasts until the app is closed.
    pub environment: BTreeMap<String, Option<String>>,
    pub secrets: Vec<NewSecret>,
    pub tests: Vec<Test>,
    pub logs: Vec<String>,
    /// Why it stopped, when it did not reach its end.
    pub error: Option<String>,
}

/// Runs a script. `send` makes a request for it, or says why it was not made. It gives
/// what the script left even when it failed: what it wrote until then says why.
pub fn run(
    script: &str,
    input: &Input,
    send: impl Fn(ScriptRequest) -> Result<ScriptResponse, String> + 'static,
) -> Result<Output, String> {
    let sent = Cell::new(0);
    let ask = move |text: String| -> String {
        sent.set(sent.get() + 1);

        let answer = if sent.get() > REQUESTS {
            Err(format!("a script makes {REQUESTS} requests at most"))
        } else {
            serde_json::from_str(&text)
                .map_err(|error| error.to_string())
                .and_then(&send)
        };

        match answer {
            Ok(response) => serde_json::json!({ "response": response }),
            Err(error) => serde_json::json!({ "error": error }),
        }
        .to_string()
    };
    let ran = script_engine::run(
        &Job {
            prelude: PRELUDE,
            script,
            given: serde_json::to_string(input).map_err(|error| error.to_string())?,
            time: TIME,
        },
        ask,
    )?;

    // with nothing to read, there is no more to say than that it failed
    let mut output: Output = match ran.left {
        Some(left) => {
            serde_json::from_str(&left).map_err(|error| format!("the script engine: {error}"))?
        }
        None => Output {
            request: input.request.clone(),
            error: Some("it took too much memory".into()),
            ..Output::default()
        },
    };

    if ran.is_broken && output.error.is_none() {
        output.error = Some("something it left for later failed".into());
    }

    if ran.is_stopped {
        output.error = Some(format!("it took more than {} seconds", TIME.as_secs()));
    }

    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn input() -> Input<'static> {
        Input {
            name: "users",
            environment_name: "qa",
            request: ScriptRequest {
                method: "GET".into(),
                url: "https://{{host}}/users".into(),
                headers: vec![("Authorization".into(), "Bearer {{secret:TOKEN}}".into())],
                body: None,
            },
            response: Some(ScriptResponse {
                code: 200,
                headers: vec![("Content-Type".into(), "application/json".into())],
                body: r#"{"items":[{"id":7}],"token":"abc"}"#.into(),
                response_time: 12,
            }),
            variables: BTreeMap::from([("host".into(), "api.example.com".into())]),
        }
    }

    fn nothing(_: ScriptRequest) -> Result<ScriptResponse, String> {
        Err("no requests here".into())
    }

    #[test]
    fn changes_the_request_and_the_variables() {
        let left = run(
            "pm.request.headers.upsert({ key: 'X-Id', value: 'a' });
             pm.request.headers.remove('authorization');
             pm.request.url += '?host=' + pm.environment.get('host');
             pm.request.method = 'POST';
             pm.request.body = { raw: '{}' };
             pm.environment.set('last', 7);
             pm.environment.unset('host');
             pm.variables.set('page', 2);
             console.log('hello', { a: 1 }, pm.info.requestName);",
            &input(),
            nothing,
        )
        .unwrap();

        assert_eq!(left.error, None);
        assert_eq!(left.request.method, "POST");
        assert_eq!(left.request.body.as_deref(), Some("{}"));
        assert_eq!(
            left.request.url,
            "https://{{host}}/users?host=api.example.com"
        );
        assert_eq!(left.request.headers, vec![("X-Id".into(), "a".into())]);
        assert_eq!(left.environment["last"].as_deref(), Some("7"));
        assert_eq!(left.environment["host"], None);
        assert_eq!(left.variables["page"].as_deref(), Some("2"));
        assert_eq!(left.logs, vec![r#"hello {"a":1} users"#]);
    }

    #[test]
    fn tests_say_what_passed_and_why_not() {
        let left = run(
            "pm.test('status', () => { pm.response.to.have.status(200); pm.expect(pm.response.code).to.be.oneOf([200, 201]); });
             pm.test('body', () => { const { items } = pm.response.json(); pm.expect(items).to.be.an('array').that.has.lengthOf(1); pm.expect(items[0]).to.eql({ id: 7 }); pm.expect(items[0]).to.have.property('id', 7); });
             pm.test('text', () => { pm.expect('hello').to.include('ell').and.to.match(/^h/); pm.expect(3).to.be.above(2); pm.expect(null).to.not.exist; pm.expect([]).to.be.empty; pm.expect({}).to.not.have.property('x'); });
             pm.test('wrong', () => { pm.expect(1).to.equal(2); });
             pm.test('later', async () => { await Promise.resolve(); throw new Error('late'); });
             client.test('jetbrains', () => { client.assert(response.status === 200 && response.body.items.length === 1); });",
            &input(),
            nothing,
        )
        .unwrap();
        let went: Vec<_> = left
            .tests
            .iter()
            .map(|test| (test.name.as_str(), test.passed))
            .collect();

        assert_eq!(left.error, None);
        assert_eq!(
            went,
            vec![
                ("status", true),
                ("body", true),
                ("text", true),
                ("wrong", false),
                ("later", false),
                ("jetbrains", true),
            ],
            "{:?}",
            left.tests
        );
        assert_eq!(left.tests[3].error, "expected 1 to equal 2");
        assert_eq!(left.tests[4].error, "late");
    }

    #[test]
    fn a_request_of_a_script_is_made_for_it() {
        let left = run(
            "const answer = await pm.sendRequest({ url: 'https://a.example.com', method: 'POST', header: { A: 'b' }, body: { mode: 'raw', raw: 'x' } });
             pm.environment.set('one', answer.json().ok);
             pm.sendRequest('https://no.example.com', (error, answer) => { pm.environment.set('two', error.message + answer); });",
            &input(),
            |asked| {
                if asked.url.contains("no.") {
                    return Err("not allowed".into());
                }

                assert_eq!(asked.method, "POST");
                assert_eq!(asked.headers, vec![("A".to_string(), "b".to_string())]);
                assert_eq!(asked.body.as_deref(), Some("x"));

                Ok(ScriptResponse {
                    code: 200,
                    body: r#"{"ok":true}"#.into(),
                    ..ScriptResponse::default()
                })
            },
        )
        .unwrap();

        assert_eq!(left.error, None);
        assert_eq!(left.environment["one"].as_deref(), Some("true"));
        assert_eq!(left.environment["two"].as_deref(), Some("not allowedundefined"));
    }

    #[test]
    fn a_script_that_never_ends_is_stopped_and_what_it_wrote_is_kept() {
        let started = Instant::now();
        let left = run("console.log('before'); while (true) {}", &input(), nothing).unwrap();

        assert!(started.elapsed() < TIME * 2);
        assert_eq!(left.logs, vec!["before"]);
        assert!(left.error.unwrap().contains("2 seconds"));

        // nor one that is left to be done later
        let left = run(
            "const again = () => Promise.resolve().then(again); again();",
            &input(),
            nothing,
        )
        .unwrap();

        assert!(left.error.is_some());
    }

    #[test]
    fn a_script_that_takes_all_the_memory_fails() {
        let left = run(
            "const all = []; while (true) all.push('x'.repeat(1e6) + all.length);",
            &input(),
            nothing,
        );

        assert!(left.map_or(true, |left| left.error.is_some()));
    }

    #[test]
    fn a_script_has_nothing_of_the_machine() {
        let left = run(
            "console.log([typeof require, typeof process, typeof fetch, typeof std, typeof os, typeof __send, typeof __given].join());
             not.there();",
            &input(),
            nothing,
        )
        .unwrap();

        assert_eq!(left.logs[0], ["undefined"; 7].join(","));
        assert!(left.error.unwrap().contains("not"));

        let left = run("const = 1", &input(), nothing).unwrap();

        assert!(left.error.is_some());
    }
}
