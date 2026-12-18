<#
.SYNOPSIS
    Cuts a Windows release: version, gates, build, installer, drop, bump.

.DESCRIPTION
    Produces the Windows installer (NSIS, per user, no elevation) and drops it
    into `releases/` under its version. What the installed program is:

      plaCast.exe                  the app; the page is compiled in
      LICENSE.txt                  MIT
      HISTORY.txt                  what changed per version
      THIRD_PARTY_NOTICES.txt      generated attributions (never committed)

    A RELEASE BUILDS FROM ZERO: `npm run clean`, then `npm ci`, so what ships
    is built from the commit and never from whatever an incremental tree was
    holding. `-NoClean` gives that up on purpose, for a re-run after a late
    failure.

    THE VERSION CYCLE. Between releases the tree carries `X.Y.Z-dev`. A run
    ships `X.Y.Z`: it strips the suffix, builds, commits `chore(release):
    X.Y.Z`, tags it `vX.Y.Z` (locally), then bumps to the next `-dev`
    (`-Bump patch|minor|major`, default patch) and commits that. A failure
    before the bump puts Cargo.toml and Cargo.lock back byte for byte.
    Putting the release on GitHub is `npm run release:publish`.

    Docs: docs/releasing.md.

.PARAMETER DevBuild
    Keeps the -dev version, skips clean and tests, writes nothing to the tree.
    `npm run release:win-dev`.

.PARAMETER SkipTests
    Skips the tests without asking. The static guards still run.

.PARAMETER NoClean
    Reuses the tree instead of building from zero.

.PARAMETER Bump
    Which part of the version the NEXT development version steps.
#>
param(
    [switch]$DevBuild,
    [switch]$SkipTests,
    [switch]$NoClean,
    [ValidateSet('patch', 'minor', 'major')][string]$Bump = 'patch'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# scripts/release -> scripts -> repo root.
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
. (Join-Path $PSScriptRoot "version.ps1")
. (Join-Path $PSScriptRoot "release-common.ps1")

$appDir = Join-Path $root "app\src-tauri"
$notices = Join-Path $appDir "resources\THIRD_PARTY_NOTICES.txt"
$releasesDir = Join-Path $root "releases"

function Write-Step($message) { Write-Host "`n=== $message ===" -ForegroundColor Cyan }

# Runs one step and turns a non-zero exit into a throw.
function Invoke-Gate {
    param([string]$Name, [scriptblock]$Body)
    Write-Step $Name
    Push-Location $root
    try { & $Body } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit code $LASTEXITCODE)" }
}

# Where cargo puts its output: CARGO_TARGET_DIR, else <root>\target.
function Resolve-TargetDir {
    if ($env:CARGO_TARGET_DIR) { return [System.IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) }
    return (Join-Path $root "target")
}

# Asks whether to run the tests, defaulting to YES after five seconds so an
# unattended run still gets the gate. Any keypress answers at once.
function Read-RunTestsAnswer {
    $run = $true
    try {
        for ($i = 5; $i -gt 0; $i--) {
            Write-Host -NoNewline "`r  Run the tests (types, node, clippy, Rust)? [Y/n]  Defaulting to Y in $i second(s)... "
            $sliceStart = [DateTime]::Now
            while (([DateTime]::Now - $sliceStart).TotalMilliseconds -lt 1000) {
                if ([Console]::KeyAvailable) {
                    $key = [Console]::ReadKey($true)
                    Write-Host ''
                    return -not ($key.KeyChar -eq 'n' -or $key.KeyChar -eq 'N')
                }
                Start-Sleep -Milliseconds 100
            }
        }
        Write-Host ''
    }
    catch {
        # No console (piped): take the safe default.
        Write-Host ''
        Write-Warning "could not read console input; running the tests"
    }
    return $run
}

# ---------------------------------------------------------------------------
# Phase 0: preflight. Cheap refusals, before anything is written or built.
# ---------------------------------------------------------------------------

$origVersion = Get-AppVersion -Root $root

if ($DevBuild) {
    $buildVersion = $origVersion
}
else {
    # A release must be reproducible from a commit.
    $dirty = & git -C $root status --porcelain
    if ($LASTEXITCODE -ne 0) { throw "git status failed - is this a checkout?" }
    if ($dirty) { throw "working tree is dirty - commit or stash before cutting a release:`n$($dirty -join "`n")" }

    $buildVersion = Get-ReleaseVersion -Version $origVersion
    Assert-TagFree -Dir $root -Tag "v$buildVersion"
    $already = Join-Path $releasesDir (Get-InstallerName $buildVersion)
    if (Test-Path $already) {
        throw "v$buildVersion was already built ($already) - publish it (npm run release:publish) or bump the version first"
    }
}

Write-Host "plaCast $(if ($DevBuild) { 'dev build' } else { 'release' }): $origVersion -> v$buildVersion" -ForegroundColor Green

$runTests = $false
if (-not $DevBuild -and -not $SkipTests) { $runTests = Read-RunTestsAnswer }

# ---------------------------------------------------------------------------
# The version transaction: undone on any failure up to the drop.
# ---------------------------------------------------------------------------

$snapshot = Save-VersionFiles -Root $root

try {
    if ($buildVersion -ne $origVersion) {
        Write-Step "Version: $origVersion -> $buildVersion"
        Set-AppVersion -Root $root -Version $buildVersion
    }

    # No build-machine paths in what ships (docs/releasing.md): rustc gets a
    # --remap-path-prefix for every folder of this machine, MSVC its own
    # flags. Set before the first compile of the run.
    Write-Step "Build paths (this machine's folders remapped out of what ships)"
    $buildPathsJson = & node (Join-Path $root "scripts\build-paths.mjs") --target-dir (Resolve-TargetDir)
    if ($LASTEXITCODE -ne 0) { throw "build-paths.mjs failed" }
    foreach ($var in ($buildPathsJson | ConvertFrom-Json).PSObject.Properties) {
        [Environment]::SetEnvironmentVariable($var.Name, [string]$var.Value)
        Write-Host "  $($var.Name) set"
    }

    # Phase 1: from zero. Before the gates, because the gates compile.
    if (-not $DevBuild -and -not $NoClean) {
        Invoke-Gate "Clean build: npm run clean" { & npm run clean }
        Invoke-Gate "npm ci" { & npm ci }
    }

    # Phase 2: gates. Static first: a typo fails in seconds.
    Invoke-Gate "Version guard (one version, from Cargo.toml)" { & node scripts\check-version.mjs }
    Invoke-Gate "Commit guard (no game content, no private data)" { & node scripts\check-clean.mjs --all }
    if ($runTests) {
        Invoke-Gate "Types" { & npx tsc --noEmit }
        Invoke-Gate "Node tests" { & node --test "viewer/*.test.ts" "scripts/test/*.test.mjs" }
        Invoke-Gate "Clippy" { & cargo clippy --all-targets }
        Invoke-Gate "Rust tests" { & cargo test }
    }

    # Phase 3: what the installer carries beside the program.
    Invoke-Gate "Third-party notices" { & node scripts\gen-third-party-notices.mjs }
    if (-not (Test-Path $notices) -or (Get-Item $notices).Length -eq 0) { throw "the third-party notices are empty" }

    # Phase 4: the installer.
    Invoke-Gate "Building the installer" { & npm run build }

    $targetDir = Resolve-TargetDir
    $installerName = Get-InstallerName $buildVersion
    $built = Join-Path $targetDir "release\bundle\nsis\$installerName"
    if (-not (Test-Path $built)) {
        $found = Get-ChildItem (Join-Path $targetDir "release\bundle\nsis") -Filter '*-setup.exe' -ErrorAction SilentlyContinue
        throw "expected installer not found at $built (nsis folder holds: $($found.Name -join ', '))"
    }

    # Phase 5: the privacy scan of every file the installer packs, then of
    # the installer itself. Its payload is compressed, which is why what it
    # packs is scanned one by one. A finding stops the release.
    $exe = Get-ChildItem (Join-Path $targetDir "release") -Filter "*.exe" |
        Where-Object { $_.BaseName -ieq "placast" } | Select-Object -First 1
    if (-not $exe) { throw "the built program is not in $targetDir\release" }
    $conf = Get-Content (Join-Path $appDir "tauri.conf.json") -Raw | ConvertFrom-Json
    $packed = @($exe.FullName) +
        @($conf.bundle.resources.PSObject.Properties.Name | ForEach-Object { [System.IO.Path]::GetFullPath((Join-Path $appDir $_)) }) +
        @($built)
    Invoke-Gate "Privacy scan (no build-machine paths in what ships)" {
        & node scripts\check-shipped.mjs --target-dir $targetDir @packed
    }

    # Phase 6: the drop.
    Write-Step "Artifacts"
    New-Item -ItemType Directory -Force -Path $releasesDir | Out-Null
    $drop = Join-Path $releasesDir $installerName
    Copy-Item -LiteralPath $built -Destination $drop -Force
    Write-Host ("  {0}  ({1:N1} MB)" -f $drop, ((Get-Item $drop).Length / 1MB)) -ForegroundColor Green
}
catch {
    if (-not $DevBuild) {
        Write-Warning "release failed - restoring version $origVersion"
        Restore-VersionFiles -Snapshot $snapshot
    }
    throw
}

# ---------------------------------------------------------------------------
# Phase 7: commit, tag, bump, OUTSIDE the try: undoing a bump after a
# successful build would hand back the version that just shipped.
# ---------------------------------------------------------------------------

if (-not $DevBuild) {
    # The tree was clean at the start, so `add -u` stages only this run's own
    # edits: the release commit is the tree the installer was built from.
    Write-Step "Release commit and tag v$buildVersion"
    Invoke-GitChecked -C $root add -u
    Invoke-GitChecked -C $root commit -q -m "chore(release): $buildVersion"
    $releaseCommit = [string](& git -C $root rev-parse HEAD)
    Invoke-GitChecked -C $root tag -a "v$buildVersion" $releaseCommit -m "plaCast $buildVersion"

    $next = Get-NextDevVersion -ReleaseVersion $buildVersion -Bump $Bump
    Write-Step "Next development version: $next"
    Set-AppVersion -Root $root -Version $next
    & node (Join-Path $root "scripts\check-version.mjs")
    if ($LASTEXITCODE -ne 0) { throw "version guard failed after the bump - fix Cargo.toml by hand" }
    Invoke-GitChecked -C $root add -u
    Invoke-GitChecked -C $root commit -q -m "chore(release): start $next"

    # The hand-over to publish-release.ps1.
    [ordered]@{ version = $buildVersion; installer = $installerName; commit = $releaseCommit } |
        ConvertTo-Json | Set-Content -Path (Get-ReleaseManifestPath $releasesDir $buildVersion) -Encoding ASCII

    Write-Host "`nBuilt v$buildVersion from $($releaseCommit.Substring(0, 8)). Tree is now $next." -ForegroundColor Green
    Write-Host "Tagged v$buildVersion locally. To put it on GitHub: npm run release:publish" -ForegroundColor Yellow
}
