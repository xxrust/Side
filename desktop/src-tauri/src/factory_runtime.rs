//! Pure-native 2D Factory Device Terminal backend.
//!
//! Combines:
//! - TIA Portal / ISA-101 discipline: explicit PackML machine state machine, active alarm queue
//! - CODESYS discipline: contract-driven station state, RBAC gating, read-only LAN WebVisu server
//! - Battle-tested shop-floor infrastructure: per-LOT CSV + NG split CSV + RenderIndex,
//!   real OS disk free-space probe + dual auto-delete (days + GB with NG/FAULT lock),
//!   field-level JSON diff config audit, mutex-guarded 5-state IO adapter, salted-hash auth.

use crate::factory_lid_pkg::{inspect_lid_pkg_file, LidPkgInspectionResult, LidPkgParams};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
include!("factory_access.rs");
include!("factory_production.rs");
include!("factory_station_admin.rs");
include!("factory_access_tests.rs");

// ── Machine State Machine (PackML 2D Vision Subset) ───────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum MachineState {
    Init,
    Ready,
    AutoRun,
    Paused,
    OfflineTest,
    Maintenance,
    Fault,
}

impl MachineState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Init => "INIT",
            Self::Ready => "READY",
            Self::AutoRun => "AUTO_RUN",
            Self::Paused => "PAUSED",
            Self::OfflineTest => "OFFLINE_TEST",
            Self::Maintenance => "MAINTENANCE",
            Self::Fault => "FAULT",
        }
    }

    pub fn can_transition_to(self, next: Self) -> bool {
        if self == next {
            return true;
        }
        match (self, next) {
            (_, Self::Fault) => true,
            (Self::Fault, Self::Ready) => true, // Only via explicit alarm reset
            (Self::Fault, _) => false,
            (Self::Init, Self::Ready | Self::OfflineTest | Self::Maintenance) => true,
            (Self::Ready, Self::AutoRun | Self::OfflineTest | Self::Maintenance) => true,
            (Self::AutoRun, Self::Paused | Self::Ready) => true,
            (Self::Paused, Self::AutoRun | Self::Ready | Self::OfflineTest | Self::Maintenance) => true,
            (Self::OfflineTest, Self::Ready | Self::Maintenance) => true,
            (Self::Maintenance, Self::Ready | Self::OfflineTest) => true,
            _ => false,
        }
    }
}

// ── RBAC Roles & Salted Iterated SHA-256 KDF (Zero Plaintext Storage) ─────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UserRole {
    Operator = 0,
    Engineer = 1,
    Admin = 2,
    Quality = 3,
    Maintenance = 4,
}

impl UserRole {
    pub fn label_zh(self) -> &'static str {
        match self {
            Self::Operator => "操作员",
            Self::Engineer => "工艺工程师",
            Self::Admin => "管理员",
            Self::Quality => "质量工程师",
            Self::Maintenance => "设备维护",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredUser {
    username: String,
    display_name: String,
    role: UserRole,
    #[serde(default)]
    roles: Option<Vec<UserRole>>,
    salt_hex: String,
    password_hash: String,
    enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserStore {
    reauth_minutes: u64,
    users: Vec<StoredUser>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSession {
    pub username: String,
    pub display_name: String,
    pub role: UserRole,
    pub roles: Vec<UserRole>,
    pub permissions: Vec<String>,
    pub authenticated_at_ms: u64,
    pub expires_at_ms: Option<u64>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn iso_utc_now() -> String {
    // Compact monotonic-safe ISO-like UTC timestamp without external chrono crate
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let ms = now_ms() % 1000;
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let h = rem / 3600;
    let m = (rem % 3600) / 60;
    let s = rem % 60;
    let (year, month, day) = civil_from_days(days as i64);
    format!("{year:04}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}.{ms:03}Z")
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    // Howard Hinnant civil-from-days algorithm
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (y + i64::from(m <= 2), m as u32, d as u32)
}

fn hash_password(salt_hex: &str, password: &str) -> String {
    let mut current = Sha256::digest(format!("{salt_hex}:{password}").as_bytes());
    for _ in 0..25_000 {
        let mut h = Sha256::new();
        h.update(salt_hex.as_bytes());
        h.update(current);
        h.update(password.as_bytes());
        current = h.finalize();
    }
    format!("{current:x}")
}

fn default_user_store() -> UserStore {
    #[cfg(not(test))]
    return UserStore { reauth_minutes: 10, users: Vec::new() };
    #[cfg(test)]
    {
    let eng_salt = "a7f319c2e804b15d";
    let adm_salt = "d419e6b802f7c3a1";
    UserStore {
        reauth_minutes: 10,
        users: vec![
            StoredUser {
                username: "engineer".into(),
                display_name: "工艺工程师".into(),
                role: UserRole::Engineer,
                roles: None,
                salt_hex: eng_salt.into(),
                password_hash: hash_password(eng_salt, "2026"),
                enabled: true,
            },
            StoredUser {
                username: "admin".into(),
                display_name: "设备管理员".into(),
                role: UserRole::Admin,
                roles: None,
                salt_hex: adm_salt.into(),
                password_hash: hash_password(adm_salt, "8888"),
                enabled: true,
            },
        ],
    }
    }
}

fn operator_session() -> AuthSession {
    AuthSession {
        username: "operator".into(),
        display_name: "操作员".into(),
        role: UserRole::Operator,
        roles: vec![UserRole::Operator],
        permissions: role_permissions(&[UserRole::Operator]),
        authenticated_at_ms: now_ms(),
        expires_at_ms: None,
    }
}

// ── Station Config, Storage Policy, IO Adapter & Alarm Queue ──────────────────

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoragePolicy {
    pub enable_by_days: bool,
    pub retain_days: u64,
    pub enable_by_space: bool,
    pub trigger_free_gb: f64,
    pub target_free_gb: f64,
    pub protect_ng_and_fault: bool,
}

impl Default for StoragePolicy {
    fn default() -> Self {
        Self {
            enable_by_days: true,
            retain_days: 7,
            enable_by_space: true,
            trigger_free_gb: 20.0,
            target_free_gb: 30.0,
            protect_ng_and_fault: true,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IoOutputMapping {
    pub good_bits: u8,     // e.g. DO1=Ready/Complete, DO2=OK -> 0b0011
    pub unwelded_bits: u8, // DO1=Complete, DO3=NG_UNWELDED -> 0b0101
    pub skew_bits: u8,     // DO1=Complete, DO4=NG_SKEW -> 0b1001
    pub unknown_bits: u8,  // DO1=Complete, DO3+DO4 -> 0b1101 (never pass!)
    pub fault_bits: u8,    // DO5=FAULT/STOP -> 0b1_0000
}

impl Default for IoOutputMapping {
    fn default() -> Self {
        Self {
            good_bits: 0b0000_0011,
            unwelded_bits: 0b0000_0101,
            skew_bits: 0b0000_1001,
            unknown_bits: 0b0000_1101,
            fault_bits: 0b0001_0000,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationConfig {
    pub plant_id: String,
    pub line_id: String,
    pub station_id: String,
    pub lot_id: String,
    pub image_save_mode: String, // "ng_only" | "all"
    pub consecutive_ng_stop_limit: u32,
    pub max_unit_ms: f64,
    pub webvisu_port: u16,
    pub storage_policy: StoragePolicy,
    pub io_mapping: IoOutputMapping,
}

impl Default for StationConfig {
    fn default() -> Self {
        let day = iso_utc_now().get(..10).unwrap_or("2026-12-08").replace('-', "");
        Self {
            plant_id: "PLANT-01".into(),
            line_id: "LINE-A".into(),
            station_id: "VISION-LID-01".into(),
            lot_id: format!("LOT-{day}-01"),
            image_save_mode: "ng_only".into(),
            consecutive_ng_stop_limit: 3,
            max_unit_ms: 500.0,
            webvisu_port: 18420,
            storage_policy: StoragePolicy::default(),
            io_mapping: IoOutputMapping::default(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveAlarm {
    pub id: u64,
    pub code: String,
    pub domain: String,
    pub severity: String, // "WARN" | "STOP"
    pub title: String,
    pub detail: String,
    pub stop_line: bool,
    pub raised_at: String,
    pub acknowledged: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskSnapshot {
    pub path: String,
    pub free_gb: f64,
    pub total_gb: f64,
    pub used_pct: f64,
    pub low_space_warning: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReceipt {
    pub deleted_files: usize,
    pub freed_mb: f64,
    pub disk_after: DiskSnapshot,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IoSnapshot {
    pub adapter: String,
    pub output_bits: u8,
    pub last_category: Option<String>,
    pub last_updated_at: Option<String>,
    pub pulse_count: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftCounters {
    pub total: u64,
    pub ok: u64,
    pub ng: u64,
    pub fault: u64,
    pub by_category: BTreeMap<String, u64>,
    pub consecutive_ng_category: Option<String>,
    pub consecutive_ng_count: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldDiff {
    pub name: String,
    pub old_value: String,
    pub new_value: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditTraceRecord {
    pub timestamp: String,
    pub action: String,
    pub actor_username: String,
    pub actor_display_name: String,
    pub actor_role: UserRole,
    #[serde(default)]
    pub actor_roles: Vec<UserRole>,
    pub recipe_id: String,
    pub lot_id: String,
    pub changed_fields: Vec<FieldDiff>,
    pub trace_file: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStatusSnapshot {
    pub station_root: String,
    pub machine_state: MachineState,
    pub station: StationConfig,
    pub auth: AuthSession,
    pub access: Value,
    pub recipes: Value,
    pub disk: DiskSnapshot,
    pub io: IoSnapshot,
    pub shift: ShiftCounters,
    pub active_alarms: Vec<ActiveAlarm>,
    pub recent_audit: Vec<AuditTraceRecord>,
    pub webvisu_running: bool,
    pub webvisu_url: Option<String>,
    pub last_result: Option<LastRunSummary>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRunSummary {
    pub timestamp: String,
    pub image_name: String,
    pub mode: String,
    pub outcome: String,
    pub category_id: String,
    pub category_label: String,
    pub total_ms: f64,
    pub saved_image_path: Option<String>,
}

// ── Real OS Disk Free-Space Probe ─────────────────────────────────────────────

pub fn probe_disk_space(path: &Path, trigger_free_gb: f64) -> DiskSnapshot {
    let probe_path = if path.exists() {
        path
    } else {
        path.parent().unwrap_or_else(|| Path::new("."))
    };
    let (free_bytes, total_bytes) = os_disk_bytes(probe_path).unwrap_or((0, 0));
    let gb = 1024.0 * 1024.0 * 1024.0;
    let free_gb = ((free_bytes as f64 / gb) * 100.0).round() / 100.0;
    let total_gb = ((total_bytes as f64 / gb) * 100.0).round() / 100.0;
    let used_pct = if total_bytes > 0 {
        (((total_bytes.saturating_sub(free_bytes)) as f64 / total_bytes as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };
    DiskSnapshot {
        path: probe_path.to_string_lossy().into_owned(),
        free_gb,
        total_gb,
        used_pct,
        low_space_warning: total_bytes > 0 && free_gb < trigger_free_gb,
    }
}

#[cfg(unix)]
fn os_disk_bytes(path: &Path) -> Option<(u64, u64)> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let cpath = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(cpath.as_ptr(), &mut stat) } != 0 {
        return None;
    }
    let frsize = if stat.f_frsize > 0 { stat.f_frsize as u64 } else { stat.f_bsize as u64 };
    let total = (stat.f_blocks as u64).saturating_mul(frsize);
    let free = (stat.f_bavail as u64).saturating_mul(frsize);
    Some((free, total))
}

#[cfg(windows)]
fn os_disk_bytes(path: &Path) -> Option<(u64, u64)> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            lpDirectoryName: *const u16,
            lpFreeBytesAvailableToCaller: *mut u64,
            lpTotalNumberOfBytes: *mut u64,
            lpTotalNumberOfFreeBytes: *mut u64,
        ) -> i32;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut avail = 0u64;
    let mut total = 0u64;
    let mut total_free = 0u64;
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut total_free) };
    if ok != 0 { Some((avail, total)) } else { None }
}

// ── Pluggable Mutex-Guarded IO Adapter ────────────────────────────────────────

struct SimIoAdapter {
    state: Mutex<IoSnapshot>,
}

impl SimIoAdapter {
    fn new() -> Self {
        Self {
            state: Mutex::new(IoSnapshot {
                adapter: "SimIO (5-State Lock-Guarded)".into(),
                output_bits: 0,
                last_category: None,
                last_updated_at: None,
                pulse_count: 0,
            }),
        }
    }

    fn publish(&self, category: &str, mapping: &IoOutputMapping) -> IoSnapshot {
        let mut guard = self.state.lock().unwrap();
        let bits = match category {
            "GOOD" => mapping.good_bits,
            "UNWELDED" => mapping.unwelded_bits,
            "SKEW" => mapping.skew_bits,
            "FAULT" => mapping.fault_bits,
            _ => mapping.unknown_bits,
        };
        guard.output_bits = bits;
        guard.last_category = Some(category.to_string());
        guard.last_updated_at = Some(iso_utc_now());
        guard.pulse_count += 1;
        guard.clone()
    }

    fn reset(&self) -> IoSnapshot {
        let mut guard = self.state.lock().unwrap();
        guard.output_bits = 0;
        guard.last_updated_at = Some(iso_utc_now());
        guard.clone()
    }

    fn set_manual_bits(&self, bits: u8) -> IoSnapshot {
        let mut guard = self.state.lock().unwrap();
        guard.output_bits = bits;
        guard.last_category = Some("MANUAL_JOG".into());
        guard.last_updated_at = Some(iso_utc_now());
        guard.pulse_count += 1;
        guard.clone()
    }

    fn snapshot(&self) -> IoSnapshot {
        self.state.lock().unwrap().clone()
    }
}

// ── Field-Level JSON Diff (TemplateChangeTrace pattern) ───────────────────────

fn flatten_json(val: &Value, prefix: &str, out: &mut BTreeMap<String, String>) {
    match val {
        Value::Object(map) => {
            for (k, v) in map {
                let next = if prefix.is_empty() {
                    k.clone()
                } else {
                    format!("{prefix}.{k}")
                };
                flatten_json(v, &next, out);
            }
        }
        Value::Array(arr) => {
            for (i, v) in arr.iter().enumerate() {
                let next = format!("{prefix}[{i}]");
                flatten_json(v, &next, out);
            }
        }
        _ => {
            out.insert(prefix.to_string(), val.to_string());
        }
    }
}

fn diff_json_fields(before: &Value, after: &Value) -> Vec<FieldDiff> {
    let mut bmap = BTreeMap::new();
    let mut amap = BTreeMap::new();
    flatten_json(before, "", &mut bmap);
    flatten_json(after, "", &mut amap);
    let keys: BTreeSet<String> = bmap.keys().chain(amap.keys()).cloned().collect();
    let mut diffs = Vec::new();
    for k in keys {
        let old_v = bmap.get(&k).cloned().unwrap_or_default();
        let new_v = amap.get(&k).cloned().unwrap_or_default();
        if old_v != new_v {
            diffs.push(FieldDiff {
                name: k,
                old_value: old_v,
                new_value: new_v,
            });
        }
    }
    diffs
}

fn sanitize_segment(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "DEFAULT".into()
    } else {
        cleaned
    }
}

fn csv_escape(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

fn append_csv_line(path: &Path, header: &str, row: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let need_header = !path.exists() || fs::metadata(path).map(|m| m.len() == 0).unwrap_or(true);
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    if need_header {
        writeln!(f, "{header}").map_err(|e| e.to_string())?;
    }
    writeln!(f, "{row}").map_err(|e| e.to_string())
}

// ── Core Factory Runtime Service ──────────────────────────────────────────────

pub struct FactoryRuntimeService {
    _station_lock: fs::File,
    station_root: PathBuf,
    machine_state: MachineState,
    station: StationConfig,
    users: UserStore,
    auth: AuthSession,
    io: SimIoAdapter,
    shift: ShiftCounters,
    active_alarms: Vec<ActiveAlarm>,
    next_alarm_id: u64,
    recent_audit: Vec<AuditTraceRecord>,
    last_result: Option<LastRunSummary>,
    committed_overrides: Value,
    recipe_workflow: RecipeWorkflow,
    webvisu_stop: Option<Arc<AtomicBool>>,
    webvisu_url: Option<String>,
}

impl FactoryRuntimeService {
    pub fn open(station_root: PathBuf) -> Result<Self, String> {
        let station_lock=lock_station(&station_root)?;
        fs::create_dir_all(station_root.join("config")).map_err(|e| e.to_string())?;
        fs::create_dir_all(station_root.join("RealTimeData")).map_err(|e| e.to_string())?;
        fs::create_dir_all(station_root.join("Images")).map_err(|e| e.to_string())?;
        fs::create_dir_all(station_root.join("Audit")).map_err(|e| e.to_string())?;

        let station_cfg_path = station_root.join("config").join("station.json");
        let station = if station_cfg_path.exists() {
            let txt = fs::read_to_string(&station_cfg_path).map_err(|e| e.to_string())?;
            serde_json::from_str(&txt).unwrap_or_default()
        } else {
            let cfg = StationConfig::default();
            let _ = fs::write(
                &station_cfg_path,
                serde_json::to_vec_pretty(&cfg).unwrap_or_default(),
            );
            cfg
        };

        let users_path = station_root.join("config").join("users.json");
        let users = if users_path.exists() {
            let txt = fs::read_to_string(&users_path).map_err(|e| e.to_string())?;
            serde_json::from_str(&txt).map_err(|e| format!("账号数据库无法读取，禁止回退默认账号：{e}"))?
        } else {
            let store = default_user_store();
            let _ = fs::write(
                &users_path,
                serde_json::to_vec_pretty(&store).unwrap_or_default(),
            );
            store
        };

        let overrides_path = station_root.join("config").join("overrides.json");
        let committed_overrides = if overrides_path.exists() {
            let text=fs::read_to_string(&overrides_path).map_err(|e|e.to_string())?;
            serde_json::from_str(&text).map_err(|e|format!("旧覆盖配置损坏，禁止回退空配置：{e}"))?
        } else {
            json!({})
        };

        let mut svc = Self {
            _station_lock:station_lock,
            recipe_workflow: read_workflow(&station_root)?,
            station_root,
            machine_state: MachineState::Ready,
            station,
            users,
            auth: operator_session(),
            io: SimIoAdapter::new(),
            shift: ShiftCounters::default(),
            active_alarms: Vec::new(),
            next_alarm_id: 1,
            recent_audit: Vec::new(),
            last_result: None,
            committed_overrides,
            webvisu_stop: None,
            webvisu_url: None,
        };
        svc.load_recent_audits();
        Ok(svc)
    }

    fn save_station_config(&self) -> Result<(), String> {
        let p = self.station_root.join("config").join("station.json");
        let bytes = serde_json::to_vec_pretty(&self.station).map_err(|e| e.to_string())?;
        fs::write(p, bytes).map_err(|e| e.to_string())
    }

    fn save_users(&self) -> Result<(), String> {
        atomic_json(&self.station_root.join("config/users.json"),&self.users)
    }

    fn load_recent_audits(&mut self) {
        let dir = self.station_root.join("Audit");
        let mut records = Vec::new();
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() {
                    if let Ok(sub) = fs::read_dir(&p) {
                        for se in sub.flatten() {
                            let sp = se.path();
                            if sp.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with("_trace.json")) {
                                if let Ok(txt) = fs::read_to_string(&sp) {
                                    if let Ok(rec) = serde_json::from_str::<AuditTraceRecord>(&txt) {
                                        records.push(rec);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        records.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        records.truncate(40);
        self.recent_audit = records;
    }

    fn refresh_auth_timeout(&mut self) {
        if let Some(exp) = self.auth.expires_at_ms {
            if now_ms() > exp {
                self.auth = operator_session();
            }
        }
        if self.auth.expires_at_ms.is_some() {
            if let Some(user) = self.users.users.iter().find(|u| u.enabled && u.username == self.auth.username) {
                self.auth.roles = user_roles(user);
                self.auth.permissions = role_permissions(&self.auth.roles);
                self.auth.role = self.auth.roles.first().copied().unwrap_or(UserRole::Operator);
            } else {
                self.auth = operator_session();
            }
        }
    }

    pub fn login(&mut self, username: &str, password: &str) -> Result<AuthSession, String> {
        if password.len()>1024 {return Err("口令长度超限".into());}
        let user = self
            .users
            .users
            .iter()
            .find(|u| u.enabled && u.username.eq_ignore_ascii_case(username.trim()))
            .ok_or("用户名不存在或已禁用")?;
        let candidate = hash_password(&user.salt_hex, password);
        if candidate != user.password_hash {
            return Err("密码错误".into());
        }
        let now = now_ms();
        let ttl_ms = self.users.reauth_minutes.max(1) * 60_000;
        self.auth = AuthSession {
            username: user.username.clone(),
            display_name: user.display_name.clone(),
            role: user_roles(user).first().copied().unwrap_or(UserRole::Operator),
            roles: user_roles(user),
            permissions: role_permissions(&user_roles(user)),
            authenticated_at_ms: now,
            expires_at_ms: Some(now + ttl_ms),
        };
        Ok(self.auth.clone())
    }

    pub fn logout(&mut self) -> AuthSession {
        self.auth = operator_session();
        self.auth.clone()
    }

    pub fn set_user_pin(&mut self, target_username: &str, new_password: &str) -> Result<(), String> {
        self.require_permission("accounts.manage")?;
        if new_password.len() < 4 || new_password.len()>1024 {
            return Err("口令长度须为 4~1024 字节".into());
        }
        let user = self
            .users
            .users
            .iter_mut()
            .find(|u| u.username.eq_ignore_ascii_case(target_username.trim()))
            .ok_or("未找到目标账号")?;
        let salt = format!("{:016x}", now_ms() ^ 0x51a7_9c3e_u64);
        user.salt_hex = salt.clone();
        user.password_hash = hash_password(&salt, new_password);
        self.save_users()?;
        self.write_audit_trace("PASSWORD_RESET", target_username, &json!({}), &json!({"credentialChanged": true}))?;
        if self.auth.username.eq_ignore_ascii_case(target_username) { self.logout(); }
        Ok(())
    }

    pub fn transition_state(&mut self, next: MachineState) -> Result<MachineState, String> {
        self.require_permission(if next == MachineState::Maintenance || matches!(self.machine_state,MachineState::Fault|MachineState::Maintenance) { "maintenance.perform" } else if next==MachineState::OfflineTest {"recipe.edit"} else { "production.operate" })?;
        if next == MachineState::Maintenance {
            self.require_permission("maintenance.perform")?;
        }
        if !self.machine_state.can_transition_to(next) {
            return Err(format!(
                "不允许从 {} 直接切换至 {}（请先停机或复位报警）",
                self.machine_state.as_str(),
                next.as_str()
            ));
        }
        self.machine_state = next;
        if matches!(next, MachineState::Ready | MachineState::OfflineTest) {
            self.io.reset();
        }
        Ok(self.machine_state)
    }

    fn raise_alarm(&mut self, code: &str, domain: &str, severity: &str, title: &str, detail: &str, stop_line: bool) {
        if let Some(existing) = self.active_alarms.iter_mut().find(|a| a.code == code) {
            existing.detail = detail.to_string();
            existing.raised_at = iso_utc_now();
            existing.acknowledged = false;
        } else {
            let alm = ActiveAlarm {
                id: self.next_alarm_id,
                code: code.to_string(),
                domain: domain.to_string(),
                severity: severity.to_string(),
                title: title.to_string(),
                detail: detail.to_string(),
                stop_line,
                raised_at: iso_utc_now(),
                acknowledged: false,
            };
            self.next_alarm_id += 1;
            self.active_alarms.insert(0, alm.clone());
            let line = serde_json::to_string(&alm).unwrap_or_default();
            let _ = append_csv_line(
                &self.station_root.join("Audit").join("alarms.jsonl"),
                "",
                &line,
            );
        }
        if stop_line {
            self.machine_state = MachineState::Fault;
            self.io.publish("FAULT", &self.station.io_mapping);
        }
    }

    pub fn ack_alarm(&mut self, code: &str) -> Result<(),String> {
        self.require_permission("production.operate")?;
        for a in &mut self.active_alarms {
            if a.code == code {
                a.acknowledged = true;
            }
        }
        Ok(())
    }

    pub fn reset_alarms(&mut self) -> TerminalStatusSnapshot {
        self.active_alarms.clear();
        self.shift.consecutive_ng_count = 0;
        self.shift.consecutive_ng_category = None;
        self.io.reset();
        if self.machine_state == MachineState::Fault {
            self.machine_state = MachineState::Ready;
        }
        self.status_snapshot()
    }

    pub fn set_lot_id(&mut self, lot_id: &str) -> Result<TerminalStatusSnapshot, String> {
        self.require_permission("production.operate")?;
        let trimmed = lot_id.trim();
        if trimmed.is_empty() || trimmed.len() > 64 {
            return Err("LOT 号长度须在 1~64 字符内".into());
        }
        let before = json!({ "lotId": self.station.lot_id });
        self.station.lot_id = trimmed.to_string();
        let after = json!({ "lotId": self.station.lot_id });
        self.save_station_config()?;
        self.write_audit_trace("LOT_CHANGED", "station", &before, &after)?;
        Ok(self.status_snapshot())
    }

    pub fn set_image_save_mode(&mut self, mode: &str) -> Result<TerminalStatusSnapshot, String> {
        self.require_permission("station.manage")?;
        if !matches!(mode, "ng_only" | "all") {
            return Err("存图模式仅支持 ng_only 或 all".into());
        }
        let before = json!({ "imageSaveMode": self.station.image_save_mode });
        self.station.image_save_mode = mode.to_string();
        let after = json!({ "imageSaveMode": self.station.image_save_mode });
        self.save_station_config()?;
        self.write_audit_trace("SAVE_MODE_CHANGED", "station", &before, &after)?;
        Ok(self.status_snapshot())
    }

    pub fn update_storage_policy(&mut self, policy: StoragePolicy) -> Result<TerminalStatusSnapshot, String> {
        self.require_permission("station.manage")?;
        let before = serde_json::to_value(&self.station.storage_policy).unwrap_or_default();
        self.station.storage_policy = policy;
        let after = serde_json::to_value(&self.station.storage_policy).unwrap_or_default();
        self.save_station_config()?;
        self.write_audit_trace("STORAGE_POLICY_CHANGED", "station", &before, &after)?;
        Ok(self.status_snapshot())
    }

    pub fn manual_io_jog(&mut self, bits: u8) -> Result<IoSnapshot, String> {
        self.require_permission("maintenance.perform")?;
        if self.machine_state != MachineState::Maintenance {
            return Err("仅在 MAINTENANCE（维护态）允许手动点动 IO".into());
        }
        Ok(self.io.set_manual_bits(bits))
    }

    pub fn commit_recipe_overrides(
        &mut self,
        recipe_id: &str,
        next_overrides: Value,
    ) -> Result<AuditTraceRecord, String> {
        let _ = (recipe_id, next_overrides);
        Err("直接提交已关闭，请提交配方审批并由其他质量账号审核".into())
    }

    fn write_audit_trace(
        &mut self,
        action: &str,
        recipe_id: &str,
        before: &Value,
        after: &Value,
    ) -> Result<AuditTraceRecord, String> {
        let safe = sanitize_segment(recipe_id);
        let dir = self.station_root.join("Audit").join(&safe);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let ts_tag = format!("{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos());
        let before_path = dir.join(format!("{ts_tag}_before.json"));
        let after_path = dir.join(format!("{ts_tag}_after.json"));
        let trace_path = dir.join(format!("{ts_tag}_trace.json"));
        fs::write(&before_path, serde_json::to_vec_pretty(before).unwrap_or_default())
            .map_err(|e| e.to_string())?;
        fs::write(&after_path, serde_json::to_vec_pretty(after).unwrap_or_default())
            .map_err(|e| e.to_string())?;

        let rec = AuditTraceRecord {
            timestamp: iso_utc_now(),
            action: action.to_string(),
            actor_username: self.auth.username.clone(),
            actor_display_name: self.auth.display_name.clone(),
            actor_role: self.auth.role,
            actor_roles: self.auth.roles.clone(),
            recipe_id: recipe_id.to_string(),
            lot_id: self.station.lot_id.clone(),
            changed_fields: diff_json_fields(before, after),
            trace_file: trace_path.to_string_lossy().into_owned(),
        };
        fs::write(&trace_path, serde_json::to_vec_pretty(&rec).unwrap_or_default())
            .map_err(|e| e.to_string())?;
        self.recent_audit.insert(0, rec.clone());
        self.recent_audit.truncate(40);
        Ok(rec)
    }

    /// Execute pure-Rust Lid-Pkg inference on a real BMP image file.
    /// Respects PackML mode isolation:
    /// - `AUTO_RUN`: emits real IO, increments formal shift stats, appends LOT CSV + NG CSV + RenderIndex, saves image
    /// - `OFFLINE_TEST` / `READY` / `PAUSED` / `MAINTENANCE`: isolated dry-run, never touches formal shift stats or IO
    pub fn inspect_image_native(
        &mut self,
        image_path: &Path,
        image_name: Option<&str>,
        param_overrides: Option<&Value>,
        production_trigger: bool,
    ) -> Result<(LidPkgInspectionResult, TerminalStatusSnapshot), String> {
        let mut params = LidPkgParams::default();
        if !production_trigger { params.apply_overrides(&self.committed_overrides); }
        if let Some(ov) = param_overrides {
            params.apply_overrides(if production_trigger {&ov["snapshot"]["paramOverrides"]}else{ov});
        }

        let is_prod = production_trigger && self.machine_state == MachineState::AutoRun;
        let img_label = image_name
            .map(str::to_string)
            .or_else(|| image_path.file_name().and_then(|n| n.to_str()).map(str::to_string))
            .unwrap_or_else(|| "frame.bmp".into());

        let mut result = match inspect_lid_pkg_file(image_path, &params) {
            Ok(r) => r,
            Err(err) => {
                if is_prod {
                    self.shift.total += 1;
                    self.shift.fault += 1;
                    *self.shift.by_category.entry("FAULT".into()).or_insert(0) += 1;
                    self.raise_alarm(
                        "V-STOP-005",
                        "V",
                        "STOP",
                        "原生算子执行异常 (FAULT)",
                        &err,
                        true,
                    );
                }
                return Err(err);
            }
        };

        if production_trigger {
            let context=param_overrides.ok_or("生产必须提供可信完整快照")?;
            apply_production_tolerances(&mut result,&context["bundle"],&context["snapshot"])?;
        }
        let mut saved_image_path = None;
        if is_prod {
            // 1. Cycle-time watchdog check (500ms budget)
            if result.timings_ms.total_ms > self.station.max_unit_ms {
                self.raise_alarm(
                    "V-WARN-CT",
                    "V",
                    "WARN",
                    "单件推理耗时超过节拍预算",
                    &format!("{:.1} ms > {:.0} ms", result.timings_ms.total_ms, self.station.max_unit_ms),
                    false,
                );
            }

            // 2. Publish 5-state hardware IO under mutex
            self.io.publish(&result.category_id, &self.station.io_mapping);

            // 3. Update shift counters & consecutive-NG stop-line guard
            self.shift.total += 1;
            match result.outcome.as_str() {
                "OK" => {
                    self.shift.ok += 1;
                    self.shift.consecutive_ng_count = 0;
                    self.shift.consecutive_ng_category = None;
                }
                "FAULT" => {
                    self.shift.fault += 1;
                    self.raise_alarm("V-STOP-005", "V", "STOP", "执行故障", "算子返回 FAULT", true);
                }
                _ => {
                    self.shift.ng += 1;
                    if self.shift.consecutive_ng_category.as_deref() == Some(result.category_id.as_str()) {
                        self.shift.consecutive_ng_count += 1;
                    } else {
                        self.shift.consecutive_ng_category = Some(result.category_id.clone());
                        self.shift.consecutive_ng_count = 1;
                    }
                    if self.shift.consecutive_ng_count >= self.station.consecutive_ng_stop_limit {
                        self.raise_alarm(
                            "Q-STOP-002",
                            "Q",
                            "STOP",
                            "连续同类缺陷 NG 触发停线保护",
                            &format!(
                                "连续 {} 件命中 {}（阈值 {} 件）",
                                self.shift.consecutive_ng_count,
                                result.category_id,
                                self.station.consecutive_ng_stop_limit
                            ),
                            true,
                        );
                    }
                }
            }
            *self.shift.by_category.entry(result.category_id.clone()).or_insert(0) += 1;

            // 4. Persist image according to save mode (ng_only vs all)
            let should_save = self.station.image_save_mode == "all" || result.outcome != "OK";
            if should_save {
                let bucket = match result.outcome.as_str() {
                    "OK" => "OK",
                    "FAULT" => "FAULT",
                    _ => "NG",
                };
                let dest_dir = self
                    .station_root
                    .join("Images")
                    .join(sanitize_segment(&self.station.lot_id))
                    .join(bucket);
                if fs::create_dir_all(&dest_dir).is_ok() {
                    let fname = format!("{}_{}_{}", now_ms(), result.category_id, sanitize_segment(&img_label));
                    let dest = dest_dir.join(fname);
                    if fs::copy(image_path, &dest).is_ok() {
                        saved_image_path = Some(dest.to_string_lossy().into_owned());
                    }
                }
            }

            // 5. Append LOT main CSV, NG category CSV, and RenderIndex_<LOT>.csv
            let _ = self.append_lot_telemetry(&img_label, &result, saved_image_path.as_deref());

            // 6. Check disk space watermark
            let disk = probe_disk_space(
                &self.station_root.join("Images"),
                self.station.storage_policy.trigger_free_gb,
            );
            if disk.low_space_warning {
                self.raise_alarm(
                    "S-WARN-001",
                    "S",
                    "WARN",
                    "存图分区剩余空间低于警戒水位",
                    &format!("剩余 {:.2} GB < 阈值 {:.1} GB", disk.free_gb, self.station.storage_policy.trigger_free_gb),
                    false,
                );
            }
        }

        self.last_result = Some(LastRunSummary {
            timestamp: iso_utc_now(),
            image_name: img_label,
            mode: if is_prod { "AUTO_RUN".into() } else { self.machine_state.as_str().into() },
            outcome: result.outcome.clone(),
            category_id: result.category_id.clone(),
            category_label: result.category_label.clone(),
            total_ms: result.timings_ms.total_ms,
            saved_image_path,
        });

        Ok((result, self.status_snapshot()))
    }

    fn append_lot_telemetry(
        &self,
        image_name: &str,
        res: &LidPkgInspectionResult,
        saved_path: Option<&str>,
    ) -> Result<(), String> {
        let lot = sanitize_segment(&self.station.lot_id);
        let lot_dir = self.station_root.join("RealTimeData").join(&lot);
        let ts = iso_utc_now();
        let header = "Timestamp,StationId,LotId,ImageName,Outcome,CategoryId,TotalMs,AreaPx,RingBrightFrac,MinSideBrightFrac,RingContrastDelta,NominalClearancePx,FamilyMinClearancePx,SavedImagePath";
        let fmt_opt = |o: Option<f64>| o.map(|v| format!("{v:.4}")).unwrap_or_default();
        let row = [
            ts.clone(),
            csv_escape(&self.station.station_id),
            csv_escape(&self.station.lot_id),
            csv_escape(image_name),
            res.outcome.clone(),
            res.category_id.clone(),
            format!("{:.2}", res.timings_ms.total_ms),
            res.shared_area_px.to_string(),
            fmt_opt(res.ring_bright_fraction),
            fmt_opt(res.min_side_bright_fraction),
            fmt_opt(res.ring_contrast_delta),
            fmt_opt(res.nominal_clearance_px),
            fmt_opt(res.family_minimum_px),
            csv_escape(saved_path.unwrap_or("")),
        ]
        .join(",");

        append_csv_line(&lot_dir.join(format!("inspection_{lot}.csv")), header, &row)?;
        if res.outcome != "OK" {
            let cat = sanitize_segment(&res.category_id);
            append_csv_line(&lot_dir.join(format!("ng_{cat}_{lot}.csv")), header, &row)?;
        }

        // RenderIndex_<LOT>.csv for quick image-to-value trace lookup
        let idx_header = "Timestamp,LotId,ImageName,Outcome,CategoryId,SavedImagePath";
        let idx_row = [
            ts,
            csv_escape(&self.station.lot_id),
            csv_escape(image_name),
            res.outcome.clone(),
            res.category_id.clone(),
            csv_escape(saved_path.unwrap_or("")),
        ]
        .join(",");
        append_csv_line(
            &self.station_root.join("Images").join(&lot).join(format!("RenderIndex_{lot}.csv")),
            idx_header,
            &idx_row,
        )?;
        Ok(())
    }

    pub fn execute_storage_cleanup(&mut self) -> Result<CleanupReceipt, String> {
        self.require_permission("station.manage")?;
        let images_root = self.station_root.join("Images");
        let pol = self.station.storage_policy.clone();
        let mut candidates: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
        collect_cleanable_images(&images_root, pol.protect_ng_and_fault, &mut candidates);
        candidates.sort_by_key(|(mtime, _, _)| *mtime);

        let now = SystemTime::now();
        let max_age = Duration::from_secs(pol.retain_days.saturating_mul(86_400));
        let mut deleted_files = 0usize;
        let mut freed_bytes = 0u64;

        for (mtime, size, path) in candidates {
            let too_old = pol.enable_by_days
                && now.duration_since(mtime).map(|age| age > max_age).unwrap_or(false);
            let disk = probe_disk_space(&images_root, pol.trigger_free_gb);
            let need_space = pol.enable_by_space && disk.total_gb > 0.0 && disk.free_gb < pol.target_free_gb;
            if !too_old && !(need_space && disk.free_gb < pol.trigger_free_gb) {
                if !too_old && (!pol.enable_by_space || disk.free_gb >= pol.target_free_gb) {
                    continue;
                }
            }
            if too_old || need_space {
                if fs::remove_file(&path).is_ok() {
                    deleted_files += 1;
                    freed_bytes += size;
                }
            }
        }

        let disk_after = probe_disk_space(&images_root, pol.trigger_free_gb);
        if !disk_after.low_space_warning {
            self.active_alarms.retain(|a| a.code != "S-WARN-001");
        }
        Ok(CleanupReceipt {
            deleted_files,
            freed_mb: ((freed_bytes as f64 / (1024.0 * 1024.0)) * 100.0).round() / 100.0,
            disk_after,
        })
    }

    pub fn status_snapshot(&self) -> TerminalStatusSnapshot {
        let disk = probe_disk_space(
            &self.station_root.join("Images"),
            self.station.storage_policy.trigger_free_gb,
        );
        let needs_bootstrap = self.users.users.is_empty()
            && !self.station_root.join("config/users.initialized").exists();
        TerminalStatusSnapshot {
            station_root: self.station_root.to_string_lossy().into_owned(),
            machine_state: self.machine_state,
            station: self.station.clone(),
            auth: self.auth.clone(),
            access: access_metadata(needs_bootstrap),
            recipes: serde_json::to_value(&self.recipe_workflow).unwrap_or_default(),
            disk,
            io: self.io.snapshot(),
            shift: self.shift.clone(),
            active_alarms: self.active_alarms.clone(),
            recent_audit: self.recent_audit.clone(),
            webvisu_running: self.webvisu_stop.is_some(),
            webvisu_url: self.webvisu_url.clone(),
            last_result: self.last_result.clone(),
        }
    }
}

fn collect_cleanable_images(dir: &Path, protect_ng_and_fault: bool, out: &mut Vec<(SystemTime, u64, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            if protect_ng_and_fault {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if name.eq_ignore_ascii_case("NG") || name.eq_ignore_ascii_case("FAULT") {
                        continue;
                    }
                }
            }
            collect_cleanable_images(&p, protect_ng_and_fault, out);
        } else if p.is_file() {
            let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
            if matches!(ext.as_str(), "bmp" | "png" | "jpg" | "jpeg") {
                if let Ok(meta) = fs::metadata(&p) {
                    let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
                    out.push((mtime, meta.len(), p));
                }
            }
        }
    }
}

// ── Global Runtime Singleton & Read-Only WebVisu Companion Server ─────────────

static RUNTIME: OnceLock<Mutex<Option<FactoryRuntimeService>>> = OnceLock::new();

fn runtime_cell() -> &'static Mutex<Option<FactoryRuntimeService>> {
    RUNTIME.get_or_init(|| Mutex::new(None))
}

fn default_station_root() -> PathBuf {
    if let Ok(custom) = std::env::var("AGENTCV_FACTORY_STATION_ROOT") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    if let Ok(rt) = std::env::var("AGENTCV_RUNTIME_ROOT") {
        if !rt.trim().is_empty() {
            return PathBuf::from(rt).join("factory-station");
        }
    }
    std::env::temp_dir().join("agentcv-factory-station")
}

fn with_service<T>(f: impl FnOnce(&mut FactoryRuntimeService) -> Result<T, String>) -> Result<T, String> {
    let mut guard = runtime_cell().lock().map_err(|_| "工厂终端服务锁异常".to_string())?;
    if guard.is_none() {
        *guard = Some(FactoryRuntimeService::open(default_station_root())?);
    }
    let service = guard.as_mut().unwrap();
    service.refresh_auth_timeout();
    f(service)
}

const WEBVISU_HTML: &str = r#"<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgentCV WebVisu 只读监控</title>
<style>
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:#f4f3ef;color:#1f2328}
header{display:flex;justify-content:space-between;align-items:center;padding:12px 20px;background:#fff;border-bottom:1px solid #d8d5cc}
.badge{padding:4px 10px;border-radius:4px;font-weight:700;font-size:12px;background:#e6e4dd}
.badge.AUTO_RUN{background:#dcfce7;color:#166534}.badge.FAULT{background:#fee2e2;color:#991b1b}.badge.OFFLINE_TEST{background:#fef3c7;color:#92400e}
main{max-width:1100px;margin:20px auto;padding:0 16px;display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
.card{background:#fff;border:1px solid #d8d5cc;border-radius:8px;padding:16px}
.k{font-size:12px;color:#57606a;margin-bottom:4px}.v{font-size:24px;font-weight:700}
.alarm{background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;padding:10px 16px;margin:12px 20px;border-radius:6px;font-weight:600}
</style></head><body>
<header><strong id="st">AgentCV WebVisu (只读)</strong><span id="state" class="badge">INIT</span></header>
<div id="alm"></div>
<main>
  <div class="card"><div class="k">当前 LOT / 存图策略</div><div class="v" id="lot">-</div><div class="k" id="save">-</div></div>
  <div class="card"><div class="k">班次良率 / 计数</div><div class="v" id="yield">-</div><div class="k" id="cnt">-</div></div>
  <div class="card"><div class="k">最近一帧结果</div><div class="v" id="last">-</div><div class="k" id="ms">-</div></div>
  <div class="card"><div class="k">磁盘与 IO 状态</div><div class="v" id="disk">-</div><div class="k" id="io">-</div></div>
</main>
<script>
async function poll(){
  try{
    const s = await (await fetch('/api/status')).json();
    document.getElementById('st').textContent = s.station.stationId + ' · WebVisu 只读伴随页';
    const sb = document.getElementById('state'); sb.textContent = s.machineState; sb.className = 'badge ' + s.machineState;
    document.getElementById('lot').textContent = s.station.lotId;
    document.getElementById('save').textContent = '存图: ' + (s.station.imageSaveMode==='all'?'全量':'仅存 NG');
    const y = s.shift.total ? ((s.shift.ok / s.shift.total)*100).toFixed(2)+'%' : '100.00%';
    document.getElementById('yield').textContent = y;
    document.getElementById('cnt').textContent = `Total ${s.shift.total} · OK ${s.shift.ok} · NG ${s.shift.ng} · FAULT ${s.shift.fault}`;
    document.getElementById('last').textContent = s.lastResult ? `${s.lastResult.categoryId} (${s.lastResult.outcome})` : '等待首帧';
    document.getElementById('ms').textContent = s.lastResult ? `${s.lastResult.imageName} · ${s.lastResult.totalMs} ms` : '-';
    document.getElementById('disk').textContent = `${s.disk.freeGb} / ${s.disk.totalGb} GB`;
    document.getElementById('io').textContent = `IO bits: 0b${s.io.outputBits.toString(2).padStart(5,'0')} (${s.io.lastCategory||'-'})`;
    const alm = document.getElementById('alm');
    alm.innerHTML = s.activeAlarms.map(a=>`<div class="alarm">[${a.code}] ${a.title} — ${a.detail}</div>`).join('');
  }catch(e){}
}
poll(); setInterval(poll, 1500);
</script></body></html>"#;

fn start_webvisu_server(port: u16) -> Result<(Arc<AtomicBool>, String), String> {
    let listener = TcpListener::bind(("0.0.0.0", port))
        .map_err(|e| format!("启动 WebVisu 端口 {port} 失败: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let stop_flag = stop.clone();

    std::thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let mut buf = [0u8; 1024];
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(200)));
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let (ctype, body) = if req.starts_with("GET /api/status") {
                        let json_str = with_service(|s| Ok(s.status_snapshot()))
                            .ok()
                            .and_then(|snap| serde_json::to_string(&snap).ok())
                            .unwrap_or_else(|| "{}".into());
                        ("application/json; charset=utf-8", json_str)
                    } else {
                        ("text/html; charset=utf-8", WEBVISU_HTML.to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes());
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(60));
                }
                Err(_) => break,
            }
        }
    });

    Ok((stop, format!("http://127.0.0.1:{port}/")))
}

// ── Tauri IPC Commands ────────────────────────────────────────────────────────

#[tauri::command]
pub fn factory_get_status(station_root: Option<String>) -> Result<TerminalStatusSnapshot, String> {
    if let Some(root) = station_root.filter(|s| !s.trim().is_empty()) {
        let mut guard = runtime_cell().lock().map_err(|_| "锁异常".to_string())?;
        *guard = Some(FactoryRuntimeService::open(PathBuf::from(root))?);
    }
    with_service(|s| {
        s.refresh_auth_timeout();
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_set_state(state: MachineState) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.transition_state(state)?;
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_initialize_admin(
    username: String,
    display_name: String,
    password: String,
) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.initialize_admin(&username, &display_name, &password)?;
        s.login(&username, &password)?;
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_login(username: String, password: String) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.login(&username, &password)?;
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_logout() -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.logout();
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_set_user_pin(username: String, new_password: String) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.set_user_pin(&username, &new_password)?;
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_set_lot(lot_id: String) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| s.set_lot_id(&lot_id))
}

#[tauri::command]
pub fn factory_set_save_mode(mode: String) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| s.set_image_save_mode(&mode))
}

#[tauri::command]
pub fn factory_update_storage_policy(policy: StoragePolicy) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| s.update_storage_policy(policy))
}

#[tauri::command]
pub fn factory_execute_cleanup() -> Result<CleanupReceipt, String> {
    with_service(|s| s.execute_storage_cleanup())
}

#[tauri::command]
pub fn factory_ack_alarm(code: String) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.ack_alarm(&code)?;
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_reset_alarms() -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| { s.require_permission("maintenance.perform")?; Ok(s.reset_alarms()) })
}

#[tauri::command]
pub fn factory_manual_io_jog(bits: u8) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.manual_io_jog(bits)?;
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub fn factory_commit_overrides(recipe_id: String, overrides: Value) -> Result<Value, String> {
    with_service(|s| {
        let trace = s.commit_recipe_overrides(&recipe_id, overrides)?;
        Ok(json!({ "trace": trace, "status": s.status_snapshot() }))
    })
}

#[tauri::command]
pub fn factory_toggle_webvisu(enable: bool) -> Result<TerminalStatusSnapshot, String> {
    with_service(|s| {
        s.require_permission("station.manage")?;
        if enable {
            if s.webvisu_stop.is_none() {
                let (stop, url) = start_webvisu_server(s.station.webvisu_port)?;
                s.webvisu_stop = Some(stop);
                s.webvisu_url = Some(url);
            }
        } else if let Some(stop) = s.webvisu_stop.take() {
            stop.store(true, Ordering::Relaxed);
            s.webvisu_url = None;
        }
        Ok(s.status_snapshot())
    })
}

#[tauri::command]
pub async fn factory_inspect_lid_pkg_native(
    image_path: String,
    image_name: Option<String>,
    param_overrides: Option<Value>,
    production_trigger: Option<bool>,
    recipe_id: Option<String>,
) -> Result<Value, String> {
    let path = PathBuf::from(image_path);
    let prod = production_trigger.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        with_service(|s| {
            let param_overrides = s.inspection_parameters(recipe_id.as_deref(), param_overrides, prod)?;
            let (result, status) =
                s.inspect_image_native(&path, image_name.as_deref(), param_overrides.as_ref(), prod)?;
            Ok(json!({ "result": result, "status": status }))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn factory_pick_and_inspect_lid_pkg(
    param_overrides: Option<Value>,
    production_trigger: Option<bool>,
    recipe_id: Option<String>,
) -> Result<Option<Value>, String> {
    let Some(picked) = rfd::AsyncFileDialog::new()
        .set_title("选择本地 2D 实拍图像（纯原生 Rust 推理）")
        .add_filter("BMP/Image", &["bmp", "png", "jpg", "jpeg"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = picked.path().to_path_buf();
    let name = path.file_name().and_then(|n| n.to_str()).map(str::to_string);
    let prod = production_trigger.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        with_service(|s| {
            let param_overrides = s.inspection_parameters(recipe_id.as_deref(), param_overrides, prod)?;
            let (result, status) =
                s.inspect_image_native(&path, name.as_deref(), param_overrides.as_ref(), prod)?;
            Ok(Some(json!({
                "imagePath": path.to_string_lossy(),
                "imageName": name,
                "result": result,
                "status": status
            })))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Unattended CLI mode: `--factory-cli-verify <Lid-Pkg.agentcv>`
/// Runs all images in the project through the pure-Rust 3-node Lid-Pkg engine
/// and emits a JSON verification report without starting any GUI.
pub fn run_cli_verify(project_dir: &Path) -> Result<(), String> {
    let manifest_path = if project_dir.is_file() {
        project_dir.to_path_buf()
    } else {
        project_dir.join("manifest.agentcv.json")
    };
    let root = manifest_path.parent().ok_or("无效项目目录")?;
    let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let doc: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let images = doc["project"]["images"]
        .as_array()
        .ok_or("manifest 缺少 project.images")?;

    let params = LidPkgParams::default();
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut rows = Vec::new();
    let mut sum_ms = 0.0f64;
    let mut max_ms = 0.0f64;

    for img in images {
        let name = img["name"].as_str().unwrap_or("unknown");
        let sha = img["contentSha256"].as_str().ok_or("image 缺少 contentSha256")?;
        let bmp = root.join("assets").join(format!("{sha}.bmp"));
        let res = inspect_lid_pkg_file(&bmp, &params)?;
        *counts.entry(res.category_id.clone()).or_insert(0) += 1;
        sum_ms += res.timings_ms.total_ms;
        max_ms = max_ms.max(res.timings_ms.total_ms);
        rows.push(json!({
            "name": name,
            "outcome": res.outcome,
            "categoryId": res.category_id,
            "totalMs": res.timings_ms.total_ms,
            "ringBrightFraction": res.ring_bright_fraction,
            "minSideBrightFraction": res.min_side_bright_fraction,
            "ringContrastDelta": res.ring_contrast_delta,
            "nominalClearancePx": res.nominal_clearance_px
        }));
    }

    let report = json!({
        "engine": "pure-rust-lid-pkg-v1",
        "imageCount": images.len(),
        "categoryCounts": counts,
        "avgMs": ((sum_ms / images.len().max(1) as f64) * 100.0).round() / 100.0,
        "maxMs": (max_ms * 100.0).round() / 100.0,
        "rows": rows
    });
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_station(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!("agentcv-factory-rt-test-{tag}-{}", now_ms()))
    }

    #[test]
    fn packml_state_machine_and_rbac_interlocks_work() {
        let root = temp_station("rbac");
        let mut svc = FactoryRuntimeService::open(root.clone()).unwrap();
        assert_eq!(svc.machine_state, MachineState::Ready);

        // Operator cannot commit recipe overrides or enter Maintenance
        assert!(svc.commit_recipe_overrides("lid-pkg", json!({"a": 1})).is_err());
        assert!(svc.transition_state(MachineState::Maintenance).is_err());

        // Salted password hash must never store plaintext
        let users_json = fs::read_to_string(root.join("config/users.json")).unwrap();
        assert!(!users_json.contains("\"2026\""));
        assert!(!users_json.contains("\"8888\""));

        // Engineer login unlocks recipe commit + field-level audit diff
        assert!(svc.login("engineer", "wrong").is_err());
        let sess = svc.login("engineer", "2026").unwrap();
        assert_eq!(sess.role, UserRole::Engineer);
        assert!(svc.commit_recipe_overrides("lid-pkg", json!({"a":1})).is_err());
        assert!(svc.require_permission("recipe.submit").is_ok());
        assert!(svc.require_permission("recipe.review").is_err());
        svc.logout();
        // AUTO_RUN locks recipe commit
        svc.transition_state(MachineState::AutoRun).unwrap();
        assert!(svc.commit_recipe_overrides("lid-pkg", json!({"decision": {"pixelTolerancePx": 6.0}})).is_err());

        // FAULT latches until explicit alarm reset
        svc.raise_alarm("Q-STOP-002", "Q", "STOP", "连续NG", "test", true);
        assert_eq!(svc.machine_state, MachineState::Fault);
        assert!(svc.transition_state(MachineState::AutoRun).is_err());
        svc.reset_alarms();
        assert_eq!(svc.machine_state, MachineState::Ready);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn auto_delete_protects_ng_and_fault_images() {
        let root = temp_station("cleanup");
        let mut svc = FactoryRuntimeService::open(root.clone()).unwrap();
        svc.login("admin", "8888").unwrap();

        let ok_dir = root.join("Images/LOT-1/OK");
        let ng_dir = root.join("Images/LOT-1/NG");
        let fault_dir = root.join("Images/LOT-1/FAULT");
        fs::create_dir_all(&ok_dir).unwrap();
        fs::create_dir_all(&ng_dir).unwrap();
        fs::create_dir_all(&fault_dir).unwrap();
        let ok_img = ok_dir.join("ok1.bmp");
        let ng_img = ng_dir.join("ng1.bmp");
        let fault_img = fault_dir.join("f1.bmp");
        fs::write(&ok_img, vec![1u8; 4096]).unwrap();
        fs::write(&ng_img, vec![2u8; 4096]).unwrap();
        fs::write(&fault_img, vec![3u8; 4096]).unwrap();

        // Set impossible free-GB threshold so space trigger fires on OK images only
        svc.update_storage_policy(StoragePolicy {
            enable_by_days: false,
            retain_days: 7,
            enable_by_space: true,
            trigger_free_gb: 999_999.0,
            target_free_gb: 999_999.0,
            protect_ng_and_fault: true,
        })
        .unwrap();

        let receipt = svc.execute_storage_cleanup().unwrap();
        assert_eq!(receipt.deleted_files, 1);
        assert!(!ok_img.exists());
        assert!(ng_img.exists());
        assert!(fault_img.exists());

        let _ = fs::remove_dir_all(&root);
    }
}
