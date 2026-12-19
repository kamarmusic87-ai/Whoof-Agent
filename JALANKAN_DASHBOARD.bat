@echo off
title Whoof Agent Server
cd /d "%~dp0"

echo ====================================================
echo   Menjalankan Whoof Agent Dashboard...
echo ====================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js belum terinstall!
  echo Silakan download dan install Node.js dari https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] Menginstall paket server & WhatsApp Baileys pertama kali...
  call npm install
  echo.
)

echo [2/2] Membuka Dashboard di browser...
start "" "http://localhost:3001"

echo Server berjalan stabil (tidak auto-restart saat WA tersambung).
echo Tekan Ctrl+C untuk menghentikan server.
echo.
node server.js
pause
