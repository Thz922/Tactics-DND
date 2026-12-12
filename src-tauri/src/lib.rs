use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{Manager, RunEvent};

#[derive(Default)]
struct EngineState {
    url: Mutex<Option<String>>,
    error: Mutex<Option<String>>,
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
}

#[derive(Serialize)]
struct EngineStatus {
    url: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn engine_status(state: tauri::State<'_, EngineState>) -> EngineStatus {
    EngineStatus {
        url: state.url.lock().ok().and_then(|value| value.clone()),
        error: state.error.lock().ok().and_then(|value| value.clone()),
    }
}

fn arg_value(name: &str) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    for index in 0..args.len() {
        if args[index] == name {
            return args.get(index + 1).cloned();
        }
    }
    None
}

fn resolve_data_dir() -> PathBuf {
    if let Some(value) = arg_value("--data-dir") {
        return PathBuf::from(value);
    }

    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("com.tactical5e.dev")
}

/// 开发/冒烟用：TACTICAL5E_SEED 或 --seed 固定对局种子。
fn append_seed(command: &mut Command) {
    let seed = std::env::var("TACTICAL5E_SEED")
        .ok()
        .or_else(|| arg_value("--seed"));
    if let Some(seed) = seed {
        command.arg("--seed").arg(seed);
    }
}

fn spawn_engine(app: &tauri::AppHandle, data_dir: &Path, state: &EngineState) {
    let mut command = if cfg!(debug_assertions) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        let mut command = Command::new("node");
        command
            .current_dir(root)
            .arg("engine/main.ts")
            .arg("--mode")
            .arg("solo")
            .arg("--port")
            .arg("0")
            .arg("--headless")
            .arg("--parent-stdin")
            .arg("--data-dir")
            .arg(data_dir);
        append_seed(&mut command);
        command
    } else {
        let executable = app
            .path()
            .resource_dir()
            .map(|dir| dir.join("engine.exe"))
            .unwrap_or_else(|_| PathBuf::from("engine.exe"));

        if !executable.exists() {
            *state.error.lock().unwrap() =
                Some(format!("未找到打包的引擎：{}（SEA 打包尚未完成）", executable.display()));
            return;
        }

        let mut command = Command::new(executable);
        command
            .arg("--mode")
            .arg("solo")
            .arg("--port")
            .arg("0")
            .arg("--headless")
            .arg("--parent-stdin")
            .arg("--data-dir")
            .arg(data_dir);
        append_seed(&mut command);
        command
    };

    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            *state.error.lock().unwrap() = Some(format!("无法启动引擎：{error}"));
            return;
        }
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    *state.stdin.lock().unwrap() = child.stdin.take();
    *state.child.lock().unwrap() = Some(child);

    if let Some(stdout) = stdout {
        let handle = app.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(url) = line.strip_prefix("READY ") {
                    let state = handle.state::<EngineState>();
                    *state.url.lock().unwrap() = Some(url.trim().to_string());
                    println!("[engine] ready at {}", url.trim());
                } else {
                    println!("[engine] {line}");
                }
            }
            let state = handle.state::<EngineState>();
            *state.url.lock().unwrap() = None;
            let mut error = state.error.lock().unwrap();
            if error.is_none() {
                *error = Some("引擎进程已退出".to_string());
            }
        });
    }

    if let Some(stderr) = stderr {
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                eprintln!("[engine:err] {line}");
            }
        });
    }
}

fn stop_engine(state: &EngineState) {
    // 先关闭 stdin，让引擎走正常退出路径；再兜底 kill。
    *state.stdin.lock().unwrap() = None;
    if let Some(mut child) = state.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let data_dir = resolve_data_dir();
    let _ = std::fs::create_dir_all(&data_dir);
    let _ = std::fs::create_dir_all(data_dir.join("webview2"));

    // WebView2 在创建环境时读取该变量；必须在 Tauri 初始化前设置。
    // 此时尚未创建任何线程，设置进程环境变量是安全的。
    unsafe {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", data_dir.join("webview2"));
    }

    let setup_dir = data_dir.clone();

    let app = tauri::Builder::default()
        .manage(EngineState::default())
        .invoke_handler(tauri::generate_handler![engine_status])
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let state = app.state::<EngineState>();
            spawn_engine(app.handle(), &setup_dir, state.inner());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        if matches!(event, RunEvent::Exit) {
            let state = handle.state::<EngineState>();
            stop_engine(state.inner());
        }
    });
}
