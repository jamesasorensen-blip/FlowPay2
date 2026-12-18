param(
  [Parameter(Mandatory=$true)]
  [string]$PfxPath,

  [Parameter(Mandatory=$true)]
  [string]$BackupPath,

  [string]$ExpectedSha256 = '3fcab8955262b1b6e7bcf2f99aab57e93e8ac55efe96b4f2fd31e7978df7d7c0'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $PfxPath -PathType Leaf)) {
  throw 'PFX recovery artifact was not found.'
}
if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
  throw 'Encrypted backup artifact was not found.'
}

$password = Read-Host 'Enter the PFX recovery password' -AsSecureString
$pfxData = Get-PfxData -FilePath $PfxPath -Password $password
$certificate = $pfxData.EndEntityCertificates | Where-Object HasPrivateKey | Select-Object -First 1
if (-not $certificate.HasPrivateKey) {
  throw 'PFX does not contain a usable private key.'
}

$content = Unprotect-CmsMessage -To $certificate -LiteralPath $BackupPath
if (-not $content) {
  throw 'CMS backup could not be decrypted.'
}

$sha = [Security.Cryptography.SHA256]::Create()
try {
  $hash = [BitConverter]::ToString(
    $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($content))
  ).Replace('-', '').ToLower()
} finally {
  $sha.Dispose()
}

if ($hash -ne $ExpectedSha256.ToLower()) {
  throw 'Decrypted backup checksum mismatch.'
}

Write-Output ("recoveryVerified=True")
Write-Output ("sha256={0}" -f $hash)
Write-Output ("certificateThumbprint={0}" -f $certificate.Thumbprint)
Write-Output ("hasPrivateKey={0}" -f $certificate.HasPrivateKey)
