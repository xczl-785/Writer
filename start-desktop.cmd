@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where pnpm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] pnpm not found in PATH. Please install pnpm first.
  pause
  exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [ERROR] cargo ^(Rust toolchain^) not found in PATH. Please install Rust first.
  pause
  exit /b 1
)

echo Starting Writer desktop client ^(Tauri dev^)...
call pnpm tauri dev
set EXIT_CODE=%ERRORLEVEL%

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] Writer desktop client exited with code %EXIT_CODE%.
  pause
  exit /b %EXIT_CODE%
)

endlocal
