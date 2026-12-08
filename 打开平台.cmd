@echo off
setlocal
cd /d "%~dp0"

if exist "%~dp0.venv\Scripts\python.exe" (
  start "Jingju motion capture analysis platform" /min "%~dp0.venv\Scripts\python.exe" "%~dp0platform_server.py"
  exit /b 0
)

where py >nul 2>nul
if %errorlevel%==0 (
  start "Jingju motion capture analysis platform" /min py -3 "%~dp0platform_server.py"
  exit /b 0
)

where python >nul 2>nul
if %errorlevel%==0 (
  start "Jingju motion capture analysis platform" /min python "%~dp0platform_server.py"
  exit /b 0
)

echo Python 3 was not found on this computer.
echo Please install Python 3 and run this file again.
pause
exit /b 1
