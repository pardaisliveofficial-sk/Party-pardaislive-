package com.pardaisparty.pip;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Rational;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PardaisPip")
public class PardaisPipPlugin extends Plugin {
    private static volatile boolean pipEnabled = false;
    private static volatile PardaisPipPlugin instance;

    public PardaisPipPlugin() {
        instance = this;
    }

    public static boolean isPipEnabled() {
        return pipEnabled;
    }

    public static void notifyPipModeChanged(boolean inPip) {
        PardaisPipPlugin plugin = instance;
        if (plugin != null) {
            JSObject data = new JSObject();
            data.put("isInPictureInPictureMode", inPip);
            plugin.notifyListeners("pipModeChanged", data);
        }
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        pipEnabled = call.getBoolean("enabled", false);
        call.resolve();
    }

    @PluginMethod
    public void enter(PluginCall call) {
        Activity activity = getActivity();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("Picture-in-Picture requires Android 8.0 or newer.");
            return;
        }
        if (!activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            call.reject("Picture-in-Picture is not supported on this device.");
            return;
        }
        try {
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(9, 16))
                .build();
            boolean entered = activity.enterPictureInPictureMode(params);
            JSObject result = new JSObject();
            result.put("entered", entered);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not enter Picture-in-Picture mode.", error);
        }
    }
}
