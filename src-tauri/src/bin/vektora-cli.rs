//! The commands of Vektora as a program of the console: `vektora-cli http …` and
//! `vektora-cli run … -- command`.
//!
//! The app itself has a window, and a shell does not wait for a program with a
//! window: its prompt would come back before the answer, and the code the command
//! ended with would be lost. This one has no window, so a shell waits for it.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    std::process::exit(vektora_lib::cli::command(&args).unwrap_or_else(|| {
        eprintln!("{}", vektora_lib::cli::COMMANDS);

        2
    }));
}
