@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0check-env.ps1"
timeout /t 5
