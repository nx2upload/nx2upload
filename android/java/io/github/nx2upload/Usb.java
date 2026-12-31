package io.github.nx2upload;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.hardware.usb.UsbRequest;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.util.Log;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeoutException;

/** Moves whole frames between the console at the USB cable and the core. The other side is src/android/cable.ts. */
final class Usb {
    private static final int VENDOR = 0x057e, PRODUCT = 0x3000, FRAME = 256 * 1024, AHEAD = 3, PIECE = 16 * 1024;
    private final Context c;
    private final UsbManager usb;
    private final File path;
    private DataOutputStream out;
    private volatile UsbDeviceConnection link;
    private volatile UsbEndpoint to;
    private volatile String left = "", asked = ""; // devices that were given back, or that the user was asked about
    private volatile boolean stop;
    private int turned; // seconds that the phone has been the device at the cable

    Usb(Context any, File socket) { c = any; usb = c.getSystemService(UsbManager.class); path = socket; }

    void start() { new Thread(this::run, "usb").start(); }

    private synchronized void tell(char kind, byte[] b, int n) throws IOException {
        out.writeByte(kind);
        out.writeInt(n);
        out.write(b, 0, n);
        out.flush();
    }
    private void run() {
        if (usb == null) return;
        try {
            LocalSocket s = new LocalSocket();
            for (int i = 0; ; i++) {
                try { s.connect(new LocalSocketAddress(path.getPath(), LocalSocketAddress.Namespace.FILESYSTEM)); break; }
                catch (IOException e) { if (i == 100) throw e; Thread.sleep(100); s = new LocalSocket(); }
            }
            s.setSendBufferSize(512 * 1024);
            out = new DataOutputStream(new java.io.BufferedOutputStream(s.getOutputStream(), FRAME + 64));
            DataInputStream in = new DataInputStream(new java.io.BufferedInputStream(s.getInputStream(), FRAME));
            Thread w = new Thread(() -> send(in), "usb-send");
            w.start();
            while (w.isAlive()) { look(); Thread.sleep(1000); }
        } catch (IOException | InterruptedException e) { Log.w(Core.TAG, "USB ended", e); }
    }
    private void look() throws IOException {
        UsbDevice d = null;
        for (UsbDevice x : usb.getDeviceList().values()) if (x.getVendorId() == VENDOR && x.getProductId() == PRODUCT) d = x;
        if (d == null) {
            boolean was = turned >= 3;
            turned = asDevice() ? turned + 1 : 0;
            if (turned == 3) problem("turned"); // cable.ts knows this word
            else if (!asked.isEmpty() || was && turned == 0) tell('D', new byte[0], 0);
            left = asked = "";
            return;
        }
        turned = 0;
        String name = d.getDeviceName(); // another one each time that it is connected
        if (name.equals(left)) return;
        if (!usb.hasPermission(d)) {
            if (name.equals(asked)) return;
            asked = name;
            problem("Android asks whether nx2upload may use the console");
            usb.requestPermission(d, PendingIntent.getBroadcast(c, 0, new Intent("io.github.nx2upload.USB").setPackage(c.getPackageName()), PendingIntent.FLAG_IMMUTABLE));
            return;
        }
        asked = "";
        String why = use(d);
        if (why != null) { left = name; problem(why); } else tell('D', new byte[0], 0);
    }
    /** The other end is the USB host, so Android cannot see it: a console that took that part, or a computer. */
    private boolean asDevice() {
        Intent i = c.registerReceiver(null, new IntentFilter("android.hardware.usb.action.USB_STATE"));
        return i != null && i.getBooleanExtra("connected", false) && i.getBooleanExtra("configured", false) && !i.getBooleanExtra("host_connected", false);
    }
    private void problem(String t) throws IOException { byte[] b = t.getBytes(StandardCharsets.UTF_8); tell('D', b, b.length); }

    /** Until the cable is pulled out. Returns why the device could not be used at all. */
    private String use(UsbDevice d) throws IOException {
        UsbInterface face = null;
        UsbEndpoint from = null, into = null;
        for (int i = 0; i < d.getInterfaceCount() && (from == null || into == null); i++) {
            UsbInterface x = d.getInterface(i);
            if (x.getInterfaceClass() != UsbConstants.USB_CLASS_VENDOR_SPEC) continue;
            face = x;
            for (int j = 0; j < x.getEndpointCount(); j++) {
                UsbEndpoint e = x.getEndpoint(j);
                if (e.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) { if (e.getDirection() == UsbConstants.USB_DIR_IN) from = e; else into = e; }
            }
        }
        if (from == null || into == null) return "not the expected device";
        UsbDeviceConnection l = usb.openDevice(d);
        if (l == null) return "Android could not open the device";
        UsbRequest[] all = new UsbRequest[AHEAD];
        try {
            if (!l.claimInterface(face, true)) return "another app uses the device";
            for (int i = 0; i < AHEAD; i++) {
                ByteBuffer b = ByteBuffer.allocateDirect(FRAME);
                all[i] = new UsbRequest();
                if (!all[i].initialize(l, from)) return "Android could not use the device";
                all[i].setClientData(b);
                if (!all[i].queue(b)) return "Android could not read from the device";
            }
            stop = false;
            to = into;
            link = l;
            tell('U', new byte[0], 0);
            byte[] copy = new byte[FRAME];
            while (!stop) {
                UsbRequest r;
                try { r = l.requestWait(1000); } catch (TimeoutException e) { if (!usb.getDeviceList().containsKey(d.getDeviceName())) break; continue; }
                if (r == null) break;
                ByteBuffer b = (ByteBuffer) r.getClientData();
                int n = b.position();
                b.flip();
                b.get(copy, 0, n);
                b.clear();
                if (!r.queue(b)) break; // the cable is out
                if (n > 0) tell('F', copy, n);
            }
            return null;
        } catch (RuntimeException e) {
            Log.w(Core.TAG, "USB", e);
            return link == null ? String.valueOf(e.getMessage()) : null;
        } finally {
            synchronized (l) { link = null; }
            for (UsbRequest r : all) if (r != null) { r.cancel(); r.close(); }
            l.releaseInterface(face);
            l.close();
        }
    }
    /** What the core sends. Pieces are whole USB packets, so the console sees one frame. */
    private void send(DataInputStream in) {
        byte[] b = new byte[FRAME * 2];
        try {
            while (true) {
                int kind = in.readUnsignedByte(), n = in.readInt();
                if (n < 0 || n > b.length) throw new IOException("a message is too long");
                in.readFully(b, 0, n);
                if (kind == 'R') { for (UsbDevice x : usb.getDeviceList().values()) if (x.getVendorId() == VENDOR && x.getProductId() == PRODUCT) left = x.getDeviceName(); stop = true; continue; }
                UsbDeviceConnection l = link;
                boolean ok = l != null;
                for (int at = 0; ok && at < n; ) {
                    int size = Math.min(PIECE, n - at), did;
                    synchronized (l) { did = link == l ? l.bulkTransfer(to, b, at, size, 5000) : -1; }
                    ok = did == size;
                    at += size;
                }
                tell('S', new byte[] { (byte) (ok ? 1 : 0) }, 1);
            }
        } catch (IOException e) { Log.w(Core.TAG, "USB: the core closed the connection", e); stop = true; }
    }
}
