# Makes the tools in this folder available to the current window only. Windows itself is not changed.
$env:JAVA_HOME = "$PSScriptRoot\jdk"
$env:ANDROID_HOME = "$PSScriptRoot\android-sdk"
$env:PATH = "$PSScriptRoot\node;$PSScriptRoot\jdk\bin;$PSScriptRoot\android-sdk\platform-tools;$PSScriptRoot\git\cmd;$env:PATH"
