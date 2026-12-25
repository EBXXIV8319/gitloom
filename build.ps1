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

# Rust panic locations may otherwise expose a developer's Windows profile.
$cargoHome = if ($env:CARGO_HOME) { [IO.Path]::GetFullPath($env:CARGO_HOME) } else { Join-Path $HOME '.cargo' }
$previous = $env:CARGO_ENCODED_RUSTFLAGS
$flags = if ($previous) { $previous.Split([char]31) } elseif ($env:RUSTFLAGS) { $env:RUSTFLAGS -split '\s+' }
try {
  $env:CARGO_ENCODED_RUSTFLAGS = (@($flags | Where-Object { $_ }) + @(
    "--remap-path-prefix=$cargoHome=/cargo", "--remap-path-prefix=$PSScriptRoot=/gitloom", '-Clink-arg=/Brepro'
  )) -join [char]31
  cargo build --locked --release --manifest-path $manifest
  if ($LASTEXITCODE -ne 0) { throw 'Rust build failed' }
} finally { $env:CARGO_ENCODED_RUSTFLAGS = $previous }
$binary = Join-Path $metadata.target_directory 'release\gitloom.exe'
New-Item -ItemType Directory -Force -Path "$dest\docs" | Out-Null
Copy-Item -LiteralPath $binary -Destination "$dest\GitLoom.exe" -Force
Copy-Item -LiteralPath README.md,README.en.md,SECURITY.md,LICENSE,NOTICE,LICENSE.lucide -Destination $dest -Force
Copy-Item -LiteralPath public/vendor/LICENSE.xterm,public/vendor/LICENSE.addon-fit,public/vendor/LICENSE.d3 -Destination $dest -Force
$documents = @('guide.md','graph.png','search.png','diff.png','push.png','branches.png','preview.png','conflict.png')
foreach ($doc in $documents) { Copy-Item -LiteralPath "docs\$doc" -Destination "$dest\docs" -Force }
$exe = Get-Item "$dest\GitLoom.exe"
$exe | Select-Object FullName,Length
if ($exe.Length -ge 10MB) { throw 'EXE exceeds the 10 MiB budget' }

# Include source links and verbatim notices for the locked Windows dependency graph.
$packages = cargo metadata --manifest-path $manifest --format-version 1 --locked --offline --filter-platform x86_64-pc-windows-msvc | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Cannot read dependency metadata' }
$deps = $packages.packages | Where-Object source | Sort-Object name, version
$notices = foreach ($dep in $deps) {
  $name = $dep.name
  $ver = $dep.version
  "=== $name $ver | $($dep.license) | https://crates.io/crates/$name/$ver ==="
  $dir = Split-Path $dep.manifest_path
  # These crates omit workspace-level notices or the standard Boost license.
  if ($name -in @('alloc-stdlib','clipboard-win')) {
    $other = if ($name -eq 'alloc-stdlib') { 'alloc-no-stdlib' } else { 'error-code' }
    $dir = Split-Path ($deps | Where-Object name -eq $other | Select-Object -First 1).manifest_path
  }
  if ($name -eq 'selectors' -and $dep.license -eq 'MPL-2.0') {
    $dir = Split-Path ($deps | Where-Object name -eq 'option-ext' | Select-Object -First 1).manifest_path
  }
  $texts = Get-ChildItem -LiteralPath $dir -File | Where-Object Name -Match '^(LICEN[CS]E|COPYING|NOTICE)' | Sort-Object Name
  if ($name -like 'webview2-com*') { $texts = Get-Item LICENSE.webview2-rs }
  if (!$texts -or !$dep.license) { throw "Missing license for $name $ver" }
  foreach ($item in $texts) { [IO.File]::ReadAllText($item.FullName) }
}
$notices | Set-Content -LiteralPath "$dest\THIRD-PARTY.txt" -Encoding UTF8
if (!$SkipZip) {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = "dist\GitLoom-$version-win-x64-portable.zip"
  $files = @('GitLoom.exe','README.md','README.en.md','SECURITY.md','LICENSE','NOTICE','LICENSE.lucide','LICENSE.xterm','LICENSE.addon-fit','LICENSE.d3','THIRD-PARTY.txt')
  $files += $documents | ForEach-Object { "docs/$_" }
  # Explicit allowlist: a portable installation may already contain user data.
  $stream = [IO.File]::Create((Join-Path $PSScriptRoot $zip))
  try {
    $archive = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
      foreach ($file in $files) {
        $entry = $archive.CreateEntry("GitLoom/$file")
        $entry.LastWriteTime = [DateTimeOffset]::Parse('2000-01-01T00:00:00+00:00')
        $writer = $entry.Open()
        try {
          $reader = [IO.File]::OpenRead((Resolve-Path "$dest\$file").Path)
          try { $reader.CopyTo($writer) } finally { $reader.Dispose() }
        } finally { $writer.Dispose() }
      }
    } finally { $archive.Dispose() }
  } finally { $stream.Dispose() }
  $entries = tar.exe -tf $zip
  if ($LASTEXITCODE -ne 0 -or (Compare-Object ($files | ForEach-Object { "GitLoom/$_" }) $entries)) { throw 'Unexpected archive contents' }
  if ((Get-Item $zip).Length -ge 5MB) { throw 'ZIP exceeds the 5 MiB budget' }
  $hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $(Split-Path -Leaf $zip)" | Set-Content -LiteralPath "$zip.sha256" -Encoding ASCII
  Get-Content -LiteralPath "$zip.sha256"
}
