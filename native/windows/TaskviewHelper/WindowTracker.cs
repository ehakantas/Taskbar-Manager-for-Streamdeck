using System.Runtime.InteropServices;

namespace TaskviewHelper;

/// <summary>One window as the taskbar would show it.</summary>
internal sealed record WindowEntry(
    nint Hwnd,
    uint Pid,
    string Title,
    string AppKey,
    string AppName,
    bool Minimized,
    bool Attention,
    /// <summary>True when <see cref="AppKey"/> is a real executable path (icons can be read from it).</summary>
    bool AppKeyIsPath);

/// <summary>
/// Finds the windows the Windows taskbar would show and works out which app each belongs to.
/// Not thread-safe: call only from the helper's UI thread.
/// </summary>
internal static unsafe class WindowTracker
{
    private static readonly HashSet<string> ShellClasses = new(StringComparer.Ordinal)
    {
        "Progman",
        "WorkerW",
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "Windows.UI.Core.CoreWindow",
    };

    private const string FrameHostClass = "ApplicationFrameWindow";
    private const string CoreWindowClass = "Windows.UI.Core.CoreWindow";

    private static readonly List<nint> Enumerated = new();
    private static readonly Dictionary<uint, (string? Path, string Name)> ProcessCache = new();
    private static readonly HashSet<nint> AttentionWindows = new();

    private static uint s_ownPid;
    private static nint s_childSearchFramePid;
    private static nint s_childSearchResult;

    public static void Initialize()
    {
        s_ownPid = Native.GetCurrentProcessId();
    }

    /// <summary>Marks a window as asking for attention (taskbar flash).</summary>
    public static void SetAttention(nint hwnd)
    {
        if (hwnd != 0 && hwnd != Native.GetForegroundWindow())
        {
            AttentionWindows.Add(hwnd);
        }
    }

    /// <summary>Clears the attention flag (the window was activated).</summary>
    public static void ClearAttention(nint hwnd)
    {
        AttentionWindows.Remove(hwnd);
    }

    /// <summary>Lists taskbar windows in z-order (topmost first).</summary>
    public static List<WindowEntry> Scan()
    {
        Enumerated.Clear();
        Native.EnumWindows(&EnumCallback, 0);

        nint shell = Native.GetShellWindow();
        nint foreground = Native.GetForegroundWindow();
        AttentionWindows.Remove(foreground);

        var result = new List<WindowEntry>();
        var livePids = new HashSet<uint>();
        foreach (nint hwnd in Enumerated)
        {
            if (hwnd == shell || !IsTaskbarWindow(hwnd))
            {
                continue;
            }
            Native.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid == s_ownPid)
            {
                continue;
            }
            string title = Native.GetWindowTitle(hwnd);
            if (title.Length == 0)
            {
                continue;
            }

            string className = Native.GetWindowClass(hwnd);
            uint appPid = pid;
            if (className == FrameHostClass)
            {
                // UWP / Store apps live inside ApplicationFrameHost; find the real app process.
                uint corePid = FindCoreWindowPid(hwnd, pid);
                if (corePid != 0)
                {
                    appPid = corePid;
                }
            }

            livePids.Add(appPid);
            var (path, name) = DescribeProcess(appPid);
            string appKey;
            string appName;
            bool isPath;
            if (path is null)
            {
                appKey = $"window:{className}:{title}";
                appName = title;
                isPath = false;
            }
            else if (appPid == pid && className == FrameHostClass)
            {
                // Suspended Store app: all of them share ApplicationFrameHost, so group by title instead.
                appKey = $"{path}|{title}";
                appName = title;
                isPath = false;
            }
            else
            {
                appKey = path;
                appName = name;
                isPath = true;
            }

            result.Add(new WindowEntry(
                hwnd,
                appPid,
                title,
                appKey,
                appName,
                Native.IsIconic(hwnd),
                AttentionWindows.Contains(hwnd),
                isPath));
        }

        // Forget processes and attention flags that are gone.
        foreach (uint pid in ProcessCache.Keys.Where(p => !livePids.Contains(p)).ToList())
        {
            ProcessCache.Remove(pid);
        }
        AttentionWindows.RemoveWhere(h => !Native.IsWindow(h));
        return result;
    }

    /// <summary>
    /// Applies the rules the taskbar uses: visible, not cloaked (other virtual desktops,
    /// suspended Store apps), not a tool window and not owned, unless WS_EX_APPWINDOW forces it.
    /// </summary>
    private static bool IsTaskbarWindow(nint hwnd)
    {
        if (!Native.IsWindowVisible(hwnd))
        {
            return false;
        }
        long exStyle = Native.GetWindowLongPtr(hwnd, Native.GWL_EXSTYLE);
        bool appWindow = (exStyle & Native.WS_EX_APPWINDOW) != 0;
        if (!appWindow)
        {
            if ((exStyle & Native.WS_EX_TOOLWINDOW) != 0)
            {
                return false;
            }
            if ((exStyle & Native.WS_EX_NOACTIVATE) != 0)
            {
                return false;
            }
            if (Native.GetWindow(hwnd, Native.GW_OWNER) != 0)
            {
                return false;
            }
        }
        if (Native.IsCloaked(hwnd))
        {
            return false;
        }
        return !ShellClasses.Contains(Native.GetWindowClass(hwnd));
    }

    private static (string? Path, string Name) DescribeProcess(uint pid)
    {
        if (ProcessCache.TryGetValue(pid, out var cached))
        {
            return cached;
        }
        string? path = Native.GetProcessPath(pid);
        string name = path is null ? "Unknown" : AppNames.FriendlyName(path);
        ProcessCache[pid] = (path, name);
        return (path, name);
    }

    private static uint FindCoreWindowPid(nint frame, uint framePid)
    {
        s_childSearchFramePid = (nint)framePid;
        s_childSearchResult = 0;
        Native.EnumChildWindows(frame, &ChildCallback, 0);
        return (uint)s_childSearchResult;
    }

    [UnmanagedCallersOnly]
    private static int EnumCallback(nint hwnd, nint lParam)
    {
        Enumerated.Add(hwnd);
        return 1;
    }

    [UnmanagedCallersOnly]
    private static int ChildCallback(nint hwnd, nint lParam)
    {
        try
        {
            if (Native.GetWindowClass(hwnd) == CoreWindowClass)
            {
                Native.GetWindowThreadProcessId(hwnd, out uint pid);
                if (pid != (uint)s_childSearchFramePid)
                {
                    s_childSearchResult = (nint)pid;
                    return 0;
                }
            }
        }
        catch
        {
            // Never let an exception cross the native boundary.
        }
        return 1;
    }
}

/// <summary>Reads friendly app names from executables' version resources.</summary>
internal static unsafe class AppNames
{
    public static string FriendlyName(string path)
    {
        string fallback = Path.GetFileNameWithoutExtension(path);
        try
        {
            int size = Native.GetFileVersionInfoSize(path, out _);
            if (size <= 0)
            {
                return fallback;
            }
            byte[] data = new byte[size];
            fixed (byte* block = data)
            {
                if (!Native.GetFileVersionInfo(path, 0, size, block))
                {
                    return fallback;
                }
                var languages = new List<string>();
                if (Native.VerQueryValue(block, "\\VarFileInfo\\Translation", out nint translations, out int length) && length >= 4)
                {
                    for (int offset = 0; offset + 4 <= length; offset += 4)
                    {
                        ushort language = (ushort)Marshal.ReadInt16(translations, offset);
                        ushort codePage = (ushort)Marshal.ReadInt16(translations, offset + 2);
                        languages.Add($"{language:X4}{codePage:X4}");
                    }
                }
                languages.Add("040904B0");
                languages.Add("040904E4");
                languages.Add("000004B0");
                foreach (string language in languages)
                {
                    if (Native.VerQueryValue(block, $"\\StringFileInfo\\{language}\\FileDescription", out nint text, out int chars) && chars > 1)
                    {
                        string? description = Marshal.PtrToStringUni(text)?.Trim();
                        if (!string.IsNullOrWhiteSpace(description))
                        {
                            return description;
                        }
                    }
                }
            }
        }
        catch
        {
            // Use the file name.
        }
        return fallback;
    }
}
