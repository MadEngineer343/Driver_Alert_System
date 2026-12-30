#!/bin/bash
# Builds driver-alert.apk without the Android SDK: Ubuntu's aapt, dx, zipalign and apksigner, plus an android.jar.
set -e; export JAVA_TOOL_OPTIONS= _JAVA_OPTIONS=
cd "$(dirname "$0")"; JAR=${ANDROID_JAR:-/tmp/w/rob/aa14.jar}; WEB=${WEB:-/tmp/w/app}
rm -rf out; mkdir -p out/cls out/assets/web; cp -r $WEB/. out/assets/web/
sed -i '/fonts.googleapis.com/d' out/assets/web/index.html
javac -nowarn --release 8 -cp $JAR -d out/cls src/app/drowsy/driver/*.java 2>&1 | grep -v 'warning\|^Note' || true
dalvik-exchange --dex --min-sdk-version=26 --output=out/classes.dex out/cls
aapt package -f -M AndroidManifest.xml -S res -A out/assets -I /usr/share/android-framework-res/framework-res.apk -0 arsc -F out/a.apk
(cd out && aapt add a.apk classes.dex >/dev/null)
zipalign -f -p 4 out/a.apk out/b.apk
[ -f key.jks ] || keytool -genkeypair -keystore key.jks -storepass "$KEY_PASS" -alias app -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Driver Alert pilot" 2>/dev/null
apksigner sign --ks key.jks --ks-pass env:KEY_PASS --min-sdk-version 26 --out driver-alert.apk out/b.apk
apksigner verify --verbose --min-sdk-version 26 driver-alert.apk | head -5; zipalign -c -p 4 driver-alert.apk && echo aligned; ls -la driver-alert.apk
