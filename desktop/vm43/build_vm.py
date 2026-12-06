"""Bind an exported operator to a locally generated VM 4.3 SDK project."""
import argparse
import locale
from pathlib import Path
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent


def find_msbuild():
    msbuild = shutil.which("MSBuild")
    if not msbuild:
        finder = Path(os.environ.get("ProgramFiles(x86)", "")) / "Microsoft Visual Studio/Installer/vswhere.exe"
        if finder.is_file():
            lines = subprocess.check_output([str(finder), "-latest", "-products", "*", "-requires",
                "Microsoft.Component.MSBuild", "-find", r"MSBuild\**\Bin\MSBuild.exe"], text=True).splitlines()
            msbuild = next((path for path in lines if Path(path).is_file()), None)
    if not msbuild:
        raise ValueError("MSBuild missing. Install Visual Studio C++ x64 and .NET desktop build tools.")
    return msbuild


def patch_source(source, ports):
    # Insert an unconditional return at the SDK entry point. Keep the original
    # implementation and its includes intact, including legacy source encodings.
    data = source.read_bytes()
    signature = rb'\bCAlgorithmModule::Process\s*\(([^(){}]*)\)\s*\{'
    matches = list(re.finditer(signature, data))
    if len(matches) != 1 or not all(re.search(rb'\b' + arg + rb'\b', matches[0][1])
                                    for arg in (b'hInput', b'hOutput')):
        raise ValueError("Unrecognized SDK entry point in " + str(source))
    setters = []
    for i, port in enumerate(ports):
        name = port["port"]
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9]{0,47}", name) or port["vmType"] not in ("INT", "FLOAT"):
            raise ValueError("Invalid VM output port " + name)
        api, cast = ("VM_M_SetInt", "int") if port["vmType"] == "INT" else ("VM_M_SetFloat", "float")
        setters.append(f'if ({api}(hOutput, "{name}", 0, static_cast<{cast}>(values[{i}])) != IMVS_EC_OK) return IMVS_EC_PARAM;')
    generated = '''
    {
        if (VM_M_SetInt(hOutput, "ResultValid", 0, 0) != IMVS_EC_OK) return IMVS_EC_PARAM;
        VM_M_SetInt(hOutput, "ModuStatus", 0, 0);
        HKA_IMAGE input = {};
        HKA_U32 imageStatus = 0;
        if (VmModule_GetInputImageByName(hInput, "InImage", "InImageWidth", "InImageHeight",
            "InImagePixelFormat", &input, &imageStatus) != IMVS_EC_OK) return IMVS_EC_PARAM;
        const int channels = input.format == HKA_IMG_MONO_08 ? 1 :
                             input.format == HKA_IMG_RGB_RGB24_C3 ? 3 : 0;
        double values[64] = {};
        static agentcv_vm::Worker worker;
        int valid = worker.run(reinterpret_cast<const unsigned char*>(input.data[0]), input.width, input.height, input.step[0],
                               channels, values, COUNT);
        if (valid < 0) return IMVS_EC_PARAM;
        SETTERS
        if (VM_M_SetInt(hOutput, "ResultValid", 0, valid) != IMVS_EC_OK) return IMVS_EC_PARAM;
        return VM_M_SetInt(hOutput, "ModuStatus", 0, 1);
    }
'''.replace("COUNT", str(len(ports))).replace("SETTERS", "\n        ".join(setters))
    match = matches[0]
    # Insert the header immediately before the method's declaration, after the PCH.
    line = data.rfind(b'\n', 0, match.start()) + 1
    if not re.match(rb'\s*(?:int|HKA_S32|int32_t)\s+$', data[line:match.start()]):
        raise ValueError("Unsupported Process declaration in SDK template")
    source.write_bytes(data[:line] + b'#include "vm_worker.hpp"\n' +
                       data[line:match.end()] + generated.encode("ascii") + data[match.end():])


def source_text(path):
    raw = path.read_bytes()
    encodings = ("utf-16",) if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else (
        "utf-8-sig", locale.getpreferredencoding(False), "gb18030")
    for codec in encodings:
        try:
            return raw.decode(codec)
        except UnicodeError:
            continue
    return ""


def build(template, destination):
    if os.name != "nt" or struct.calcsize("P") != 8:
        raise ValueError("Use 64-bit Windows Python on the VM 4.3 machine")
    # Check the same interpreter the VM worker will launch, with isolated imports.
    subprocess.run([sys.executable, "-I", "-c", "import numpy, cv2, PIL"], check=True)
    msbuild = find_msbuild()
    plan = json.loads((ROOT / "operator.json").read_text(encoding="utf-8"))
    template, destination = template.resolve(), destination.resolve()
    if destination.exists():
        raise ValueError("Output already exists: " + str(destination))
    if destination.is_relative_to(template) or destination == template:
        raise ValueError("Choose an output outside the SDK template")
    if not destination.parent.is_dir():
        raise ValueError("Output parent does not exist")
    projects = [p for p in template.glob("Proj_*") if p.is_dir()]
    if len(projects) != 1:
        raise ValueError("Select the folder containing one Proj_<name>, CsProj_<name>, and <name>")
    name = projects[0].name[5:]
    xml = template / name
    managed = template / ("CsProj_" + name)
    if not xml.is_dir() or not managed.is_dir():
        raise ValueError("VM XML or C# project missing. Generate all three official projects together.")
    configs = list(xml.rglob("*.xml"))
    content = "\n".join(source_text(path) for path in configs)
    for port in ["InImage", "ResultValid"] + [p["port"] for p in plan["ports"]]:
        if not re.search(r"(?<![A-Za-z0-9_])" + re.escape(port) + r"(?![A-Za-z0-9_])", content):
            raise ValueError("VM template XML lacks port " + port + ". See PORTS.txt.")
    with tempfile.TemporaryDirectory(prefix=".agentcv-vm-", dir=destination.parent) as temp:
        root = Path(temp)
        work = root / "official"
        work.mkdir()
        cpp = Path(shutil.copytree(projects[0], work / projects[0].name))
        cs = Path(shutil.copytree(managed, work / managed.name))
        module = Path(shutil.copytree(xml, work / name))
        sources = list(cpp.rglob("AlgorithmModule.cpp"))
        if len(sources) != 1:
            raise ValueError("SDK template must contain exactly one AlgorithmModule.cpp")
        patch_source(sources[0], plan["ports"])
        shutil.copy2(ROOT / "vm_worker.hpp", sources[0].parent)
        for folder, ext in [(cpp, "*.vcxproj"), (cs, "*.csproj")]:
            solutions = list(folder.rglob("*.sln"))
            entries = solutions or list(folder.rglob(ext))
            if len(entries) != 1:
                raise ValueError("Ambiguous SDK build entry under " + str(folder))
            platform = "x64"
            if ext == "*.csproj":
                project_config = source_text(entries[0])
                if "Release|x64" not in project_config:
                    if "Release|Any CPU" in project_config:
                        platform = "Any CPU"
                    elif "Release|AnyCPU" in project_config:
                        platform = "AnyCPU"
            out = root / folder.name
            out.mkdir()
            subprocess.run([msbuild, str(entries[0]), "/t:Rebuild", "/p:Configuration=Release",
                            "/p:Platform=" + platform, "/p:OutDir=" + str(out) + os.sep], check=True)
            dlls = list(out.glob("*.dll"))
            if not dlls:
                raise ValueError("SDK build produced no DLL under " + str(out))
            for dll in dlls:
                shutil.copy2(dll, module / dll.name)
        payload = module / "agentcv"
        payload.mkdir()
        for file in ("operator.json", "operator_runner.py", "cv-runtime.py", "structured-layers-contract.json"):
            shutil.copy2(ROOT / file, payload)
        (payload / "python.path").write_bytes(sys.executable.encode("utf-16-le"))
        module.rename(destination)
    return destination


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("template", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    derived = next(args.template.glob("Proj_*"), None)
    output = args.output or (ROOT / (derived.name[5:] if derived else "VMModule"))
    try:
        print(build(args.template, output))
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
