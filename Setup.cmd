@echo off
rem WorkTrace one-time setup. Everything is installed inside this folder.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1"
pause
