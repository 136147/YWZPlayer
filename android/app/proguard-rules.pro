# YWZPlayer 原生模块与 RN 桥接保留规则
# release 默认关闭 minifyEnabled，此文件仅在未来启用 R8 时生效。

-keep class com.ywzplayer.** { *; }
-keepclassmembers class com.ywzplayer.** { *; }
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }
-dontwarn com.facebook.**
