<#
.SYNOPSIS
  Writes the release notes: drives Claude over the commits of each release
  that HISTORY.md lacks, and the release being developed now.

.DESCRIPTION
  Releases are found by their `vX.Y.Z` tags (release:win writes them). For
  the newest tagged release without a `## vX.Y.Z` entry (every one with
  -All), and for the version in Cargo.toml (the release to come), Claude
  reads the commits since the previous tag and writes the entry
  (docs/CREATE-RELEASE-NOTES.md). A last pass ends each entry with one movie
  quote that fits it (docs/RELEASE-NOTES-QUOTE.md); -NoQuote skips it.

  Claude never commits. Review HISTORY.md and commit it yourself.

  Environment overrides:
    RELEASE_NOTES_MODEL=<model>    The model (default 'sonnet'; empty: the CLI's default).
    RELEASE_NOTES_QUOTE=0          Same as -NoQuote.

.PARAMETER All
  Every tagged release missing from HISTORY.md, not only the newest.

.PARAMETER Note
  Free-text instruction added to every prompt of this run.

.PARAMETER Date
  The date (yyyy-mm-dd) of the entry for the release to come. Default today.

.PARAMETER NoQuote
  No closing movie quote.

.EXAMPLE
  npm run release-notes:catchup

.EXAMPLE
  npm run release-notes:catchup -- -Note "Lead with the solid for printing."
#>

[CmdletBinding()]
param(
  [switch]$All,
  [Alias('Prompt')][string]$Note,
  [string]$Date,
  [switch]$NoQuote
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
# What is piped into claude: Windows PowerShell 5.1 sends ASCII by default,
# and every dash, quote mark and emoji of a prompt would arrive as '?'.
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $PSScriptRoot 'version.ps1')
. (Join-Path $PSScriptRoot 'release-common.ps1')
$HistoryPath = Join-Path $RepoRoot 'HISTORY.md'
$PromptMain = Join-Path $RepoRoot 'docs\CREATE-RELEASE-NOTES.md'
$PromptQuote = Join-Path $RepoRoot 'docs\RELEASE-NOTES-QUOTE.md'
$Model = if ($null -ne $env:RELEASE_NOTES_MODEL) { $env:RELEASE_NOTES_MODEL } else { 'sonnet' }
if ($env:RELEASE_NOTES_QUOTE -eq '0') { $NoQuote = $true }
if (-not $Date) { $Date = (Get-Date).ToString('yyyy-MM-dd') }

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
  throw 'claude (Claude Code) is not on PATH.'
}

function Test-HasEntry([string]$Version) {
  if (-not (Test-Path $HistoryPath)) { return $false }
  return $null -ne (Get-HistoryEntry -HistoryText ([System.IO.File]::ReadAllText($HistoryPath)) -Version $Version)
}

# Runs Claude with the prompt and the run's context on stdin (a release's
# prompt is past any command-line length limit). $EnvVars are set for the
# child only.
function Invoke-Claude([string]$PromptPath, [string]$Context, [hashtable]$EnvVars) {
  $parts = @((Get-Content $PromptPath -Raw -Encoding UTF8), '', '---', 'Context for this run:', $Context)
  if ($Note) { $parts += @('', '---', 'Additional instruction from the maintainer for this run:', $Note) }
  $claudeArgs = @('-p')
  if ($Model) { $claudeArgs += @('--model', $Model) }
  $claudeArgs += @('--dangerously-skip-permissions', '--add-dir', $RepoRoot)
  $saved = @{}
  foreach ($key in $EnvVars.Keys) { $saved[$key] = [Environment]::GetEnvironmentVariable($key) }
  Push-Location $RepoRoot
  try {
    foreach ($key in $EnvVars.Keys) { [Environment]::SetEnvironmentVariable($key, [string]$EnvVars[$key]) }
    ($parts -join "`n") | & claude @claudeArgs
    if ($LASTEXITCODE -ne 0) { throw "claude exited with code $LASTEXITCODE" }
  }
  finally {
    Pop-Location
    foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
  }
}

# One entry: written, then checked, then closed with a quote.
function Write-Entry([string]$Version, [string]$Range, [string]$Status, [string]$EntryDate) {
  Write-Host "`n=== v$Version ($Status, $Range) ===" -ForegroundColor Cyan
  if (-not (Test-Path $HistoryPath)) {
    $head = "# plaCast Release History`nDISCLAIMER: These release notes are AI generated and might contain incorrect statements.`n"
    [System.IO.File]::WriteAllText($HistoryPath, $head, (New-Object System.Text.UTF8Encoding($false)))
  }
  $context = @(
    "- Target version: v$Version",
    "- Release date: $EntryDate",
    "- Commit range: $Range",
    "- Release status: $Status"
  ) -join "`n"
  Invoke-Claude $PromptMain $context @{
    TARGET_VERSION = $Version; RELEASE_DATE = $EntryDate; COMMIT_RANGE = $Range; RELEASE_STATUS = $Status
  }
  if (-not (Test-HasEntry $Version)) { throw "HISTORY.md still lacks v$Version after the Claude run. Review its output and fix it by hand." }
  if ($NoQuote) { return }
  try { Invoke-Claude $PromptQuote "- Target version: v$Version" @{ TARGET_VERSION = $Version } }
  catch { Write-Warning "closing quote for v$Version failed: $($_.Exception.Message). The entry stands as written." }
}

# The releases, oldest first, with the commit range of each.
$tags = @(& git -C $RepoRoot tag --list 'v*' --merged HEAD --sort=v:refname)
$rootCommit = [string](& git -C $RepoRoot rev-list --max-parents=0 HEAD | Select-Object -First 1)
$releases = @()
$previous = $null
foreach ($tag in $tags) {
  if ($tag -notmatch '^v(\d+\.\d+\.\d+)$') { continue }
  $range = if ($previous) { "$previous..$tag" } else { $tag }
  $releases += [pscustomobject]@{ Version = $Matches[1]; Range = $range; Date = [string](& git -C $RepoRoot log -1 --format=%as $tag) }
  $previous = $tag
}
if (-not $releases -and (Test-Path $HistoryPath) -and (Select-String -Path $HistoryPath -Pattern '^## v\d' -Quiet)) {
  throw 'No release tags reachable, but HISTORY.md has entries - run: git fetch --tags'
}

$missing = @($releases | Where-Object { -not (Test-HasEntry $_.Version) })
if (-not $All -and $missing.Count -gt 1) { $missing = @($missing[-1]) }
foreach ($r in $missing) { Write-Entry $r.Version $r.Range 'new-entry' $r.Date }

# The release being developed now.
$coming = Get-ReleaseVersion -Version (Get-AppVersion -Root $RepoRoot)
if (-not ($releases | Where-Object { $_.Version -eq $coming })) {
  $range = if ($previous) { "$previous..HEAD" } else { 'HEAD' }
  $status = if (Test-HasEntry $coming) { 'unreleased-extend' } else { 'new-entry' }
  Write-Entry $coming $range $status $Date
}

Write-Host "`nDone. Review HISTORY.md and commit it." -ForegroundColor Green
