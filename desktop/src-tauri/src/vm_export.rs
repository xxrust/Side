//! Emit a self-contained source package without requiring a VM installation.
use serde_json::Value;
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

const FILES: &[(&str, &str)] = &[
    (
        "operator_runner.py",
        include_str!("../../vm43/operator_runner.py"),
    ),
    ("build_vm.py", include_str!("../../vm43/build_vm.py")),
    ("vm_worker.hpp", include_str!("../../vm43/vm_worker.hpp")),
    ("README.txt", include_str!("../../vm43/README.txt")),
    (
        "requirements.txt",
        include_str!("../../vm43/requirements.txt"),
    ),
    ("cv-runtime.py", include_str!("../../scripts/cv-runtime.py")),
    (
        "structured-layers-contract.json",
        include_str!("../../scripts/structured-layers-contract.json"),
    ),
];

fn write_package(parent: &Path, plan: &Value) -> Result<PathBuf, String> {
    if plan["schema"] != "agentcv-vm43-1" {
        return Err("未知的 VM 导出格式".into());
    }
    let target = plan["targetId"].as_str().ok_or("缺少节点标识")?;
    let ports = plan["ports"].as_array().ok_or("缺少输出端口")?;
    let mut interface =
        String::from("InImage    IMAGE (Mono8 / RGB24)    Input\nResultValid    INT    Output\n");
    for port in ports {
        interface.push_str(&format!(
            "{}    {}    Output    result.{}\n",
            port["port"].as_str().ok_or("端口缺少名称")?,
            port["vmType"].as_str().ok_or("端口缺少类型")?,
            port["path"].as_str().ok_or("端口缺少结果路径")?
        ));
    }
    let safe: String = target
        .chars()
        .take(60)
        .map(|c| {
            if c.is_alphanumeric() || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let mut suffix = 1;
    let folder = loop {
        let name = if suffix == 1 {
            format!("VM43-{safe}")
        } else {
            format!("VM43-{safe}-{suffix}")
        };
        let candidate = parent.join(name);
        match fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => suffix += 1,
            Err(e) => return Err(e.to_string()),
        }
    };
    let write = || -> Result<(), String> {
        for (name, data) in FILES {
            fs::write(folder.join(name), data).map_err(|e| e.to_string())?;
        }
        fs::write(folder.join("PORTS.txt"), interface).map_err(|e| e.to_string())?;
        fs::write(
            folder.join("operator.json"),
            serde_json::to_vec_pretty(plan).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())
    };
    if let Err(error) = write() {
        let _ = fs::remove_dir_all(&folder);
        return Err(error);
    }
    Ok(folder)
}

pub fn write_headless() -> Result<(), String> {
    let directory = std::env::args_os().nth(2).ok_or("缺少输出目录")?;
    let plan: Value = serde_json::from_reader(std::io::stdin().lock()).map_err(|e| e.to_string())?;
    println!("{}", write_package(Path::new(&directory), &plan)?.display());
    Ok(())
}

#[tauri::command]
pub async fn export_vm43_operator(plan: Value) -> Result<Option<String>, String> {
    let Some(parent) = rfd::AsyncFileDialog::new()
        .set_title("选择 VM 算子源码包保存目录")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    Ok(Some(
        write_package(parent.path(), &plan)?
            .to_string_lossy()
            .into_owned(),
    ))
}

#[tauri::command]
pub async fn build_vm43_operator(package: String) -> Result<Option<String>, String> {
    if !cfg!(windows) {
        return Err("VM 模块编译需要 Windows x64。".into());
    }
    let folder = PathBuf::from(package);
    // Only launch the adapter shipped by this version of AgentCV.
    let builder = folder.join("build_vm.py");
    if fs::read(&builder).map_err(|e| e.to_string())? != include_bytes!("../../vm43/build_vm.py") {
        return Err("构建脚本与当前 AgentCV 版本不同，请重新导出。".into());
    }
    let Some(template) = rfd::AsyncFileDialog::new()
        .set_title("选择含 XML、Proj_ 和 CsProj_ 的官方模板目录")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let Some(python) = rfd::AsyncFileDialog::new()
        .set_title("选择已安装 OpenCV、NumPy、Pillow 的 x64 python.exe")
        .add_filter("Python", &["exe"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let result = std::process::Command::new(python.path())
            .arg("-I")
            .arg(builder)
            .arg(template.path())
            .env("PYTHONIOENCODING", "utf-8")
            .output()
            .map_err(|e| e.to_string())?;
        let output = String::from_utf8_lossy(&result.stdout);
        if !result.status.success() {
            let log = format!("{}\n{}", output, String::from_utf8_lossy(&result.stderr));
            let _ = fs::write(folder.join("build.log"), log.as_bytes());
            return Err(format!(
                "编译失败，详情见 {}\n{}",
                folder.join("build.log").display(),
                log.lines()
                    .rev()
                    .find(|s| !s.trim().is_empty())
                    .unwrap_or("")
            ));
        }
        Ok(output.lines().last().map(str::to_owned))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn export_twice_and_keep_each_package() {
        let parent = std::env::temp_dir().join(format!(
            "vm43-export-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&parent).unwrap();
        let plan = serde_json::json!({"schema":"agentcv-vm43-1","targetId":"../test","ports":[{"port":"Skew","vmType":"INT","path":"skew"}]});
        let first = write_package(&parent, &plan).unwrap();
        let second = write_package(&parent, &plan).unwrap();
        assert_ne!(first, second);
        assert_eq!(first.parent(), Some(parent.as_path()));
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(first.join("operator.json")).unwrap())
                .unwrap(),
            plan
        );
        assert!(fs::read_to_string(first.join("PORTS.txt"))
            .unwrap()
            .contains("result.skew"));
        for (name, _) in FILES {
            assert!(second.join(name).is_file());
        }
        fs::remove_dir_all(&parent).unwrap();
    }
}
