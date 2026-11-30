@echo off
rem A Command Prompt for Sales Manager development: the portable Node 18 first in PATH, in the project folder.
rem The "Sales Manager (dev)" desktop shortcut opens it (docs/guides/offline-guide.md).
set /p SM_NODE=<"%~dp0..\..\.nvmrc"
set "PATH=%USERPROFILE%\tools\node-v%SM_NODE%-win-x64;%PATH%"
set SM_NODE=
cd /d "%~dp0..\.."
title Sales Manager (dev)
echo.
echo  Sales Manager development, in %CD%
for /f "delims=" %%v in ('node -v') do echo  Node %%v
echo.
echo  npm run dev:server         the server, on port 5180 (leave this window open)
echo  npm run dev:web            the web app, in a second window: then open http://localhost:5173
echo  npm test                   the unit and API tests
echo  npm run typecheck          the type checks
echo  npm run e2e                the browser tests (builds the web app first)
echo  npm run package            the installer, into build\package
echo  npm run keygen -- --help   licence keys and password reset codes
echo.
rem Opened by double-clicking the file (cmd /c): stay open.
echo %CMDCMDLINE% | findstr /i /c:" /c " >nul && cmd /k
