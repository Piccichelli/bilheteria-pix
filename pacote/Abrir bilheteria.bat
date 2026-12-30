@echo off
chcp 65001 >nul
title Bilheteria Pix - NAO FECHE enquanto estiver vendendo
cd /d "%~dp0"
if not exist "app\node.exe" (
  echo.
  echo   Extraia a pasta antes de abrir: clique com o botao direito no arquivo
  echo   baixado, escolha "Extrair tudo" e abra a bilheteria de dentro da pasta nova.
  echo.
  pause
  exit /b 1
)
set "BILHETERIA_DADOS=%~dp0dados"
set "NODE_ENV="
app\node.exe --disable-warning=ExperimentalWarning app\src\server.js --abrir
if errorlevel 1 (
  echo.
  echo   A bilheteria parou por causa do erro acima.
  pause
)
