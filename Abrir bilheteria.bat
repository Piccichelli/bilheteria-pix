@echo off
chcp 65001 >nul
title Bilheteria Pix - NAO FECHE enquanto estiver vendendo
cd /d "%~dp0"
if not exist node_modules call npm install
node src/server.js --abrir
pause
