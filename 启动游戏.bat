@echo off
setlocal
title Tactics DND Launcher
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found.
  echo Install Node.js first, then run: npm install
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm not found.
  echo Install Node.js with npm, then run: npm install
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo node_modules not found. Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed. See the log above.
    pause
    exit /b 1
  )
)

echo Starting Tactics DND...
echo.
call npm run app
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] Launch failed with exit code %EXIT_CODE%.
  echo Check the log above or see README.md.
  pause
)

exit /b %EXIT_CODE%
