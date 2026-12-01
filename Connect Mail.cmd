@echo off
setlocal
where node >nul 2>&1
if errorlevel 1 (
  echo Loose Ends needs Node.js 22.13 or later. See Start Here.md for the download link.
  pause
  exit /b 1
)
node "%~dp0plugins\loose-ends\cli.js" help >nul
if errorlevel 1 goto trouble
powershell.exe -NoLogo -NoProfile -File "%~dp0plugins\loose-ends\tools\Connect-Mail.ps1" %*
if errorlevel 1 goto trouble
node "%~dp0plugins\loose-ends\cli.js" restart
if errorlevel 1 goto trouble
echo.
echo Open Loose Ends and select Event sources to check the email connection.
pause
exit /b 0

:trouble
echo.
echo Mail setup could not finish. See the error above and Start Here.md.
pause
exit /b 1
