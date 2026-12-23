@echo off
chcp 65001 >nul
cd /d "%~dp0"
py -m pip install --upgrade pyinstaller pillow numpy || goto :err
py -m PyInstaller --noconfirm --onefile --noconsole --name EssenceCaptureHelper --distpath . --workpath build --specpath build auto_capture.py || goto :err
echo 완료: %~dp0EssenceCaptureHelper.exe
pause
exit /b 0
:err
echo 실패했습니다.
pause
exit /b 1
