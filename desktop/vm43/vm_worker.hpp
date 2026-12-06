// Included after the VisionMaster template's SDK headers, beside AlgorithmModule.cpp.
#pragma once
#include <windows.h>
#include <objbase.h>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>
#pragma comment(lib, "ole32.lib")

namespace agentcv_vm {
static const size_t headerSize = 4096;
static const size_t maxImage = 64 * 1024 * 1024;

class Worker {
    HANDLE mapping = nullptr, request = nullptr, done = nullptr, process = nullptr;
    unsigned char* memory = nullptr;
    std::mutex lock;

    void reset() {
        if (process) {
            TerminateProcess(process, 1);
            CloseHandle(process);
            process = nullptr;
        }
        if (memory) UnmapViewOfFile(memory);
        memory = nullptr;
        for (auto h : {done, request, mapping}) if (h) CloseHandle(h);
        mapping = request = done = nullptr;
    }

    bool start() {
        GUID guid;
        wchar_t token[40], modulePath[32768];
        HMODULE module;
        if (FAILED(CoCreateGuid(&guid)) || !StringFromGUID2(guid, token, 40)) return false;
        const std::wstring name = std::wstring(L"Local\\AgentCV-") + token;
        const DWORD flags = GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT;
        if (!GetModuleHandleExW(flags, reinterpret_cast<LPCWSTR>(&headerSize), &module)) return false;
        DWORD length = GetModuleFileNameW(module, modulePath, 32768);
        if (!length || length >= 32768) return false;
        std::wstring root(modulePath, length);
        root = root.substr(0, root.find_last_of(L"\\/") + 1) + L"agentcv";
        mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0,
                                     static_cast<DWORD>(headerSize + maxImage), name.c_str());
        if (!mapping || GetLastError() == ERROR_ALREADY_EXISTS) return false;
        memory = static_cast<unsigned char*>(MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, 0));
        request = CreateEventW(nullptr, FALSE, FALSE, (name + L"-request").c_str());
        done = CreateEventW(nullptr, FALSE, FALSE, (name + L"-done").c_str());
        if (!memory || !request || !done) return false;
        // UTF-16 interpreter path is recorded on the Windows machine that built the module.
        HANDLE file = CreateFileW((root + L"\\python.path").c_str(), GENERIC_READ, FILE_SHARE_READ,
                                  nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (file == INVALID_HANDLE_VALUE) return false;
        wchar_t interpreter[32768] = {};
        DWORD bytes = 0;
        BOOL read = ReadFile(file, interpreter, sizeof(interpreter) - sizeof(wchar_t), &bytes, nullptr);
        CloseHandle(file);
        if (!read || bytes < 2 || bytes % 2) return false;
        std::wstring command = L"\"" + std::wstring(interpreter) + L"\" -I \"" + root +
            L"\\operator_runner.py\" --worker " + name + L" " + std::to_wstring(GetCurrentProcessId());
        std::vector<wchar_t> writable(command.begin(), command.end());
        writable.push_back(0);
        STARTUPINFOW startup = {};
        startup.cb = sizeof(startup);
        PROCESS_INFORMATION info = {};
        if (!CreateProcessW(interpreter, writable.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                            nullptr, root.c_str(), &startup, &info)) return false;
        CloseHandle(info.hThread);
        process = info.hProcess;
        return true;
    }

public:
    ~Worker() { reset(); }

    int run(const unsigned char* data, int w, int h, int stride, int channels, double* out, int count) {
        std::lock_guard<std::mutex> guard(lock);
        const uint64_t row = static_cast<uint64_t>(w) * channels;
        if (!data || w <= 0 || h <= 0 || (channels != 1 && channels != 3) ||
            row > maxImage || h > maxImage / row || stride < 0 || static_cast<uint64_t>(stride) < row ||
            count < 0 || count > 64) return -1;
        if (!process && !start()) { reset(); OutputDebugStringA("AgentCV: worker startup failed\n"); return -1; }
        const uint32_t shape[] = {static_cast<uint32_t>(w), static_cast<uint32_t>(h), static_cast<uint32_t>(channels)};
        std::memcpy(memory, shape, sizeof(shape));
        for (int y = 0; y < h; ++y)
            std::memcpy(memory + headerSize + y * row, data + static_cast<size_t>(y) * stride, static_cast<size_t>(row));
        HANDLE events[] = {process, done};
        if (!SetEvent(request) || WaitForMultipleObjects(2, events, FALSE, 120000) != WAIT_OBJECT_0 + 1) {
            reset(); OutputDebugStringA("AgentCV: worker exited or timed out\n"); return -1;
        }
        int32_t reply[2];
        std::memcpy(reply, memory, sizeof(reply));
        if (reply[0] == 0 && reply[1] == 0) return 0;
        if (reply[0] == -1 && reply[1] >= 0 && reply[1] < static_cast<int>(headerSize - 8)) {
            memory[8 + reply[1]] = 0;
            OutputDebugStringA(reinterpret_cast<const char*>(memory + 8));
            return -1;
        }
        if (reply[0] != 1 || reply[1] != count) return -1;
        std::memcpy(out, memory + 8, sizeof(double) * count);
        return 1;
    }
};
}
