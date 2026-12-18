<#
.SYNOPSIS
    Puts a release that `npm run release:win` built and tagged on GitHub.

.DESCRIPTION
    Reads the manifest release-win.ps1 left beside the installer in releases/
    and, after checking everything first:

      1. tags the recorded release commit `vX.Y.Z` (annotated) - normally
         release:win already did, and the existing tag is checked instead,
      2. pushes the branch with its tags to the GitHub remote,
      3. creates the `vX.Y.Z` GitHub release on that tag, with the version's
         HISTORY.md entry (as of the release commit) as its text and
         the installer attached.

    Every step accepts work already done, so a re-run after a failure goes on
    where the last one stopped. A tag that exists on a DIFFERENT commit is
    refused - a published tag never moves.

    Optional: a build handed out by hand is already a release (its tag is
    local). Publishing is for putting it on GitHub.

.PARAMETER Version
    The version to publish (X.Y.Z). Default: the newest manifest in releases/.

.PARAMETER Remote
    The git remote to push to. Default `github`.

.PARAMETER Branch
    The branch the release commit must be on, and that is pushed. Default `main`.

.PARAMETER NoGitHubRelease
    Tag and push only; no GitHub release.

.PARAMETER Yes
    Skip the confirmation prompt.

.EXAMPLE
    npm run release:publish

.EXAMPLE
    npm run release:publish -- -Version 0.3.24 -Yes
#>
[CmdletBinding()]
param(
    [string]$Version,
    [string]$Remote = "github",
    [string]$Branch = "main",
    [switch]$NoGitHubRelease,
    [switch]$Yes
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
# git prints HISTORY.md as UTF-8; without this Windows PowerShell decodes it
# with the console's code page and a quote's typographic marks turn to mojibake.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
. (Join-Path $PSScriptRoot "release-common.ps1")
$releasesDir = Join-Path $root "releases"

# ---------------------------------------------------------------------------
# Which release: the named one, else the newest manifest.
# ---------------------------------------------------------------------------

if ($Version) {
    $manifestPath = Get-ReleaseManifestPath $releasesDir $Version
    if (-not (Test-Path $manifestPath)) { throw "no manifest for $Version at $manifestPath - was it built with npm run release:win?" }
}
else {
    $all = @(Get-ChildItem $releasesDir -Filter "*$ReleaseManifestSuffix" -ErrorAction SilentlyContinue)
    if (-not $all) { throw "no release manifest in $releasesDir - build one with npm run release:win" }
    $manifestPath = ($all | Sort-Object { [version](($_.Name -replace '^plaCast_', '') -replace [regex]::Escape($ReleaseManifestSuffix), '') } | Select-Object -Last 1).FullName
    # release:win copies the installer BEFORE it commits, tags and writes the
    # manifest. A newer installer without a manifest is a run that stopped in
    # between; picking the older manifest would "publish" a release that is
    # already out, find every step done, and report success.
    $newestManifest = [version]((Split-Path $manifestPath -Leaf) -replace '^plaCast_', '' -replace [regex]::Escape($ReleaseManifestSuffix), '')
    foreach ($exe in @(Get-ChildItem $releasesDir -Filter 'plaCast_*_x64-setup.exe' -ErrorAction SilentlyContinue)) {
        if ($exe.Name -match '^plaCast_(\d+\.\d+\.\d+)_x64-setup\.exe$' -and [version]$Matches[1] -gt $newestManifest) {
            throw "$($exe.Name) has no manifest: npm run release:win stopped before it tagged v$($Matches[1]). Finish that release first, or pass -Version."
        }
    }
}
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$Version = $manifest.version
$tag = "v$Version"
$commit = $manifest.commit
$installer = Join-Path $releasesDir $manifest.installer

# ---------------------------------------------------------------------------
# Check everything before changing anything.
# ---------------------------------------------------------------------------

if (-not (Test-NativeSucceeds git -C $root cat-file -e "$commit^{commit}")) { throw "release commit $commit is not in this repository" }
& git -C $root merge-base --is-ancestor $commit $Branch
if ($LASTEXITCODE -ne 0) { throw "release commit $commit is not on $Branch" }

$tagged = Get-TagCommit -Dir $root -Tag $tag
if ($tagged -and $tagged -ne $commit) { throw "$tag already exists on $tagged, not on the release commit $commit" }

if (-not (Test-NativeSucceeds git -C $root remote get-url $Remote)) { throw "no git remote '$Remote'" }

$history = [string]((& git -C $root show "${commit}:HISTORY.md") -join "`n")
$notes = Get-HistoryEntry -HistoryText $history -Version $Version
if (-not $notes) { throw "HISTORY.md has no '## $tag' entry in the release commit - write it (npm run release-notes:catchup) before releasing" }

$repo = $null
if (-not $NoGitHubRelease) {
    if (-not (Test-Path $installer)) { throw "installer not found: $installer" }
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "gh (GitHub CLI) is not installed - or pass -NoGitHubRelease" }
    if (-not (Test-NativeSucceeds gh auth status)) { throw "gh is not logged in - run: gh auth login" }
    # owner/repo from the remote's URL (https or ssh).
    $url = [string](& git -C $root remote get-url $Remote)
    if ($url -notmatch 'github\.com[:/]([^/]+/[^/]+?)(\.git)?$') { throw "remote '$Remote' is not a GitHub repository: $url" }
    $repo = $Matches[1]
    $releaseExists = Test-NativeSucceeds gh release view $tag -R $repo

    # What is uploaded passes the privacy scan (docs/releasing.md, "No
    # build-machine paths"): the installer and the release text. release:win
    # scanned what the installer packs; this refuses a file put in releases/
    # by any other way, and notes that name this machine.
    $scanDir = Join-Path ([System.IO.Path]::GetTempPath()) ("placast-publish-" + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $scanDir | Out-Null
    try {
        [System.IO.File]::WriteAllText((Join-Path $scanDir "release-notes.md"), $notes, (New-Object System.Text.UTF8Encoding($false)))
        & node (Join-Path $root "scripts\check-shipped.mjs") $installer (Join-Path $scanDir "release-notes.md")
        if ($LASTEXITCODE -ne 0) { throw "the privacy scan found this machine's values in what would be published - nothing was published" }
    }
    finally { Remove-Item $scanDir -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------------------------------------------------------------------------
# Show it, ask.
# ---------------------------------------------------------------------------

Write-Host ""
Write-Host "  Release:        $tag" -ForegroundColor Green
Write-Host "  Commit:         $commit"
Write-Host "  Tag:            $(if ($tagged) { 'exists' } else { 'to create' })"
Write-Host "  Push:           $Remote $Branch + tags"
if ($repo) {
    Write-Host "  GitHub release: $repo $(if ($releaseExists) { '(exists, left as it is)' } else { '(to create)' })"
    Write-Host "  Installer:      $installer"
}
Write-Host ""
Write-Host $notes
Write-Host ""
if (-not $Yes) {
    $answer = Read-Host "Type 'yes' to publish"
    if ($answer -ne "yes") { Write-Host "Nothing published."; exit 1 }
}

# ---------------------------------------------------------------------------
# Publish. Each step skips what is already done.
# ---------------------------------------------------------------------------

if (-not $tagged) {
    Invoke-GitChecked -C $root tag -a $tag $commit -m "plaCast $Version"
    Write-Host "tagged $tag"
}

Invoke-GitChecked -C $root push $Remote $Branch --follow-tags

if ($repo -and -not $releaseExists) {
    $notesFile = [System.IO.Path]::GetTempFileName()
    try {
        [System.IO.File]::WriteAllText($notesFile, $notes, (New-Object System.Text.UTF8Encoding($false)))
        # --verify-tag: the release is made on the pushed tag; gh never makes one of its own.
        & gh release create $tag $installer -R $repo --verify-tag --title "plaCast $Version" --notes-file $notesFile
        if ($LASTEXITCODE -ne 0) { throw "gh release create failed" }
    }
    finally { Remove-Item $notesFile -ErrorAction SilentlyContinue }
}

Write-Host "`nPublished $tag." -ForegroundColor Green
