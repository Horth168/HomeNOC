' Runs the agent without a window and restarts it after a crash.
' Exit code 0 = stopped on purpose, 2 = needs your attention (see data\logs\agent.log).
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
root = fs.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = root
Do
  code = sh.Run("node dist\index.js run", 0, True)
  If code = 0 Or code = 2 Then Exit Do
  WScript.Sleep 30000
  If fs.FileExists(root & "\data\stop") Then
    fs.DeleteFile root & "\data\stop"
    Exit Do
  End If
Loop
