#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$KeepDependencies
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath.TrimEnd('\', '/')
$rootPrefix = $projectRoot + [IO.Path]::DirectorySeparatorChar
$packagePath = Join-Path $projectRoot 'package.json'
$cargoPath = Join-Path $projectRoot 'src-tauri\Cargo.toml'

if (-not (Test-Path -LiteralPath $packagePath -PathType Leaf) -or
    -not (Test-Path -LiteralPath $cargoPath -PathType Leaf) -or
    (Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json).name -ne 'sigma-file-manager') {
    throw 'This script must be located in the Sigma File Manager scripts folder.'
}

function Get-SafeCleanupTarget([string]$relativePath) {
    $target = [IO.Path]::GetFullPath((Join-Path $projectRoot $relativePath)).TrimEnd('\', '/')
    if (-not $target.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Cleanup target is outside the project: $target"
    }
    # Check every ancestor before resolving/enumerating the cleanup directory.
    $current = $projectRoot
    foreach ($segment in $relativePath.Split('\')) {
        $current = Join-Path $current $segment
        if (Test-Path -LiteralPath $current) {
            if (([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Refusing to clean a symbolic link or junction: $current"
            }
        }
    }
    return $target
}

function Assert-NoReparsePoints([string]$target) {
    # No recursive enumeration: do not follow a junction, even on Windows PowerShell 5.1.
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($target)
    while ($pending.Count -gt 0) {
        foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($pending.Pop())) {
            $attributes = [IO.File]::GetAttributes($entry)
            if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Refusing recursive cleanup because it contains a link: $entry"
            }
            if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) {
                $pending.Push($entry)
            }
        }
    }
}

$relativeTargets = @('src-tauri\target', 'dist')
if (-not $KeepDependencies) { $relativeTargets += 'node_modules' }
$targets = @($relativeTargets | ForEach-Object { Get-SafeCleanupTarget $_ })

# Finish all safety checks before copying or deleting anything.
foreach ($target in $targets) {
    if (Test-Path -LiteralPath $target -PathType Container) {
        $resolvedTarget = (Resolve-Path -LiteralPath $target).ProviderPath.TrimEnd('\', '/')
        if (-not $resolvedTarget.Equals($target, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Unexpected resolved cleanup path: $resolvedTarget"
        }
        Assert-NoReparsePoints $target
    }
}

$activeBuilders = @(Get-Process -Name cargo, rustc, makensis -ErrorAction SilentlyContinue)
if ($activeBuilders.Count -gt 0) {
    throw 'A Rust build or installer build is running. Wait for it to finish before cleanup.'
}

$installerFolder = Join-Path $projectRoot 'src-tauri\target\release\bundle\nsis'
$installer = $null
if (Test-Path -LiteralPath $installerFolder -PathType Container) {
    $installer = Get-ChildItem -LiteralPath $installerFolder -Filter '*setup.exe' -File |
        Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
}
if ($installer) {
    $backupFolder = Join-Path 'F:\Cache\Sigma File Manager\installers' (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
    $backupFile = Join-Path $backupFolder $installer.Name
    if ($PSCmdlet.ShouldProcess($backupFile, 'Preserve the latest installer before cleanup')) {
        New-Item -ItemType Directory -Path $backupFolder -Force | Out-Null
        Copy-Item -LiteralPath $installer.FullName -Destination $backupFile
        if ((Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash -ne
            (Get-FileHash -LiteralPath $backupFile -Algorithm SHA256).Hash) {
            throw 'Installer backup verification failed. Nothing was deleted.'
        }
        Write-Host "Installer preserved: $backupFile"
    }
}

$driveRoot = [IO.Path]::GetPathRoot($projectRoot)
$freeBefore = (New-Object IO.DriveInfo $driveRoot).AvailableFreeSpace
foreach ($target in $targets) {
    if (Test-Path -LiteralPath $target -PathType Container) {
        if ($PSCmdlet.ShouldProcess($target, 'Delete generated files')) {
            Remove-Item -LiteralPath $target -Recurse -Force
            Write-Host "Removed: $target"
        }
    }
}
if (-not $WhatIfPreference) {
    $freeAfter = (New-Object IO.DriveInfo $driveRoot).AvailableFreeSpace
    Write-Host ('Finished. Free space increased by approximately {0:N2} GiB.' -f (($freeAfter - $freeBefore) / 1GB))
    Write-Host 'Source files, Git history, and the installed application were preserved.'
}
