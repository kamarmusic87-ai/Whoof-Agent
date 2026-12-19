@echo off
title Hentikan Server Whoof Agent
echo Menghentikan server background Whoof Agent (port 3001)...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'server\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host ('Server dihentikan (PID ' + $_.ProcessId + ')') }"
echo Selesai. Sekarang folder aman di-backup / di-RAR.
timeout /t 2 >nul
