@echo off
rem Street light ON/OFF server.
cd /d "%~dp0"
if not exist node_modules call npm install --omit=dev
node server.js
pause
