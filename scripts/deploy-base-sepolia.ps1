<#
.SYNOPSIS
  Deploy StockAllowancePlans to Base Sepolia (chain 84532).

.DESCRIPTION
  Loads the repo's .env for this run only (variables are restored afterwards, so keys do not linger in the
  terminal session) and runs contracts/script/DeployStockAllowancePlans.s.sol with Foundry. Keys travel by
  environment, never on the command line.

  Default is a dry run: forge simulates against live Base Sepolia and sends nothing. A dry run with no
  DEPLOYER_PRIVATE_KEY or observation signer substitutes throwaway values so the simulation can run.

  -Broadcast asks for confirmation, sends the transaction and then, only if the receipt shows success, reads
  the deployed contract back from the chain and records it in contracts/deployments/base-sepolia.json.

.PARAMETER EnvFile
  Settings file to load instead of the repo's .env (for example a local-fork rehearsal).

.EXAMPLE
  ./scripts/deploy-base-sepolia.ps1
.EXAMPLE
  ./scripts/deploy-base-sepolia.ps1 -Broadcast
.EXAMPLE
  ./scripts/deploy-base-sepolia.ps1 -Broadcast -Verify
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [switch]$Broadcast,
  [switch]$Verify,
  [string]$EnvFile
)

$ErrorActionPreference = 'Stop'
$chainId = 84532
$manager = '0xf85210B21cC50302F477BA56686d2019dC9b67Ad'
$usdc = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
$repo = Split-Path -Parent $PSScriptRoot
$contracts = Join-Path $repo 'contracts'
$foundryBin = Join-Path $env:USERPROFILE '.foundry\bin'
$forge = if (Test-Path (Join-Path $foundryBin 'forge.exe')) { Join-Path $foundryBin 'forge.exe' } else { 'forge' }
$cast = if (Test-Path (Join-Path $foundryBin 'cast.exe')) { Join-Path $foundryBin 'cast.exe' } else { 'cast' }
if (-not $EnvFile) { $EnvFile = Join-Path $repo '.env' }

if ($Verify -and -not $Broadcast) { throw '-Verify needs -Broadcast.' }

function Read-DotEnv([string]$path) {
  $values = @{}
  if (-not (Test-Path -LiteralPath $path)) { return $values }
  foreach ($line in Get-Content -LiteralPath $path) {
    $trimmed = $line.Trim()
    if ($trimmed -eq '' -or $trimmed.StartsWith('#')) { continue }
    if ($trimmed.StartsWith('export ')) { $trimmed = $trimmed.Substring(7).Trim() }
    $eq = $trimmed.IndexOf('=')
    if ($eq -lt 1) { continue }
    $name = $trimmed.Substring(0, $eq).Trim()
    $value = $trimmed.Substring($eq + 1).Trim()
    if ($value -match '^"(.*)"$' -or $value -match "^'(.*)'$") {
      $value = $Matches[1]
    } else {
      $value = ($value -replace '\s+#.*$', '').Trim()
    }
    if ($value -ne '') { $values[$name] = $value }
  }
  return $values
}

function New-ThrowawayKey {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return '0x' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Invoke-CastRead([string[]]$castArgs) {
  # ETH_RPC_URL is set in the environment for this run, so no URL appears on the command line.
  $out = & $cast @castArgs
  if ($LASTEXITCODE -ne 0) { throw "cast $($castArgs[0]) failed with exit code $LASTEXITCODE" }
  return (($out | Out-String).Trim() -split '\s+')[0]
}

function Write-DeploymentRecord {
  $runLog = Join-Path $contracts "broadcast\DeployStockAllowancePlans.s.sol\$chainId\run-latest.json"
  $run = Get-Content -LiteralPath $runLog -Raw | ConvertFrom-Json
  $creates = @($run.transactions | Where-Object { $_.transactionType -eq 'CREATE' -and $_.contractName -eq 'StockAllowancePlans' })
  if ($creates.Count -ne 1) { throw "Expected one StockAllowancePlans CREATE in $runLog, found $($creates.Count)." }
  $receipt = @($run.receipts | Where-Object { $_.transactionHash -eq $creates[0].hash })
  if ($receipt.Count -ne 1 -or $receipt[0].status -ne '0x1') { throw "No successful receipt for $($creates[0].hash); nothing recorded." }
  $plans = $receipt[0].contractAddress

  # Read the deployment back from the chain rather than trusting the simulation.
  if ((Invoke-CastRead @('code', $plans)) -eq '0x') { throw "No code at $plans; nothing recorded." }
  $onChainManager = Invoke-CastRead @('call', $plans, 'MANAGER()(address)')
  $onChainToken = Invoke-CastRead @('call', $plans, 'TOKEN()(address)')
  if ($onChainManager -ne $manager -or $onChainToken -ne $usdc) { throw "Deployed contract at $plans has unexpected manager or token." }
  $signer = Invoke-CastRead @('call', $plans, 'OBSERVATION_SIGNER()(address)')
  $maxAge = [uint64](Invoke-CastRead @('call', $plans, 'MAX_OBSERVATION_AGE()(uint48)'))

  $record = [ordered]@{
    chainId           = $chainId
    plans             = $plans
    transactionHash   = $creates[0].hash
    blockNumber       = [Convert]::ToUInt64($receipt[0].blockNumber, 16)
    deployer          = $creates[0].transaction.from
    manager           = $onChainManager
    usdc              = $onChainToken
    observationSigner = $signer
    maxObservationAge = $maxAge
    recordedAt        = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  }
  $dir = Join-Path $contracts 'deployments'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $target = Join-Path $dir 'base-sepolia.json'
  $temp = "$target.tmp"
  # UTF-8 without a byte-order mark: Windows PowerShell 5's -Encoding UTF8 adds one, which JSON.parse rejects.
  [System.IO.File]::WriteAllText($temp, ($record | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))
  Move-Item -LiteralPath $temp -Destination $target -Force
  Write-Host "Deployed StockAllowancePlans at $plans (tx $($creates[0].hash)). Recorded in $target"
}

$settings = Read-DotEnv $EnvFile
if (-not $settings.ContainsKey('BASE_SEPOLIA_RPC_URL')) { $settings['BASE_SEPOLIA_RPC_URL'] = 'https://sepolia.base.org' }
$settings['ETH_RPC_URL'] = $settings['BASE_SEPOLIA_RPC_URL']

$hasSigner = $settings.ContainsKey('OBSERVATION_SIGNER_ADDRESS') -or $settings.ContainsKey('OBSERVATION_SIGNER_PRIVATE_KEY')
if ($Broadcast) {
  if (-not $settings.ContainsKey('DEPLOYER_PRIVATE_KEY')) { throw "DEPLOYER_PRIVATE_KEY is not set in $EnvFile." }
  if (-not $hasSigner) { throw "Set OBSERVATION_SIGNER_ADDRESS or OBSERVATION_SIGNER_PRIVATE_KEY in $EnvFile." }
  if ($Verify -and -not $settings.ContainsKey('ETHERSCAN_API_KEY')) { throw "ETHERSCAN_API_KEY is not set in $EnvFile." }
  if (-not $PSCmdlet.ShouldProcess("Base Sepolia (chain $chainId)", 'Deploy StockAllowancePlans')) { return }
} else {
  if (-not $settings.ContainsKey('DEPLOYER_PRIVATE_KEY')) {
    $settings['DEPLOYER_PRIVATE_KEY'] = New-ThrowawayKey
    $where = if (Test-Path -LiteralPath $EnvFile) { "$EnvFile has no DEPLOYER_PRIVATE_KEY" } else { "no $EnvFile" }
    Write-Host "Dry run: $where; simulating with a throwaway deployer key."
  }
  if (-not $hasSigner) {
    $settings['OBSERVATION_SIGNER_PRIVATE_KEY'] = New-ThrowawayKey
    Write-Host 'Dry run: no observation signer configured; simulating with a throwaway signer.'
  }
}

$names = @('BASE_SEPOLIA_RPC_URL', 'ETH_RPC_URL', 'DEPLOYER_PRIVATE_KEY', 'OBSERVATION_SIGNER_ADDRESS',
  'OBSERVATION_SIGNER_PRIVATE_KEY', 'MAX_OBSERVATION_AGE', 'ETHERSCAN_API_KEY')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }

# The RPC URL goes through the foundry.toml alias; forge reads ETHERSCAN_API_KEY from the environment.
$forgeArgs = @('script', 'script/DeployStockAllowancePlans.s.sol:DeployStockAllowancePlans', '--rpc-url', 'base_sepolia', '-vv')
if ($Broadcast) { $forgeArgs += '--broadcast' }
if ($Verify) { $forgeArgs += '--verify' }

try {
  foreach ($name in $names) {
    $value = if ($settings.ContainsKey($name)) { $settings[$name] } else { $null }
    [Environment]::SetEnvironmentVariable($name, $value, 'Process')
  }
  Push-Location $contracts
  try {
    # Do not add 2>&1 here: in Windows PowerShell 5.1 it turns forge's stderr warnings into terminating errors.
    & $forge @forgeArgs
    if ($LASTEXITCODE -ne 0) { throw "forge script failed with exit code $LASTEXITCODE; nothing recorded." }
  } finally {
    Pop-Location
  }
  if ($Broadcast) {
    Write-DeploymentRecord
  } else {
    Write-Host 'Dry run only; nothing was sent. Re-run with -Broadcast to deploy.'
  }
} finally {
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
