package app.librarium.reader;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile boolean ready = false;
    private String lastInsets = "";
    private boolean reading;
    private int originalCutoutMode;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 启动页留到页面画好第一帧（前端调 EbookNative.ready），中间不露出空白 WebView；2.5 秒兜底
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        splash.setKeepOnScreenCondition(() -> !ready);
        new Handler(Looper.getMainLooper()).postDelayed(this::markReady, 2500);

        registerPlugin(EbookNative.class);
        registerPlugin(ReleaseAlerts.class);
        super.onCreate(savedInstanceState);
        EbookNative.offer(getIntent());   // 冷启动就是被「用 EBOOK 打开」拉起来的

        // 铺满全屏（edge-to-edge）：系统栏透明，页面自己按安全区留白
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= 28) originalCutoutMode = getWindow().getAttributes().layoutInDisplayCutoutMode;
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (android.os.Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);

        WebView web = getBridge().getWebView();
        web.setBackgroundColor(0xFF193358);   // 与原生启动页、HTML 首帧同色，主题就绪后由 setBars 接管
        // 安卓 WebView 的 env(safe-area-inset-*) 靠不住：自己量系统栏 / 刘海 / 键盘，写成 CSS 变量
        View host = (View) web.getParent();
        ViewCompat.setOnApplyWindowInsetsListener(web, (v, insets) -> {
            // 上层布局可能已经消费了系统栏，挖孔和手势保留区从窗口根节点读取。
            WindowInsetsCompat root = ViewCompat.getRootWindowInsets(web);
            WindowInsetsCompat window = root != null ? root : insets;
            int barsMask = WindowInsetsCompat.Type.systemBars();
            Insets bars = window.getInsets(barsMask | WindowInsetsCompat.Type.displayCutout());
            Insets controls = window.getInsetsIgnoringVisibility(barsMask | WindowInsetsCompat.Type.systemGestures());
            Insets ime = window.getInsets(WindowInsetsCompat.Type.ime());
            // 键盘弹出时把 WebView 底边抬上去（edge-to-edge 下 adjustResize 不再自动生效）
            host.setPadding(0, 0, 0, Math.max(0, ime.bottom - bars.bottom));
            pushInsets(web, bars, controls);
            return WindowInsetsCompat.CONSUMED;
        });
    }

    void markReady() {
        ready = true;
        // 首次分发可能早于 WebView 的页面加载，不能让去重吞掉新页面的安全区。
        runOnUiThread(() -> {
            if (!isDestroyed() && getBridge() != null) refreshInsets();
        });
    }

    private void refreshInsets() {
        lastInsets = "";
        ViewCompat.requestApplyInsets(getBridge().getWebView());
    }

    void setReading(boolean on) {
        reading = on;
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attrs = window.getAttributes();
            int full = Build.VERSION.SDK_INT >= 30
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            int mode = on ? full : originalCutoutMode;
            if (attrs.layoutInDisplayCutoutMode != mode) {
                attrs.layoutInDisplayCutoutMode = mode;
                window.setAttributes(attrs);
            }
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (on) {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
        refreshInsets();
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        EbookNative.offer(intent);       // 应用已在运行，又有文件带进来
    }

    private void pushInsets(WebView web, Insets in, Insets controls) {
        float d = getResources().getDisplayMetrics().density;
        String js = String.format(java.util.Locale.US,
            "(function(s){s.setProperty('--native-safe-top','%.1fpx');s.setProperty('--native-safe-right','%.1fpx');" +
            "s.setProperty('--native-safe-bottom','%.1fpx');s.setProperty('--native-safe-left','%.1fpx');" +
            "s.setProperty('--native-gesture-top','%.1fpx');s.setProperty('--native-gesture-right','%.1fpx');" +
            "s.setProperty('--native-gesture-bottom','%.1fpx');s.setProperty('--native-gesture-left','%.1fpx');" +
            "})(document.documentElement.style)",
            in.top / d, in.right / d, in.bottom / d, in.left / d,
            controls.top / d, controls.right / d, controls.bottom / d, controls.left / d);
        if (js.equals(lastInsets)) return;
        lastInsets = js;
        web.post(() -> web.evaluateJavascript(js, null));
    }

    @Override
    public void onResume() {
        super.onResume();
        if (reading) setReading(true);
        else refreshInsets();
    }
}
