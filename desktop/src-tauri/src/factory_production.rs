// The current native endpoint executes Lid-Pkg only. Never approve ignored settings.
const NATIVE_CHECKS: &[&str] = &[
    "chk_weld_ring_bright",
    "chk_weld_side_bright",
    "chk_weld_contrast",
    "chk_lid_clearance",
    "chk_pkg_model_quality",
];
fn production_capability(bundle: &Value, baseline: &Value, snapshot: &Value) -> Result<(), String> {
    if bundle["manifest"]["productionBackend"] != "lid-pkg-native-v1" {
        return Err(
            "当前生产端仅支持明确登记的 lid-pkg-native-v1 配方；通用配方可编辑试算，不能正式批准"
                .into(),
        );
    }
    if baseline["paramOverrides"] != snapshot["paramOverrides"] {
        return Err(
            "算子参数变化尚无真实原生样本重跑验证，静态启发式回放不能作为生产证据；请保留草稿试算"
                .into(),
        );
    }
    if snapshot["paramOverrides"]
        .as_object()
        .is_none_or(|m| !m.is_empty())
    {
        return Err("当前正式生产仅支持原生默认算子参数加已批准公差；非空算子参数尚未完成原生样本验证，不能使用静态回放正式生效".into());
    }
    let checks = bundle["contracts"]["output"]["checks"]
        .as_array()
        .ok_or("缺少检测项")?;
    if bundle["goldenSamples"].as_array().is_none_or(|a|a.iter().any(|s|!matches!(s["nativeCategoryId"].as_str(),Some("GOOD"|"UNKNOWN"|"UNWELDED"|"SKEW"|"FAULT")))){return Err("固定样本须登记原生 nativeCategoryId，禁止使用静态启发式冒充原生结果".into());}
    for (id, _) in snapshot["tolerances"].as_object().ok_or("缺少公差")? {
        if !NATIVE_CHECKS.contains(&id.as_str()) || !checks.iter().any(|c| c["id"] == *id) {
            return Err(format!("当前原生输出不支持公差检测项 {id}"));
        }
    }
    // Registered defaults also form part of the applied production limits.
    if checks.iter().any(|c| {
        c["kind"]!="gate" && c["specEnabled"] == true && !NATIVE_CHECKS.contains(&c["id"].as_str().unwrap_or(""))
    }) {
        return Err("配方含当前原生输出无法执行的判定项".into());
    }
    Ok(())
}
fn apply_production_tolerances(
    result: &mut LidPkgInspectionResult,
    bundle: &Value,
    snapshot: &Value,
) -> Result<(), String> {
    production_capability(bundle, snapshot, snapshot)?;
    if result.outcome == "FAULT" || !result.valid {
        return Ok(());
    }
    let mut failures = Vec::new();
    for check in bundle["contracts"]["output"]["checks"]
        .as_array()
        .ok_or("缺少检测项")?
    {
        let id = check["id"].as_str().ok_or("缺少检测项身份")?;
        if check["kind"]=="gate"{continue;}
        let patch = &snapshot["tolerances"][id];
        let enabled = patch
            .get("specEnabled")
            .unwrap_or(&check["specEnabled"])
            .as_bool()
            .unwrap_or(false);
        if !enabled {
            continue;
        }
        let lsl = patch.get("lsl").unwrap_or(&check["lsl"]).as_f64();
        let usl = patch.get("usl").unwrap_or(&check["usl"]).as_f64();
        if lsl.is_none() && usl.is_none() {
            continue;
        }
        let rows = result.values_by_check[id]
            .as_array()
            .ok_or_else(|| format!("原生结果缺少 {id}"))?;
        if rows.is_empty() {
            failures.push(format!("{id}: 无量测"));
        }
        for row in rows {
            match row["value"].as_f64() {
                Some(v)
                    if row["status"] == "MEASURED"
                        && !lsl.is_some_and(|l| v < l)
                        && !usl.is_some_and(|u| v > u) => {}
                _ => failures.push(format!("{id}: 正式公差不通过")),
            }
        }
    }
    // Preserve native UNKNOWN/UNWELDED/SKEW safety classifications; tolerance failure
    // can reject a native GOOD but cannot upgrade missing or conflicting evidence.
    if !failures.is_empty() {
        result.outcome = "NG".into();
        result.category_id = "UNKNOWN".into();
        result.category_label = "正式公差不合格".into();
        result.reason = Some(failures.join("；"));
    }
    Ok(())
}
