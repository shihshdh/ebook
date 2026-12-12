package app.librarium.reader;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.net.URL;
import java.nio.file.Files;
import java.security.cert.Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.HttpsURLConnection;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** 离线夹具。连接只在内存中响应，拦截器以外的任何真实请求都应视为测试错误。 */
public class UpdateDownloadTest {
    private static final String DIRECT = "https://github.com/shihshdh/ebook/releases/download/v1.2.3/EBOOK_1.2.3.apk";
    private static final String PROXY = "https://ghfast.top/" + DIRECT;
    private static final String CDN = "https://release-assets.githubusercontent.com/github-production-release-asset/1407631530/abc-123?sig=fixture";
    private static final String HASH = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"; // abc
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static class Reply extends HttpsURLConnection {
        String next, length;
        byte[] bytes = {97, 98, 99};
        Reply(URL url) { super(url); }
        @Override public int getResponseCode() {
            assertFalse(getInstanceFollowRedirects());
            return next == null ? 200 : 302;
        }
        @Override public String getHeaderField(String name) { return name.equals("Location") ? next : length; }
        @Override public InputStream getInputStream() { return new ByteArrayInputStream(bytes); }
        @Override public void connect() { fail("unexpected network"); }
        @Override public void disconnect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
        @Override public String getCipherSuite() { return null; }
    }

    private UpdateDownload job(String... urls) throws Exception {
        return new UpdateDownload("update-1", "1.2.3", HASH, List.of(urls));
    }

    @Test public void rejectUntrustedInput() throws Exception {
        for (String url : List.of(DIRECT + "?extra", DIRECT + "#fragment", DIRECT.replace("https:", "http:"),
                DIRECT.replace("github.com", "github.com@localhost"), DIRECT.replace("v1.2.3", "v1.2.4"),
                DIRECT.replace("/ebook/", "/other/"), PROXY.replace("ghfast.top", "ghfast.top.test"))) {
            assertThrows(UpdateDownload.Invalid.class, () -> job(url));
        }
        assertThrows(UpdateDownload.Invalid.class, this::job);
        assertThrows(UpdateDownload.Invalid.class, () -> new UpdateDownload("id", "1.2.3", "", List.of(DIRECT)));
        assertThrows(UpdateDownload.Invalid.class, () -> new UpdateDownload("id", "../", HASH, List.of(DIRECT)));
        job(DIRECT, PROXY, "https://gh-proxy.org/" + DIRECT, "https://edgeone.gh-proxy.org/" + DIRECT,
            "https://gh.llkk.cc/" + DIRECT);
    }

    @Test public void blockExternalRedirectAndForeignRelease() throws Exception {
        for (String next : List.of("http://localhost", "https://example.org/test", CDN.replace("1407631530", "42"),
                CDN.replace("githubusercontent.com", "githubusercontent.com@localhost"), CDN.replace("https:", "http:"))) {
            AtomicInteger requests = new AtomicInteger();
            assertThrows(UpdateDownload.Invalid.class, () -> job(DIRECT).prepare(tmp.getRoot(),
                (p, n, t) -> {}, apk -> fail(), url -> {
                    requests.incrementAndGet();
                    Reply r = new Reply(url);
                    r.next = next;
                    return r;
                }));
            assertEquals(1, requests.get());
            assertEquals(0, tmp.getRoot().list().length);
        }
    }

    @Test public void retryHashMismatchThenRecheckCache() throws Exception {
        List<String> requests = new ArrayList<>(), phases = new ArrayList<>();
        AtomicInteger checks = new AtomicInteger();
        UpdateDownload.Verifier verify = apk -> checks.incrementAndGet();
        UpdateDownload.Connection connect = url -> {
            requests.add(url.toString());
            Reply r = new Reply(url);
            if (url.toString().equals(PROXY)) r.bytes[0] = 42;
            if (url.toString().equals(DIRECT)) r.next = CDN;
            return r;
        };
        File dir = tmp.getRoot();
        File cached = job(PROXY, DIRECT).prepare(dir, (p, n, t) -> phases.add(p), verify, connect);
        assertEquals(List.of(PROXY, DIRECT, CDN), requests);
        assertTrue(phases.contains("download") && phases.contains("verify"));
        assertArrayEquals(new byte[]{97, 98, 99}, Files.readAllBytes(cached.toPath()));
        job(DIRECT).prepare(dir, (p, n, t) -> assertEquals("verify", p), verify, connect);
        assertEquals(3, requests.size());
        assertEquals(2, checks.get());
        Files.write(cached.toPath(), new byte[]{98, 98, 99});
        job(DIRECT).prepare(dir, (p, n, t) -> {}, verify, connect);
        assertEquals(5, requests.size());
        assertEquals(3, checks.get());
        assertArrayEquals(new byte[]{97, 98, 99}, Files.readAllBytes(cached.toPath()));
        assertEquals(1, dir.list().length);
    }

    @Test public void rejectInvalidLengthEmptyAndBadHash() throws Exception {
        for (String length : List.of("0", "1", "4", "invalid", "" + (UpdateDownload.MAX_BYTES + 1), "empty", "bad")) {
            assertThrows(UpdateDownload.Invalid.class, () -> job(DIRECT).prepare(tmp.getRoot(),
                (p, n, t) -> {}, apk -> fail(), url -> {
                    Reply r = new Reply(url);
                    if (length.equals("empty")) r.bytes = new byte[0];
                    else if (length.equals("bad")) r.bytes[0]++;
                    else r.length = length;
                    return r;
                }));
            assertEquals(0, tmp.getRoot().list().length);
        }
    }

    @Test public void rejectPackageWithoutRetryOrResidualFiles() throws Exception {
        AtomicInteger checks = new AtomicInteger();
        assertThrows(UpdateDownload.Invalid.class, () -> job(PROXY, DIRECT).prepare(tmp.getRoot(), (p, n, t) -> {},
            file -> { checks.incrementAndGet(); throw new UpdateDownload.Invalid("different signer"); }, Reply::new));
        assertEquals(1, checks.get());
        assertEquals(0, tmp.getRoot().list().length);
    }

    @Test public void cancelBeforeAndDuringTransfer() throws Exception {
        for (String stage : List.of("before", "download", "verify")) {
            UpdateDownload d = job(DIRECT, PROXY);
            AtomicInteger requests = new AtomicInteger();
            if (stage.equals("before")) d.cancel();
            assertThrows(UpdateDownload.Invalid.class, () -> d.prepare(tmp.getRoot(),
                (p, n, t) -> { if (p.equals(stage)) d.cancel(); }, file -> fail(),
                url -> { requests.incrementAndGet(); return new Reply(url); }));
            assertEquals(stage.equals("before") ? 0 : 1, requests.get());
            assertEquals(0, tmp.getRoot().list().length);
        }
    }
}
