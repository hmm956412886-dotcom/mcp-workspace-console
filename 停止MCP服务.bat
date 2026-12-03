@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\Apps\coding-tools-mcp\stop-mcp.ps1"
pause
