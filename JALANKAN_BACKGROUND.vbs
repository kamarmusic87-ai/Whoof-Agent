Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")

appDir = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = appDir

' Check if port 3001 is already listening (avoid duplicate server instances)
checkCmd = "powershell -NoProfile -WindowStyle Hidden -Command ""if (Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"""
isRunning = WshShell.Run(checkCmd, 0, True)

If isRunning <> 0 Then
  ' Start node server.js completely hidden in the background and log output to server.log
  startCmd = "cmd /c cd /d """ & appDir & """ && node server.js > """ & appDir & "\server.log"" 2>&1"
  WshShell.Run startCmd, 0, False
  WScript.Sleep 1800
End If

' Open Dashboard in default browser
WshShell.Run "http://localhost:3001", 1, False
