<#
.SYNOPSIS
  Dev wrapper for release-win.ps1 - keeps the entry point, forwards extra args.

.DESCRIPTION
  Fast iteration: the `-dev` version stays put, the release gates are skipped,
  and nothing in the tree is written. See release-win.ps1 for the cycle.
#>

# Capture raw script arguments to avoid PowerShell parameter binding edge cases.
$forward = @()
if ($args.Count -gt 0) {
  # Preserve the original ordering of any extra arguments.
  $forward = $args
}

$scriptPath = Join-Path $PSScriptRoot 'release-win.ps1'
if (-not (Test-Path -LiteralPath $scriptPath)) {
  throw "release-win.ps1 not found at $scriptPath"
}

& $scriptPath -DevBuild @forward
# Mirror the exit code for CI/scripting correctness.
exit $LASTEXITCODE
