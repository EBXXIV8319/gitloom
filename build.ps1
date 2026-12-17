param([switch]$SkipZip, [switch]$SideBySide)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$ProgressPreference = 'SilentlyContinue'
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$output = if ($SideBySide) { "dist\$version" } else { "dist" }
$dest = "$output\GitLoom"
$resources = "$dest\resources"
New-Item -Type Directory -Force -Path '.build', "$resources\app" | Out-Null
if ((Test-Path "$resources\git") -or (Get-ChildItem "$dest\locales\*.pak" -ErrorAction SilentlyContinue | Where-Object Name -NotIn 'zh-CN.pak','en-US.pak')) {
  throw 'Legacy runtime in dist\GitLoom. Move it aside before rebuilding. Keep your Data folder.'
}

function Get-Tool($file, $url, $hash) {
  $path = ".build\$file"
  if (!(Test-Path -LiteralPath $path)) {
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $path
  }
  if ((Get-FileHash $path -Algorithm SHA256).Hash -ne $hash) { throw "Hash mismatch: $file" }
}
Get-Tool electron.zip https://github.com/electron/electron/releases/download/v45.8.1/electron-v45.8.1-win32-x64.zip 79952d052efe63056a11e868b1261585222a2bad42591d92ee90e7c0e10d1178
Get-Tool rcedit.exe https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe 3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a

tar.exe --exclude resources/default_app.asar --exclude locales -xf .build/electron.zip -C $dest
if ($LASTEXITCODE) { throw 'Electron extraction failed' }
tar.exe -xf .build/electron.zip -C $dest locales/zh-CN.pak locales/en-US.pak
if ($LASTEXITCODE) { throw 'Locale extraction failed' }
Copy-Item -LiteralPath package.json,desktop.js,preload.cjs,git.js,practice.js,diagnostics.js,public,GitLoom.ico,LICENSE,LICENSE.lucide -Destination "$resources\app" -Recurse -Force
Copy-Item -LiteralPath README.md,docs -Destination $dest -Recurse -Force
Copy-Item -LiteralPath LICENSE.lucide -Destination $dest -Force
& .\.build\rcedit.exe "$dest\electron.exe" --set-icon GitLoom.ico --set-version-string ProductName GitLoom --set-version-string FileDescription GitLoom --set-version-string CompanyName GitLoom --set-version-string OriginalFilename GitLoom.exe --set-file-version $version --set-product-version $version
if ($LASTEXITCODE) { throw 'Failed to set Windows app metadata' }
Move-Item -LiteralPath "$dest\electron.exe" -Destination "$dest\GitLoom.exe" -Force
if (!$SkipZip) {
  $zip = "dist\GitLoom-$version-win-x64-portable.zip"
  tar.exe -a -cf $zip --exclude GitLoom/Data -C $output GitLoom
  if ($LASTEXITCODE) { throw 'ZIP creation failed' }
  $entries = tar.exe -tf $zip
  if ($LASTEXITCODE -or ($entries -match '(?i)/(git\.exe|Data/|resources/git/|locales/(?!zh-CN\.pak|en-US\.pak).+\.pak)')) {
    throw 'Unexpected files in portable archive'
  }
  Get-FileHash $zip
}
