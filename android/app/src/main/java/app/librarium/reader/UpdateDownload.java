package app.librarium.reader;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;

/** 一次安卓更新。数据从 HTTPS 直接流入私有缓存，只有校验通过的 APK 才能交给系统。 */
final class UpdateDownload {
    static final long MAX_BYTES = 160L * 1024 * 1024;
    private static final String[] PREFIXES = {
        "", "https://gh-proxy.org/", "https://edgeone.gh-proxy.org/", "https://ghfast.top/", "https://gh.llkk.cc/"
    };
    interface Progress { void send(String phase, long loaded, long total); }
    interface Verifier { void check(File apk) throws Invalid; }
    interface Connection { HttpsURLConnection open(URL url) throws IOException; }
    static final class Invalid extends IOException {
        Invalid(String reason) { super(reason); }
    }

    final String id, version;
    private final String hash;
    private final List<String> sources = new ArrayList<>();
    private volatile boolean cancelled;
    private volatile HttpsURLConnection current;

    UpdateDownload(String id, String version, String hash, List<String> urls) throws Invalid {
        if (id == null || !id.matches("[\\x21-\\x7E]{1,128}")
                || version == null || !version.matches("[0-9]{1,9}(\\.[0-9]{1,9}){2}")
                || hash == null || !hash.matches("[a-fA-F0-9]{64}")
                || urls == null || urls.isEmpty() || urls.size() > PREFIXES.length) {
            throw new Invalid("更新信息不完整，请重新检查更新");
        }
        this.id = id;
        this.version = version;
        this.hash = hash.toLowerCase(Locale.ROOT);
        for (String url : urls) {
            if (!allowed(url)) throw new Invalid("安装包地址不符合发布规则");
            if (!sources.contains(url)) sources.add(url);
        }
    }

    private boolean allowed(String url) {
        String direct = "https://github.com/shihshdh/ebook/releases/download/v" + version + "/EBOOK_" + version + ".apk";
        for (String prefix : PREFIXES) if ((prefix + direct).equals(url)) return true;
        return false;
    }

    private boolean redirect(URI uri) {
        // GitHub 的签名链接按仓库数字 ID 分发，查询参数仅传给官方资源域。
        return allowed(uri.toString()) || ("https".equals(uri.getScheme()) && uri.getFragment() == null
                && "release-assets.githubusercontent.com".equals(uri.getRawAuthority())
                && uri.getRawPath().matches("/github-production-release-asset/1407631530/[a-zA-Z0-9-]+"));
    }

    void cancel() {
        cancelled = true;
        HttpsURLConnection connection = current;
        // 某些 WebView 的底层实现会等 read() 返回，不能卡住 Capacitor 的消息线程。
        if (connection != null) new Thread(connection::disconnect, "ebook-cancel").start();
    }

    private void checkCancelled() throws Invalid {
        if (cancelled || Thread.currentThread().isInterrupted()) throw new Invalid("更新已取消");
    }

    File prepare(File dir, Progress progress, Verifier verifier, Connection connection) throws IOException {
        checkCancelled();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new Invalid("无法创建更新缓存");
        File cached = new File(dir, hash + ".apk");
        // 从系统设置返回后仍重新核验文件，不能只信缓存名。
        if (cached.isFile()) {
            try {
                verify(cached, progress);
            } catch (IOException badCache) {
                checkCancelled();
                if (!cached.delete()) throw new Invalid("无法清理损坏的安装包");
            }
            if (cached.isFile()) {
                checkPackage(cached, verifier);
                return cached;
            }
        }
        File[] stale = dir.listFiles();
        if (stale != null) for (File file : stale) {
            if (file.getName().endsWith(".apk") && file.isFile()) file.delete();
        }
        Invalid failure = null;
        for (String source : sources) {
            checkCancelled();
            File temp = File.createTempFile("partial-", ".apk", dir);
            try {
                try {
                    download(source, temp, progress, connection);
                    verify(temp, progress);
                } catch (Invalid e) {
                    failure = e;
                    continue;
                } catch (IOException e) {
                    // 不把带临时签名参数的重定向地址暴露给 WebView。
                    continue;
                }
                // 摘要已经匹配，换线路也不应得到不同的包。签名或版本错误时直接终止。
                checkPackage(temp, verifier);
                checkCancelled();
                if (!temp.renameTo(cached)) throw new Invalid("无法保存安装包，请检查剩余空间");
                return cached;
            } finally {
                temp.delete();
            }
        }
        checkCancelled();
        throw failure != null ? failure : new Invalid("安装包下载失败，请检查网络后重试");
    }

    private void download(String source, File file, Progress progress, Connection connection) throws IOException {
        URI url = URI.create(source);
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(5);
        for (int hop = 0; hop <= 4; hop++) {
            checkCancelled();
            HttpsURLConnection c = connection.open(url.toURL());
            current = c;
            try {
                checkCancelled();
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setConnectTimeout(9000);
                c.setReadTimeout(15000);
                c.setRequestProperty("Accept-Encoding", "identity");
                int code = c.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = c.getHeaderField("Location");
                    if (location == null) throw new Invalid("缺少安装包跳转地址");
                    try { url = url.resolve(location); }
                    catch (IllegalArgumentException e) { throw new Invalid("安装包跳转地址无效"); }
                    if (!redirect(url)) throw new Invalid("安装包跳转地址不受信任");
                    continue;
                }
                if (code != 200) throw new IOException();
                String length = c.getHeaderField("Content-Length");
                long total = 0;
                if (length != null) {
                    try { total = Long.parseLong(length); }
                    catch (NumberFormatException e) { throw new Invalid("安装包长度异常"); }
                    if (total < 1 || total > MAX_BYTES) throw new Invalid("安装包大小超出范围");
                }
                progress.send("download", 0, total);
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                    byte[] buf = new byte[65536];
                    long loaded = 0, last = System.nanoTime();
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        checkCancelled();
                        long now = System.nanoTime();
                        if (now - deadline > 0) throw new IOException();
                        loaded += n;
                        if (loaded > MAX_BYTES || (total > 0 && loaded > total)) throw new Invalid("安装包大小超出范围");
                        out.write(buf, 0, n);
                        if (now - last >= 100_000_000L) {
                            progress.send("download", loaded, total);
                            last = now;
                        }
                    }
                    if (loaded == 0 || (total > 0 && loaded != total)) throw new Invalid("安装包下载不完整");
                    progress.send("download", loaded, loaded);
                }
                return;
            } finally {
                current = null;
                c.disconnect();
            }
        }
        throw new Invalid("安装包重定向次数过多");
    }

    private void verify(File apk, Progress progress) throws IOException {
        checkCancelled();
        long size = apk.length();
        if (size == 0 || size > MAX_BYTES) throw new Invalid("安装包大小超出范围");
        progress.send("verify", size, size);
        MessageDigest digest;
        try { digest = MessageDigest.getInstance("SHA-256"); }
        catch (java.security.NoSuchAlgorithmException e) { throw new Invalid("系统不支持 SHA-256 校验"); }
        try (InputStream in = new FileInputStream(apk)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) {
                checkCancelled();
                digest.update(buf, 0, n);
            }
        }
        byte[] actual = digest.digest();
        byte[] expected = new byte[32];
        for (int i = 0; i < expected.length; i++) expected[i] = (byte) Integer.parseInt(hash.substring(i * 2, i * 2 + 2), 16);
        if (!MessageDigest.isEqual(expected, actual)) throw new Invalid("安装包 SHA-256 校验失败");
    }

    private void checkPackage(File apk, Verifier verifier) throws Invalid {
        checkCancelled();
        try { verifier.check(apk); }
        catch (Invalid e) { apk.delete(); throw e; }
        checkCancelled();
    }
}
