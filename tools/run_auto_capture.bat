@echo off
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (set PY=py) else (set PY=python)
%PY% -c "import PIL, numpy" >nul 2>nul
if not %errorlevel%==0 %PY% -m pip install --user pillow numpy
%PY% auto_capture.py
if not %errorlevel%==0 pause
