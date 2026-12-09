@echo off
cd /d "%~dp0"
echo Starting INVERT // Hand Mask Studio on http://localhost:8765 ...
start "" http://localhost:8765
python -m http.server 8765
