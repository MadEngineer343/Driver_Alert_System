package app.drowsy.driver;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Shows the drowsiness page from inside the app and lends it the camera, siren and voice. */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net"; // reserved by Google for pages inside an app; never on the internet
    private WebView web;
    private Eye eye;
    private Siren siren;
    private TextToSpeech voice;
    private volatile boolean voiceReady;
    private volatile int screenTurn;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        final SharedPreferences prefs = getSharedPreferences("app", MODE_PRIVATE);
        final Thread.UncaughtExceptionHandler usual = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override public void uncaughtException(Thread t, Throwable e) {
                StackTraceElement[] at = e.getStackTrace();
                prefs.edit().putString("crash", e + (at.length > 0 ? " at " + at[0] : "")).commit();
                if (usual != null) usual.uncaughtException(t, e);
            }
        });
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        eye = new Eye(this);
        siren = new Siren(this);
        voice = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override public void onInit(int status) {
                if (status != TextToSpeech.SUCCESS || voice == null) return;
                try {
                    if (voice.setLanguage(new Locale("en", "IN")) < 0) voice.setLanguage(Locale.ENGLISH);
                    voice.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                    voiceReady = true;
                } catch (Exception ignored) { }
            }
        });
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        web.setBackgroundColor(0xff0c4f52);
        web.setWebViewClient(new Inside());
        web.addJavascriptInterface(new Phone(), "Phone");
        setContentView(web);
        turn();
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @SuppressWarnings("deprecation")
    private void turn() { screenTurn = getWindowManager().getDefaultDisplay().getRotation() * 90; }

    /** Answers every request of the page from the app's own files. Anything else is refused, so nothing leaves the phone. */
    private final class Inside extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost())) return reply(403, "Refused", "text/plain", new byte[0], null);
            String path = u.getPath() == null ? "/" : u.getPath();
            if (path.equals("/frame")) {
                byte[] f = eye.next(); Lens l = eye.lens;
                if (f == null || l == null) return reply(404, "Nothing new", "text/plain", new byte[0], null);
                Map<String, String> h = new HashMap<>();
                h.put("X-Turn", String.valueOf(Lens.upright(l.sensorTurn, screenTurn, l.front)));
                return reply(200, "OK", "image/jpeg", f, h);
            }
            try {
                InputStream in = getAssets().open("web" + path);
                WebResourceResponse out = new WebResourceResponse(type(path), path.endsWith(".wasm") ? null : "utf-8", in);
                return out;
            } catch (Exception e) { return reply(404, "Not found", "text/plain", new byte[0], null); }
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return !HOST.equals(r.getUrl().getHost()); // the page never leaves the app
        }
    }

    static String type(String p) {
        return p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".wasm") ? "application/wasm" : p.endsWith(".css") ? "text/css" : "text/plain";
    }

    private static WebResourceResponse reply(int code, String why, String type, byte[] body, Map<String, String> headers) {
        Map<String, String> h = headers == null ? new HashMap<String, String>() : headers;
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse(type, null, code, why, h, new ByteArrayInputStream(body));
    }

    /** What the page may ask of the phone. These calls arrive on a background thread. */
    private final class Phone {
        @JavascriptInterface public String cameras() {
            JSONArray a = new JSONArray();
            try {
                for (Lens l : eye.lenses()) a.put(new JSONObject().put("key", l.key()).put("label", l.label()).put("front", l.front).put("degrees", Math.round(l.diagonal)));
            } catch (Exception ignored) { }
            return a.toString();
        }
        @JavascriptInterface public void ask() {
            runOnUiThread(new Runnable() { @Override public void run() {
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) answer(true);
                else requestPermissions(new String[] {Manifest.permission.CAMERA}, 1);
            } });
        }
        @JavascriptInterface public void open(String key) {
            List<Lens> all = eye.lenses();
            for (Lens l : all) if (l.key().equals(key)) { eye.open(l); return; }
            if (!all.isEmpty()) eye.open(all.get(0)); else eye.error = "no camera found";
        }
        @JavascriptInterface public String error() { return eye.error; }
        @JavascriptInterface public void close() { eye.close(); siren.set(0); }
        @JavascriptInterface public void alarm(int kind) { siren.set(kind); }
        @JavascriptInterface public void speak(String text) {
            if (voiceReady && voice != null) voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, "v");
        }
        @JavascriptInterface public void save(final String name, final String text) {
            runOnUiThread(new Runnable() { @Override public void run() {
                try {
                    startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, name).putExtra(Intent.EXTRA_TEXT, text), name));
                } catch (Exception ignored) { }
            } });
        }
        @JavascriptInterface public String lastCrash() {
            SharedPreferences p = getSharedPreferences("app", MODE_PRIVATE);
            String c = p.getString("crash", ""); if (!c.isEmpty()) p.edit().remove("crash").apply(); return c;
        }
    }

    private void answer(boolean yes) { web.evaluateJavascript("window.onPhonePermission&&onPhonePermission(" + yes + ")", null); }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        answer(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration c) { super.onConfigurationChanged(c); turn(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); turn(); }
    @Override protected void onStop() {
        super.onStop();
        web.evaluateJavascript("window.onPhonePause&&onPhonePause()", null);
        eye.close(); siren.set(0);
    }
    @Override protected void onDestroy() {
        eye.close(); siren.set(0);
        if (voice != null) { voice.shutdown(); voice = null; }
        web.destroy();
        super.onDestroy();
    }
}
