@echo off
rem Starts the Kinect Bridge so that the demo on ANOTHER computer can use this Kinect.
rem Windows asks once to allow it through the firewall: choose "private networks".
rem On the other computer, open hallway.html?kinect=ws://<IP address of this PC>:8181, or set
rem "kinect": "ws://<IP>:8181" in the hallway app's settings.json (docs/hallway.md).
cd /d "%~dp0"
echo IP-adressen van deze pc:
ipconfig | findstr /i "IPv4"
echo.
bin\KinectBridge.exe --remote %*
pause
