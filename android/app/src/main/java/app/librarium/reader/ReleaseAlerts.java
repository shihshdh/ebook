package app.librarium.reader;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "ReleaseAlerts", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class ReleaseAlerts extends Plugin {
    private PluginCall pending;

    @Override
    public void load() {
        // 强行停止会清除任务。下次打开时只恢复此前明确开启的提醒。
        execute(() -> ReleaseAlertJob.restore(getContext()));
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        resolve(call, ReleaseAlertJob.enabled(getContext()));
    }

    @PluginMethod
    public void enable(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            if (pending != null) {
                resolve(call, false);
                return;
            }
            pending = call;
            requestPermissionForAlias("notifications", call, "afterPermission");
        } else {
            resolve(call, ReleaseAlertJob.enable(getContext()));
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        execute(() -> {
            if (call == null || call != pending) return;
            pending = null;
            resolve(call, ReleaseAlertJob.enable(getContext()));
        });
    }

    @PluginMethod
    public void disable(PluginCall call) {
        if (pending != null) {
            resolve(pending, false);
            pending = null;
        }
        ReleaseAlertJob.disable(getContext());
        resolve(call, false);
    }

    private static void resolve(PluginCall call, boolean enabled) {
        JSObject result = new JSObject();
        result.put("enabled", enabled);
        call.resolve(result);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        // BridgeActivity 在冷、热启动时都会分派，打开后仍由前端重新查最新版本。
        if (!ReleaseAlertJob.OPEN.equals(intent.getAction())
                || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        intent.setAction(Intent.ACTION_MAIN);
        execute(() -> {
            if (ReleaseAlertJob.consume(getContext(), intent.getStringExtra("token")))
                notifyListeners("openUpdate", new JSObject(), true);
        });
    }
}
