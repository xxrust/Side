// Included in factory_runtime: all authorization is evaluated inside its service mutex.
const PERMISSIONS: &[(&str, &str)] = &[
    ("production.operate", "监看、启停、切批次、确认普通警报"),
    ("recipe.edit", "参数/限值草稿与试算回测"),
    ("recipe.submit", "提交配方审批"),
    ("recipe.review", "审核、驳回、正式或例外放行"),
    ("maintenance.perform", "故障联锁复位、维护态及手动点动"),
    ("accounts.manage", "人员账号、职别及口令管理"),
    ("station.manage", "工位策略、存图及留存清理管理"),
];
fn role_permissions(roles: &[UserRole]) -> Vec<String> {
    let mut result = BTreeSet::new();
    for role in roles {
        let grants: &[&str] = match role {
            UserRole::Operator => &["production.operate"],
            UserRole::Engineer => &["recipe.edit", "recipe.submit"],
            UserRole::Quality => &["recipe.review"],
            UserRole::Maintenance => &["maintenance.perform"],
            UserRole::Admin => &["accounts.manage", "station.manage"],
        };
        result.extend(grants.iter().map(|s| s.to_string()));
    }
    result.into_iter().collect()
}
fn user_roles(user: &StoredUser) -> Vec<UserRole> {
    // Legacy accounts map to exactly their named role, never hierarchical inheritance.
    user.roles.clone().unwrap_or_else(|| vec![user.role])
}
fn access_metadata(needs_bootstrap: bool) -> Value {
    let roles = [UserRole::Operator, UserRole::Engineer, UserRole::Quality, UserRole::Maintenance, UserRole::Admin].iter().map(|r|
        json!({"id": r, "label": if *r == UserRole::Admin {"设备管理员"} else {r.label_zh()}, "permissions": role_permissions(&[*r])})
    ).collect::<Vec<_>>();
    let permissions = PERMISSIONS
        .iter()
        .map(|(id, label)| json!({"id":id,"label":label}))
        .collect::<Vec<_>>();
    json!({"roles":roles,"permissions":permissions,"needsBootstrap":needs_bootstrap})
}
fn public_user(user: &StoredUser) -> Value {
    json!({"username":user.username,"displayName":user.display_name,"enabled":user.enabled,"roles":user_roles(user)})
}
fn atomic_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let temp = path.with_extension("tmp");
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    let mut options = OpenOptions::new();
    options.create(true).truncate(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    fs::rename(temp, path).map_err(|e| e.to_string())
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecipeWorkflow {
    #[serde(default)]
    registry: BTreeMap<String, Value>,
    #[serde(default)]
    migrations: Vec<Value>,
    recipes: BTreeMap<String, RecipeVersion>,
    changes: Vec<RecipeChange>,
    sequence: u64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecipeVersion {
    revision: u64,
    snapshot: Value,
    fingerprint: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecipeChange {
    id: String,
    recipe_id: String,
    baseline_revision: u64,
    baseline_fingerprint: String,
    before: Value,
    snapshot: Value,
    fingerprint: String,
    submitter: String,
    submitted_at: String,
    replay_summary: Value,
    validation_boundary: String,
    status: String,
    reviewer: Option<String>,
    decided_at: Option<String>,
    reason: Option<String>,
    changed_fields: Vec<FieldDiff>,
    #[serde(default)]
    validation: Value,
    #[serde(default)]
    decision: Option<String>,
    #[serde(default)]
    review_validation: Option<Value>,
}
fn fingerprint(value: &Value) -> String {
    // Normalize object order; callers cannot change identity by reordering JSON keys.
    fn canonical(v: &Value) -> Value {
        match v {
            Value::Object(map) => {
                let sorted: BTreeMap<_, _> =
                    map.iter().map(|(k, v)| (k.clone(), canonical(v))).collect();
                serde_json::to_value(sorted).unwrap()
            }
            Value::Array(a) => Value::Array(a.iter().map(canonical).collect()),
            _ => v.clone(),
        }
    }
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&canonical(value)).unwrap())
    )
}
fn initial_recipe() -> RecipeVersion {
    let snapshot = json!({"tolerances":{},"paramOverrides":{}});
    RecipeVersion {
        revision: 0,
        fingerprint: fingerprint(&snapshot),
        snapshot,
    }
}
fn read_workflow(root: &Path) -> Result<RecipeWorkflow, String> {
    let p = root.join("config/recipe-workflow.json");
    if !p.exists() {
        return Ok(RecipeWorkflow::default());
    }
    serde_json::from_slice(&fs::read(p).map_err(|e| e.to_string())?)
        .map_err(|e| format!("审批数据库损坏：{e}"))
}
fn validate_snapshot(snapshot: &Value) -> Result<(), String> {
    let object = snapshot.as_object().ok_or("参数快照须为对象")?;
    if object
        .keys()
        .any(|k| !["tolerances", "paramOverrides"].contains(&k.as_str()))
        || object.len() != 2
    {
        return Err("快照只接受 tolerances 和 paramOverrides".into());
    }
    let tolerances = snapshot["tolerances"].as_object().ok_or("限值须为对象")?;
    for limit in tolerances.values() {
        let map = limit.as_object().ok_or("限值项须为对象")?;
        if map
            .keys()
            .any(|k| !["lsl", "usl", "specEnabled"].contains(&k.as_str()))
        {
            return Err("未知限值字段".into());
        }
        for key in ["lsl", "usl"] {
            if let Some(v) = map.get(key) {
                if !v.is_null() && !v.is_number() {
                    return Err("限值须为数值或空".into());
                }
            }
        }
        if let Some(v) = map.get("specEnabled") {
            if !v.is_boolean() {
                return Err("specEnabled 须为布尔值".into());
            }
        }
        if let (Some(l), Some(u)) = (limit["lsl"].as_f64(), limit["usl"].as_f64()) {
            if l > u {
                return Err("限值下限不得大于上限".into());
            }
        }
    }
    let params = snapshot["paramOverrides"]
        .as_object()
        .ok_or("参数须为对象")?;
    fn numeric_tree(v: &Value) -> bool {
        match v {
            Value::Object(m) => m.values().all(numeric_tree),
            Value::Number(_) | Value::Bool(_) | Value::Null => true,
            _ => false,
        }
    }
    if !params.values().all(numeric_tree) || serde_json::to_vec(snapshot).unwrap().len() > 1_000_000
    {
        return Err("参数快照类型或大小不合法".into());
    }
    Ok(())
}
impl FactoryRuntimeService {
    fn validate_registered(
        &self,
        recipe_id: &str,
        baseline: &Value,
        snapshot: &Value,
    ) -> Result<Value, String> {
        let registered = self
            .recipe_workflow
            .registry
            .get(recipe_id)
            .ok_or("配方尚未由设备管理员离线注册，请先注册固定配方与验收样本")?;
        let source = include_str!("../../scripts/factory-release-validator.mjs");
        let node = crate::executable(if cfg!(windows) { "node.exe" } else { "node" })
            .ok_or("固定发布校验器需要本机 Node.js 20+；未执行验证，禁止放行")?;
        let mut child = crate::background_command::new(node)
            .args([
                "--input-type=module",
                "--eval",
                source,
                "--",
                "--backend-stdio",
            ])
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|_| "无法启动固定发布校验器")?;
        let input = json!({"bundle":registered["bundle"],"policy":registered["policy"],"baseline":baseline,"snapshot":snapshot});
        let mut stdin = child.stdin.take().ok_or("校验器输入不可用")?;
        let bytes = serde_json::to_vec(&input).map_err(|e| e.to_string())?;
        let writer = std::thread::spawn(move || stdin.write_all(&bytes));
        let stdout = child.stdout.take().ok_or("校验器输出不可用")?;
        let reader = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            stdout
                .take(2_000_001)
                .read_to_end(&mut bytes)
                .map(|_| bytes)
        });
        let deadline = std::time::Instant::now() + Duration::from_secs(20);
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("校验器状态不可用".into());
                }
            }
            if std::time::Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                let _ = writer.join();
                let _ = reader.join();
                return Err("发布校验超时，禁止放行".into());
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        writer
            .join()
            .map_err(|_| "校验器输入线程失败")?
            .map_err(|_| "校验器输入失败")?;
        let output = reader
            .join()
            .map_err(|_| "校验器输出线程失败")?
            .map_err(|_| "校验器输出失败")?;
        if !status.success() || output.len() > 2_000_000 {
            return Err("发布校验器失败或输出过大，禁止放行".into());
        }
        let mut result: Value = serde_json::from_slice(&output).map_err(|_| "校验器结果无效")?;
        result["recipeFingerprint"] = json!(fingerprint(registered));
        result["baselineFingerprint"] = json!(fingerprint(baseline));
        result["snapshotFingerprint"] = json!(fingerprint(snapshot));
        result["validatorFingerprint"] = json!(format!("{:x}", Sha256::digest(source)));
        result["validatedAt"] = json!(iso_utc_now());
        result["productionCapability"] = match if registered["nativeVerified"]==true {production_capability(&registered["bundle"],baseline,snapshot)}else{Err("此登记尚无后端原生实算证据，请通过 Lid-Pkg 原生登记入口重新登记".into())} {
            Ok(())=>json!({"supported":true,"backend":"lid-pkg-native-v1","scope":"默认原生算子与正式公差；原生不良与证据不足不可升级为合格"}),
            Err(reason)=>json!({"supported":false,"reason":reason}),
        };
        Ok(result)
    }
    fn inspection_parameters(
        &mut self,
        recipe_id: Option<&str>,
        supplied: Option<Value>,
        production: bool,
    ) -> Result<Option<Value>, String> {
        if production {
            self.require_permission("production.operate")?;
            let recipe_id = recipe_id.ok_or("生产调用必须绑定配方身份")?;
            if self.legacy_unbound() {
                return Err("旧生产参数须先离线迁移配方绑定".into());
            }
            if !self.recipe_workflow.registry.contains_key(recipe_id) {
                return Err("生产配方未登记".into());
            }
            let recipe = self
                .recipe_workflow
                .recipes
                .get(recipe_id)
                .cloned()
                .unwrap_or_else(initial_recipe);
            // Production never consumes caller-supplied parameters.
            let bundle=&self.recipe_workflow.registry[recipe_id]["bundle"];
            if self.recipe_workflow.registry[recipe_id]["nativeVerified"]!=true{return Err("配方没有后端原生登记证据，禁止生产".into());}
            production_capability(bundle,&recipe.snapshot,&recipe.snapshot)?;
            return Ok(Some(json!({"bundle":bundle,"snapshot":recipe.snapshot})));
        }
        if supplied
            .as_ref()
            .and_then(Value::as_object)
            .is_some_and(|m| !m.is_empty())
        {
            self.require_permission("recipe.edit")?;
        }
        Ok(supplied)
    }
    pub fn require_permission(&mut self, permission: &str) -> Result<(), String> {
        self.refresh_auth_timeout();
        if !self.auth.permissions.iter().any(|p| p == permission) {
            return Err(format!("权限不足：需要 {permission}（请使用个人账号登录）"));
        }
        if self.auth.expires_at_ms.is_some() {
            self.auth.expires_at_ms=Some(now_ms()+self.users.reauth_minutes.max(1)*60_000);
        }
        Ok(())
    }
    fn list_people(&mut self) -> Result<Value, String> {
        self.require_permission("accounts.manage")?;
        Ok(Value::Array(
            self.users.users.iter().map(public_user).collect(),
        ))
    }
    fn manage_person(
        &mut self,
        username: String,
        display_name: String,
        roles: Vec<UserRole>,
        enabled: bool,
        password: Option<String>,
    ) -> Result<Value, String> {
        self.require_permission("accounts.manage")?;
        let username = username.trim().to_string();
        if username.is_empty()
            || username.len() > 64
            || !username
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
            || display_name.trim().is_empty()
        {
            return Err("用户名须为 1~64 位字母数字或 _-.，姓名不能为空".into());
        }
        let mut next = self.users.clone();
        let index = next
            .users
            .iter()
            .position(|u| u.username.eq_ignore_ascii_case(&username));
        let before = index
            .map(|i| public_user(&next.users[i]))
            .unwrap_or(json!(null));
        if let Some(i) = index {
            if password.is_some() {
                return Err("已有账号请使用重置口令接口".into());
            }
            next.users[i].display_name = display_name.trim().into();
            next.users[i].roles = Some(roles);
            next.users[i].enabled = enabled;
        } else {
            let password = password.ok_or("创建账号需要初始口令")?;
            if password.len() < 4 {
                return Err("口令长度至少 4 位".into());
            }
            let salt = format!(
                "{:x}",
                Sha256::digest(format!(
                    "{}:{}:{}",
                    iso_utc_now(),
                    username,
                    next.users.len()
                ))
            );
            next.users.push(StoredUser {
                username: username.clone(),
                display_name: display_name.trim().into(),
                role: roles.first().copied().unwrap_or(UserRole::Operator),
                roles: Some(roles),
                salt_hex: salt.clone(),
                password_hash: hash_password(&salt, &password),
                enabled,
            });
        }
        if !next
            .users
            .iter()
            .any(|u| u.enabled && user_roles(u).contains(&UserRole::Admin))
        {
            return Err("不能移除最后一个有效设备管理员".into());
        }
        let after = public_user(
            next.users
                .iter()
                .find(|u| u.username.eq_ignore_ascii_case(&username))
                .unwrap(),
        );
        atomic_json(&self.station_root.join("config/users.json"), &next)?;
        self.users = next;
        self.write_audit_trace("PERSON_CHANGED", &username, &before, &after)?;
        self.refresh_auth_timeout();
        Ok(after)
    }
    fn submit_change(
        &mut self,
        recipe_id: String,
        revision: u64,
        snapshot: Value,
        replay_summary: Value,
    ) -> Result<Value, String> {
        self.require_permission("recipe.submit")?;
        if self.machine_state == MachineState::AutoRun {
            return Err("AUTO_RUN 禁止提交改参".into());
        }
        if recipe_id.trim().is_empty() || recipe_id.len() > 200 {
            return Err("配方身份无效".into());
        }
        validate_snapshot(&snapshot)?;
        if serde_json::to_vec(&replay_summary).unwrap().len() > 100_000 {
            return Err("回测摘要过大".into());
        }
        // Legacy overrides have no recipe identity. Never silently attach them to a new recipe.
        if self.legacy_unbound() {
            return Err(
                "旧 overrides.json 未绑定配方，请管理员离线确认所属配方并迁移基线后再提交".into(),
            );
        }
        let baseline = self
            .recipe_workflow
            .recipes
            .get(&recipe_id)
            .cloned()
            .unwrap_or_else(initial_recipe);
        if baseline.revision != revision {
            return Err("配方基线已过时，请刷新后重新回测".into());
        }
        if self
            .recipe_workflow
            .changes
            .iter()
            .any(|c| c.recipe_id == recipe_id && c.status == "pending")
        {
            return Err("此配方已有待审核快照".into());
        }
        if baseline.snapshot == snapshot {
            return Err("参数未改变".into());
        }
        let mut next = self.recipe_workflow.clone();
        next.sequence += 1;
        let validation = self.validate_registered(&recipe_id, &baseline.snapshot, &snapshot)?;
        let change = RecipeChange {
            id: format!("change-{}", next.sequence),
            recipe_id: recipe_id.clone(),
            baseline_revision: revision,
            baseline_fingerprint: baseline.fingerprint,
            before: baseline.snapshot.clone(),
            snapshot: snapshot.clone(),
            fingerprint: fingerprint(&snapshot),
            submitter: self.auth.username.clone(),
            submitted_at: iso_utc_now(),
            replay_summary,
            validation_boundary: validation["boundary"]
                .as_str()
                .unwrap_or("固定发布校验器拒绝无效输入")
                .into(),
            validation,
            status: "pending".into(),
            reviewer: None,
            decided_at: None,
            reason: None,
            decision: None,
            review_validation: None,
            changed_fields: diff_json_fields(&baseline.snapshot, &snapshot),
        };
        next.changes.push(change.clone());
        atomic_json(
            &self.station_root.join("config/recipe-workflow.json"),
            &next,
        )?;
        self.recipe_workflow = next;
        self.write_audit_trace(
            "RECIPE_SUBMITTED",
            &recipe_id,
            &baseline.snapshot,
            &snapshot,
        )?;
        Ok(serde_json::to_value(change).unwrap())
    }
    fn review_change(
        &mut self,
        id: String,
        decision: String,
        reason: String,
    ) -> Result<Value, String> {
        self.require_permission("recipe.review")?;
        let index = self
            .recipe_workflow
            .changes
            .iter()
            .position(|c| c.id == id)
            .ok_or("未找到审批")?;
        let change = self.recipe_workflow.changes[index].clone();
        if change.status != "pending" {
            return Err("审批已处理，请刷新".into());
        }
        if change.submitter == self.auth.username {
            return Err("同一账号不能审核自己提交的参数".into());
        }
        if !["reject", "approve", "exception"].contains(&decision.as_str()) {
            return Err("审批决定无效".into());
        }
        if decision != "approve" && reason.trim().is_empty() {
            return Err("驳回或例外审核必须说明原因".into());
        }
        let base = self
            .recipe_workflow
            .recipes
            .get(&change.recipe_id)
            .cloned()
            .unwrap_or_else(initial_recipe);
        let mut review_validation = None;
        if decision != "reject" {
            if self.machine_state == MachineState::AutoRun {
                return Err("AUTO_RUN 禁止放行改参".into());
            }
            if base.revision != change.baseline_revision
                || base.fingerprint != change.baseline_fingerprint
            {
                return Err("审批快照基线过时".into());
            }
            validate_snapshot(&change.snapshot)?;
            if self.recipe_workflow.registry[&change.recipe_id]["nativeVerified"]!=true{return Err("配方没有后端原生登记证据，禁止放行".into());}
            production_capability(&self.recipe_workflow.registry[&change.recipe_id]["bundle"],&change.before,&change.snapshot)?;
            if fingerprint(&change.snapshot) != change.fingerprint {
                return Err("审批快照完整性失败".into());
            }
            let validation =
                self.validate_registered(&change.recipe_id, &change.before, &change.snapshot)?;
            if validation["hardErrors"]
                .as_array()
                .is_none_or(|a| !a.is_empty())
            {
                return Err("不可豁免的参数或量测证据校验失败".into());
            }
            if validation["recipeFingerprint"] != change.validation["recipeFingerprint"] {
                return Err("注册配方已改变，请重新提交".into());
            }
            if decision == "approve" && validation["passed"] != true {
                return Err("后端固定样本回测未通过，禁止普通批准".into());
            }
            review_validation = Some(validation);
        }
        let mut next = self.recipe_workflow.clone();
        let updated = &mut next.changes[index];
        updated.status = if decision == "reject" {
            "rejected"
        } else {
            "released"
        }
        .into();
        updated.reviewer = Some(self.auth.username.clone());
        updated.decided_at = Some(iso_utc_now());
        updated.reason = Some(reason.trim().into());
        updated.decision = Some(decision.clone());
        updated.review_validation = review_validation;
        let receipt = serde_json::to_value(updated.clone()).unwrap();
        if decision != "reject" {
            next.recipes.insert(
                change.recipe_id.clone(),
                RecipeVersion {
                    revision: base.revision + 1,
                    snapshot: change.snapshot.clone(),
                    fingerprint: change.fingerprint.clone(),
                },
            );
        }
        // Workflow is the sole production source of truth; one atomic file contains decision and value.
        atomic_json(
            &self.station_root.join("config/recipe-workflow.json"),
            &next,
        )?;
        self.recipe_workflow = next;
        self.write_audit_trace(
            "RECIPE_DECIDED",
            &change.recipe_id,
            &json!({"snapshot":change.before}),
            &receipt,
        )?;
        Ok(receipt)
    }
}
#[tauri::command]
pub fn factory_people() -> Result<Value, String> {
    with_service(|s| s.list_people())
}
#[tauri::command]
pub fn factory_manage_person(
    username: String,
    display_name: String,
    roles: Vec<UserRole>,
    enabled: bool,
    password: Option<String>,
) -> Result<Value, String> {
    with_service(|s| s.manage_person(username, display_name, roles, enabled, password))
}
#[tauri::command]
pub fn factory_submit_change(
    recipe_id: String,
    revision: u64,
    bundle: Value,
    snapshot: Value,
    replay_summary: Value,
) -> Result<Value, String> {
    with_service(|s| {
        let registered = s
            .recipe_workflow
            .registry
            .get(&recipe_id)
            .ok_or("配方未登记")?;
        if fingerprint(&bundle) != registered["bundleFingerprint"].as_str().unwrap_or("") {
            return Err("当前显示配方与登记内容不一致，请从设置载入已登记配方".into());
        }
        s.submit_change(recipe_id, revision, snapshot, replay_summary)
    })
}
#[tauri::command]
pub fn factory_review_change(
    id: String,
    decision: String,
    reason: String,
) -> Result<Value, String> {
    with_service(|s| s.review_change(id, decision, reason))
}
