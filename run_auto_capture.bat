@echo off
chcp 65001 >nul
rem Python으로 촬영 도우미 실행 (exe와 기능 같음). 처음 한 번: py -m pip install pillow numpy
cd /d "%~dp0"
py auto_capture.py
if errorlevel 1 pause
