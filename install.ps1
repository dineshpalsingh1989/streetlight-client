# Street light (lamp ON/OFF) installer for Windows. Paste into PowerShell:
#   irm https://raw.githubusercontent.com/dineshpalsingh1989/streetlight-client/main/install.ps1 | iex
# It installs Node.js if missing, downloads this project, asks for the DevEUI and a first login,
# prints the values to enter on the gateway, and starts the server.

$ErrorActionPreference = "Stop"
$repo = "dineshpalsingh1989/streetlight-client"
$dir = if ($PSScriptRoot -and (Test-Path "$PSScriptRoot\server.js")) { $PSScriptRoot } else { Join-Path $HOME "streetlight-client" }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Installing Node.js LTS (winget)..."
    winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is not installed. Get it from https://nodejs.org and run this again." }
}

if (-not (Test-Path "$dir\server.js")) {
    Write-Host "Downloading to $dir ..."
    $zip = Join-Path $env:TEMP "streetlight-client.zip"
    Invoke-WebRequest "https://github.com/$repo/archive/refs/heads/main.zip" -OutFile $zip
    Expand-Archive $zip $env:TEMP -Force
    Move-Item (Join-Path $env:TEMP "streetlight-client-main") $dir
}

Push-Location $dir
try {
    npm install --omit=dev
    if ($LASTEXITCODE) { throw "npm install failed" }
    $cfg = if (Test-Path config.json) { Get-Content config.json -Raw | ConvertFrom-Json } else { $null }
    if (-not $cfg -or -not $cfg.devEUI) {
        do { $eui = Read-Host "Street light DevEUI (16 hex digits, from the device label)"; node server.js set-deveui $eui } while ($LASTEXITCODE)
    }
    $cfg = Get-Content config.json -Raw | ConvertFrom-Json
    if (-not ($cfg.users.PSObject.Properties | Select-Object -First 1)) {
        $name = Read-Host "Name for the first web login (e.g. the customer's name)"
        do { node server.js adduser $name } while ($LASTEXITCODE)
    }
    node server.js info
} finally { Pop-Location }

Write-Host "Starting the server. Next time: double-click $dir\start.bat"
Write-Host "If Windows Firewall asks about Node.js, allow it on private networks."
Start-Process "$dir\start.bat"
