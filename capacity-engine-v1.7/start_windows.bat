@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  where py >nul 2>nul
  if errorlevel 1 (
    python -m venv .venv
  ) else (
    py -3 -m venv .venv
  )
)

if not exist ".venv\.theory-capacity-deps" goto :install_deps
".venv\Scripts\python.exe" -c "import pypdf" >nul 2>nul
if errorlevel 1 goto :install_deps
goto :dependencies_ready

:install_deps
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :error
type nul > ".venv\.theory-capacity-deps"

:dependencies_ready

start "" /B cmd /c "timeout /t 2 >nul & start http://127.0.0.1:8765"
".venv\Scripts\python.exe" -m theory_capacity.server
goto :end

:error
echo Dependency installation failed. Check Python and network access.
pause

:end
endlocal
