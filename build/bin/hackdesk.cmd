@echo off
rem The hackdesk command for Windows. HackDesk ships it in resources\bin; hackdesk.ps1 next to it
rem does the work, since cmd can't talk to HackDesk.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0hackdesk.ps1" %*
exit /b %ERRORLEVEL%
