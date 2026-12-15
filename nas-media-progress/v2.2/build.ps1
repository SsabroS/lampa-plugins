$ErrorActionPreference='Stop'
$b='C:\AI\GPT\2026-12-09\syno-companion'
$t='C:\AI\GPT\2026-12-09\syno-android-toolchain'
$v="$b\nas-v4"
$o="$v\out"
New-Item -ItemType Directory -Force "$o\classes","$o\dex" | Out-Null
$env:JAVA_HOME="$t\jre\jdk-21.0.13.1+2-jre"
$j="$env:JAVA_HOME\bin\java.exe"
$tools="$t\build\android-15"
$a="$t\platform\android-35-ext15\android.jar"
& $j -jar "$t\ecj.jar" -1.8 -proc:none -bootclasspath "$a;$tools\core-lambda-stubs.jar" -d "$o\classes" "$v\ProgressService.java" "$v\MainActivity.java" "$v\BootReceiver.java" "$b\build-output\BuildConfig.java"
if($LASTEXITCODE){throw 'compile failed'}
$classes=Get-ChildItem "$o\classes" -Recurse -Filter *.class | ForEach-Object {$_.FullName}
& "$tools\d8.bat" --min-api 23 --lib $a --output "$o\dex" @classes
if($LASTEXITCODE){throw 'dex failed'}
& "$tools\aapt2.exe" link --manifest "$v\AndroidManifest.xml" -I $a -o "$o\unsigned.apk"
if($LASTEXITCODE){throw 'package failed'}
Push-Location "$o\dex"
& "$tools\aapt.exe" add "$o\unsigned.apk" classes.dex
Pop-Location
if($LASTEXITCODE){throw 'dex add failed'}
& "$tools\zipalign.exe" -f 4 "$o\unsigned.apk" "$o\aligned.apk"
if($LASTEXITCODE){throw 'align failed'}
& "$tools\apksigner.bat" sign --ks "$b\build-output\syno-progress.p12" --ks-pass "file:$b\build-output\signing-password" --out "$o\NAS Media Progress.apk" "$o\aligned.apk"
if($LASTEXITCODE){throw 'sign failed'}
& "$tools\apksigner.bat" verify --print-certs "$o\NAS Media Progress.apk"
& "$tools\apksigner.bat" verify --print-certs "$b\build-output\SYNO Media Progress.apk"
Get-Item "$o\NAS Media Progress.apk" | Select-Object Name,Length,FullName
