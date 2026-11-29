@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is required. See README.md for first-time setup.
  pause
  exit /b 1
)
if not exist node_modules\electron\package.json (
  echo Setup is not complete. Run npm ci in this folder once.
  pause
  exit /b 1
)
node desktop\launch.cjs --studio %*
if errorlevel 1 pause
