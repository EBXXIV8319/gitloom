param([switch]$SkipZip, [switch]$SideBySide)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$manifest = 'src-tauri\Cargo.toml'
$metadata = cargo metadata --manifest-path $manifest --format-version 1 --locked --no-deps | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Cannot read Cargo metadata' }
$version = ($metadata.packages | Where-Object name -eq 'gitloom').version
$output = if ($SideBySide) { "dist\$version" } else { 'dist' }
$dest = "$output\GitLoom"
if (Test-Path "$dest\resources\app") {
  throw 'An older build is present. Use -SideBySide to keep it intact.'
}

cargo build --locked --release --manifest-path $manifest
if ($LASTEXITCODE -ne 0) { throw 'Rust build failed' }
$binary = Join-Path $metadata.target_directory 'release\gitloom.exe'
New-Item -ItemType Directory -Force -Path "$dest\docs" | Out-Null
Copy-Item -LiteralPath $binary -Destination "$dest\GitLoom.exe" -Force
Copy-Item -LiteralPath README.md,LICENSE,LICENSE.lucide -Destination $dest -Force
Copy-Item -LiteralPath public/vendor/LICENSE.xterm,public/vendor/LICENSE.addon-fit -Destination $dest -Force
Copy-Item -LiteralPath docs/history.png -Destination "$dest\docs" -Force
Get-Item "$dest\GitLoom.exe" | Select-Object FullName,Length
if (!$SkipZip) {
  $zip = "dist\GitLoom-$version-win-x64-portable.zip"
  # Package only known outputs, never the user's WebView2 profile or practice repository.
  $files = @('GitLoom/GitLoom.exe','GitLoom/README.md','GitLoom/LICENSE','GitLoom/LICENSE.lucide','GitLoom/docs/history.png')
  $files += @('GitLoom/LICENSE.xterm','GitLoom/LICENSE.addon-fit')
  tar.exe -a -cf $zip -C $output @files
  if ($LASTEXITCODE -ne 0) { throw 'ZIP creation failed' }
  $entries = tar.exe -tf $zip
  if ($LASTEXITCODE -ne 0 -or (Compare-Object $files $entries)) { throw 'Unexpected archive contents' }
  Get-FileHash $zip | Format-List
}
