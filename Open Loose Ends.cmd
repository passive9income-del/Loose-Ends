@echo off
setlocal
where node >nul 2>&1
if errorlevel 1 (
  echo Loose Ends needs Node.js 22.13 or later. See Start Here.md for the download link.
  pause
  exit /b 1
)
node "%~dp0plugins\loose-ends\cli.js" open
if errorlevel 1 (
  pause
  exit /b 1
)
