# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# Used only by the small build. Nothing is renamed or rewritten, and everything that native code or
# reflection may look up by name is kept whole, so only unused parts of support libraries are left out.
-dontobfuscate
-dontoptimize
-keep class app.driveralert.pilot.** { *; }
-keep class com.facebook.** { *; }
-keep class com.google.mediapipe.** { *; }
-keep class com.google.protobuf.** { *; }
-keep class com.google.common.flogger.** { *; }
-keep class com.google.android.datatransport.** { *; }
-keep class com.reactnativecommunity.** { *; }
-keep class org.asyncstorage.** { *; }
-keepclasseswithmembernames class * { native <methods>; }
-dontwarn javax.lang.model.**
-dontwarn autovalue.shaded.**
-dontwarn com.google.auto.value.**
-dontwarn com.google.mediapipe.proto.**