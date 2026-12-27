@echo off
setlocal
cd /d "%~dp0"
title MyBill - Local
chcp 65001 >nul
echo MyBill - Open http://127.0.0.1:4174/ after startup.
echo Local test data only. Press Ctrl+C to stop.
set "PORT=4174"
node server/local-start.ts
if errorlevel 1 pause
endlocal
