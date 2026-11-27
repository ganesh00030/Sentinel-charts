param(
    [Parameter(Mandatory = $true)]
    [string]$RepoPath,

    [Parameter(Mandatory = $true)]
    [string]$ZipPath
)

$ErrorActionPreference = "Stop"

function Run-Git {
    param([string[]]$GitArgs)
    & git @GitArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Git command failed: git $($GitArgs -join ' ')"
    }
}

$RepoPath = (Resolve-Path $RepoPath).Path
$ZipPath = (Resolve-Path $ZipPath).Path

$repoRoot = (& git -C $RepoPath rev-parse --show-toplevel)
if ($LASTEXITCODE -ne 0) { throw "RepoPath is not a Git repository." }
$repoRoot = (Resolve-Path $repoRoot).Path

$branch = (& git -C $repoRoot branch --show-current).Trim()
if ($branch -ne "feature/android-capacitor") {
    throw "Wrong branch '$branch'. Switch to feature/android-capacitor first."
}

$status = (& git -C $repoRoot status --porcelain)
if ($status) {
    throw "Working tree is not clean. Commit or stash existing changes before importing."
}

# Synchronize the local feature branch with the latest isolated GitHub branch.
Run-Git -GitArgs @("-C", $repoRoot, "fetch", "origin")
Run-Git -GitArgs @("-C", $repoRoot, "merge", "--ff-only", "origin/feature/android-capacitor")

$packagePath = Join-Path $repoRoot "android-app\package.json"
if (-not (Test-Path $packagePath)) {
    throw "android-app/package.json is missing. Fetch the latest feature/android-capacitor branch first."
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
    $rootPrefix = "android-app/"
    $imported = @()

    foreach ($entry in $zip.Entries) {
        if (-not $entry.FullName.StartsWith($rootPrefix, [System.StringComparison]::Ordinal)) {
            continue
        }

        if ($entry.FullName.EndsWith("/")) { continue }

        $relative = $entry.FullName.Substring($rootPrefix.Length)
        $destination = [System.IO.Path]::GetFullPath((Join-Path $repoRoot ("android-app\" + ($relative -replace '/', '\'))))
        $allowedRoot = [System.IO.Path]::GetFullPath((Join-Path $repoRoot "android-app")) + [System.IO.Path]::DirectorySeparatorChar

        if (-not $destination.StartsWith($allowedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Unsafe archive path rejected: $($entry.FullName)"
        }

        $parent = Split-Path -Parent $destination
        New-Item -ItemType Directory -Force -Path $parent | Out-Null

        $inputStream = $entry.Open()
        try {
            $outputStream = [System.IO.File]::Create($destination)
            try { $inputStream.CopyTo($outputStream) }
            finally { $outputStream.Dispose() }
        }
        finally { $inputStream.Dispose() }

        $imported += ("android-app/" + $relative)
    }
}
finally {
    $zip.Dispose()
}

if (-not (Test-Path (Join-Path $repoRoot "android-app\src\App.tsx"))) {
    throw "Import check failed: android-app/src/App.tsx was not extracted."
}
if (-not (Test-Path (Join-Path $repoRoot "android-app\vite.config.ts"))) {
    throw "Import check failed: android-app/vite.config.ts was not extracted."
}

Write-Host "`nImported $($imported.Count) files into android-app/:" -ForegroundColor Green
$imported | ForEach-Object { Write-Host "  $_" }

Write-Host "`nGit status:" -ForegroundColor Cyan
Run-Git -GitArgs @("-C", $repoRoot, "status", "--short")

$answer = Read-Host "`nCommit these Android UI source files and push feature/android-capacitor? (yes/no)"
if ($answer -ne "yes") {
    Write-Host "Source extracted locally. No commit or push performed."
    exit 0
}

Run-Git -GitArgs @("-C", $repoRoot, "add", "android-app/index.html", "android-app/vite.config.ts", "android-app/tsconfig.json", "android-app/src", "android-app/IMPORT-NOTES.md")
Run-Git -GitArgs @("-C", $repoRoot, "commit", "-m", "feat(android): import SMC Sentinel React UI source")
Run-Git -GitArgs @("-C", $repoRoot, "push", "-u", "origin", "feature/android-capacitor")

Write-Host "`nUI source committed and pushed to feature/android-capacitor." -ForegroundColor Green
Write-Host "No merge to main and no Render deployment were performed."
