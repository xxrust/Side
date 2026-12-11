// Offline local station operations share the same exclusive station lock as the runtime.
fn lock_station(root: &Path) -> Result<fs::File, String> {
    fs::create_dir_all(root.join("config")).map_err(|e| e.to_string())?;
    let mut options = OpenOptions::new();
    options.create(true).read(true).write(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }
    let file = options
        .open(root.join("config/.station.lock"))
        .map_err(|_| "工位已被其他进程使用，或无法锁定工位")?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("工位已被其他进程使用，请先关闭该工位后离线维护".into());
        }
    }
    Ok(file)
}
impl FactoryRuntimeService {
    fn register_native_recipe_file(
        &mut self,
        path: &Path,
        sample_root: Option<&Path>,
    ) -> Result<Value, String> {
        self.require_permission("station.manage")?;
        let bytes = fs::read(path).map_err(|_| "无法读取配方包，请重新导出并选择本地 JSON")?;
        let mut bundle: Value = serde_json::from_slice(&bytes).map_err(|_| "配方包 JSON 无效")?;
        if bundle["schema"] != "agentcv-factory-bundle-1" {
            return Err("请选择 Studio 正常导出的产线配方包".into());
        }
        let checks = bundle["contracts"]["output"]["checks"]
            .as_array()
            .ok_or("配方缺少检测项")?;
        if !checks
            .iter()
            .any(|c| NATIVE_CHECKS.contains(&c["id"].as_str().unwrap_or("")))
            || checks.iter().any(|c| {
                c["kind"] != "gate" && !NATIVE_CHECKS.contains(&c["id"].as_str().unwrap_or(""))
            })
        {
            return Err(
                "该配方不是当前 Lid-Pkg 原生指标方案；可保留离线试算，请选择支持的 Lid-Pkg 导出包"
                    .into(),
            );
        }
        let source_fingerprint = fingerprint(&bundle);
        // This production profile exposes supported limits only. Original export keeps
        // algorithm tuning for offline work; do not advertise unvalidated operator controls.
        bundle["contracts"]["tunableParams"] = json!([]);
        for check in bundle["contracts"]["output"]["checks"]
            .as_array_mut()
            .unwrap()
        {
            check["tunableParamPaths"] = json!([]);
        }
        let samples = bundle["goldenSamples"]
            .as_array_mut()
            .ok_or("配方无固定样本，请在工程中加入 BMP 后重新导出")?;
        if samples.is_empty() || samples.len() > 1000 {
            return Err("固定样本数量须为 1~1000".into());
        }
        let mut binding = Vec::new();
        for sample in samples {
            let id = sample["id"].as_str().ok_or("样本缺少图片身份")?.to_string();
            let mut candidates = Vec::new();
            if let Some(asset) = sample["assetFilePath"].as_str() {
                let p = PathBuf::from(asset);
                candidates.push(if p.is_absolute() {
                    p
                } else {
                    path.parent().unwrap_or(Path::new(".")).join(p)
                });
            }
            if let Some(root) = sample_root {
                if let Some(sha) = sample["sha256"]
                    .as_str()
                    .filter(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
                {
                    candidates.push(root.join(format!("{sha}.bmp")));
                    candidates.push(root.join("assets").join(format!("{sha}.bmp")));
                }
            }
            let image=candidates.into_iter().find(|p|p.is_file()).ok_or_else(||format!("样本 {id} 的原始 BMP 缺失；请保持工程 assets 可访问，或使用 CLI 的样本资产目录参数重新登记"))?;
            if image
                .extension()
                .and_then(|s| s.to_str())
                .is_none_or(|s| !s.eq_ignore_ascii_case("bmp"))
            {
                return Err(format!("样本 {id} 不是 BMP，当前原生登记仅支持 BMP"));
            }
            let image_bytes = fs::read(&image).map_err(|_| format!("无法读取样本 {id}"))?;
            let digest = format!("{:x}", Sha256::digest(&image_bytes));
            if let Some(expected) = sample["sha256"].as_str() {
                if expected != digest {
                    return Err(format!(
                        "样本 {id} 内容指纹与导出配方不一致，请重新导出正确资产"
                    ));
                }
            }
            let result = inspect_lid_pkg_file(&image, &LidPkgParams::default())
                .map_err(|e| format!("样本 {id} 原生执行失败，登记未生效：{e}"))?;
            if result.width as u64 != sample["width"].as_u64().unwrap_or(0)
                || result.height as u64 != sample["height"].as_u64().unwrap_or(0)
            {
                return Err(format!("样本 {id} 尺寸与配方身份不一致"));
            }
            let asset_dir = self.station_root.join("RegisteredSamples");
            fs::create_dir_all(&asset_dir).map_err(|e| e.to_string())?;
            let stored = asset_dir.join(format!("{digest}.bmp"));
            if stored.exists() {
                if fs::read(&stored).map_err(|e| e.to_string())? != image_bytes {
                    return Err("登记样本存储指纹冲突".into());
                }
            } else {
                fs::write(&stored, &image_bytes).map_err(|e| e.to_string())?;
            }
            sample["assetFilePath"] = json!(stored.to_string_lossy());
            sample["sha256"] = json!(digest);
            sample["nativeCategoryId"] = json!(result.category_id);
            sample["valuesByCheck"] = result.values_by_check.clone();
            sample["overlays"] = json!(result.overlays);
            // Native output is authoritative; remove stale Studio per-workpiece/results overlays.
            sample.as_object_mut().unwrap().remove("workpieces");
            sample.as_object_mut().unwrap().remove("stepEvidence");
            sample["nativeExecution"] = json!({"backend":"lid-pkg-native-v1","imageId":id,"contentSha256":digest,"sourceBundleFingerprint":source_fingerprint,"executedAt":iso_utc_now(),"params":"native-default-v1","resultFingerprint":fingerprint(&serde_json::to_value(&result).unwrap())});
            binding.push(sample["nativeExecution"].clone());
        }
        bundle["manifest"]["productionBackend"] = json!("lid-pkg-native-v1");
        bundle["manifest"]["nativeRegistration"] =
            json!({"sourceBundleFingerprint":source_fingerprint,"samples":binding});
        let id = bundle["manifest"]["bundleId"]
            .as_str()
            .ok_or("缺少配方身份")?;
        if let Some(existing) = self.recipe_workflow.registry.get(id) {
            if existing["bundle"]["manifest"]["nativeRegistration"]["sourceBundleFingerprint"]
                == source_fingerprint
            {
                return Ok(existing.clone());
            }
            if existing["bundleFingerprint"]==source_fingerprint && existing["nativeVerified"]!=true {
                if self.recipe_workflow.recipes.contains_key(id)||self.recipe_workflow.changes.iter().any(|c|c.recipe_id==id&&c.status=="pending"){return Err("旧登记已有生产基线或待审记录，请先处理待审并导出具有新 bundleId 的配方后原生登记，禁止覆盖旧状态".into());}
                let registered=json!({"bundle":bundle,"nativeVerified":true,"bundleFingerprint":fingerprint(&bundle),"registeredBy":self.auth.username,"registeredAt":iso_utc_now(),"policy":existing["policy"]});
                let mut next=self.recipe_workflow.clone();next.registry.insert(id.into(),registered.clone());
                atomic_json(&self.station_root.join("config/recipe-workflow.json"),&next)?;self.recipe_workflow=next;
                self.write_audit_trace("RECIPE_NATIVE_REGISTERED",id,&json!({"sourceBundleFingerprint":source_fingerprint}),&json!({"bundleFingerprint":registered["bundleFingerprint"]}))?;
                return Ok(registered);
            }
        }
        self.register_recipe_impl(bundle,true)
    }
    fn initialize_admin(
        &mut self,
        username: &str,
        display_name: &str,
        password: &str,
    ) -> Result<(), String> {
        if !self.users.users.is_empty()
            || self.station_root.join("config/users.initialized").exists()
        {
            return Err("账号库已初始化，禁止重复初始化或覆盖已有账号".into());
        }
        if username.is_empty()
            || username.len() > 64
            || !username
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "_- .".replace(' ', "").contains(c))
            || display_name.trim().is_empty()
            || password.len() < 8
        {
            return Err("用户名须为字母数字或 _-.，姓名不能为空，初始口令至少 8 位".into());
        }
        let salt = format!(
            "{:x}",
            Sha256::digest(format!(
                "{}:{}",
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos(),
                username
            ))
        );
        let mut next = self.users.clone();
        next.users.push(StoredUser {
            username: username.into(),
            display_name: display_name.trim().into(),
            role: UserRole::Admin,
            roles: Some(vec![UserRole::Admin]),
            salt_hex: salt.clone(),
            password_hash: hash_password(&salt, password),
            enabled: true,
        });
        atomic_json(&self.station_root.join("config/users.json"), &next)?;
        self.users = next;
        atomic_json(
            &self.station_root.join("config/users.initialized"),
            &json!({"at":iso_utc_now(),"username":username}),
        )?;
        self.write_audit_trace(
            "LOCAL_ADMIN_INITIALIZED",
            "station",
            &json!({}),
            &json!({"username":username,"roles":["admin"]}),
        )?;
        Ok(())
    }
    fn register_recipe(&mut self, bundle: Value) -> Result<Value, String> {
        if bundle["manifest"].get("productionBackend").is_some(){return Err("生产能力字段不能由配方文件自行声明；请使用「登记 Lid-Pkg 原生生产配方（实算 BMP）」或 CLI --lid-pkg-native，由后端生成原生证据".into());}
        self.register_recipe_impl(bundle,false)
    }
    fn register_recipe_impl(&mut self, bundle:Value, native_verified:bool)->Result<Value,String>{
        self.require_permission("station.manage")?;
        let id = bundle["manifest"]["bundleId"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 200)
            .ok_or("配方必须有明确 bundleId")?
            .to_string();
        if bundle["schema"] != "agentcv-factory-bundle-1"
            || bundle["goldenSamples"]
                .as_array()
                .is_none_or(|a| a.is_empty() || a.len() > 1000)
            || serde_json::to_vec(&bundle).unwrap().len() > 24_000_000
        {
            return Err("配方格式、固定样本数量或大小无效".into());
        }
        if let Some(existing) = self.recipe_workflow.registry.get(&id) {
            if fingerprint(&existing["bundle"]) == fingerprint(&bundle) {
                return Ok(existing.clone());
            }
            return Err(
                "同配方身份已注册不同内容；请导出具有新 bundleId 的明确新版本，禁止替换待审基线"
                    .into(),
            );
        }
        let registered = json!({"bundle":bundle,"nativeVerified":native_verified,"bundleFingerprint":fingerprint(&bundle),"registeredBy":self.auth.username,"registeredAt":iso_utc_now(),"policy":{"maxOkToNg":0,"maxNgToOk":0,"maxCategoryChanges":0,"maxToFault":0}});
        let mut next = self.recipe_workflow.clone();
        next.registry.insert(id.clone(), registered.clone());
        atomic_json(
            &self.station_root.join("config/recipe-workflow.json"),
            &next,
        )?;
        self.recipe_workflow = next;
        self.write_audit_trace("RECIPE_REGISTERED",&id,&json!({}),&json!({"bundleFingerprint":registered["bundleFingerprint"],"registeredBy":self.auth.username}))?;
        Ok(registered)
    }
    fn migrate_legacy_overrides(&mut self, recipe_id: &str) -> Result<Value, String> {
        self.require_permission("station.manage")?;
        let legacy_path = self.station_root.join("config/overrides.json");
        let bytes = fs::read(&legacy_path).map_err(|_| "没有可迁移的旧覆盖配置")?;
        let original: Value =
            serde_json::from_slice(&bytes).map_err(|_| "旧覆盖配置损坏，禁止迁移")?;
        let original_digest = fingerprint(&original);
        let snapshot =
            if original.get("tolerances").is_some() || original.get("paramOverrides").is_some() {
                original.clone()
            } else {
                json!({"tolerances":{},"paramOverrides":original})
            };
        validate_snapshot(&snapshot)?;
        if let Some(existing) = self.recipe_workflow.recipes.get(recipe_id) {
            if existing.snapshot == snapshot
                && self.recipe_workflow.migrations.iter().any(|m| {
                    m["legacyFingerprint"] == original_digest && m["recipeId"] == recipe_id
                })
            {
                return Ok(json!({"alreadyMigrated":true,"recipeId":recipe_id}));
            }
            return Err("目标配方已有生产配置，禁止覆盖；请人工核对迁移记录".into());
        }
        if self
            .recipe_workflow
            .migrations
            .iter()
            .any(|m| m["legacyFingerprint"] == original_digest)
        {
            return Err("此旧覆盖配置已绑定其他配方，禁止重复绑定".into());
        }
        // All field paths/ranges and measurement evidence must match the explicitly registered recipe.
        let validation = self.validate_registered(recipe_id, &snapshot, &snapshot)?;
        if validation["hardErrors"]
            .as_array()
            .is_none_or(|a| !a.is_empty())
        {
            return Err(format!(
                "旧配置与登记配方不匹配，迁移未执行：{}",
                validation["hardErrors"]
            ));
        }
        let backup = self
            .station_root
            .join("config")
            .join(format!("overrides-legacy-{original_digest}.backup.json"));
        if backup.exists() {
            if fs::read(&backup).map_err(|e| e.to_string())? != bytes {
                return Err("旧配置备份冲突，迁移未执行".into());
            }
        } else {
            let mut file = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&backup)
                .map_err(|e| e.to_string())?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
        }
        let receipt = json!({"recipeId":recipe_id,"legacyFingerprint":original_digest,"snapshotFingerprint":fingerprint(&snapshot),"actor":self.auth.username,"at":iso_utc_now(),"backup":backup.to_string_lossy(),"validation":validation});
        let mut next = self.recipe_workflow.clone();
        next.recipes.insert(
            recipe_id.into(),
            RecipeVersion {
                revision: 1,
                snapshot: snapshot.clone(),
                fingerprint: fingerprint(&snapshot),
            },
        );
        next.migrations.push(receipt.clone());
        atomic_json(
            &self.station_root.join("config/recipe-workflow.json"),
            &next,
        )?;
        self.recipe_workflow = next;
        self.write_audit_trace(
            "LEGACY_OVERRIDES_BOUND",
            recipe_id,
            &json!({}),
            &json!({"snapshot":snapshot,"migration":receipt}),
        )?;
        Ok(receipt)
    }
    fn legacy_unbound(&self) -> bool {
        self.committed_overrides
            .as_object()
            .is_some_and(|m| !m.is_empty())
            && !self
                .recipe_workflow
                .migrations
                .iter()
                .any(|m| m["legacyFingerprint"] == fingerprint(&self.committed_overrides))
    }
}
fn console_line(prompt: &str, secret: bool) -> Result<String, String> {
    use std::io::IsTerminal;
    if !std::io::stdin().is_terminal() {
        return Err("本机管理员命令只接受交互终端输入，禁止将凭证放在参数、管道或日志".into());
    }
    eprint!("{prompt}");
    std::io::stderr().flush().map_err(|e| e.to_string())?;
    #[cfg(unix)]
    let previous = if secret {
        let mut state: libc::termios = unsafe { std::mem::zeroed() };
        if unsafe { libc::tcgetattr(0, &mut state) } != 0 {
            return Err("无法关闭终端回显".into());
        }
        let previous = state;
        state.c_lflag &= !libc::ECHO;
        if unsafe { libc::tcsetattr(0, libc::TCSANOW, &state) } != 0 {
            return Err("无法关闭终端回显".into());
        }
        Some(previous)
    } else {
        None
    };
    #[cfg(windows)]
    let previous = if secret {
        unsafe extern "system" {
            fn GetStdHandle(n: u32) -> *mut std::ffi::c_void;
            fn GetConsoleMode(h: *mut std::ffi::c_void, m: *mut u32) -> i32;
            fn SetConsoleMode(h: *mut std::ffi::c_void, m: u32) -> i32;
        }
        let handle = unsafe { GetStdHandle(-10i32 as u32) };
        let mut mode = 0;
        if unsafe { GetConsoleMode(handle, &mut mode) } == 0
            || unsafe { SetConsoleMode(handle, mode & !4) } == 0
        {
            return Err("无法关闭终端回显".into());
        }
        Some((handle, mode))
    } else {
        None
    };
    let mut line = String::new();
    let result = std::io::stdin().read_line(&mut line);
    #[cfg(unix)]
    if let Some(state) = previous {
        unsafe { libc::tcsetattr(0, libc::TCSANOW, &state) };
        eprintln!();
    }
    #[cfg(windows)]
    if let Some((handle, mode)) = previous {
        unsafe extern "system" {
            fn SetConsoleMode(h: *mut std::ffi::c_void, m: u32) -> i32;
        }
        unsafe { SetConsoleMode(handle, mode) };
        eprintln!();
    }
    result.map_err(|e| e.to_string())?;
    Ok(line.trim_end_matches(['\r', '\n']).to_string())
}
pub fn station_admin_cli(args: &[String]) -> Result<(), String> {
    let mode = args.first().map(String::as_str).ok_or("缺少本机管理命令")?;
    let root = args
        .get(1)
        .ok_or("必须显式指定工位根目录，不使用生产默认目录")?;
    let mut service = FactoryRuntimeService::open(PathBuf::from(root))?;
    if mode == "--factory-station-init" {
        if !service.users.users.is_empty()
            || service
                .station_root
                .join("config/users.initialized")
                .exists()
        {
            return Err("账号库已初始化，禁止重复初始化".into());
        }
        let username = console_line("首位设备管理员用户名：", false)?;
        let display = console_line("姓名：", false)?;
        let mut password = console_line("初始口令（至少 8 位，不回显）：", true)?;
        let confirmation = console_line("确认口令：", true)?;
        if password != confirmation {
            return Err("口令不一致，未创建账号".into());
        }
        service.initialize_admin(&username, &display, &password)?;
        password.clear();
    } else {
        let username = console_line("设备管理员用户名：", false)?;
        let mut password = console_line("口令（不回显）：", true)?;
        service.login(&username, &password)?;
        password.clear();
        service.require_permission("station.manage")?;
        let target = args.get(2).ok_or("缺少登记配方文件或迁移目标 bundleId")?;
        if mode == "--factory-register-recipe" {
            if args.get(3).is_some_and(|s| s == "--lid-pkg-native") {
                service
                    .register_native_recipe_file(Path::new(target), args.get(4).map(Path::new))?;
            } else {
                let data = fs::read(target).map_err(|e| e.to_string())?;
                let bundle: Value = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
                service.register_recipe(bundle)?;
            }
        } else if mode == "--factory-migrate-overrides" {
            eprintln!("仅将保留的旧覆盖值绑定至明确登记的配方 {target}，不清空旧文件；请已离线核对配方和样本。");
            if console_line("输入目标 bundleId 确认：", false)? != *target {
                return Err("确认不匹配，迁移未执行".into());
            }
            service.migrate_legacy_overrides(target)?;
        } else {
            return Err("未知本机管理命令".into());
        }
    }
    println!("本机工位管理完成");
    Ok(())
}
#[tauri::command]
pub async fn factory_register_recipe_file(native_lid_pkg: Option<bool>) -> Result<Value, String> {
    with_service(|s| s.require_permission("station.manage"))?;
    let picked = rfd::AsyncFileDialog::new()
        .set_title("登记固定产线配方与验收样本")
        .add_filter("Factory Bundle", &["json"])
        .pick_file()
        .await
        .ok_or("已取消登记")?;
    if native_lid_pkg.unwrap_or(false) {
        return with_service(|s| s.register_native_recipe_file(picked.path(), None));
    }
    let bytes = fs::read(picked.path()).map_err(|e| e.to_string())?;
    let bundle: Value = serde_json::from_slice(&bytes).map_err(|_| "配方 JSON 无效")?;
    with_service(|s| s.register_recipe(bundle))
}
