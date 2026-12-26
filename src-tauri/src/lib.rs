use std::collections::BTreeMap;
use std::io::{BufRead, BufReader};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{Manager, RunEvent};

const ROOM_DISCOVERY_PORT: u16 = 47891;
const ROOM_DISCOVERY_VERSION: u32 = 1;
const PLAYER_STATE_SCHEMA_VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CompletedCampaign {
    completed_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PlayerState {
    schema_version: u32,
    completed_campaigns: BTreeMap<String, CompletedCampaign>,
    rule_options: BTreeMap<String, BTreeMap<String, serde_json::Value>>,
}

impl PlayerState {
    fn default_state() -> Self {
        let mut rule_options = BTreeMap::new();
        rule_options.insert("2024".to_string(), BTreeMap::new());
        rule_options.insert("2014".to_string(), BTreeMap::new());
        Self {
            schema_version: PLAYER_STATE_SCHEMA_VERSION,
            completed_campaigns: BTreeMap::new(),
            rule_options,
        }
    }

    fn normalize(mut self) -> Self {
        if self.schema_version != PLAYER_STATE_SCHEMA_VERSION {
            return Self::default_state();
        }
        self.rule_options
            .entry("2024".to_string())
            .or_default();
        self.rule_options
            .entry("2014".to_string())
            .or_default();
        self
    }
}

fn player_state_path(data_dir: &Path) -> PathBuf {
    data_dir.join("player-state.json")
}

fn load_player_state_file(data_dir: &Path) -> PlayerState {
    let raw = match std::fs::read_to_string(player_state_path(data_dir)) {
        Ok(raw) => raw,
        Err(_) => return PlayerState::default_state(),
    };
    match serde_json::from_str::<PlayerState>(&raw) {
        Ok(state) => state.normalize(),
        Err(_) => PlayerState::default_state(),
    }
}

fn save_player_state_file(data_dir: &Path, state: &PlayerState) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|error| format!("无法创建数据目录：{error}"))?;
    let contents = serde_json::to_string_pretty(state)
        .map_err(|error| format!("无法序列化玩家状态：{error}"))?;
    let path = player_state_path(data_dir);
    let temp = data_dir.join("player-state.json.tmp");
    std::fs::write(&temp, contents.as_bytes())
        .map_err(|error| format!("无法写入玩家状态：{error}"))?;
    if std::fs::rename(&temp, &path).is_err() {
        let _ = std::fs::remove_file(&path);
        std::fs::rename(&temp, &path).map_err(|error| format!("无法保存玩家状态：{error}"))?;
    }
    Ok(())
}

struct EngineState {
    data_dir: PathBuf,
    player_state: Mutex<PlayerState>,
    url: Mutex<Option<String>>,
    error: Mutex<Option<String>>,
    room_code: Mutex<Option<String>>,
    seed: Mutex<Option<i64>>,
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
}

impl EngineState {
    fn new(data_dir: PathBuf) -> Self {
        let player_state = load_player_state_file(&data_dir);
        Self {
            data_dir,
            player_state: Mutex::new(player_state),
            url: Mutex::new(None),
            error: Mutex::new(None),
            room_code: Mutex::new(None),
            seed: Mutex::new(None),
            child: Mutex::new(None),
            stdin: Mutex::new(None),
        }
    }

    fn status(&self) -> EngineStatus {
        EngineStatus {
            url: self.url.lock().ok().and_then(|value| value.clone()),
            error: self.error.lock().ok().and_then(|value| value.clone()),
            room_code: self.room_code.lock().ok().and_then(|value| value.clone()),
            seed: self.seed.lock().ok().and_then(|value| *value),
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct EngineStatus {
    url: Option<String>,
    error: Option<String>,
    room_code: Option<String>,
    seed: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EngineConfig {
    mode: Option<String>,
    campaign_id: Option<String>,
    seed: Option<i64>,
    ruleset: Option<String>,
    port: Option<u16>,
    bind: Option<String>,
    room_code: Option<String>,
}

#[derive(Clone)]
struct EngineLaunch {
    mode: String,
    campaign_id: Option<String>,
    seed: Option<i64>,
    ruleset: Option<String>,
    port: Option<u16>,
    bind: Option<String>,
    room_code: Option<String>,
}

impl From<EngineConfig> for EngineLaunch {
    fn from(config: EngineConfig) -> Self {
        Self {
            mode: config.mode.unwrap_or_else(|| "solo".to_string()),
            campaign_id: config.campaign_id,
            seed: config.seed,
            ruleset: config.ruleset,
            port: config.port,
            bind: config.bind,
            room_code: config.room_code,
        }
    }
}

#[tauri::command]
fn engine_status(state: tauri::State<'_, EngineState>) -> EngineStatus {
    state.status()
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

fn pack_dir_for(resource_root: &Path) -> PathBuf {
    if let Ok(value) = std::env::var("TACTICS_DND_PACK_DIR") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    resource_root.join("packs").join("builtin").join("dnd_5e")
}

fn is_source_tree_run(root: &Path) -> bool {
    let Ok(root) = root.canonicalize() else {
        return false;
    };
    let Ok(exe) = std::env::current_exe().and_then(|path| path.canonicalize()) else {
        return false;
    };
    exe.starts_with(root.join("src-tauri").join("target"))
}

fn engine_command(app: &tauri::AppHandle) -> Result<Command, String> {
    let manifest_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    if is_source_tree_run(&manifest_root) {
        let root = manifest_root;
        let pack_dir = pack_dir_for(&root);
        if !pack_dir.join("pack.json").exists() {
            return Err(format!("未找到外置资源包：{}", pack_dir.display()));
        }
        let mut command = Command::new("node");
        command.current_dir(&root).arg("engine/main.ts");
        command.arg("--pack-dir").arg(pack_dir);
        Ok(command)
    } else {
        let resource_dir = app
            .path()
            .resource_dir()
            .map_err(|error| format!("无法定位应用资源目录：{error}"))?;
        let pack_dir = pack_dir_for(&resource_dir);
        if !pack_dir.join("pack.json").exists() {
            return Err(format!(
                "未找到外置资源包：{}（请确认 packs/builtin/dnd_5e 随应用一同安装）",
                pack_dir.display()
            ));
        }
        // 优先使用单文件 SEA 引擎；否则使用外置 Node 运行时 + main.cjs sidecar。
        let standalone = resource_dir.join("engine.exe");
        let mut command = if standalone.exists() {
            Command::new(standalone)
        } else {
            let engine_dir = resource_dir.join("engine");
            let runtime = engine_dir.join("engine.exe");
            let script = engine_dir.join("main.cjs");
            if !runtime.exists() || !script.exists() {
                return Err(format!(
                    "未找到打包的引擎：{} 或 {}",
                    runtime.display(),
                    script.display()
                ));
            }
            let mut command = Command::new(runtime);
            command.current_dir(&engine_dir);
            command.arg("main.cjs");
            command
        };
        command.arg("--pack-dir").arg(pack_dir);
        Ok(command)
    }
}

#[tauri::command]
fn engine_catalog(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let mut command = engine_command(&app)?;
    let output = command
        .arg("--catalog")
        .output()
        .map_err(|error| format!("无法读取引擎目录：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(if stderr.trim().is_empty() {
            "引擎目录读取失败".to_string()
        } else {
            stderr.trim().to_string()
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'))
        .ok_or_else(|| "引擎目录输出为空".to_string())?;
    serde_json::from_str(line).map_err(|error| format!("引擎目录 JSON 解析失败：{error}"))
}

fn normalize_local_url(url: &str) -> String {
    url.replace("://0.0.0.0:", "://127.0.0.1:")
        .replace("://[::]:", "://127.0.0.1:")
}

fn mark_process_stopped(state: &EngineState) {
    *state.url.lock().unwrap() = None;
    *state.room_code.lock().unwrap() = None;
    *state.seed.lock().unwrap() = None;
}

fn spawn_engine(
    app: &tauri::AppHandle,
    data_dir: &Path,
    state: &EngineState,
    options: EngineLaunch,
) -> Result<(), String> {
    let mode = if options.mode == "host" { "host" } else { "solo" };
    let mut command = engine_command(app)?;
    command
        .arg("--mode")
        .arg(mode)
        .arg("--port")
        .arg(options.port.unwrap_or(0).to_string())
        .arg("--bind")
        .arg(options.bind.as_deref().unwrap_or("127.0.0.1"))
        .arg("--headless")
        .arg("--parent-stdin")
        .arg("--data-dir")
        .arg(data_dir);
    if let Some(campaign_id) = options.campaign_id.as_deref().filter(|value| !value.is_empty()) {
        command.arg("--campaign").arg(campaign_id);
    }
    if let Some(seed) = options.seed {
        command.arg("--seed").arg(seed.to_string());
    }
    if let Some(ruleset) = options.ruleset.as_deref().filter(|value| !value.is_empty()) {
        command.arg("--ruleset").arg(ruleset);
    }
    if let Some(room_code) = options.room_code.as_deref().filter(|value| !value.is_empty()) {
        command.arg("--room-code").arg(room_code);
    }

    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let message = format!("无法启动引擎：{error}");
            *state.error.lock().unwrap() = Some(message.clone());
            return Err(message);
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
                    let connect_url = normalize_local_url(url.trim());
                    *state.url.lock().unwrap() = Some(connect_url.clone());
                    println!("[engine] ready at {}", connect_url);
                } else if let Some(rest) = line.strip_prefix("ROOM ") {
                    let tokens: Vec<&str> = rest.split_whitespace().collect();
                    let state = handle.state::<EngineState>();
                    for pair in tokens.windows(2) {
                        match pair[0] {
                            "SEED" => {
                                if let Ok(seed) = pair[1].parse::<i64>() {
                                    *state.seed.lock().unwrap() = Some(seed);
                                }
                            }
                            _ => {}
                        }
                    }
                    if let Some(code) = tokens.first() {
                        *state.room_code.lock().unwrap() = Some((*code).to_string());
                    }
                } else {
                    println!("[engine] {line}");
                }
            }
            let state = handle.state::<EngineState>();
            mark_process_stopped(&state);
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

    Ok(())
}

fn stop_engine_inner(state: &EngineState) {
    // 先关闭 stdin，让引擎走正常退出路径；再兜底 kill。
    *state.stdin.lock().unwrap() = None;
    if let Some(mut child) = state.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    mark_process_stopped(state);
    *state.error.lock().unwrap() = None;
}

#[tauri::command]
fn start_engine(
    app: tauri::AppHandle,
    state: tauri::State<'_, EngineState>,
    config: EngineConfig,
) -> Result<EngineStatus, String> {
    let options: EngineLaunch = config.into();
    if options.mode != "solo" && options.mode != "host" {
        return Err(format!("不支持的引擎模式：{}", options.mode));
    }
    let inner = state.inner();
    stop_engine_inner(inner);
    *inner.error.lock().unwrap() = None;
    if spawn_engine(&app, &inner.data_dir, inner, options).is_err() {
        return Ok(inner.status());
    }
    Ok(inner.status())
}

#[tauri::command]
fn stop_engine(state: tauri::State<'_, EngineState>) {
    stop_engine_inner(state.inner());
}

fn detect_local_ip() -> Option<IpAddr> {
    UdpSocket::bind("0.0.0.0:0")
        .and_then(|socket| {
            socket.connect("8.8.8.8:80")?;
            socket.local_addr()
        })
        .ok()
        .map(|address| address.ip())
}

#[tauri::command]
fn local_ip() -> String {
    detect_local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|| "127.0.0.1".to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoomDiscoveryReply {
    magic: String,
    version: u32,
    room_code: String,
    ws_port: u16,
    #[allow(dead_code)]
    protocol_version: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResolvedRoom {
    room_code: String,
    url: String,
}

fn normalize_room_code(input: &str) -> Result<String, String> {
    let code: String = input
        .trim()
        .to_uppercase()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect();
    if code.len() != 4 {
        return Err("房间号必须为 4 位字母或数字".to_string());
    }
    Ok(code)
}

fn discovery_targets() -> Vec<SocketAddr> {
    let port = ROOM_DISCOVERY_PORT;
    let mut targets = vec![
        SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), port),
    ];
    if let Some(IpAddr::V4(ip)) = detect_local_ip() {
        if !ip.is_loopback() {
            let octets = ip.octets();
            let subnet_broadcast = Ipv4Addr::new(octets[0], octets[1], octets[2], 255);
            let address = SocketAddr::new(IpAddr::V4(subnet_broadcast), port);
            if !targets.contains(&address) {
                targets.push(address);
            }
        }
    }
    targets
}

#[tauri::command]
fn resolve_room(room_code: String) -> Result<ResolvedRoom, String> {
    use std::time::Instant;

    let code = normalize_room_code(&room_code)?;
    let socket = UdpSocket::bind("0.0.0.0:0")
        .map_err(|error| format!("无法创建房间发现套接字：{error}"))?;
    socket
        .set_broadcast(true)
        .map_err(|error| format!("无法开启局域网广播：{error}"))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(180)))
        .map_err(|error| format!("无法设置房间发现超时：{error}"))?;

    let query = serde_json::json!({
        "magic": "tactical5e.discover",
        "version": ROOM_DISCOVERY_VERSION,
        "roomCode": code,
    })
    .to_string();
    let targets = discovery_targets();
    let deadline = Instant::now() + Duration::from_millis(2200);
    let mut buffer = [0u8; 2048];

    loop {
        for target in &targets {
            let _ = socket.send_to(query.as_bytes(), target);
        }
        match socket.recv_from(&mut buffer) {
            Ok((length, source)) => {
                let raw = &buffer[..length];
                let parsed = serde_json::from_slice::<RoomDiscoveryReply>(raw);
                if let Ok(reply) = parsed {
                    if reply.magic == "tactical5e.room"
                        && reply.version == ROOM_DISCOVERY_VERSION
                        && reply.room_code == code
                    {
                        let host = if source.ip().is_unspecified() {
                            IpAddr::V4(Ipv4Addr::LOCALHOST)
                        } else {
                            source.ip()
                        };
                        let url = match host {
                            IpAddr::V4(ipv4) => format!("ws://{ipv4}:{}", reply.ws_port),
                            IpAddr::V6(ipv6) => format!("ws://[{ipv6}]:{}", reply.ws_port),
                        };
                        return Ok(ResolvedRoom {
                            room_code: code,
                            url,
                        });
                    }
                }
            }
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock
                        | std::io::ErrorKind::TimedOut
                        | std::io::ErrorKind::ConnectionReset
                        | std::io::ErrorKind::ConnectionAborted
                        | std::io::ErrorKind::ConnectionRefused
                ) =>
            {
                // 本轮未收到回复（或广播触发 ICMP 端口不可达），继续重试直到超时。
            }
            Err(error) => return Err(format!("读取房间发现回复失败：{error}")),
        }
        if Instant::now() >= deadline {
            break;
        }
    }

    Err(format!(
        "未在本机/局域网找到房间 {code}；跨网络加入需要内网穿透（当前搁置）"
    ))
}

fn current_player_state(state: &EngineState) -> PlayerState {
    state
        .player_state
        .lock()
        .map(|value| value.clone())
        .unwrap_or_else(|_| PlayerState::default_state())
}

#[tauri::command]
fn load_player_state(state: tauri::State<'_, EngineState>) -> PlayerState {
    current_player_state(state.inner())
}

fn persist_player_state(
    state: &EngineState,
    next: PlayerState,
) -> Result<PlayerState, String> {
    let normalized = next.normalize();
    save_player_state_file(&state.data_dir, &normalized)?;
    if let Ok(mut guard) = state.player_state.lock() {
        *guard = normalized.clone();
    }
    Ok(normalized)
}

#[tauri::command]
fn mark_campaign_completed(
    state: tauri::State<'_, EngineState>,
    campaign_id: String,
) -> Result<PlayerState, String> {
    let id = campaign_id.trim();
    if id.is_empty() || id.len() > 256 {
        return Err("战役 id 无效".to_string());
    }
    let mut next = current_player_state(state.inner());
    let completed_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| format!("unix:{}", duration.as_secs()))
        .unwrap_or_else(|_| "unix:0".to_string());
    next.completed_campaigns.insert(
        id.to_string(),
        CompletedCampaign { completed_at },
    );
    persist_player_state(state.inner(), next)
}

#[tauri::command]
fn reset_campaign_completion(
    state: tauri::State<'_, EngineState>,
    campaign_id: String,
) -> Result<PlayerState, String> {
    let id = campaign_id.trim();
    if id.is_empty() || id.len() > 256 {
        return Err("战役 id 无效".to_string());
    }
    let mut next = current_player_state(state.inner());
    next.completed_campaigns.remove(id);
    persist_player_state(state.inner(), next)
}

#[tauri::command]
fn set_rule_option(
    state: tauri::State<'_, EngineState>,
    ruleset: String,
    option_id: String,
    value: serde_json::Value,
) -> Result<PlayerState, String> {
    let ruleset_key = ruleset.trim();
    let option_key = option_id.trim();
    if ruleset_key.is_empty() || ruleset_key.len() > 32 {
        return Err("规则集 id 无效".to_string());
    }
    if option_key.is_empty() || option_key.len() > 128 {
        return Err("规则选项 id 无效".to_string());
    }
    let valid_value = match &value {
        serde_json::Value::Bool(_) => true,
        serde_json::Value::Number(number) => number.as_f64().is_some_and(|n| n.is_finite()),
        serde_json::Value::String(text) => text.len() <= 256,
        _ => false,
    };
    if !valid_value {
        return Err("规则选项值必须为布尔、数字或短字符串".to_string());
    }
    let mut next = current_player_state(state.inner());
    next.rule_options
        .entry(ruleset_key.to_string())
        .or_default()
        .insert(option_key.to_string(), value);
    persist_player_state(state.inner(), next)
}

#[tauri::command]
fn save_replay(
    state: tauri::State<'_, EngineState>,
    file_name: String,
    contents: String,
) -> Result<String, String> {
    let directory = state.data_dir.join("exports").join("replays");
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("无法创建回放目录：{error}"))?;
    let filtered: String = file_name
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
        .collect();
    let trimmed = filtered.trim_start_matches('.');
    let base = if trimmed.is_empty() {
        "replay.json".to_string()
    } else if trimmed.ends_with(".json") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.json")
    };
    let path = directory.join(base);
    std::fs::write(&path, contents.as_bytes())
        .map_err(|error| format!("无法写入回放文件：{error}"))?;
    Ok(path.display().to_string())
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
        .manage(EngineState::new(data_dir))
        .invoke_handler(tauri::generate_handler![
            engine_status,
            engine_catalog,
            start_engine,
            stop_engine,
            local_ip,
            save_replay,
            resolve_room,
            load_player_state,
            mark_campaign_completed,
            reset_campaign_completion,
            set_rule_option
        ])
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // 新 UI 默认在主菜单选择关卡/模式后再启动引擎；保留环境变量兼容旧冒烟。
            if std::env::var("TACTICAL5E_AUTOSTART").ok().as_deref() == Some("1") {
                let seed = std::env::var("TACTICAL5E_SEED")
                    .ok()
                    .or_else(|| arg_value("--seed"))
                    .and_then(|value| value.parse::<i64>().ok());
                let options = EngineLaunch {
                    mode: "solo".to_string(),
                    campaign_id: arg_value("--campaign"),
                    seed,
                    ruleset: None,
                    port: None,
                    bind: None,
                    room_code: None,
                };
                let state = app.state::<EngineState>();
                let _ = spawn_engine(app.handle(), &setup_dir, state.inner(), options);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        if matches!(event, RunEvent::Exit) {
            let state = handle.state::<EngineState>();
            stop_engine_inner(state.inner());
        }
    });
}
