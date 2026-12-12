package app.librarium.reader;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Network;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;

/** 仅在用户订阅后交给系统周期检查。省电模式、离线和系统强行停止均可能推迟检查。 */
public final class ReleaseAlertJob extends JobService {
    static final String OPEN = "app.librarium.reader.OPEN_UPDATE";
    private static final String CHANNEL = "ebook_releases";
    private static final int ID = 0x45424b;
    private volatile Thread worker;

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(CHANNEL, MODE_PRIVATE);
    }

    private static JobScheduler scheduler(Context context) {
        return (JobScheduler) context.getSystemService(JOB_SCHEDULER_SERVICE);
    }

    private static NotificationManager notifications(Context context) {
        return (NotificationManager) context.getSystemService(NOTIFICATION_SERVICE);
    }

    private static boolean allowed(Context context) {
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = notifications(context).getNotificationChannel(CHANNEL);
            if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        }
        return true;
    }

    static boolean enabled(Context context) {
        return prefs(context).getBoolean("enabled", false) && allowed(context);
    }

    static synchronized void restore(Context context) {
        if (!enabled(context)) return;
        for (JobInfo job : scheduler(context).getAllPendingJobs()) {
            if (job.getId() == ID) return;
        }
        enable(context);
    }

    static synchronized boolean enable(Context context) {
        if (Build.VERSION.SDK_INT >= 26) {
            notifications(context).createNotificationChannel(
                    new NotificationChannel(CHANNEL, "新版提醒", NotificationManager.IMPORTANCE_DEFAULT));
        }
        if (!allowed(context)) return false;
        JobInfo job = new JobInfo.Builder(ID, new ComponentName(context, ReleaseAlertJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(TimeUnit.HOURS.toMillis(1))
                .setPersisted(true)
                .build();
        try {
            if (scheduler(context).schedule(job) != JobScheduler.RESULT_SUCCESS) return false;
        } catch (IllegalStateException | SecurityException unavailable) {
            return false;
        }
        prefs(context).edit().putBoolean("enabled", true).apply();
        return true;
    }

    static synchronized void disable(Context context) {
        prefs(context).edit().putBoolean("enabled", false).remove("token").apply();
        scheduler(context).cancel(ID);
        notifications(context).cancel(ID);
    }

    static synchronized boolean consume(Context context, String token) {
        if (token == null || !token.equals(prefs(context).getString("token", null))) return false;
        prefs(context).edit().remove("token").apply();
        return true;
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        worker = new Thread(() -> {
            try {
                if (!enabled(this)) return;
                Network network = Build.VERSION.SDK_INT >= 28 ? params.getNetwork() : null;
                String version = ReleaseFeed.latest(url -> (HttpsURLConnection)
                        (network == null ? url.openConnection() : network.openConnection(url)));
                String current = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                if (ReleaseFeed.newer(version, current)) publish(version);
            } catch (PackageManager.NameNotFoundException | SecurityException ignored) {
                // 检查途中系统权限可能已变更。
            } finally {
                if (worker == Thread.currentThread()) jobFinished(params, false);
            }
        }, "ebook-release-check");
        worker.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        Thread running = worker;
        worker = null;
        if (running != null) running.interrupt();
        return false;
    }

    private void publish(String version) {
        // 关闭和发布互斥，避免检查中途关闭提醒后又发出一条。
        synchronized (ReleaseAlertJob.class) {
            if (worker != Thread.currentThread() || !enabled(this)
                    || !ReleaseFeed.newer(version, prefs(this).getString("lastVersion", "0.0.0"))) return;
            String token = UUID.randomUUID().toString();
            Intent intent = new Intent(this, MainActivity.class).setAction(OPEN).putExtra("token", token);
            PendingIntent open = PendingIntent.getActivity(this, ID, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            notifications(this).notify(ID, new NotificationCompat.Builder(this, CHANNEL)
                    .setSmallIcon(R.drawable.ic_release_alert)
                    .setContentTitle("EBOOK " + version + " 已发布")
                    .setContentText("轻点查看更新内容并在应用内安装")
                    .setContentIntent(open)
                    .setAutoCancel(true)
                    .build());
            prefs(this).edit().putString("lastVersion", version).putString("token", token).apply();
        }
    }
}
