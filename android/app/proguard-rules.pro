# YWZPlayer 原生模块与 RN 桥接保留规则
# release 已开启 minifyEnabled/shrinkResources（android/app/build.gradle），此文件生效。
#
# @ReactMethod / @ReactModule 通过反射按名字调用，必须保留类与方法签名，
# 否则 release 包会出现「模块找不到」或方法静默失效。
-keep class com.ywzplayer.** { *; }
-keepclassmembers class com.ywzplayer.** { *; }
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }

# 通知栏媒体卡片（androidx.media）通过 Binder 与系统进程通信，保留其类
-keep class androidx.media.** { *; }

# react-native-video / Media3 的部分类通过反射创建
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**

-dontwarn com.facebook.**
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
