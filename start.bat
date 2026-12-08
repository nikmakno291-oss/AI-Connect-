@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Creating virtual environment...
  python -m venv .venv
)
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 (
  echo.
  echo Dependency installation failed. Check Python and your internet connection.
  pause
  exit /b 1
)
echo.
echo AI Connect is starting at http://127.0.0.1:8000
.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000
pause
