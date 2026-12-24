//! Single-request stdio worker bundled with the VS Code extension.
use mathlidelux_core::editor_bridge;
use serde_json::{json, Value};
use std::io::{self, BufRead, Read};

fn request() -> Result<Value, String> {
    let mut line = String::new();
    io::stdin()
        .lock()
        .take(32 * 1024 * 1024)
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    if !line.ends_with('\n') {
        return Err("Incomplete request or input larger than 32 MiB.".into());
    }
    let input = serde_json::from_str(&line).map_err(|e| e.to_string())?;
    let job = editor_bridge::Job::default();
    let stop = job.clone();
    // The host keeps stdin open until completion. Closing it also handles a crashed host.
    std::thread::spawn(move || {
        let _ = io::stdin().read(&mut [0]);
        stop.cancel();
    });
    job.execute(&input)
}

fn main() {
    let response = match request() {
        Ok(result) => json!({"result":result}),
        Err(error) => json!({"error":error}),
    };
    println!("{response}");
}
