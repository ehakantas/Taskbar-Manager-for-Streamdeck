namespace TaskviewHelper;

/// <summary>Commands the plugin can run against windows. Call only from the helper's UI thread.</summary>
internal static unsafe class WindowActions
{
    /// <summary>
    /// Brings a window to the front, restoring it if minimised.
    ///
    /// Windows only lets the process that received the last input event change the foreground
    /// window. The key press goes to Stream Deck, not to us, so a plain SetForegroundWindow is
    /// often refused. We escalate through three documented workarounds:
    /// 1. send an empty input event so we become "the process that received the last input";
    /// 2. attach our input queue to the current foreground thread;
    /// 3. tap the Alt key (last resort; it can briefly highlight a menu bar).
    /// </summary>
    public static bool Focus(nint hwnd)
    {
        if (!Native.IsWindow(hwnd))
        {
            return false;
        }

        // If the app shows a modal dialog, activate the dialog rather than the blocked window.
        nint target = Native.GetLastActivePopup(hwnd);
        if (target == 0 || !Native.IsWindowVisible(target))
        {
            target = hwnd;
        }

        if (Native.IsIconic(hwnd))
        {
            Native.ShowWindowAsync(hwnd, Native.SW_RESTORE);
        }

        if (TrySetForeground(target))
        {
            return true;
        }

        SendEmptyInput();
        if (TrySetForeground(target))
        {
            return true;
        }

        nint foreground = Native.GetForegroundWindow();
        uint foregroundThread = Native.GetWindowThreadProcessId(foreground, out _);
        uint ownThread = Native.GetCurrentThreadId();
        bool attached = foregroundThread != 0 && foregroundThread != ownThread && Native.AttachThreadInput(ownThread, foregroundThread, true);
        try
        {
            Native.BringWindowToTop(target);
            if (TrySetForeground(target))
            {
                return true;
            }
        }
        finally
        {
            if (attached)
            {
                Native.AttachThreadInput(ownThread, foregroundThread, false);
            }
        }

        TapAlt();
        return TrySetForeground(target);
    }

    public static bool Minimize(nint hwnd)
    {
        return Native.IsWindow(hwnd) && Native.ShowWindowAsync(hwnd, Native.SW_MINIMIZE);
    }

    /// <summary>Asks a window to close, exactly like its X button; apps still prompt to save.</summary>
    public static bool Close(nint hwnd)
    {
        return Native.IsWindow(hwnd) && Native.PostMessage(hwnd, Native.WM_CLOSE, 0, 0);
    }

    /// <summary>
    /// Opens a file, app or shell location (for example shell:AppsFolder\&lt;AppID&gt;).
    /// Executables of Store apps are started through their package, see <see cref="PackagedApp"/>.
    /// </summary>
    public static (bool Ok, string? Error) Launch(string path, string? args)
    {
        SendEmptyInput();
        Native.AllowSetForegroundWindow(Native.ASFW_ANY);
        if (PackagedApp.AppUserModelId(path) is string appId)
        {
            int hr = PackagedApp.Activate(appId, args);
            if (hr >= 0)
            {
                return (true, $"Activated {appId}");
            }
            nint opened = Native.ShellExecute(0, "open", $"shell:AppsFolder\\{appId}", null, null, Native.SW_SHOWNORMAL);
            return opened > 32
                ? (true, $"Opened {appId} through the shell (activation returned 0x{hr:X8})")
                : (false, $"Could not start {appId}: activation returned 0x{hr:X8}, ShellExecute {opened}");
        }

        string? directory = null;
        try
        {
            if (File.Exists(path))
            {
                directory = Path.GetDirectoryName(path);
            }
        }
        catch
        {
            // Not a file path (for example a shell: location).
        }
        nint result = Native.ShellExecute(0, "open", path, string.IsNullOrWhiteSpace(args) ? null : args, directory, Native.SW_SHOWNORMAL);
        return result > 32 ? (true, null) : (false, $"ShellExecute failed with code {result}");
    }

    private static bool TrySetForeground(nint hwnd)
    {
        return Native.SetForegroundWindow(hwnd) && Native.GetForegroundWindow() == hwnd;
    }

    private static void SendEmptyInput()
    {
        Native.INPUT input = default;
        input.type = Native.INPUT_MOUSE;
        Native.SendInput(1, &input, sizeof(Native.INPUT));
    }

    private static void TapAlt()
    {
        Native.INPUT* inputs = stackalloc Native.INPUT[2];
        inputs[0] = default;
        inputs[0].type = Native.INPUT_KEYBOARD;
        inputs[0].u.ki.wVk = Native.VK_MENU;
        inputs[1] = default;
        inputs[1].type = Native.INPUT_KEYBOARD;
        inputs[1].u.ki.wVk = Native.VK_MENU;
        inputs[1].u.ki.dwFlags = Native.KEYEVENTF_KEYUP;
        Native.SendInput(2, inputs, sizeof(Native.INPUT));
    }
}
