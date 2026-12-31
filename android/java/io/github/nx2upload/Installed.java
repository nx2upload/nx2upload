package io.github.nx2upload;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** What Android's installer says about an update. Only Android can send this: the receiver is not exported. */
public final class Installed extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        MainActivity a = MainActivity.open;
        if (a == null) return;
        int s = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (s == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (ask != null) a.startActivity(ask);
        } else if (s == PackageInstaller.STATUS_FAILURE_ABORTED) a.installed(false);
        else if (s == PackageInstaller.STATUS_SUCCESS) a.installed(true);
        else a.installed("Android did not install it: " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
    }
}
