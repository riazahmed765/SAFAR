$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$android = Join-Path $project 'android'
$keystore = Join-Path $android 'app\safar-upload.jks'
$bundle = Join-Path $android 'app\build\outputs\bundle\release\app-release.aab'

if (-not (Test-Path -LiteralPath $keystore)) { throw 'SAFAR upload keystore was not found.' }
if (-not (Test-Path -LiteralPath (Join-Path $android 'gradlew.bat'))) { throw 'Android Gradle wrapper is missing.' }

$apiUrl = Read-Host 'Production SAFAR API URL (must start with https://)'
if ($apiUrl -notmatch '^https://[^\s]+$') { throw 'Enter the deployed production API URL. A local localhost API cannot be used in a Play release.' }
$alias = Read-Host 'Upload key alias'
if ([string]::IsNullOrWhiteSpace($alias)) { throw 'Upload key alias is required.' }
$storeSecure = Read-Host 'Upload keystore password (masked)' -AsSecureString
$keySecure = Read-Host 'Upload key password (masked; Enter it again if the same)' -AsSecureString

$storePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($storeSecure)
$keyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($keySecure)
try {
  $env:EXPO_PUBLIC_API_URL = $apiUrl.TrimEnd('/')
  $env:SAFAR_UPLOAD_KEYSTORE = $keystore
  $env:SAFAR_UPLOAD_KEY_ALIAS = $alias
  $env:SAFAR_UPLOAD_STORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($storePtr)
  $env:SAFAR_UPLOAD_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPtr)
  Push-Location $android
  try {
    & .\gradlew.bat :app:bundleRelease
    if ($LASTEXITCODE -ne 0) { throw "Android release build failed with exit code $LASTEXITCODE." }
  } finally { Pop-Location }
  if (-not (Test-Path -LiteralPath $bundle)) { throw 'Gradle completed without producing the expected AAB.' }
  Write-Output "Signed AAB ready: $bundle"
} finally {
  Remove-Item Env:SAFAR_UPLOAD_STORE_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:SAFAR_UPLOAD_KEY_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:SAFAR_UPLOAD_KEY_ALIAS -ErrorAction SilentlyContinue
  Remove-Item Env:SAFAR_UPLOAD_KEYSTORE -ErrorAction SilentlyContinue
  Remove-Item Env:EXPO_PUBLIC_API_URL -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($storePtr)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPtr)
  $storeSecure.Dispose(); $keySecure.Dispose()
  Remove-Variable storePtr,keyPtr,storeSecure,keySecure -ErrorAction SilentlyContinue
}
