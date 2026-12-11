#[cfg(test)]
mod access_tests {
    use super::*;
    fn station() -> (FactoryRuntimeService, PathBuf) {
        let path = std::env::temp_dir().join(format!(
            "agentcv-access-{}-{:?}",
            now_ms(),
            std::thread::current().id()
        ));
        (FactoryRuntimeService::open(path.clone()).unwrap(), path)
    }
    fn create(s: &mut FactoryRuntimeService, name: &str, roles: Vec<UserRole>) {
        s.manage_person(
            name.into(),
            name.into(),
            roles,
            true,
            Some("test-secret".into()),
        )
        .unwrap();
    }
    fn recipe() -> Value {
        json!({"schema":"agentcv-factory-bundle-1","manifest":{"bundleId":"recipe-a","version":"1","productionBackend":"lid-pkg-native-v1"},"pipeline":{"nodes":[]},"contracts":{"tunableParams":[{"paramPath":"x.pixelTolerancePx","min":0,"max":20}],"output":{"checks":[{"id":"chk_weld_contrast","kind":"measurement","specEnabled":true,"lsl":0,"usl":10}]}},"goldenSamples":[{"id":"fixed","nativeCategoryId":"GOOD","valuesByCheck":{"chk_weld_contrast":[{"instanceId":"one","status":"MEASURED","value":1.5}]},"overlays":[]}]})
    }
    #[test]
    fn studio_export_registers_via_real_native_execution() {
        let (mut s, path) = station();
        let script = r#"import fs from 'node:fs';import {compileFactoryBundle} from './src/factory/bundle-contract.js';
const projectPath=process.cwd()+'/../Lid-Pkg-分類結果.agentcv';
const project=JSON.parse(fs.readFileSync(projectPath+'/manifest.agentcv.json')).project;
// Copy one existing project image to keep acceptance bounded; no handwritten production fields.
project.images=project.images.filter(i=>i.id==='c01e5fd2-8c1a-4d25-87c0-eac5da734756').slice(0,1);
if(!project.images.length)throw Error('real project sample missing');project.activeId=project.images[0].id;
const bundle=compileFactoryBundle(project,{projectPath});process.stdout.write(JSON.stringify(bundle));"#;
        let output = std::process::Command::new(crate::executable("node").unwrap())
            .args(["--input-type=module", "-e", script])
            .current_dir(PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let bundle: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert!(bundle["manifest"].get("productionBackend").is_none());
        assert!(bundle["goldenSamples"][0].get("nativeCategoryId").is_none());
        let export = path.join("studio-export.json");
        fs::write(&export, &output.stdout).unwrap();
        s.login("admin", "8888").unwrap();
        // A normal offline registration can be promoted by the explicit native UI/CLI path.
        s.register_recipe(bundle.clone()).unwrap();
        let registered = s.register_native_recipe_file(&export, None).unwrap();
        assert_eq!(registered["nativeVerified"],true);
        assert!(s.register_recipe(registered["bundle"].clone()).is_err());
        let id = registered["bundle"]["manifest"]["bundleId"]
            .as_str()
            .unwrap()
            .to_string();
        let sample = &registered["bundle"]["goldenSamples"][0];
        assert!(sample["nativeExecution"]["contentSha256"]
            .as_str()
            .is_some());
        assert_eq!(
            registered["bundle"]["manifest"]["productionBackend"],
            "lid-pkg-native-v1"
        );
        let image = PathBuf::from(sample["assetFilePath"].as_str().unwrap());
        let value = sample["valuesByCheck"]["chk_weld_contrast"][0]["value"]
            .as_f64()
            .unwrap();
        create(&mut s, "real-process", vec![UserRole::Engineer]);
        create(&mut s, "real-quality", vec![UserRole::Quality]);
        s.login("real-process", "test-secret").unwrap();
        let snapshot = json!({"tolerances":{"chk_weld_contrast":{"specEnabled":true,"lsl":value-1.0,"usl":value+1.0}},"paramOverrides":{}});
        let change = s
            .submit_change(id.clone(), 0, snapshot.clone(), json!({}))
            .unwrap();
        assert_eq!(change["validation"]["hardErrors"], json!([]));
        s.login("real-quality", "test-secret").unwrap();
        s.review_change(
            change["id"].as_str().unwrap().into(),
            "approve".into(),
            "".into(),
        )
        .unwrap();
        s.logout();
        s.machine_state = MachineState::AutoRun;
        let context = s
            .inspection_parameters(Some(&id), None, true)
            .unwrap()
            .unwrap();
        assert_eq!(context["snapshot"], snapshot);
        let (_, status) = s
            .inspect_image_native(&image, None, Some(&context), true)
            .unwrap();
        assert_eq!(status.shift.total, 1);
        s.machine_state = MachineState::Ready;
        s.login("admin", "8888").unwrap();
        let mut missing = bundle.clone();
        missing["manifest"]["bundleId"] = json!("missing");
        missing["goldenSamples"][0]["assetFilePath"] = json!("does-not-exist.bmp");
        fs::write(&export, serde_json::to_vec(&missing).unwrap()).unwrap();
        assert!(s
            .register_native_recipe_file(&export, None)
            .unwrap_err()
            .contains("缺失"));
        assert!(!s.recipe_workflow.registry.contains_key("missing"));
        let truncated = path.join("truncated.bmp");
        fs::write(&truncated, b"BMtruncated").unwrap();
        missing["goldenSamples"][0]["assetFilePath"] = json!(truncated.to_string_lossy());
        missing["goldenSamples"][0]
            .as_object_mut()
            .unwrap()
            .remove("sha256");
        fs::write(&export, serde_json::to_vec(&missing).unwrap()).unwrap();
        assert!(s
            .register_native_recipe_file(&export, None)
            .unwrap_err()
            .contains("原生执行失败"));
        assert!(!s.recipe_workflow.registry.contains_key("missing"));
        missing["contracts"]["output"]["checks"][1]["id"] = json!("unsupported-metric");
        fs::write(&export, serde_json::to_vec(&missing).unwrap()).unwrap();
        assert!(s
            .register_native_recipe_file(&export, None)
            .unwrap_err()
            .contains("不是当前"));
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn approved_full_snapshot_controls_real_lid_production() {
        let (mut s, path) = station();
        let image = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../analysis/lid-round4/results/05/original.bmp");
        let raw = inspect_lid_pkg_file(&image, &LidPkgParams::default()).unwrap();
        assert!(raw.valid, "sample must have real native metrics");
        assert_eq!(
            raw.category_id, "GOOD",
            "controlled sample must begin as native GOOD"
        );
        let value = raw.values_by_check["chk_weld_contrast"][0]["value"]
            .as_f64()
            .unwrap();
        let mut bundle = recipe();
        bundle["contracts"]["output"]["checks"][0]["lsl"] = json!(value - 1.0);
        bundle["contracts"]["output"]["checks"][0]["usl"] = json!(value + 1.0);
        bundle["goldenSamples"][0]["valuesByCheck"] = raw.values_by_check.clone();
        bundle["goldenSamples"][0]["nativeCategoryId"] = json!(raw.category_id);
        s.login("admin", "8888").unwrap();
        s.register_recipe_impl(bundle,true).unwrap();
        create(&mut s, "process", vec![UserRole::Engineer]);
        create(&mut s, "quality", vec![UserRole::Quality]);
        let snapshot = json!({"tolerances":{"chk_weld_contrast":{"specEnabled":true,"lsl":value-0.5,"usl":value+0.5}},"paramOverrides":{}});
        s.login("process", "test-secret").unwrap();
        let unsupported = json!({"tolerances":{},"paramOverrides":{"x.pixelTolerancePx":5}});
        let u = s
            .submit_change("recipe-a".into(), 0, unsupported, json!({}))
            .unwrap();
        s.login("quality", "test-secret").unwrap();
        for decision in ["approve", "exception"] {
            assert!(s
                .review_change(
                    u["id"].as_str().unwrap().into(),
                    decision.into(),
                    "cannot certify static operator replay".into()
                )
                .is_err());
        }
        s.review_change(
            u["id"].as_str().unwrap().into(),
            "reject".into(),
            "unsupported operator".into(),
        )
        .unwrap();
        s.login("process", "test-secret").unwrap();
        let pending = s
            .submit_change("recipe-a".into(), 0, snapshot.clone(), json!({}))
            .unwrap();
        s.logout();
        let before = s
            .inspection_parameters(Some("recipe-a"), None, true)
            .unwrap()
            .unwrap();
        assert_eq!(before["snapshot"], initial_recipe().snapshot);
        s.login("quality", "test-secret").unwrap();
        s.review_change(
            pending["id"].as_str().unwrap().into(),
            "approve".into(),
            "".into(),
        )
        .unwrap();
        s.logout();
        s.machine_state = MachineState::AutoRun;
        let context = s
            .inspection_parameters(Some("recipe-a"), Some(json!({"spoof":1})), true)
            .unwrap()
            .unwrap();
        assert_eq!(context["snapshot"], snapshot);
        let (good, _) = s
            .inspect_image_native(&image, None, Some(&context), true)
            .unwrap();
        assert_eq!(good.category_id, raw.category_id);
        s.machine_state = MachineState::Ready;
        s.login("process", "test-secret").unwrap();
        let reject_snapshot = json!({"tolerances":{"chk_weld_contrast":{"specEnabled":true,"lsl":value+10.0,"usl":value+20.0}},"paramOverrides":{}});
        let change = s
            .submit_change(
                "recipe-a".into(),
                1,
                reject_snapshot,
                json!({"passed":true}),
            )
            .unwrap();
        s.login("quality", "test-secret").unwrap();
        assert!(s
            .review_change(
                change["id"].as_str().unwrap().into(),
                "approve".into(),
                "".into()
            )
            .is_err());
        s.review_change(
            change["id"].as_str().unwrap().into(),
            "exception".into(),
            "Controlled QA rejection limit".into(),
        )
        .unwrap();
        s.logout();
        s.machine_state = MachineState::AutoRun;
        let context = s
            .inspection_parameters(Some("recipe-a"), None, true)
            .unwrap()
            .unwrap();
        let (ng, status) = s
            .inspect_image_native(&image, Some("controlled.bmp"), Some(&context), true)
            .unwrap();
        assert_eq!(ng.outcome, "NG");
        assert_eq!(ng.category_id, "UNKNOWN");
        assert!(ng.reason.unwrap().contains("正式公差"));
        assert_eq!(status.shift.by_category["UNKNOWN"], 1);
        assert_eq!(status.io.last_category.as_deref(), Some("UNKNOWN"));
        assert_eq!(status.last_result.unwrap().category_id, "UNKNOWN");
        let csv = fs::read_dir(
            path.join("RealTimeData")
                .join(sanitize_segment(&s.station.lot_id)),
        )
        .unwrap()
        .filter_map(Result::ok)
        .find(|e| {
            e.path().extension().is_some_and(|x| x == "csv")
                && fs::read_to_string(e.path())
                    .unwrap_or_default()
                    .contains("controlled.bmp")
        })
        .unwrap();
        assert!(fs::read_to_string(csv.path())
            .unwrap()
            .contains("NG,UNKNOWN"));
        assert!(s
            .inspection_parameters(Some("foreign"), None, true)
            .is_err());
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn initialization_migration_and_nonwaivable_validation() {
        let (mut s, path) = station();
        s.users.users.clear();
        s.save_users().unwrap();
        s.initialize_admin("personal-admin", "Admin", "private-secret")
            .unwrap();
        assert!(s
            .initialize_admin("other", "Other", "private-secret")
            .is_err());
        assert!(FactoryRuntimeService::open(path.clone()).is_err());
        s.login("personal-admin", "private-secret").unwrap();
        s.register_recipe_impl(recipe(),true).unwrap();
        create(&mut s, "process", vec![UserRole::Engineer]);
        create(&mut s, "reviewer", vec![UserRole::Quality]);
        let legacy = json!({"x.pixelTolerancePx":5});
        fs::write(
            path.join("config/overrides.json"),
            serde_json::to_vec(&legacy).unwrap(),
        )
        .unwrap();
        s.committed_overrides = legacy.clone();
        let receipt = s.migrate_legacy_overrides("recipe-a").unwrap();
        assert_eq!(
            s.recipe_workflow.recipes["recipe-a"].snapshot["paramOverrides"],
            legacy
        );
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(path.join("config/overrides.json")).unwrap())
                .unwrap(),
            legacy
        );
        assert!(Path::new(receipt["backup"].as_str().unwrap()).exists());
        assert_eq!(
            s.migrate_legacy_overrides("recipe-a").unwrap()["alreadyMigrated"],
            true
        );
        s.login("process", "test-secret").unwrap();
        let candidate = json!({"tolerances":{"chk_weld_contrast":{"lsl":2,"usl":3,"specEnabled":true}},"paramOverrides":{"x.pixelTolerancePx":5}});
        let c = s
            .submit_change("recipe-a".into(), 1, candidate, json!({"passed":true}))
            .unwrap();
        assert_eq!(c["validation"]["passed"], false);
        assert_eq!(c["validation"]["hardErrors"], json!([]));
        s.login("reviewer", "test-secret").unwrap();
        let id = c["id"].as_str().unwrap().to_string();
        assert!(s
            .review_change(id.clone(), "approve".into(), "".into())
            .is_err());
        assert!(s
            .review_change(
                id,
                "exception".into(),
                "Documented regression exception".into(),
            )
            .is_err()); // Legacy non-default operators remain preserved but not production-certified.
        s.login("personal-admin", "private-secret").unwrap();
        let mut bad = recipe();
        bad["manifest"]["bundleId"] = json!("bad-measurement");
        bad["contracts"]["output"]["checks"][0]["measurementMetricId"] = json!("length");
        bad["contracts"]["output"]["checks"][0]["measurementGeometry"] = json!("segment");
        s.register_recipe_impl(bad,true).unwrap();
        s.login("process", "test-secret").unwrap();
        let c = s
            .submit_change(
                "bad-measurement".into(),
                0,
                json!({"tolerances":{},"paramOverrides":{"x.pixelTolerancePx":5}}),
                json!({"passed":true}),
            )
            .unwrap();
        assert!(!c["validation"]["hardErrors"].as_array().unwrap().is_empty());
        s.login("reviewer", "test-secret").unwrap();
        for decision in ["approve", "exception"] {
            assert!(s
                .review_change(
                    c["id"].as_str().unwrap().into(),
                    decision.into(),
                    "cannot waive evidence".into()
                )
                .is_err());
        }
        drop(s);
        let mut s = FactoryRuntimeService::open(path.clone()).unwrap();
        s.login("personal-admin", "private-secret").unwrap();
        assert!(s
            .initialize_admin("other", "Other", "private-secret")
            .is_err());
        assert!(!s.legacy_unbound());
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn personal_accounts_roles_revocation_and_legacy_hashes() {
        let (mut s, path) = station();
        s.login("admin", "8888").unwrap();
        assert!(s.require_permission("recipe.review").is_err());
        assert!(s.require_permission("recipe.submit").is_err());
        assert!(s
            .manage_person("admin".into(), "A".into(), vec![], false, None)
            .is_err());
        create(&mut s, "maint", vec![UserRole::Maintenance]);
        create(&mut s, "quality", vec![UserRole::Quality]);
        create(&mut s, "op", vec![UserRole::Operator]);
        let users = s.list_people().unwrap().to_string();
        assert!(
            !users.contains("passwordHash")
                && !users.contains("saltHex")
                && !users.contains("test-secret")
        );
        s.login("maint", "test-secret").unwrap();
        assert!(s.manual_io_jog(1).is_err());
        s.transition_state(MachineState::Maintenance).unwrap();
        assert!(s.manual_io_jog(1).is_ok());
        assert!(s.require_permission("accounts.manage").is_err());
        s.login("op", "test-secret").unwrap();
        assert!(s.require_permission("production.operate").is_ok());
        assert!(s.require_permission("maintenance.perform").is_err());
        s.login("admin", "8888").unwrap();
        s.set_user_pin("op", "new-secret").unwrap();
        assert!(s.login("op", "test-secret").is_err());
        s.login("op", "new-secret").unwrap();
        s.auth.expires_at_ms = Some(0);
        s.refresh_auth_timeout();
        assert!(s.auth.expires_at_ms.is_none());
        s.login("admin", "8888").unwrap();
        create(&mut s, "second-admin", vec![UserRole::Admin]);
        s.manage_person(
            "admin".into(),
            "admin".into(),
            vec![UserRole::Operator],
            false,
            None,
        )
        .unwrap();
        assert!(s.auth.expires_at_ms.is_none());
        drop(s);
        let mut s = FactoryRuntimeService::open(path.clone()).unwrap();
        assert!(s.login("admin", "8888").is_err());
        s.login("engineer", "2026").unwrap();
        assert_eq!(s.auth.roles, vec![UserRole::Engineer]);
        assert!(s.require_permission("maintenance.perform").is_err());
        assert!(s.require_permission("station.manage").is_err());
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn immutable_recipe_review_reject_release_restart_and_stale_baseline() {
        let (mut s, path) = station();
        s.login("admin", "8888").unwrap();
        create(
            &mut s,
            "process",
            vec![UserRole::Engineer, UserRole::Quality],
        );
        create(&mut s, "reviewer", vec![UserRole::Quality]);
        s.register_recipe_impl(recipe(),true).unwrap();
        s.login("process", "test-secret").unwrap();
        let snapshot = json!({"tolerances":{"chk_weld_contrast":{"lsl":1,"usl":2,"specEnabled":true}},"paramOverrides":{}});
        let c = s
            .submit_change(
                "recipe-a".into(),
                0,
                snapshot.clone(),
                json!({"passed":true}),
            )
            .unwrap();
        assert!(s.recipe_workflow.recipes.is_empty());
        let id = c["id"].as_str().unwrap().to_string();
        assert!(s
            .review_change(id.clone(), "exception".into(), "self".into())
            .is_err());
        assert!(s
            .submit_change("recipe-a".into(), 0, snapshot.clone(), json!({}))
            .is_err());
        assert!(s
            .commit_recipe_overrides("recipe-a", snapshot.clone())
            .is_err());
        s.login("reviewer", "test-secret").unwrap();
        assert!(s
            .submit_change("b".into(), 0, snapshot.clone(), json!({}))
            .is_err());
        assert_eq!(s.recipe_workflow.changes[0].validation["passed"], true);
        assert!(s
            .review_change(id.clone(), "exception".into(), "".into())
            .is_err());
        s.machine_state = MachineState::AutoRun;
        assert!(s
            .review_change(id.clone(), "exception".into(), "review".into())
            .is_err());
        s.machine_state = MachineState::Ready;
        s.review_change(id.clone(), "reject".into(), "needs evidence".into())
            .unwrap();
        assert!(s.recipe_workflow.recipes.is_empty());
        assert!(s
            .review_change(id, "exception".into(), "retry".into())
            .is_err());
        s.login("process", "test-secret").unwrap();
        let c = s
            .submit_change(
                "recipe-a".into(),
                0,
                snapshot.clone(),
                json!({"gate":{"passed":true}}),
            )
            .unwrap();
        let id = c["id"].as_str().unwrap().to_string();
        drop(s);
        let mut s = FactoryRuntimeService::open(path.clone()).unwrap();
        assert_eq!(s.recipe_workflow.changes[1].snapshot, snapshot);
        s.login("reviewer", "test-secret").unwrap();
        s.review_change(id, "approve".into(), "".into()).unwrap();
        assert_eq!(s.recipe_workflow.recipes["recipe-a"].snapshot, snapshot);
        assert!(!s.recipe_workflow.recipes.contains_key("recipe-b"));
        s.login("process", "test-secret").unwrap();
        assert!(s
            .submit_change("recipe-a".into(), 0, snapshot.clone(), json!({}))
            .is_err());
        let next = json!({"tolerances":{},"paramOverrides":{"x.pixelTolerancePx":8}});
        let c = s
            .submit_change("recipe-a".into(), 1, next, json!({}))
            .unwrap();
        s.recipe_workflow
            .recipes
            .get_mut("recipe-a")
            .unwrap()
            .revision += 1;
        s.login("reviewer", "test-secret").unwrap();
        assert!(s
            .review_change(
                c["id"].as_str().unwrap().into(),
                "exception".into(),
                "stale".into()
            )
            .is_err());
        drop(s);
        let mut s = FactoryRuntimeService::open(path.clone()).unwrap();
        s.logout();
        let params = s
            .inspection_parameters(
                Some("recipe-a"),
                Some(json!({"x.pixelTolerancePx":999})),
                true,
            )
            .unwrap()
            .unwrap();
        assert_eq!(params["snapshot"], snapshot);
        assert!(s.inspection_parameters(None, None, true).is_err());
        assert!(s.recent_audit.iter().any(|a| a.action == "RECIPE_DECIDED"));
        fs::remove_dir_all(path).unwrap();
    }

    #[test]
    fn fresh_station_advertises_bootstrap_until_first_admin_is_initialized() {
        let path = std::env::temp_dir().join(format!(
            "agentcv-bootstrap-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut s = FactoryRuntimeService::open(path.clone()).unwrap();
        // Simulate real production fresh station (cfg(test) seeds legacy fixtures by default).
        s.users.users.clear();
        s.save_users().unwrap();
        assert_eq!(s.status_snapshot().access["needsBootstrap"], json!(true));
        s.initialize_admin("admin_gui", "设备管理员", "init-pass-88")
            .unwrap();
        assert_eq!(s.status_snapshot().access["needsBootstrap"], json!(false));
        assert!(s
            .initialize_admin("admin_two", "重复管理员", "init-pass-99")
            .is_err());
        s.login("admin_gui", "init-pass-88").unwrap();
        assert_eq!(s.auth.username, "admin_gui");
        assert!(s.auth.permissions.iter().any(|p| p == "accounts.manage"));
        fs::remove_dir_all(path).unwrap();
    }
}
