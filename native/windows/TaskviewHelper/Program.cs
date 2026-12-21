using System.Buffers;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace TaskviewHelper;

/// <summary>
/// Taskview Manager window helper.
///
/// Speaks newline-delimited JSON: commands arrive on stdin, events leave on stdout
/// (see src/helper/protocol.ts in the plugin). All window work runs on one UI thread with a
/// message loop, which shell hooks and WinEvent hooks need. A background thread only reads stdin.
/// The helper exits when stdin closes, so it never outlives the plugin.
/// </summary>
internal static unsafe class Program
{
    private const string Version = "0.1.0";

    private const uint WM_COMMAND_QUEUED = Native.WM_APP + 1;
    private const uint WM_STDIN_CLOSED = Native.WM_APP + 2;
    private const nuint TimerScan = 1;
    private const nuint TimerSafety = 2;
    private const uint ScanDebounceMs = 40;
    private const uint SafetyScanMs = 2000;

    private static readonly ConcurrentQueue<string> Commands = new();
    private static readonly object OutputLock = new();
    private static readonly HashSet<string> SentIcons = new(StringComparer.OrdinalIgnoreCase);
    private static readonly List<nint> Hooks = new();

    private static Stream s_stdout = Stream.Null;
    private static nint s_window;
    private static uint s_shellHookMessage;
    private static string s_lastWindowsJson = string.Empty;
    private static List<WindowEntry> s_lastWindows = new();

    private static int Main()
    {
        s_stdout = Console.OpenStandardOutput();
        try
        {
            Native.SetProcessDpiAwarenessContext(Native.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            Native.CoInitializeEx(0, Native.COINIT_APARTMENTTHREADED);
            WindowTracker.Initialize();
            CreateMessageWindow();
            InstallHooks();

            Emit(w =>
            {
                w.WriteString("type", "hello");
                w.WriteString("version", Version);
                w.WriteString("platform", "windows");
            });

            var reader = new Thread(ReadStdin) { IsBackground = true, Name = "stdin" };
            reader.Start();

            Scan();
            Native.SetTimer(s_window, TimerSafety, SafetyScanMs, 0);

            while (Native.GetMessage(out Native.MSG msg, 0, 0, 0) > 0)
            {
                Native.TranslateMessage(msg);
                Native.DispatchMessage(msg);
            }
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Fatal: {ex}");
            return 1;
        }
        finally
        {
            foreach (nint hook in Hooks)
            {
                Native.UnhookWinEvent(hook);
            }
            if (s_window != 0)
            {
                Native.DeregisterShellHookWindow(s_window);
            }
        }
    }

    // ---- Setup ----------------------------------------------------------------------------

    private static void CreateMessageWindow()
    {
        const string className = "TaskviewHelperWindow";
        fixed (char* name = className)
        {
            var wc = new Native.WNDCLASSEXW
            {
                cbSize = (uint)sizeof(Native.WNDCLASSEXW),
                lpfnWndProc = &WndProc,
                hInstance = Native.GetModuleHandle(0),
                lpszClassName = name,
            };
            if (Native.RegisterClassEx(&wc) == 0)
            {
                throw new InvalidOperationException($"RegisterClassEx failed ({Marshal.GetLastPInvokeError()}).");
            }
        }

        // A hidden top-level tool window: shell hooks are not delivered to message-only windows.
        const uint WS_POPUP = 0x80000000;
        s_window = Native.CreateWindowEx((uint)Native.WS_EX_TOOLWINDOW, className, "Taskview Helper", WS_POPUP, 0, 0, 0, 0, 0, 0, Native.GetModuleHandle(0), 0);
        if (s_window == 0)
        {
            throw new InvalidOperationException("CreateWindowEx failed.");
        }

        s_shellHookMessage = Native.RegisterWindowMessage("SHELLHOOK");
        if (!Native.RegisterShellHookWindow(s_window))
        {
            Log("warn", "RegisterShellHookWindow failed; attention alerts will not work.");
        }
    }

    private static void InstallHooks()
    {
        (uint Min, uint Max)[] ranges =
        [
            (Native.EVENT_SYSTEM_FOREGROUND, Native.EVENT_SYSTEM_FOREGROUND),
            (Native.EVENT_SYSTEM_MINIMIZESTART, Native.EVENT_SYSTEM_MINIMIZEEND),
            (Native.EVENT_OBJECT_DESTROY, Native.EVENT_OBJECT_HIDE),
            (Native.EVENT_OBJECT_NAMECHANGE, Native.EVENT_OBJECT_NAMECHANGE),
            (Native.EVENT_OBJECT_CLOAKED, Native.EVENT_OBJECT_UNCLOAKED),
        ];
        foreach (var (min, max) in ranges)
        {
            nint hook = Native.SetWinEventHook(min, max, 0, &WinEventProc, 0, 0, Native.WINEVENT_OUTOFCONTEXT | Native.WINEVENT_SKIPOWNPROCESS);
            if (hook != 0)
            {
                Hooks.Add(hook);
            }
        }
    }

    // ---- Message handling -----------------------------------------------------------------

    [UnmanagedCallersOnly]
    private static nint WndProc(nint hwnd, uint msg, nuint wParam, nint lParam)
    {
        try
        {
            if (msg == s_shellHookMessage && s_shellHookMessage != 0)
            {
                int code = (int)wParam;
                if (code == Native.HSHELL_FLASH)
                {
                    WindowTracker.SetAttention(lParam);
                }
                else if (code == Native.HSHELL_WINDOWACTIVATED || code == Native.HSHELL_RUDEAPPACTIVATED)
                {
                    WindowTracker.ClearAttention(lParam);
                }
                ScheduleScan();
                return 0;
            }
            switch (msg)
            {
                case Native.WM_TIMER:
                    if (wParam == TimerScan)
                    {
                        Native.KillTimer(s_window, TimerScan);
                    }
                    Scan();
                    return 0;
                case WM_COMMAND_QUEUED:
                    while (Commands.TryDequeue(out string? line))
                    {
                        HandleCommand(line);
                    }
                    return 0;
                case WM_STDIN_CLOSED:
                    Native.PostQuitMessage(0);
                    return 0;
            }
        }
        catch (Exception ex)
        {
            Log("error", $"Unhandled error: {ex.Message}");
        }
        return Native.DefWindowProc(hwnd, msg, wParam, lParam);
    }

    [UnmanagedCallersOnly]
    private static void WinEventProc(nint hook, uint eventType, nint hwnd, int idObject, int idChild, uint thread, uint time)
    {
        try
        {
            if (eventType == Native.EVENT_SYSTEM_FOREGROUND)
            {
                WindowTracker.ClearAttention(hwnd);
                ScheduleScan();
                return;
            }
            if (idObject == Native.OBJID_WINDOW && idChild == Native.CHILDID_SELF && hwnd != 0)
            {
                ScheduleScan();
            }
        }
        catch
        {
            // Never let an exception cross the native boundary.
        }
    }

    private static void ScheduleScan()
    {
        // Re-arming the timer debounces bursts of events into one scan.
        Native.SetTimer(s_window, TimerScan, ScanDebounceMs, 0);
    }

    // ---- Scanning -------------------------------------------------------------------------

    private static void Scan()
    {
        List<WindowEntry> windows = WindowTracker.Scan();
        nint foreground = Native.GetForegroundWindow();

        string json = Serialize(w =>
        {
            w.WriteString("type", "windows");
            w.WriteString("foreground", ((long)foreground).ToString());
            w.WriteStartArray("windows");
            foreach (WindowEntry window in windows)
            {
                w.WriteStartObject();
                w.WriteString("id", ((long)window.Hwnd).ToString());
                w.WriteNumber("pid", window.Pid);
                w.WriteString("title", window.Title);
                w.WriteString("appKey", window.AppKey);
                w.WriteString("appName", window.AppName);
                w.WriteBoolean("minimized", window.Minimized);
                w.WriteBoolean("attention", window.Attention);
                w.WriteEndObject();
            }
            w.WriteEndArray();
        });

        s_lastWindows = windows;
        if (json != s_lastWindowsJson)
        {
            s_lastWindowsJson = json;
            WriteLine(json);
        }

        // Send each app's icon once, after the window list so keys appear quickly.
        foreach (WindowEntry window in windows)
        {
            if (SentIcons.Contains(window.AppKey))
            {
                continue;
            }
            SentIcons.Add(window.AppKey);
            byte[]? png = IconForWindow(window);
            if (png is not null)
            {
                EmitIcon(window.AppKey, png);
            }
        }
    }

    /// <summary>
    /// Picks the best icon for an app. Packaged (Store) apps usually have no icon in their
    /// executable, so their manifest logo and then the window's own icon come first.
    /// </summary>
    private static byte[]? IconForWindow(WindowEntry window)
    {
        string? exePath = window.AppKeyIsPath ? window.AppKey : StoreFrameExe(window.AppKey);
        if (exePath is not null && PackagedAppIcon.IsPackaged(exePath))
        {
            return PackagedAppIcon.FromExecutable(exePath)
                ?? IconExtractor.FromWindow(window.Hwnd)
                ?? IconExtractor.FromPath(exePath);
        }
        return (window.AppKeyIsPath ? IconExtractor.FromPath(window.AppKey) : null)
            ?? IconExtractor.FromWindow(window.Hwnd);
    }

    /// <summary>Executable part of a "path|title" key (suspended Store apps), when it is a package path.</summary>
    private static string? StoreFrameExe(string appKey)
    {
        int separator = appKey.IndexOf('|');
        return separator > 0 ? appKey[..separator] : null;
    }

    /// <summary>Icon for a path the plugin asked about (Pinned App keys for apps that are not running).</summary>
    private static byte[]? IconForPath(string path)
    {
        if (PackagedAppIcon.IsPackaged(path))
        {
            // The pinned version may have been replaced by an update.
            path = PackagedApp.CurrentPath(path) ?? path;
            return PackagedAppIcon.FromExecutable(path) ?? IconExtractor.FromPath(path);
        }
        return IconExtractor.FromPath(path);
    }

    // ---- Commands -------------------------------------------------------------------------

    private static void ReadStdin()
    {
        try
        {
            using var reader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string? line;
            while ((line = reader.ReadLine()) is not null)
            {
                if (line.Length > 0)
                {
                    Commands.Enqueue(line);
                    Native.PostMessage(s_window, WM_COMMAND_QUEUED, 0, 0);
                }
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"stdin failed: {ex.Message}");
        }
        Native.PostMessage(s_window, WM_STDIN_CLOSED, 0, 0);
    }

    private static void HandleCommand(string line)
    {
        long requestId = 0;
        try
        {
            using JsonDocument document = JsonDocument.Parse(line);
            JsonElement root = document.RootElement;
            if (root.TryGetProperty("requestId", out JsonElement id) && id.ValueKind == JsonValueKind.Number)
            {
                requestId = id.GetInt64();
            }
            string command = root.TryGetProperty("cmd", out JsonElement cmd) ? cmd.GetString() ?? string.Empty : string.Empty;

            bool ok;
            string? error = null;
            switch (command)
            {
                case "focus":
                    ok = WindowActions.Focus(ReadHandle(root));
                    if (!ok)
                    {
                        error = "Windows did not allow the window to come to the front.";
                    }
                    break;
                case "minimize":
                    ok = WindowActions.Minimize(ReadHandle(root));
                    break;
                case "close":
                    ok = WindowActions.Close(ReadHandle(root));
                    break;
                case "launch":
                    (ok, error) = WindowActions.Launch(
                        root.GetProperty("path").GetString() ?? string.Empty,
                        root.TryGetProperty("args", out JsonElement args) ? args.GetString() : null);
                    break;
                case "icon":
                    string path = root.GetProperty("path").GetString() ?? string.Empty;
                    byte[]? png = IconForPath(path);
                    ok = png is not null;
                    if (png is not null)
                    {
                        EmitIcon(path, png);
                    }
                    else
                    {
                        error = "No icon found.";
                    }
                    break;
                case "refresh":
                    s_lastWindowsJson = string.Empty;
                    SentIcons.Clear();
                    Scan();
                    ok = true;
                    break;
                default:
                    ok = false;
                    error = $"Unknown command '{command}'.";
                    break;
            }
            EmitResult(requestId, ok, error);
            if (ok && command is "focus" or "minimize" or "close")
            {
                ScheduleScan();
            }
        }
        catch (Exception ex)
        {
            EmitResult(requestId, false, ex.Message);
        }
    }

    private static nint ReadHandle(JsonElement root)
    {
        string? value = root.GetProperty("id").GetString();
        return long.TryParse(value, out long handle) ? (nint)handle : 0;
    }

    // ---- Output ---------------------------------------------------------------------------

    private static void EmitIcon(string appKey, byte[] png)
    {
        Emit(w =>
        {
            w.WriteString("type", "icon");
            w.WriteString("appKey", appKey);
            w.WriteString("png", Convert.ToBase64String(png));
        });
    }

    private static void EmitResult(long requestId, bool ok, string? message)
    {
        Emit(w =>
        {
            w.WriteString("type", "result");
            w.WriteNumber("requestId", requestId);
            w.WriteBoolean("ok", ok);
            if (message is not null)
            {
                w.WriteString("message", message);
            }
        });
    }

    private static void Log(string level, string message)
    {
        Emit(w =>
        {
            w.WriteString("type", "log");
            w.WriteString("level", level);
            w.WriteString("message", message);
        });
    }

    private static void Emit(Action<Utf8JsonWriter> write) => WriteLine(Serialize(write));

    private static string Serialize(Action<Utf8JsonWriter> write)
    {
        var buffer = new ArrayBufferWriter<byte>(1024);
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            write(writer);
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    private static void WriteLine(string json)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(json + "\n");
        lock (OutputLock)
        {
            try
            {
                s_stdout.Write(bytes);
                s_stdout.Flush();
            }
            catch (IOException)
            {
                // The plugin is gone; stdin will close and we will exit.
            }
        }
    }
}
