# Keep WebView JavascriptInterface methods
-keepclassmembers class com.ankaraulasim.app.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
