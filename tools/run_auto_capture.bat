@echo off
chcp 65001 >nul
cd /d "%~dp0"
py auto_capture.py
if errorlevel 1 pause
