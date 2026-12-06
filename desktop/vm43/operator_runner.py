"""Standalone replay and Windows VM worker for an exported AgentCV operator."""
import argparse
from collections import OrderedDict
import ctypes
from ctypes import wintypes
import hashlib
import importlib.util
import json
import math
import mmap
from pathlib import Path
import struct
import tempfile

ROOT = Path(__file__).resolve().parent
MAX_IMAGE = 64 * 1024 * 1024
HEADER = 4096


class Operator:
    def __init__(self):
        self.plan = json.loads((ROOT / "operator.json").read_text(encoding="utf-8"))
        if self.plan["schema"] != "agentcv-vm43-1":
            raise ValueError("Unsupported operator format")
        spec = importlib.util.spec_from_file_location("agentcv_runtime", ROOT / "cv-runtime.py")
        self.runtime = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.runtime)
        self.session = {"decoded": OrderedDict(), "decodeHits": 0, "decodeMisses": 0}
        self.images_needed = {node["id"]: set() for node in self.plan["nodes"]}
        for node in self.plan["nodes"]:
            for binding in node["inputs"].values():
                self.images_needed[binding["nodeId"]].add(binding["artifactId"])

    def run(self, raw):
        if len(raw) > MAX_IMAGE:
            raise ValueError("Input exceeds 64 MiB")
        session = self.session
        digest = hashlib.sha256(raw).hexdigest()
        original = {"token": "frame", "sha256": digest}
        session["originalInputs"] = {"frame": (original, raw)}
        session["artifacts"] = {}
        session["decoded"].clear()
        runs = {}
        with tempfile.TemporaryDirectory(prefix="agentcv-vm-") as directory:
            for index, node in enumerate(self.plan["nodes"]):
                upstream = {}
                for slot, binding in node["inputs"].items():
                    producer = binding["nodeId"]
                    artifact = runs[producer][binding["artifactId"]]
                    upstream[slot] = {"nodeId": producer, "runId": producer, "artifact": dict(artifact)}
                request = {
                    "runId": node["id"], "code": node["code"], "parameters": node["parameters"],
                    "expectedOutputs": node["expected_outputs"], "mode": "scheme",
                    "artifactMode": "inspection", "procedureValueCapture": "essential",
                    "inspectionRasterOutputs": list(self.images_needed[node["id"]]),
                    "images": [{"id": "frame", "name": "InImage", "hostOriginal": original}],
                    "sourceBinding": {"images": [{"imageId": "frame", "contentSha256": digest}]},
                    "workpieceUnit": {"id": "frame", "imageIds": ["frame"], "views": {self.plan["inputSlot"]: "frame"}},
                    "upstream": upstream,
                }
                folder = Path(directory) / str(index)
                folder.mkdir()
                report = self.runtime.execute(None, folder, session, request_data=request)["report"]
                if report["status"] != "SUCCEEDED":
                    raise ValueError(f"{node['id']}: {report.get('error') or report['execution']}")
                result = report["result"]
                if isinstance(result, dict) and result.get("valid") is False:
                    return {"valid": False, "outputs": {}, "reason": node["id"]}
                runs[node["id"]] = {a["id"]: a for a in report["artifacts"]}
            outputs = {}
            for port in self.plan["ports"]:
                value = result
                for key in port["path"].split("."):
                    value = value[int(key)] if isinstance(value, list) else value[key]
                if port["type"] == "boolean":
                    if not isinstance(value, bool):
                        raise ValueError(f"{port['metric']} expected boolean")
                elif type(value) not in (int, float) or not math.isfinite(value):
                    raise ValueError(f"{port['metric']} expected finite number")
                elif port["vmType"] == "INT" and (type(value) is not int or not -2**31 <= value < 2**31):
                    raise ValueError(f"{port['metric']} outside VM INT")
                elif port["vmType"] == "FLOAT" and abs(value) > 3.4028234663852886e38:
                    raise ValueError(f"{port['metric']} outside VM FLOAT")
                outputs[port["port"]] = value
            return {"valid": True, "outputs": outputs}


def serve_windows(name, parent_pid):
    import cv2
    import numpy as np

    api = ctypes.WinDLL("kernel32", use_last_error=True)
    for fn, args, ret in [
        ("OpenProcess", [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD], wintypes.HANDLE),
        ("OpenEventW", [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR], wintypes.HANDLE),
        ("WaitForMultipleObjects", [wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE), wintypes.BOOL, wintypes.DWORD], wintypes.DWORD),
        ("SetEvent", [wintypes.HANDLE], wintypes.BOOL),
        ("CloseHandle", [wintypes.HANDLE], wintypes.BOOL),
    ]:
        method = getattr(api, fn)
        method.argtypes, method.restype = args, ret
    parent = api.OpenProcess(0x100000, False, parent_pid)
    ready = api.OpenEventW(0x100000, False, name + "-request")
    done = api.OpenEventW(2, False, name + "-done")
    try:
        if not all((parent, ready, done)):
            raise ctypes.WinError(ctypes.get_last_error())
        handles = (wintypes.HANDLE * 2)(parent, ready)
        operator = Operator()
        with mmap.mmap(-1, HEADER + MAX_IMAGE, tagname=name) as memory:
            while True:
                wait = api.WaitForMultipleObjects(2, handles, False, 0xffffffff)
                if wait == 0:
                    return
                if wait != 1:
                    raise ctypes.WinError(ctypes.get_last_error())
                try:
                    width, height, channels = struct.unpack_from("<III", memory)
                    size = width * height * channels
                    if not width or not height or channels not in (1, 3) or size > MAX_IMAGE:
                        raise ValueError("Unsupported VM frame dimensions")
                    frame = np.frombuffer(memory, dtype=np.uint8, count=size, offset=HEADER)
                    frame = (frame.reshape(height, width) if channels == 1 else
                             cv2.cvtColor(frame.reshape(height, width, 3), cv2.COLOR_RGB2BGR))
                    ok, bmp = cv2.imencode(".bmp", frame)
                    del frame
                    if not ok:
                        raise ValueError("VM frame encode failed")
                    response = operator.run(bmp.tobytes())
                    values = list(response["outputs"].values())
                    struct.pack_into("<ii" + "d" * len(values), memory, 0,
                                     int(response["valid"]), len(values), *values)
                except Exception as error:
                    reason = str(error).encode("utf-8", errors="replace")[:HEADER - 9]
                    struct.pack_into("<ii", memory, 0, -1, len(reason))
                    memory[8:8 + len(reason)] = reason
                if not api.SetEvent(done):
                    raise ctypes.WinError(ctypes.get_last_error())
    finally:
        for handle in (done, ready, parent):
            if handle:
                api.CloseHandle(handle)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", nargs=2, metavar=("MAPPING", "PARENT_PID"))
    parser.add_argument("images", nargs="*", type=Path)
    args = parser.parse_args()
    if args.worker:
        serve_windows(args.worker[0], int(args.worker[1]))
    elif args.images:
        operator = Operator()
        for path in args.images:
            print(json.dumps({"image": str(path), **operator.run(path.read_bytes())}, ensure_ascii=False))
    else:
        parser.error("provide original images to replay")
