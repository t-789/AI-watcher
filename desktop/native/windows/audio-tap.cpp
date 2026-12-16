// Windows WASAPI Process Loopback 采集器（Windows 10 Build 20348+ / Windows 11）
// 仅捕获目标浏览器进程树的输出音频，以 16kHz 单声道 Float32 PCM 输出到 stdout；
// 状态与告警事件以单行 JSON 输出到 stderr，绝不落盘任何音频文件。

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <tlhelp32.h>
#include <wrl/client.h>
#include <wrl/implements.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <io.h>
#include <string>
#include <vector>
#include <algorithm>
#include <unordered_set>

#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "mmdevapi.lib")
#pragma comment(lib, "uuid.lib")

using Microsoft::WRL::ComPtr;

static std::atomic<bool> g_stop{false};

BOOL WINAPI ConsoleCtrlHandler(DWORD signal) {
    if (signal == CTRL_C_EVENT || signal == CTRL_BREAK_EVENT || signal == CTRL_CLOSE_EVENT || signal == CTRL_LOGOFF_EVENT || signal == CTRL_SHUTDOWN_EVENT) {
        g_stop.store(true);
        return TRUE;
    }
    return FALSE;
}

static void emitJsonEvent(const std::string& json) {
    std::fprintf(stderr, "%s\n", json.c_str());
    std::fflush(stderr);
}

static std::string toLowerAscii(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

static std::string wideToUtf8(const wchar_t* wstr) {
    if (!wstr) return "";
    int len = WideCharToMultiByte(CP_UTF8, 0, wstr, -1, nullptr, 0, nullptr, nullptr);
    if (len <= 1) return "";
    std::string out(static_cast<size_t>(len - 1), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wstr, -1, out.data(), len, nullptr, nullptr);
    return out;
}

struct ProcessEntryInfo {
    DWORD pid;
    DWORD ppid;
    std::string exeLower;
};

static bool isKnownOtherBrowser(const std::string& exeLower) {
    static const std::vector<std::string> others = {
        "firefox.exe", "opera.exe", "vivaldi.exe", "360se.exe", "360chrome.exe",
        "qqbrowser.exe", "sogouexplorer.exe", "ucbrowser.exe", "2345explorer.exe", "liebao.exe",
    };
    for (const auto& name : others) {
        if (exeLower == name) return true;
    }
    return exeLower.find("browser") != std::string::npos;
}

static std::vector<std::string> findUnsupportedBrowsers(const std::vector<std::string>& browserNames) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return {};
    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    std::vector<std::string> found;
    if (Process32FirstW(snap, &pe)) {
        do {
            std::string exe = toLowerAscii(wideToUtf8(pe.szExeFile));
            bool whitelisted = false;
            for (const auto& name : browserNames) {
                if (exe == name) { whitelisted = true; break; }
            }
            if (!whitelisted && isKnownOtherBrowser(exe)) found.push_back(exe);
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    std::sort(found.begin(), found.end());
    found.erase(std::unique(found.begin(), found.end()), found.end());
    return found;
}

static std::vector<ProcessEntryInfo> findBrowserRootProcesses(const std::vector<std::string>& browserNames) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return {};

    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    std::vector<ProcessEntryInfo> all;
    if (Process32FirstW(snap, &pe)) {
        do {
            all.push_back({pe.th32ProcessID, pe.th32ParentProcessID, toLowerAscii(wideToUtf8(pe.szExeFile))});
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);

    std::unordered_set<DWORD> matchedPids;
    std::vector<ProcessEntryInfo> matched;
    for (const auto& entry : all) {
        bool hit = false;
        for (const auto& name : browserNames) {
            if (entry.exeLower == name) {
                hit = true;
                break;
            }
        }
        if (hit) {
            matchedPids.insert(entry.pid);
            matched.push_back(entry);
        }
    }

    std::vector<ProcessEntryInfo> roots;
    for (const auto& entry : matched) {
        if (matchedPids.find(entry.ppid) == matchedPids.end()) {
            roots.push_back(entry);
        }
    }
    return roots.empty() ? matched : roots;
}

class AudioActivationHandler final
    : public Microsoft::WRL::RuntimeClass<
          Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
          IActivateAudioInterfaceCompletionHandler,
          IAgileObject> {
public:
    AudioActivationHandler(HANDLE eventHandle, IAudioClient** outClient)
        : m_event(eventHandle), m_outClient(outClient) {}

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        HRESULT hrActivate = E_FAIL;
        ComPtr<IUnknown> punk;
        HRESULT hr = operation->GetActivateResult(&hrActivate, &punk);
        if (SUCCEEDED(hr) && SUCCEEDED(hrActivate) && punk) {
            punk.Get()->QueryInterface(IID_PPV_ARGS(m_outClient));
        }
        m_hr = SUCCEEDED(hr) ? hrActivate : hr;
        SetEvent(m_event);
        return S_OK;
    }

    HRESULT result() const { return m_hr; }

private:
    HANDLE m_event;
    IAudioClient** m_outClient;
    HRESULT m_hr = E_FAIL;
};

static bool initProcessLoopback(DWORD targetPid, DWORD sampleRate, ComPtr<IAudioClient>& outClient) {
    AUDIOCLIENT_ACTIVATION_PARAMS params{};
    params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = targetPid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;

    PROPVARIANT activateParams{};
    activateParams.vt = VT_BLOB;
    activateParams.blob.cbSize = sizeof(params);
    activateParams.blob.pBlobData = reinterpret_cast<BYTE*>(&params);

    HANDLE hEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!hEvent) return false;

    IAudioClient* rawClient = nullptr;
    auto handler = Microsoft::WRL::Make<AudioActivationHandler>(hEvent, &rawClient);
    ComPtr<IActivateAudioInterfaceAsyncOperation> asyncOp;

    HRESULT hr = ActivateAudioInterfaceAsync(
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        __uuidof(IAudioClient),
        &activateParams,
        handler.Get(),
        &asyncOp
    );
    if (FAILED(hr)) {
        CloseHandle(hEvent);
        return false;
    }

    WaitForSingleObject(hEvent, 5000);
    CloseHandle(hEvent);
    if (FAILED(handler->result()) || !rawClient) {
        if (rawClient) rawClient->Release();
        return false;
    }
    outClient.Attach(rawClient);

    WAVEFORMATEX wfx{};
    wfx.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    wfx.nChannels = 1;
    wfx.nSamplesPerSec = sampleRate;
    wfx.wBitsPerSample = 32;
    wfx.nBlockAlign = (wfx.nChannels * wfx.wBitsPerSample) / 8;
    wfx.nAvgBytesPerSec = wfx.nSamplesPerSec * wfx.nBlockAlign;
    wfx.cbSize = 0;

    DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK |
                  AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                  AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    hr = outClient->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2000000, 0, &wfx, nullptr);
    if (FAILED(hr)) {
        outClient.Reset();
        return false;
    }
    return true;
}

int main(int argc, char* argv[]) {
    // 与 macOS 白名单口径一致：Chrome/Canary（同为 chrome.exe）、Edge、Chromium、Brave、Arc。
    std::vector<std::string> browsers = {"chrome.exe", "msedge.exe", "chromium.exe", "brave.exe", "arc.exe"};
    DWORD sampleRate = 16000;
    bool checkOnly = false;

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--browsers" && i + 1 < argc) {
            browsers.clear();
            std::string raw = argv[++i];
            size_t start = 0;
            while (start < raw.size()) {
                size_t comma = raw.find(',', start);
                std::string token = raw.substr(start, comma == std::string::npos ? raw.size() - start : comma - start);
                token = toLowerAscii(token);
                if (!token.empty()) browsers.push_back(token);
                if (comma == std::string::npos) break;
                start = comma + 1;
            }
        } else if (arg == "--sample-rate" && i + 1 < argc) {
            int sr = std::atoi(argv[++i]);
            if (sr >= 8000 && sr <= 48000) sampleRate = static_cast<DWORD>(sr);
        } else if (arg == "--check-only") {
            checkOnly = true;
        }
    }

    if (checkOnly) {
        auto roots = findBrowserRootProcesses(browsers);
        std::printf("{\"ok\":true,\"platform\":\"win32\",\"api\":\"wasapi_process_loopback\",\"sample_rate\":%lu,\"matched_roots\":%zu}\n",
                    static_cast<unsigned long>(sampleRate), roots.size());
        return 0;
    }

    SetConsoleCtrlHandler(ConsoleCtrlHandler, TRUE);
    _setmode(_fileno(stdout), _O_BINARY);

    HRESULT hrCom = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hrCom)) {
        emitJsonEvent("{\"event\":\"error\",\"code\":\"com_init_failed\"}");
        return 1;
    }

    bool announcedWait = false;
    bool announcedUnsupported = false;
    while (!g_stop.load()) {
        auto roots = findBrowserRootProcesses(browsers);
        if (roots.empty()) {
            auto unsupported = findUnsupportedBrowsers(browsers);
            if (!unsupported.empty()) {
                if (!announcedUnsupported) {
                    announcedUnsupported = true;
                    announcedWait = false;
                    emitJsonEvent("{\"event\":\"unsupported_browser\",\"state\":\"unsupported\",\"reason\":\"当前浏览器不支持本地语音增强\"}");
                }
            } else {
                announcedUnsupported = false;
                if (!announcedWait) {
                    announcedWait = true;
                    emitJsonEvent("{\"event\":\"waiting_browser_audio\"}");
                }
            }
            Sleep(500);
            continue;
        }
        announcedWait = false;
        announcedUnsupported = false;
        DWORD targetPid = roots[0].pid;

        ComPtr<IAudioClient> client;
        if (!initProcessLoopback(targetPid, sampleRate, client)) {
            emitJsonEvent("{\"event\":\"error\",\"code\":\"loopback_init_failed\",\"pid\":" + std::to_string(targetPid) + "}");
            Sleep(1000);
            continue;
        }

        ComPtr<IAudioCaptureClient> capture;
        if (FAILED(client->GetService(IID_PPV_ARGS(&capture)))) {
            Sleep(1000);
            continue;
        }

        if (FAILED(client->Start())) {
            Sleep(1000);
            continue;
        }

        emitJsonEvent("{\"event\":\"started\",\"pid\":" + std::to_string(targetPid) + ",\"target_sample_rate\":" + std::to_string(sampleRate) + "}");

        auto lastNonSilent = std::chrono::steady_clock::now();
        bool silenceWarned = false;
        std::vector<float> zeroBuf;

        while (!g_stop.load()) {
            UINT32 packetFrames = 0;
            HRESULT hr = capture->GetNextPacketSize(&packetFrames);
            if (FAILED(hr)) break;

            if (packetFrames == 0) {
                // 检查目标进程是否仍存活
                HANDLE proc = OpenProcess(SYNCHRONIZE, FALSE, targetPid);
                if (!proc || WaitForSingleObject(proc, 0) == WAIT_OBJECT_0) {
                    if (proc) CloseHandle(proc);
                    break;
                }
                CloseHandle(proc);
                Sleep(20);
                continue;
            }

            while (packetFrames > 0 && !g_stop.load()) {
                BYTE* data = nullptr;
                UINT32 frames = 0;
                DWORD flags = 0;
                hr = capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
                if (FAILED(hr)) break;

                if (frames > 0) {
                    if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) || !data) {
                        zeroBuf.assign(frames, 0.0f);
                        std::fwrite(zeroBuf.data(), sizeof(float), frames, stdout);
                        auto now = std::chrono::steady_clock::now();
                        if (!silenceWarned && std::chrono::duration_cast<std::chrono::seconds>(now - lastNonSilent).count() >= 4) {
                            silenceWarned = true;
                            emitJsonEvent("{\"event\":\"silence_warning\",\"reason\":\"silent_stream\"}");
                        }
                    } else {
                        const float* samples = reinterpret_cast<const float*>(data);
                        float maxAbs = 0.0f;
                        for (UINT32 idx = 0; idx < frames; ++idx) {
                            float av = std::fabs(samples[idx]);
                            if (av > maxAbs) maxAbs = av;
                        }
                        std::fwrite(samples, sizeof(float), frames, stdout);
                        auto now = std::chrono::steady_clock::now();
                        if (maxAbs > 1e-6f) {
                            lastNonSilent = now;
                            if (silenceWarned) {
                                silenceWarned = false;
                                emitJsonEvent("{\"event\":\"audio_active\"}");
                            }
                        } else if (!silenceWarned && std::chrono::duration_cast<std::chrono::seconds>(now - lastNonSilent).count() >= 4) {
                            silenceWarned = true;
                            emitJsonEvent("{\"event\":\"silence_warning\",\"reason\":\"silent_stream\"}");
                        }
                    }
                    std::fflush(stdout);
                }
                capture->ReleaseBuffer(frames);
                if (FAILED(capture->GetNextPacketSize(&packetFrames))) break;
            }
        }

        client->Stop();
    }

    CoUninitialize();
    return 0;
}
