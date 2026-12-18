<#
.SYNOPSIS
  The app version, read and written where it lives.

.DESCRIPTION
  The version lives ONCE, in `[workspace.package]` of the root Cargo.toml:
  every crate inherits it and the installer takes it from the app's crate.
  Cargo.lock records it too, so Set-AppVersion refreshes the lock in the same
  call. `scripts/check-version.mjs` fails the build on a second copy.

  Dot-source it:  . (Join-Path $PSScriptRoot 'version.ps1')
#>

Set-StrictMode -Version Latest

# Scoped to [workspace.package]: [dependencies] tables are full of
# `version = "..."` lines, and matching one of those would release the wrong
# number. The tempered dot never crosses into the next table.
$VersionPattern = '(?ms)(^\[workspace\.package\](?:(?!^\[).)*?^\s*version\s*=\s*")([^"]+)(")'

function Get-AppVersion {
    param([Parameter(Mandatory)][string]$Root)
    $path = Join-Path $Root 'Cargo.toml'
    $m = [regex]::Match([System.IO.File]::ReadAllText($path), $VersionPattern)
    if (-not $m.Success) { throw "no version under [workspace.package] in $path" }
    return $m.Groups[2].Value
}

<# Writes a version into Cargo.toml and refreshes Cargo.lock. #>
function Set-AppVersion {
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][string]$Version
    )
    $path = Join-Path $Root 'Cargo.toml'
    $raw = [System.IO.File]::ReadAllText($path)
    # A MatchEvaluator, never a '$1...$3' replacement STRING: "$1" followed by
    # a version starting with a digit reads as group $10.
    $new = [regex]::Replace($raw, $VersionPattern, { param($m) $m.Groups[1].Value + $Version + $m.Groups[3].Value }, 1)
    if ($new -eq $raw) { throw "version rewrite matched nothing in $path" }
    # UTF-8 without BOM: a BOM upsets some TOML readers.
    [System.IO.File]::WriteAllText($path, $new, (New-Object System.Text.UTF8Encoding($false)))

    # Every crate inherits the version, so Cargo.lock records it. --offline:
    # this only renumbers our own packages. Windows PowerShell 5.1 turns
    # cargo's progress on stderr into an error under "Stop"; success is the
    # exit code.
    Push-Location $Root
    try {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try { & cargo update --workspace --offline 2>&1 | Out-Null }
        finally { $ErrorActionPreference = $prevEap }
        if ($LASTEXITCODE -ne 0) { throw "cargo update --workspace --offline failed (exit code $LASTEXITCODE)" }
    }
    finally { Pop-Location }
}

<# Both files' bytes, so a failed release can put them back exactly. #>
function Save-VersionFiles {
    param([Parameter(Mandatory)][string]$Root)
    $cargo = Join-Path $Root 'Cargo.toml'
    $lock = Join-Path $Root 'Cargo.lock'
    return @{
        Cargo = [System.IO.File]::ReadAllText($cargo); CargoPath = $cargo
        Lock = [System.IO.File]::ReadAllText($lock); LockPath = $lock
    }
}

function Restore-VersionFiles {
    param([Parameter(Mandatory)][hashtable]$Snapshot)
    $enc = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Snapshot.CargoPath, $Snapshot.Cargo, $enc)
    [System.IO.File]::WriteAllText($Snapshot.LockPath, $Snapshot.Lock, $enc)
}

<# "0.9.0-dev" -> "0.9.0": the version a release ships. #>
function Get-ReleaseVersion {
    param([Parameter(Mandatory)][string]$Version)
    $release = ($Version -split '-', 2)[0]
    if ($release -notmatch '^\d+\.\d+\.\d+$') { throw "version '$Version' does not strip to x.y.z (got '$release')" }
    return $release
}

<# "0.9.0" -> "0.9.1-dev" (patch), "0.10.0-dev" (minor), "1.0.0-dev" (major). #>
function Get-NextDevVersion {
    param(
        [Parameter(Mandatory)][string]$ReleaseVersion,
        [ValidateSet('patch', 'minor', 'major')][string]$Bump = 'patch'
    )
    if ($ReleaseVersion -notmatch '^(\d+)\.(\d+)\.(\d+)$') { throw "cannot bump '$ReleaseVersion' - expected x.y.z" }
    $major, $minor, $patch = [int]$Matches[1], [int]$Matches[2], [int]$Matches[3]
    switch ($Bump) {
        'major' { $major++; $minor = 0; $patch = 0 }
        'minor' { $minor++; $patch = 0 }
        'patch' { $patch++ }
    }
    return "{0}.{1}.{2}-dev" -f $major, $minor, $patch
}
