package io.github.nx2upload;

import android.content.Context;
import android.os.Build;
import android.os.Environment;
import android.system.Os;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/** Node with the app's core. It starts once, and ends with the process. */
final class Core {
    static final String TAG = "nx2upload";
    private static boolean started;
    static volatile int port; // 0: not ready yet
    static volatile String failed;
    static String key;

    private Core() {}
    private static native int run(String[] args);

    static synchronized void start(Context any) {
        if (started) return;
        started = true;
        Context c = any.getApplicationContext();
        byte[] b = new byte[32];
        new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        key = s.toString();
        File portFile = new File(c.getCacheDir(), "port");
        portFile.delete();
        Thread node = new Thread(null, () -> {
            try {
                File app = unpack(c);
                Os.setenv("TMPDIR", c.getCacheDir().getPath(), true);
                Os.setenv("HOME", c.getFilesDir().getPath(), true);
                JSONObject o = new JSONObject();
                o.put("app", app.getPath());
                o.put("data", c.getFilesDir().getPath() + "/data");
                o.put("storage", Environment.getExternalStorageDirectory().getPath());
                o.put("key", key);
                o.put("port", portFile.getPath());
                o.put("system", "Android " + Build.VERSION.RELEASE + ", " + Build.MANUFACTURER + " " + Build.MODEL);
                System.loadLibrary("node");
                System.loadLibrary("nx2upload");
                int end = run(new String[] { "node", new File(app, "main.mjs").getPath(), o.toString() });
                failed = "The core ended (" + end + ").";
            } catch (Throwable e) {
                Log.e(TAG, "the core did not start", e);
                failed = String.valueOf(e.getMessage());
            }
        }, "node", 8L << 20);
        node.start();
        new Thread(() -> {
            while (port == 0 && failed == null) {
                try {
                    Thread.sleep(50);
                    if (portFile.exists()) port = Integer.parseInt(new String(Files.readAllBytes(portFile.toPath())).trim());
                } catch (Exception e) { failed = String.valueOf(e.getMessage()); }
            }
            if (failed == null) new Usb(c, new File(c.getFilesDir(), "data/usb.sock")).start();
            Log.i(TAG, failed == null ? "the core is ready" : "failed: " + failed);
        }, "port").start();
    }

    /** Node reads files, so what is inside the APK is unpacked once for each version. */
    private static File unpack(Context c) throws Exception {
        long when = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).lastUpdateTime;
        File root = new File(c.getNoBackupFilesDir(), "app"), to = new File(root, String.valueOf(when)), part = new File(root, "part");
        if (to.isDirectory()) return to;
        remove(root);
        String base = part.getCanonicalPath() + "/";
        byte[] b = new byte[1 << 16];
        try (InputStream raw = c.getAssets().open("app.zip"); ZipInputStream z = new ZipInputStream(raw)) {
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
                File f = new File(part, e.getName());
                if (!f.getCanonicalPath().startsWith(base)) throw new Exception("bad name in app.zip");
                if (e.isDirectory()) continue;
                f.getParentFile().mkdirs();
                try (OutputStream o = new FileOutputStream(f)) { for (int n; (n = z.read(b)) > 0; ) o.write(b, 0, n); }
            }
        }
        if (!part.renameTo(to)) throw new Exception("There is not enough free space.");
        return to;
    }
    private static void remove(File f) {
        File[] l = f.listFiles();
        if (l != null) for (File x : l) remove(x);
        f.delete();
    }
}
