// no console window next to the app on Windows release builds
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    // an agent telling what it is doing: no window, a line in a file and out
    if args.first().map(String::as_str) == Some(vektora_lib::agents::HOOK_COMMAND) {
        vektora_lib::agents::hook(&args[1..], vektora_lib::agents::hook_input);

        return;
    }

    // the status line of an agent: it hands what it is told of the usage to the app
    if args.first().map(String::as_str) == Some(vektora_lib::usage::USAGE_COMMAND) {
        print!(
            "{}",
            vektora_lib::usage::status_line(&args[1..], vektora_lib::agents::hook_input)
        );

        return;
    }

    // a request through the broker, or a command run with secrets: no window either.
    // `vektora-cli` does the same as a program of the console, which a shell waits for
    if let Some(code) = vektora_lib::cli::command(&args) {
        std::process::exit(code);
    }

    vektora_lib::run();
}
