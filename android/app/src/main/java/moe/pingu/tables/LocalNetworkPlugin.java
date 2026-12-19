package moe.pingu.tables;

import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Local network access (Android 17, API 37): apps targeting API 37 need the
 * ACCESS_LOCAL_NETWORK runtime permission to reach addresses on the local network, which
 * includes a Nextcloud server at home. Older Android versions do not gate it ("unsupported").
 * Used by src/lib/local-network.ts; states: granted, prompt, denied, unsupported.
 */
@CapacitorPlugin(
    name = "LocalNetwork",
    permissions = { @Permission(alias = LocalNetworkPlugin.ALIAS, strings = { "android.permission.ACCESS_LOCAL_NETWORK" }) }
)
public class LocalNetworkPlugin extends Plugin {

    static final String ALIAS = "localNetwork";
    private static final int ANDROID_17 = 37;

    @PluginMethod
    public void check(PluginCall call) {
        resolveState(call);
    }

    @PluginMethod
    public void request(PluginCall call) {
        if (Build.VERSION.SDK_INT < ANDROID_17 || getPermissionState(ALIAS) == PermissionState.GRANTED) {
            resolveState(call);
            return;
        }
        requestPermissionForAlias(ALIAS, call, "afterRequest");
    }

    @PermissionCallback
    private void afterRequest(PluginCall call) {
        resolveState(call);
    }

    private void resolveState(PluginCall call) {
        String state;
        if (Build.VERSION.SDK_INT < ANDROID_17) {
            state = "unsupported";
        } else {
            PermissionState s = getPermissionState(ALIAS);
            state = s == PermissionState.GRANTED ? "granted" : s == PermissionState.DENIED ? "denied" : "prompt";
        }
        JSObject result = new JSObject();
        result.put("state", state);
        call.resolve(result);
    }
}
