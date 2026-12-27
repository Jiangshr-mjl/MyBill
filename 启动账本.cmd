@echo off
setlocal
cd /d "%~dp0"
title MyBill - Local Test
echo Open http://127.0.0.1:4173/ after startup. Press Ctrl+C to stop.
echo This local test is for fictional entries only.
set "PORT=4173"
node server/start.ts
if errorlevel 1 pause
endlocal
