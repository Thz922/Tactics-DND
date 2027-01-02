@echo off
setlocal
title Tactics DND - Godot Test Launcher
cd /d "%~dp0"

rem Tool paths can be overridden by environment variables; defaults point to the local Tools folder.
if not defined DOTNET_ROOT (
  if exist "C:\Users\32474\Tools\dotnet-sdk-10.0.405\dotnet.exe" set "DOTNET_ROOT=C:\Users\32474\Tools\dotnet-sdk-10.0.405"
)
if not defined GODOT_EXE (
  if exist "C:\Users\32474\Tools\godot-4.8-mono\Godot_v4.8-stable_mono_win64\Godot_v4.8-stable_mono_win64.exe" set "GODOT_EXE=C:\Users\32474\Tools\godot-4.8-mono\Godot_v4.8-stable_mono_win64\Godot_v4.8-stable_mono_win64.exe"
)

if not defined DOTNET_ROOT (
  echo [ERROR] .NET 10 SDK not found. Set DOTNET_ROOT to the SDK folder and retry.
  pause
  exit /b 1
)
if not exist "%DOTNET_ROOT%\dotnet.exe" (
  echo [ERROR] dotnet.exe not found under DOTNET_ROOT: %DOTNET_ROOT%
  pause
  exit /b 1
)
if not defined GODOT_EXE (
  echo [ERROR] Godot 4.8 .NET not found. Set GODOT_EXE to Godot_v4.8-stable_mono_win64.exe and retry.
  pause
  exit /b 1
)
if not exist "%GODOT_EXE%" (
  echo [ERROR] Godot executable not found: %GODOT_EXE%
  pause
  exit /b 1
)
set "PATH=%DOTNET_ROOT%;%PATH%"

if not exist "packs\builtin\dnd_5e\pack.json" (
  echo [ERROR] Missing sample pack: packs\builtin\dnd_5e\pack.json
  pause
  exit /b 1
)
if /i "%~1"=="smoke1" goto smoke1
if /i "%~1"=="smoke2" goto smoke2
if /i "%~1"=="smoke3" goto smoke3
if /i "%~1"=="smoke4" goto smoke4
if /i "%~1"=="both" goto smokeboth
if /i "%~1"=="all" goto smokeall
goto launch

:build
echo Building Godot C# project...
"%DOTNET_ROOT%\dotnet.exe" build godot\TacticsDnd.csproj
if errorlevel 1 (
  echo [ERROR] dotnet build failed.
  pause
  exit /b 1
)
exit /b 0

:smoke1
call :build
if errorlevel 1 exit /b 1
set "TDND_DATA=%TEMP%\tactics-dnd-smoke1"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 1 headless smoke ^(data: %TDND_DATA%^)...
"%GODOT_EXE%" --headless --path godot -- --phase1-smoke --data-dir "%TDND_DATA%"
set "EXIT_CODE=%ERRORLEVEL%"
echo Phase 1 smoke exit code: %EXIT_CODE%
pause
exit /b %EXIT_CODE%

:smoke2
call :build
if errorlevel 1 exit /b 1
set "TDND_DATA=%TEMP%\tactics-dnd-smoke2"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 2 headless smoke ^(data: %TDND_DATA%^)...
"%GODOT_EXE%" --headless --path godot -- --phase2-smoke --data-dir "%TDND_DATA%"
set "EXIT_CODE=%ERRORLEVEL%"
echo Phase 2 smoke exit code: %EXIT_CODE%
pause
exit /b %EXIT_CODE%

:smoke3
call :build
if errorlevel 1 exit /b 1
set "TDND_DATA=%TEMP%\tactics-dnd-smoke3"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 3 headless smoke ^(data: %TDND_DATA%^)...
"%GODOT_EXE%" --headless --path godot -- --phase3-smoke --data-dir "%TDND_DATA%"
set "EXIT_CODE=%ERRORLEVEL%"
echo Phase 3 smoke exit code: %EXIT_CODE%
pause
exit /b %EXIT_CODE%

:smoke4
call :build
if errorlevel 1 exit /b 1
set "TDND_DATA=%TEMP%\tactics-dnd-smoke4"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 4 headless smoke ^(data: %TDND_DATA%^)...
"%GODOT_EXE%" --headless --path godot -- --phase4-smoke --data-dir "%TDND_DATA%"
set "EXIT_CODE=%ERRORLEVEL%"
echo Phase 4 smoke exit code: %EXIT_CODE%
pause
exit /b %EXIT_CODE%

:smokeboth
call :build
if errorlevel 1 exit /b 1
set "TDND_DATA=%TEMP%\tactics-dnd-smoke1"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 1 headless smoke...
"%GODOT_EXE%" --headless --path godot -- --phase1-smoke --data-dir "%TDND_DATA%"
if errorlevel 1 (
  echo [ERROR] Phase 1 smoke failed.
  pause
  exit /b 1
)
set "TDND_DATA=%TEMP%\tactics-dnd-smoke2"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 2 headless smoke...
"%GODOT_EXE%" --headless --path godot -- --phase2-smoke --data-dir "%TDND_DATA%"
if errorlevel 1 (
  echo [ERROR] Phase 2 smoke failed.
  pause
  exit /b 1
)
echo Both smoke tests passed.
pause
exit /b 0

:smokeall
call :build
if errorlevel 1 exit /b 1
set "TDND_DATA=%TEMP%\tactics-dnd-smoke1"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 1 headless smoke...
"%GODOT_EXE%" --headless --path godot -- --phase1-smoke --data-dir "%TDND_DATA%"
if errorlevel 1 (
  echo [ERROR] Phase 1 smoke failed.
  pause
  exit /b 1
)
set "TDND_DATA=%TEMP%\tactics-dnd-smoke2"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 2 headless smoke...
"%GODOT_EXE%" --headless --path godot -- --phase2-smoke --data-dir "%TDND_DATA%"
if errorlevel 1 (
  echo [ERROR] Phase 2 smoke failed.
  pause
  exit /b 1
)
set "TDND_DATA=%TEMP%\tactics-dnd-smoke3"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 3 headless smoke...
"%GODOT_EXE%" --headless --path godot -- --phase3-smoke --data-dir "%TDND_DATA%"
if errorlevel 1 (
  echo [ERROR] Phase 3 smoke failed.
  pause
  exit /b 1
)
set "TDND_DATA=%TEMP%\tactics-dnd-smoke4"
if exist "%TDND_DATA%" rmdir /s /q "%TDND_DATA%"
echo Running Phase 4 headless smoke...
"%GODOT_EXE%" --headless --path godot -- --phase4-smoke --data-dir "%TDND_DATA%"
if errorlevel 1 (
  echo [ERROR] Phase 4 smoke failed.
  pause
  exit /b 1
)
echo All smoke tests passed.
pause
exit /b 0

:launch
call :build
if errorlevel 1 exit /b 1
echo Launching Tactics DND ^(Godot^)...
echo Tip: pass Godot user args after this batch file, e.g. --campaign dnd_5e.campaign.goblin_warren --seed 20261212
"%GODOT_EXE%" --path godot -- %*
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo [ERROR] Launch failed with exit code %EXIT_CODE%.
  pause
)
exit /b %EXIT_CODE%
