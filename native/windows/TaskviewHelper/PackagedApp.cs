using System.Xml;

namespace TaskviewHelper;

/// <summary>
/// Finds and starts packaged (Microsoft Store / MSIX) apps such as WhatsApp.
///
/// Their executables live in <c>...\WindowsApps\Name_Version_Arch_Resource_PublisherId\</c>.
/// Running such an executable directly often fails, and the folder disappears with every update.
/// Users may not list the WindowsApps folder either, so the new version cannot be searched for on
/// disk. We ask Windows for the installed package instead and start the app by its
/// AppUserModelID (<c>Name_PublisherId!ApplicationId</c>), exactly like the Start menu.
/// </summary>
internal static unsafe class PackagedApp
{
    private const string WindowsApps = "\\WindowsApps\\";

    private static readonly Guid CLSID_ApplicationActivationManager = new("45BA127D-10A8-46EA-8AB7-56EA9078943C");
    private static readonly Guid IID_IApplicationActivationManager = new("2E941141-7F97-4756-BA1D-9DECDE894A3D");

    // IApplicationActivationManager vtable slots.
    private const int SlotRelease = 2;
    private const int SlotActivateApplication = 3;

    /// <summary>
    /// Maps an executable inside a package, possibly of a version that is no longer installed,
    /// to the same place in the installed version. Returns null when it is not a package path or
    /// the package is not installed for this user.
    /// </summary>
    public static string? CurrentPath(string exePath)
    {
        return TryParse(exePath, out string family, out string relativeExe) && FindInstalledRoot(family) is string root
            ? Path.Combine(root, relativeExe)
            : null;
    }

    /// <summary>
    /// The AppUserModelID of the app an executable belongs to, or null when it is not an
    /// installed packaged app.
    /// </summary>
    public static string? AppUserModelId(string exePath)
    {
        try
        {
            if (TryParse(exePath, out string family, out string relativeExe) && FindInstalledRoot(family) is string root)
            {
                string? id = ReadApplicationId(Path.Combine(root, "AppxManifest.xml"), relativeExe);
                return id is null ? null : $"{family}!{id}";
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Package lookup failed for {exePath}: {ex.Message}");
        }
        return null;
    }

    /// <summary>
    /// Starts an app by its AppUserModelID, or brings it back when it is already running in the
    /// background (for example in the notification area). Returns the HRESULT.
    /// </summary>
    public static int Activate(string appUserModelId, string? args)
    {
        int hr = Native.CoCreateInstance(
            CLSID_ApplicationActivationManager, 0, Native.CLSCTX_INPROC_SERVER | Native.CLSCTX_LOCAL_SERVER, IID_IApplicationActivationManager, out nint manager);
        if (hr < 0)
        {
            return hr;
        }
        nint* vtable = *(nint**)manager;
        try
        {
            // Lets the activation service bring the app to the front; harmless when refused.
            Native.CoAllowSetForegroundWindow(manager, 0);
            var activate = (delegate* unmanaged[Stdcall]<nint, char*, char*, int, uint*, int>)vtable[SlotActivateApplication];
            uint pid;
            fixed (char* id = appUserModelId)
            fixed (char* arguments = args)
            {
                return activate(manager, id, arguments, 0, &pid);
            }
        }
        finally
        {
            var release = (delegate* unmanaged[Stdcall]<nint, uint>)vtable[SlotRelease];
            release(manager);
        }
    }

    /// <summary>Splits a package path into the package family name and the path inside the package.</summary>
    private static bool TryParse(string exePath, out string family, out string relativeExe)
    {
        family = relativeExe = string.Empty;
        int start = exePath.IndexOf(WindowsApps, StringComparison.OrdinalIgnoreCase);
        if (start < 0)
        {
            return false;
        }
        start += WindowsApps.Length;
        int end = exePath.IndexOf('\\', start);
        if (end < 0 || end == exePath.Length - 1)
        {
            return false;
        }
        // Name_Version_Architecture_ResourceId_PublisherId; the resource id is usually empty.
        string[] parts = exePath[start..end].Split('_');
        if (parts.Length != 5)
        {
            return false;
        }
        family = $"{parts[0]}_{parts[4]}";
        relativeExe = exePath[(end + 1)..];
        return true;
    }

    /// <summary>Folder of the version of a package installed for the current user, or null.</summary>
    private static string? FindInstalledRoot(string family)
    {
        uint count = 0;
        uint length = 0;
        int error = Native.GetPackagesByPackageFamily(family, ref count, null, ref length, null);
        if (error != Native.ERROR_INSUFFICIENT_BUFFER || count == 0)
        {
            return null;
        }
        char*[] names = new char*[count];
        char[] buffer = new char[length];
        fixed (char** namesPointer = names)
        fixed (char* bufferPointer = buffer)
        {
            if (Native.GetPackagesByPackageFamily(family, ref count, namesPointer, ref length, bufferPointer) != 0)
            {
                return null;
            }
            for (int i = 0; i < count; i++)
            {
                string? root = PackagePath(new string(names[i]));
                if (root is not null && File.Exists(Path.Combine(root, "AppxManifest.xml")))
                {
                    return root;
                }
            }
        }
        return null;
    }

    private static string? PackagePath(string fullName)
    {
        uint length = 0;
        if (Native.GetPackagePathByFullName(fullName, ref length, null) != Native.ERROR_INSUFFICIENT_BUFFER)
        {
            return null;
        }
        char[] buffer = new char[length];
        fixed (char* pointer = buffer)
        {
            return Native.GetPackagePathByFullName(fullName, ref length, pointer) == 0 ? new string(pointer) : null;
        }
    }

    /// <summary>
    /// Reads the id of the &lt;Application&gt; whose Executable matches, or of the first one: the
    /// running executable can differ from the declared one, or be renamed by an update.
    /// </summary>
    private static string? ReadApplicationId(string manifestPath, string relativeExe)
    {
        string? first = null;
        var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, IgnoreComments = true };
        using XmlReader reader = XmlReader.Create(manifestPath, settings);
        while (reader.Read())
        {
            if (reader.NodeType != XmlNodeType.Element || reader.LocalName != "Application")
            {
                continue;
            }
            string? id = reader.GetAttribute("Id");
            string executable = (reader.GetAttribute("Executable") ?? string.Empty).Replace('/', '\\');
            if (id is not null && executable.Equals(relativeExe, StringComparison.OrdinalIgnoreCase))
            {
                return id;
            }
            first ??= id;
        }
        return first;
    }
}
