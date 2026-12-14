@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0terrain.ps1" -Live
if errorlevel 1 pause
