@echo off
setlocal
where node >nul 2>&1
if errorlevel 1 (
  echo Loose Ends needs Node.js 22.13 or later. See Start Here.md for the download link.
  pause
  exit /b 1
)
where codex >nul 2>&1
if errorlevel 1 (
  echo The Codex command-line launcher was not found. See Start Here.md for the desktop setup option.
  pause
  exit /b 1
)
node "%~dp0plugins\loose-ends\cli.js" help >nul
if errorlevel 1 goto trouble
call codex plugin marketplace add "%~dp0."
if errorlevel 1 goto trouble
call codex plugin add loose-ends@loose-ends-local
if errorlevel 1 goto trouble
echo.
echo Loose Ends is installed. Restart Codex, then review the Loose Ends hooks in Settings.
pause
exit /b 0

:trouble
echo.
echo Codex could not finish installation. See the error above and Start Here.md.
pause
exit /b 1
