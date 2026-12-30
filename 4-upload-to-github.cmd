@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\upload-to-github.ps1"
pause
