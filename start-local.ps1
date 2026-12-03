param([ValidateRange(1,65535)][int]$WebPort = 8000)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$mysqlConfig = Join-Path $project '.runtime/mysql/my.ini'
if (Test-Path -LiteralPath $mysqlConfig) {
    $mysql = $env:COC_MYSQLD
    if (!$mysql) {
        $mysql = 'C:/Program Files/MySQL/MySQL Server 8.0/bin/mysqld.exe'
    }
    if (!(Test-Path -LiteralPath $mysql)) {
        throw 'Set COC_MYSQLD to the installed MySQL server executable.'
    }
    $setting = Select-String -LiteralPath $mysqlConfig -Pattern '^\s*port\s*=\s*(\d+)\s*$'
    $databasePort = [int]$setting.Matches[0].Groups[1].Value
    if (!(Get-NetTCPConnection -LocalPort $databasePort -State Listen -ErrorAction SilentlyContinue)) {
        $process = Start-Process -FilePath $mysql -ArgumentList ('--defaults-file="' + $mysqlConfig + '"') -WindowStyle Hidden -PassThru
        $deadline = (Get-Date).AddSeconds(20)
        while (!(Get-NetTCPConnection -LocalPort $databasePort -State Listen -ErrorAction SilentlyContinue)) {
            if ($process.HasExited -or (Get-Date) -gt $deadline) {
                throw "Project MySQL did not start. Check .runtime/mysql/server.log."
            }
            Start-Sleep -Milliseconds 300
        }
    }
}

$python = Join-Path $project '.venv/Scripts/python.exe'
if (!(Test-Path -LiteralPath $python)) {
    $python = (Get-Command python).Source
    $runtimePaths = @('tooling', 'mysql-driver') | ForEach-Object {
        Join-Path $project ".runtime/$_"
    } | Where-Object { Test-Path -LiteralPath $_ }
    $env:PYTHONPATH = (@($runtimePaths) + @($env:PYTHONPATH) | Where-Object { $_ }) -join [IO.Path]::PathSeparator
}
$env:COC_PORT = "$WebPort"
Push-Location -LiteralPath $project
try {
    & $python -m uvicorn coc_connect.app:app --host 127.0.0.1 --port $WebPort
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
