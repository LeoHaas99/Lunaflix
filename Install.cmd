@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install.ps1" %*
if errorlevel 1 (
  echo.
  echo Installation did not finish.
  if "%~1"=="" pause
  exit /b 1
)
