@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" (
  echo Drag a screenshot of the puzzle onto this file.
  pause
  exit /b 1
)
node solve.js "%~1" %2 %3 %4 %5
echo.
pause
