namespace TaskviewHelper;

/// <summary>
/// Turns app icons into PNG bytes: the large shell icon of an executable, or a window's own icon.
/// Call only from the helper's UI thread (COM is initialised there as STA).
/// </summary>
internal static unsafe class IconExtractor
{
    // IID_IImageList {46EB5926-582E-4017-9FDF-E8998DAA0950}
    private static readonly Guid IID_IImageList = new("46EB5926-582E-4017-9FDF-E8998DAA0950");

    // IImageList vtable slots.
    private const int SlotRelease = 2;
    private const int SlotGetIcon = 10;

    /// <summary>PNG of the icon shown for a file (executable, shortcut, ...), or null.</summary>
    public static byte[]? FromPath(string path)
    {
        Native.SHFILEINFOW info = default;
        nint ok = Native.SHGetFileInfo(path, 0, &info, (uint)sizeof(Native.SHFILEINFOW), Native.SHGFI_SYSICONINDEX);
        if (ok == 0)
        {
            return null;
        }

        // Prefer the 256 px "jumbo" icon. Executables that only ship small icons get them drawn
        // in the corner of a 256 px canvas there, so fall back to the 48 px list in that case.
        Bitmap? jumbo = FromImageList(Native.SHIL_JUMBO, info.iIcon);
        if (jumbo is not null && jumbo.ContentSize() > 64)
        {
            return jumbo.ToPng();
        }
        Bitmap? large = FromImageList(Native.SHIL_EXTRALARGE, info.iIcon);
        return (large ?? jumbo)?.ToPng();
    }

    /// <summary>PNG of a window's own icon (used for apps whose executable is unknown), or null.</summary>
    public static byte[]? FromWindow(nint hwnd)
    {
        nint icon = 0;
        if (Native.SendMessageTimeout(hwnd, Native.WM_GETICON, Native.ICON_BIG, 0, Native.SMTO_ABORTIFHUNG | Native.SMTO_BLOCK, 200, out nint big) != 0)
        {
            icon = big;
        }
        if (icon == 0)
        {
            icon = Native.GetClassLongPtr(hwnd, Native.GCLP_HICON);
        }
        if (icon == 0 && Native.SendMessageTimeout(hwnd, Native.WM_GETICON, Native.ICON_SMALL2, 0, Native.SMTO_ABORTIFHUNG | Native.SMTO_BLOCK, 200, out nint small) != 0)
        {
            icon = small;
        }
        if (icon == 0)
        {
            return null;
        }
        // These icons belong to the window or class; do not destroy them.
        return Bitmap.FromIcon(icon)?.ToPng();
    }

    private static Bitmap? FromImageList(int list, int index)
    {
        if (Native.SHGetImageList(list, IID_IImageList, out nint imageList) != 0 || imageList == 0)
        {
            return null;
        }
        try
        {
            nint* vtable = *(nint**)imageList;
            var getIcon = (delegate* unmanaged[Stdcall]<nint, int, uint, nint*, int>)vtable[SlotGetIcon];
            nint icon = 0;
            if (getIcon(imageList, index, Native.ILD_TRANSPARENT, &icon) != 0 || icon == 0)
            {
                return null;
            }
            try
            {
                return Bitmap.FromIcon(icon);
            }
            finally
            {
                Native.DestroyIcon(icon);
            }
        }
        finally
        {
            nint* vtable = *(nint**)imageList;
            var release = (delegate* unmanaged[Stdcall]<nint, uint>)vtable[SlotRelease];
            release(imageList);
        }
    }

    /// <summary>A straight-alpha RGBA image.</summary>
    private sealed class Bitmap(int width, int height, byte[] rgba)
    {
        public int Width { get; } = width;
        public int Height { get; } = height;
        public byte[] Rgba { get; } = rgba;

        public byte[] ToPng() => PngEncoder.Encode(Width, Height, Rgba);

        /// <summary>Largest side of the bounding box of non-transparent pixels.</summary>
        public int ContentSize()
        {
            int minX = Width, minY = Height, maxX = -1, maxY = -1;
            for (int y = 0; y < Height; y++)
            {
                for (int x = 0; x < Width; x++)
                {
                    if (Rgba[(y * Width + x) * 4 + 3] > 8)
                    {
                        minX = Math.Min(minX, x);
                        maxX = Math.Max(maxX, x);
                        minY = Math.Min(minY, y);
                        maxY = Math.Max(maxY, y);
                    }
                }
            }
            return maxX < 0 ? 0 : Math.Max(maxX - minX + 1, maxY - minY + 1);
        }

        public static Bitmap? FromIcon(nint icon)
        {
            if (!Native.GetIconInfo(icon, out Native.ICONINFO info))
            {
                return null;
            }
            try
            {
                if (info.hbmColor == 0)
                {
                    return null; // Monochrome icons are not worth drawing on a key.
                }
                Native.BITMAP bitmap;
                if (Native.GetObject(info.hbmColor, sizeof(Native.BITMAP), &bitmap) == 0)
                {
                    return null;
                }
                int width = bitmap.bmWidth;
                int height = Math.Abs(bitmap.bmHeight);
                if (width <= 0 || height <= 0 || width > 1024 || height > 1024)
                {
                    return null;
                }

                byte[] bgra = ReadBits(info.hbmColor, width, height);
                bool hasAlpha = false;
                for (int i = 3; i < bgra.Length; i += 4)
                {
                    if (bgra[i] != 0)
                    {
                        hasAlpha = true;
                        break;
                    }
                }
                if (!hasAlpha && info.hbmMask != 0)
                {
                    // Old-style icon: transparency comes from the AND mask (white = transparent).
                    byte[] mask = ReadBits(info.hbmMask, width, height);
                    for (int i = 0; i < bgra.Length; i += 4)
                    {
                        bgra[i + 3] = mask[i] == 0 ? (byte)255 : (byte)0;
                    }
                }

                // BGRA -> RGBA
                for (int i = 0; i < bgra.Length; i += 4)
                {
                    (bgra[i], bgra[i + 2]) = (bgra[i + 2], bgra[i]);
                }
                return new Bitmap(width, height, bgra);
            }
            finally
            {
                if (info.hbmColor != 0)
                {
                    Native.DeleteObject(info.hbmColor);
                }
                if (info.hbmMask != 0)
                {
                    Native.DeleteObject(info.hbmMask);
                }
            }
        }

        private static byte[] ReadBits(nint hbitmap, int width, int height)
        {
            var header = new Native.BITMAPINFOHEADER
            {
                biSize = (uint)sizeof(Native.BITMAPINFOHEADER),
                biWidth = width,
                biHeight = -height, // top-down
                biPlanes = 1,
                biBitCount = 32,
                biCompression = 0, // BI_RGB
            };
            // BITMAPINFO = header + colour table; reserve room for a 2-entry table used by 1-bpp masks.
            byte* info = stackalloc byte[sizeof(Native.BITMAPINFOHEADER) + 16];
            *(Native.BITMAPINFOHEADER*)info = header;

            byte[] pixels = new byte[width * height * 4];
            nint dc = Native.GetDC(0);
            try
            {
                fixed (byte* p = pixels)
                {
                    Native.GetDIBits(dc, hbitmap, 0, (uint)height, p, (Native.BITMAPINFOHEADER*)info, 0);
                }
            }
            finally
            {
                Native.ReleaseDC(0, dc);
            }
            return pixels;
        }
    }
}
