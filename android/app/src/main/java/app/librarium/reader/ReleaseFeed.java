package app.librarium.reader;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 后台不经过下载镜像，不接受重定向或远程提供的任意安装地址。 */
final class ReleaseFeed {
    private static final String API = "https://api.github.com/repos/shihshdh/ebook/releases/latest";
    private static final String MANIFEST = "https://raw.githubusercontent.com/shihshdh/ebook/main/latest.json";
    private static final String DOWNLOAD = "https://github.com/shihshdh/ebook/releases/download/";
    private static final String VERSION = "(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){2}";

    interface Connection { HttpsURLConnection open(URL url) throws IOException; }

    static String latest(Connection connection) {
        // 正式 Release 同步发布，不依赖手动更新仓库清单。
        String release = fromRelease(fetch(connection, API));
        if (release != null || Thread.currentThread().isInterrupted()) return release;
        return fromManifest(fetch(connection, MANIFEST));
    }

    static boolean newer(String version, String current) {
        if (version == null || !version.matches(VERSION) || current == null || !current.matches(VERSION)) return false;
        String[] a = version.split("\\."), b = current.split("\\.");
        for (int i = 0; i < 3; i++) {
            int diff = Integer.parseInt(a[i]) - Integer.parseInt(b[i]);
            if (diff != 0) return diff > 0;
        }
        return false;
    }

    private static String fromRelease(JSONObject info) {
        if (info == null || info.optBoolean("draft", true) || info.optBoolean("prerelease", true)) return null;
        String tag = info.optString("tag_name");
        if (!tag.startsWith("v") || !tag.substring(1).matches(VERSION)) return null;
        String version = tag.substring(1), name = "EBOOK_" + version + ".apk";
        JSONArray assets = info.optJSONArray("assets");
        if (assets == null) return null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset != null && name.equals(asset.optString("name"))
                    && "uploaded".equals(asset.optString("state")) && asset.optLong("size", 0) > 0
                    && (DOWNLOAD + tag + "/" + name).equals(asset.optString("browser_download_url"))
                    && asset.optString("digest").matches("sha256:[0-9a-fA-F]{64}")) return version;
        }
        return null;
    }

    private static String fromManifest(JSONObject info) {
        if (info == null || info.optBoolean("draft") || info.optBoolean("prerelease")) return null;
        String version = info.optString("version");
        JSONObject asset = info.optJSONObject("android");
        if (!version.matches(VERSION) || asset == null || asset.optBoolean("unsigned")
                || !("EBOOK_" + version + ".apk").equals(asset.optString("file"))
                || !asset.optString("sha256").matches("[0-9a-fA-F]{64}")) return null;
        return version;
    }

    private static JSONObject fetch(Connection connection, String url) {
        HttpsURLConnection http = null;
        try {
            http = connection.open(new URL(url));
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setConnectTimeout(8000);
            http.setReadTimeout(8000);
            http.setRequestProperty("User-Agent", "EBOOK-Android");
            http.setRequestProperty("Accept", "application/json");
            if (http.getResponseCode() != 200) return null;
            try (InputStream stream = http.getInputStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = stream.read(buf)) != -1) {
                    if (Thread.currentThread().isInterrupted() || bytes.size() + n > 256 * 1024) return null;
                    bytes.write(buf, 0, n);
                }
                return new JSONObject(bytes.toString("UTF-8"));
            }
        } catch (IOException | JSONException ignored) {
            return null; // 离线或发布中，等下一次系统调度。
        } finally {
            if (http != null) http.disconnect();
        }
    }
}
