package io.github.nx2upload;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowInsetsController;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** The window: the app's own page, and what the page asks Android for. */
public final class MainActivity extends Activity {
    private static final int PICK = 1, ACCESS = 2, INSTALLS = 4;
    static MainActivity open; // the one on the screen
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private String origin = "", pickId, pickKind, installId, installFile;

    @Override protected void onCreate(Bundle kept) {
        super.onCreate(kept);
        open = this;
        Core.start(this);
        web = new WebView(this);
        web.setBackgroundColor(night() ? 0xff17191c : 0xfff4f5f6);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(origin + "/"); } // the page never leaves
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.i(Core.TAG, "page: " + m.message() + " (" + m.lineNumber() + ")"); return true; }
        });
        web.addJavascriptInterface(new FromPage(), "NX2Android");
        setContentView(web);
        int dark = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS; // dark signs on a light page
        getWindow().getInsetsController().setSystemBarsAppearance(night() ? 0 : dark, dark);
        load();
    }
    private boolean night() { return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES; }
    private void load() {
        if (isDestroyed()) return;
        if (Core.failed != null) { new AlertDialog.Builder(this).setTitle("nx2upload could not start").setMessage(Core.failed).setPositiveButton("Close", (d, w) -> finish()).setCancelable(false).show(); return; }
        if (Core.port == 0) { main.postDelayed(this::load, 50); return; }
        origin = "http://127.0.0.1:" + Core.port;
        CookieManager.getInstance().setCookie(origin, "nx2key=" + Core.key + "; Path=/; HttpOnly; SameSite=Strict", ok -> web.loadUrl(origin + "/"));
    }
    @Override protected void onDestroy() { if (open == this) open = null; web.destroy(); super.onDestroy(); }
    @Override public void onBackPressed() { web.evaluateJavascript("window.nx2back?.() ?? false", r -> { if (!"true".equals(r)) moveTaskToBack(true); }); }

    private void tell(String id, Object v) {
        if (id == null || id.isEmpty() || isDestroyed()) return;
        web.evaluateJavascript("nx2told(" + JSONObject.quote(id) + "," + (v instanceof String ? JSONObject.quote((String) v) : String.valueOf(v)) + ")", null);
    }
    private final class FromPage {
        @JavascriptInterface public void ask(String id, String op, String arg) { main.post(() -> answer(id, op, arg)); }
    }
    private void answer(String id, String op, String arg) {
        if (isDestroyed()) return;
        switch (op) {
            case "link":
                if (arg.startsWith("https://")) try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(arg)).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { Log.w(Core.TAG, "no browser"); }
                tell(id, true);
                break;
            case "working": working(arg.equals("true")); break;
            case "quit": finishAndRemoveTask(); break;
            case "pick":
                tell(pickId, new JSONArray()); // an older question that was never answered
                pickId = id;
                pickKind = arg;
                if (Environment.isExternalStorageManager()) pick(); else access();
                break;
            case "install":
                installId = id;
                installFile = arg;
                if (getPackageManager().canRequestPackageInstalls()) install(); else allowInstalls();
                break;
            default: tell(id, null);
        }
    }
    private void working(boolean on) {
        Intent i = new Intent(this, Working.class);
        if (!on) { stopService(i); return; }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 3);
        try { startForegroundService(i); } catch (RuntimeException e) { Log.w(Core.TAG, "Android does not let it run in the background", e); }
    }

    // ---- updates ----
    private void allowInstalls() {
        new AlertDialog.Builder(this).setTitle("Allow updates").setMessage("Android asks once whether nx2upload may install its own updates. The setting comes next.")
            .setPositiveButton("Continue", (d, w) -> startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())), INSTALLS))
            .setNegativeButton("Cancel", (d, w) -> installed(false)).setOnCancelListener(d -> installed(false)).show();
    }
    void installed(Object v) { String id = installId; installId = null; tell(id, v); }
    private void install() {
        File f = new File(installFile);
        new Thread(() -> {
            try {
                if (!f.getCanonicalPath().startsWith(getFilesDir().getCanonicalPath() + "/")) throw new SecurityException("not an update");
                PackageInstaller p = getPackageManager().getPackageInstaller();
                for (PackageInstaller.SessionInfo old : p.getMySessions()) try { p.abandonSession(old.getSessionId()); } catch (RuntimeException e) { /* it has ended */ }
                PackageInstaller.SessionParams s = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                s.setAppPackageName(getPackageName()); // nothing but this app
                s.setSize(f.length());
                try (PackageInstaller.Session x = p.openSession(p.createSession(s))) {
                    try (OutputStream o = x.openWrite("app", 0, f.length())) { Files.copy(f.toPath(), o); x.fsync(o); }
                    PendingIntent back = PendingIntent.getBroadcast(this, 0, new Intent(this, Installed.class), PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)); // Android adds its answer
                    x.commit(back.getIntentSender());
                }
            } catch (Exception e) {
                Log.w(Core.TAG, "the update was not handed over", e);
                main.post(() -> installed(String.valueOf(e.getMessage())));
            }
        }, "install").start();
    }

    // ---- files of the phone ----
    private void access() {
        new AlertDialog.Builder(this).setTitle("Access to your files")
            .setMessage("Games can be many gigabytes. To send them without a copy, nx2upload needs access to the files on this phone. Android shows the setting next.")
            .setPositiveButton("Continue", (d, w) -> {
                try { startActivityForResult(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName())), ACCESS); }
                catch (ActivityNotFoundException e) { startActivityForResult(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION), ACCESS); }
            })
            .setNegativeButton("Cancel", (d, w) -> picked(new JSONArray())).setOnCancelListener(d -> picked(new JSONArray())).show();
    }
    private void pick() {
        Intent i = pickKind.equals("folder") ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            : new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picked("This phone has no file picker."); }
    }
    private void picked(Object v) { String id = pickId; pickId = null; tell(id, v); }
    @Override protected void onActivityResult(int what, int result, Intent d) {
        if (what == ACCESS) { if (Environment.isExternalStorageManager()) pick(); else picked(new JSONArray()); return; }
        if (what == INSTALLS) { if (getPackageManager().canRequestPackageInstalls()) install(); else installed(false); return; }
        if (what != PICK) return;
        List<Uri> l = new ArrayList<>();
        if (result == RESULT_OK && d != null) {
            ClipData c = d.getClipData();
            if (c != null) for (int i = 0; i < c.getItemCount(); i++) l.add(c.getItemAt(i).getUri()); else if (d.getData() != null) l.add(d.getData());
        }
        JSONArray paths = new JSONArray();
        for (Uri u : l) {
            String p = null;
            try { p = path(u); } catch (RuntimeException e) { Log.w(Core.TAG, "no path", e); }
            if (p == null) { picked("This place cannot be read directly. Choose files from the phone's own storage or an SD card."); return; }
            paths.put(p);
        }
        picked(paths);
    }
    /** Where a picked file is. Null for files that are not on this phone, such as those of a cloud. */
    private String path(Uri u) {
        boolean tree = pickKind.equals("folder");
        String id = tree ? DocumentsContract.getTreeDocumentId(u) : DocumentsContract.getDocumentId(u), at = String.valueOf(u.getAuthority()), p = null;
        if (at.equals("com.android.externalstorage.documents")) {
            String[] x = id.split(":", 2);
            p = (x[0].equals("primary") ? Environment.getExternalStorageDirectory().getPath() : x[0].equals("home") ? Environment.getExternalStorageDirectory() + "/Documents" : "/storage/" + x[0]) + "/" + (x.length > 1 ? x[1] : "");
        } else if (id.startsWith("raw:")) p = id.substring(4);
        else if (tree && id.equals("downloads")) p = Environment.getExternalStorageDirectory() + "/Download";
        else try (Cursor c = getContentResolver().query(tree ? DocumentsContract.buildDocumentUriUsingTree(u, id) : u, new String[] { "_data" }, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getColumnCount() > 0) p = c.getString(0);
        }
        if (p == null && at.equals("com.android.providers.media.documents") || p == null && id.startsWith("msf:")) p = fromMedia(id.substring(id.indexOf(':') + 1));
        if (p == null) return null;
        File f = new File(p);
        return f.canRead() ? f.getPath() : null;
    }
    private String fromMedia(String id) {
        try (Cursor c = getContentResolver().query(android.provider.MediaStore.Files.getContentUri("external"), new String[] { "_data" }, "_id=?", new String[] { id }, null)) {
            return c != null && c.moveToFirst() ? c.getString(0) : null;
        }
    }
}
