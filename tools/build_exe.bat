@echo off
rem Build EssenceCaptureHelper.exe on this PC (needs Python once).
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (set PY=py) else (set PY=python)
%PY% -m pip install --user pyinstaller pillow numpy
if not %errorlevel%==0 goto fail
%PY% -m PyInstaller --onefile --noconsole --name EssenceCaptureHelper --distpath . --workpath build --specpath build auto_capture.py
if not %errorlevel%==0 goto fail
rmdir /s /q build
echo.
echo Done: %~dp0EssenceCaptureHelper.exe
pause
exit /b 0
:fail
echo.
echo Build failed. See the messages above.
pause
exit /b 1
