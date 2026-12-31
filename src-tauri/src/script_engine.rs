//! Runs JavaScript of the person in an engine with nothing around it: no files, no
//! network, no clock to wait on. What a script may do outside goes through the one
//! function it is lent. It is stopped when it takes too long or too much memory.
//!
//! A prelude makes of that function what the script sees. It is given JSON in
//! `__given`, starts the script (`__script`) in `__start()`, and tells what it left, as
//! JSON, in `__finish()`.

use std::cell::Cell;
use std::fmt::Display;
use std::rc::Rc;
use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, Context, Function, Runtime};

const MEMORY: usize = 32 * 1024 * 1024;
const STACK: usize = 512 * 1024;

/// A script to run.
pub struct Job<'a> {
    /// What is run before it, to give it what it sees.
    pub prelude: &'a str,
    pub script: &'a str,
    /// What it is given, as JSON.
    pub given: String,
    /// How long it may take. What it waits for outside does not count.
    pub time: Duration,
}

/// How a script went.
pub struct Ran {
    /// What `__finish()` told; nothing when there was no memory left to tell it.
    pub left: Option<String>,
    /// Whether something it left for later failed.
    pub is_broken: bool,
    /// Whether it took too long.
    pub is_stopped: bool,
}

fn broken(error: &dyn Display) -> String {
    format!("the script engine: {error}")
}

/// Runs a script. `outside` is what it may do besides its own work: it is given a text
/// and answers another, both of them JSON.
pub fn run(job: &Job, outside: impl Fn(String) -> String + 'static) -> Result<Ran, String> {
    let runtime = Runtime::new().map_err(|error| broken(&error))?;

    runtime.set_memory_limit(MEMORY);
    runtime.set_max_stack_size(STACK);

    // the time it waits for something outside is not time of the script
    let deadline = Rc::new(Cell::new(Instant::now() + job.time));
    let limit = deadline.clone();
    let is_late = Rc::new(Cell::new(false));
    let late = is_late.clone();

    runtime.set_interrupt_handler(Some(Box::new(move || {
        let over = Instant::now() > limit.get();

        if over {
            late.set(true);
        }

        over
    })));

    let context = Context::full(&runtime).map_err(|error| broken(&error))?;
    let ask = move |text: String| -> String {
        let started = Instant::now();
        let answer = outside(text);

        deadline.set(deadline.get() + started.elapsed());

        answer
    };
    let prepared: Result<(), String> = context.with(|ctx| {
        let globals = ctx.globals();

        globals
            .set(
                "__send",
                Function::new(ctx.clone(), ask).map_err(|error| broken(&error))?,
            )
            .map_err(|error| broken(&error))?;
        globals
            .set("__given", job.given.as_str())
            .map_err(|error| broken(&error))?;
        ctx.eval::<(), _>(job.prelude)
            .catch(&ctx)
            .map_err(|error| broken(&error))?;
        globals
            .set("__script", job.script)
            .map_err(|error| broken(&error))?;
        ctx.eval::<(), _>("__start()")
            .catch(&ctx)
            .map_err(|error| broken(&error))
    });

    prepared.or_else(|error| if is_late.get() { Ok(()) } else { Err(error) })?;

    // what it left to be done after something: each promise that settled
    let mut is_broken = false;

    while !is_late.get() && context.with(|ctx| ctx.drain_jobs().is_err()) {
        is_broken = true;
    }

    let is_stopped = is_late.get();

    // it may have used all its time and memory: what it left is read with some more
    runtime.set_interrupt_handler(None);
    runtime.set_memory_limit(MEMORY * 2);

    let left: Result<String, _> = context.with(|ctx| ctx.eval("__finish()"));

    Ok(Ran {
        left: left.ok(),
        is_broken,
        is_stopped,
    })
}
