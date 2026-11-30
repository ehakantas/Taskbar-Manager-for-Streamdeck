using System.Text.RegularExpressions;
using System.Xml;

namespace TaskviewHelper;

/// <summary>
/// Icons for packaged (Microsoft Store / MSIX) apps such as WhatsApp, Spotify from the Store or
/// Windows Settings. Their executables usually carry no icon resource; the real logo is a PNG
/// inside the package, named in AppxManifest.xml (for example
/// <c>Assets\AppList.targetsize-256_altform-unplated.png</c>).
/// </summary>
internal static partial class PackagedAppIcon
{
    private const string WindowsApps = "\\WindowsApps\\";

    /// <summary>True when the executable lives inside an installed package.</summary>
    public static bool IsPackaged(string exePath)
    {
        return exePath.Contains(WindowsApps, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Returns the PNG bytes of the app's taskbar logo, or null when it cannot be found.
    /// </summary>
    public static byte[]? FromExecutable(string exePath)
    {
        try
        {
            string? packageRoot = FindPackageRoot(exePath);
            if (packageRoot is null)
            {
                return null;
            }
            string relativeExe = Path.GetRelativePath(packageRoot, exePath);
            foreach (string logo in ReadLogos(Path.Combine(packageRoot, "AppxManifest.xml"), relativeExe))
            {
                string? file = BestAsset(packageRoot, logo);
                if (file is not null)
                {
                    return File.ReadAllBytes(file);
                }
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Packaged icon lookup failed for {exePath}: {ex.Message}");
        }
        return null;
    }

    /// <summary>Walks up from the executable to the folder that holds AppxManifest.xml.</summary>
    private static string? FindPackageRoot(string exePath)
    {
        string? directory = Path.GetDirectoryName(exePath);
        while (directory is not null && directory.Contains(WindowsApps, StringComparison.OrdinalIgnoreCase))
        {
            if (File.Exists(Path.Combine(directory, "AppxManifest.xml")))
            {
                return directory;
            }
            directory = Path.GetDirectoryName(directory);
        }
        return null;
    }

    /// <summary>
    /// Lists candidate logo paths from the manifest, best first: the small "app list" logo
    /// (what the taskbar shows), then the tile logos, then the package's store logo.
    /// Prefers the &lt;Application&gt; whose Executable matches the running exe.
    /// </summary>
    private static List<string> ReadLogos(string manifestPath, string relativeExe)
    {
        var matching = new List<string>();
        var first = new List<string>();
        string? storeLogo = null;
        bool inProperties = false;
        bool inApplication = false;
        bool applicationMatches = false;
        bool sawApplication = false;

        var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, IgnoreComments = true };
        using XmlReader reader = XmlReader.Create(manifestPath, settings);
        while (reader.Read())
        {
            if (reader.NodeType == XmlNodeType.EndElement)
            {
                if (reader.LocalName == "Properties")
                {
                    inProperties = false;
                }
                else if (reader.LocalName == "Application")
                {
                    inApplication = false;
                    sawApplication = true;
                }
                continue;
            }
            if (reader.NodeType != XmlNodeType.Element)
            {
                continue;
            }

            switch (reader.LocalName)
            {
                case "Properties":
                    inProperties = !reader.IsEmptyElement;
                    break;
                case "Logo" when inProperties:
                    storeLogo = reader.ReadElementContentAsString().Trim();
                    break;
                case "Application":
                    inApplication = !reader.IsEmptyElement;
                    string executable = (reader.GetAttribute("Executable") ?? string.Empty).Replace('/', '\\');
                    applicationMatches = executable.Equals(relativeExe, StringComparison.OrdinalIgnoreCase);
                    break;
                case "VisualElements" when inApplication:
                    var logos = new List<string>();
                    foreach (string attribute in new[] { "Square44x44Logo", "Square150x150Logo", "Logo", "SmallLogo" })
                    {
                        string? value = reader.GetAttribute(attribute);
                        if (!string.IsNullOrWhiteSpace(value))
                        {
                            logos.Add(value.Trim());
                        }
                    }
                    if (applicationMatches)
                    {
                        matching.AddRange(logos);
                    }
                    else if (!sawApplication && first.Count == 0)
                    {
                        first.AddRange(logos);
                    }
                    break;
            }
        }

        var result = new List<string>(matching.Count > 0 ? matching : first);
        if (storeLogo is not null)
        {
            result.Add(storeLogo);
        }
        return result;
    }

    /// <summary>
    /// Resolves a manifest logo such as <c>Assets\AppList.png</c> to the best real file.
    /// Packages ship qualified variants (<c>AppList.targetsize-256_altform-unplated.png</c>,
    /// <c>AppList.scale-200.png</c>, ...); we prefer unplated (transparent) target-size icons,
    /// then the largest size.
    /// </summary>
    private static string? BestAsset(string packageRoot, string logo)
    {
        string path = Path.Combine(packageRoot, logo.Replace('/', '\\'));
        string? directory = Path.GetDirectoryName(path);
        if (directory is null || !Directory.Exists(directory))
        {
            return File.Exists(path) ? path : null;
        }
        string stem = Path.GetFileNameWithoutExtension(path);
        string extension = Path.GetExtension(path);

        string? best = null;
        int bestScore = int.MinValue;
        foreach (string file in Directory.EnumerateFiles(directory, stem + "*" + extension))
        {
            string name = Path.GetFileNameWithoutExtension(file);
            string qualifiers;
            if (name.Equals(stem, StringComparison.OrdinalIgnoreCase))
            {
                qualifiers = string.Empty;
            }
            else if (name.StartsWith(stem + ".", StringComparison.OrdinalIgnoreCase))
            {
                qualifiers = name[(stem.Length + 1)..].ToLowerInvariant();
            }
            else
            {
                continue; // A different asset that merely starts with the same text.
            }

            int score = Score(qualifiers);
            if (score > bestScore)
            {
                bestScore = score;
                best = file;
            }
        }
        return best ?? (File.Exists(path) ? path : null);
    }

    private static int Score(string qualifiers)
    {
        // Skip light-theme and high-contrast variants: they are drawn for other backgrounds.
        if (qualifiers.Contains("contrast-") || qualifiers.Contains("theme-light") || qualifiers.Contains("altform-lightunplated"))
        {
            return int.MinValue + 1;
        }
        int score = 0;
        Match targetSize = TargetSizeRegex().Match(qualifiers);
        Match scale = ScaleRegex().Match(qualifiers);
        if (targetSize.Success)
        {
            int size = int.Parse(targetSize.Groups[1].Value);
            // Target-size icons are the real app icons; prefer 256, then the closest larger/smaller.
            score += 10_000 - Math.Abs(256 - size) * 10;
            if (qualifiers.Contains("altform-unplated"))
            {
                score += 5_000; // Transparent background, as the taskbar draws it.
            }
        }
        else if (scale.Success)
        {
            score += int.Parse(scale.Groups[1].Value); // 100..400: bigger is sharper.
        }
        return score;
    }

    [GeneratedRegex(@"targetsize-(\d+)")]
    private static partial Regex TargetSizeRegex();

    [GeneratedRegex(@"scale-(\d+)")]
    private static partial Regex ScaleRegex();
}
