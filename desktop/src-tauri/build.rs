fn main() {
    let desktop=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    println!("cargo:rerun-if-changed=../src");
    println!("cargo:rerun-if-changed=../scripts/factory-release-validator-entry.mjs");
    println!("cargo:rerun-if-changed=../scripts/build-factory-validator.mjs");
    let status=std::process::Command::new("node").arg(desktop.join("scripts/build-factory-validator.mjs")).current_dir(desktop).status().expect("Node.js required to build fixed factory validator");
    assert!(status.success(),"fixed factory validator generation failed");
    tauri_build::build()
}
