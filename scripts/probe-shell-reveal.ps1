param(
    [Parameter(Mandatory = $true)][string]$Path,
    [ValidateSet('Native', 'ShortcutVerb', 'Explorer')][string]$Mode = 'Native'
)

$ErrorActionPreference = 'Stop'
$resolvedPath = (Resolve-Path -LiteralPath $Path).Path

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SigmaShellRevealProbe {
    [DllImport("ole32.dll")] public static extern int CoInitializeEx(IntPtr reserved, uint flags);
    [DllImport("ole32.dll")] public static extern void CoUninitialize();
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    public static extern int SHParseDisplayName(string path, IntPtr binding, out IntPtr pidl, uint attributes, out uint resultAttributes);
    [DllImport("shell32.dll")]
    public static extern int SHOpenFolderAndSelectItems(IntPtr pidl, uint count, IntPtr items, uint flags);
    [DllImport("ole32.dll")] public static extern void CoTaskMemFree(IntPtr memory);
    public static int Reveal(string path) {
        int initialized = CoInitializeEx(IntPtr.Zero, 2);
        IntPtr pidl = IntPtr.Zero;
        try {
            uint attributes;
            int parsed = SHParseDisplayName(path, IntPtr.Zero, out pidl, 0, out attributes);
            if (parsed < 0) return parsed;
            return SHOpenFolderAndSelectItems(pidl, 0, IntPtr.Zero, 0);
        } finally {
            if (pidl != IntPtr.Zero) CoTaskMemFree(pidl);
            if (initialized >= 0) CoUninitialize();
        }
    }
}
'@

$elapsed = [Diagnostics.Stopwatch]::StartNew()
Write-Output "Starting $Mode reveal: $resolvedPath"
switch ($Mode) {
    'Native' { $result = [SigmaShellRevealProbe]::Reveal($resolvedPath) }
    'ShortcutVerb' {
        $shell = New-Object -ComObject Shell.Application
        $item = $shell.NameSpace([IO.Path]::GetDirectoryName($resolvedPath)).ParseName([IO.Path]::GetFileName($resolvedPath))
        $item.InvokeVerb('opencontaining')
        $result = 0
    }
    'Explorer' {
        $process = Start-Process -FilePath "$env:WINDIR/explorer.exe" -ArgumentList "/select,`"$resolvedPath`"" -PassThru
        $process.WaitForExit()
        $result = $process.ExitCode
    }
}
$elapsed.Stop()
[pscustomobject]@{ Mode = $Mode; Milliseconds = $elapsed.ElapsedMilliseconds; Result = ('0x{0:X8}' -f $result) } | ConvertTo-Json
