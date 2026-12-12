package app.librarium.reader;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.HttpsURLConnection;
import org.junit.Test;

/** 仅用内存中的响应，测试中不访问 GitHub 或真实发布渠道。 */
public class ReleaseFeedTest {
    private static final String HASH = "12345678".repeat(8);
    private static final String VERSION = "1.2.100";
    private static final String RELEASE = """
            {"tag_name":"v1.2.100","draft":false,"prerelease":false,"assets":[null,{
                "name":"EBOOK_1.2.100.apk","state":"uploaded","size":5000,"digest":"sha256:%s",
                "browser_download_url":"https://github.com/shihshdh/ebook/releases/download/v1.2.100/EBOOK_1.2.100.apk"
            }]}
            """.formatted(HASH);
    private static final String MANIFEST = """
            {"version":"1.2.100","android":{"file":"EBOOK_1.2.100.apk","sha256":"%s"}}
            """.formatted(HASH);

    @Test public void releaseIsPreferredAndManifestIsFallback() {
        check(RELEASE, null, VERSION, 1);
        check("", MANIFEST, VERSION, 2);
        check(null, MANIFEST, VERSION, 2);
        check(RELEASE.replace("sha256:", ""), MANIFEST, VERSION, 2);
        check(RELEASE + " ".repeat(260 * 1024), null, null, 2);
        check(null, null, null, 2);
    }

    @Test public void onlyPublishedOfficialAndroidAssets() {
        for (String bad : List.of(
                RELEASE.replace("5000", "0"),
                RELEASE.replace("uploaded", "processing"),
                RELEASE.replace("\"draft\":false", "\"draft\":true"),
                RELEASE.replace("\"prerelease\":false", "\"prerelease\":true"),
                RELEASE.replace(VERSION, VERSION + "-beta.1"),
                RELEASE.replace("github.com", "other.invalid"),
                RELEASE.replace("EBOOK_", "Other_"),
                RELEASE.replace(HASH, "abc"))) {
            check(bad, null, null, 2);
        }
    }

    @Test public void incompleteAndUnsignedManifestsAreIgnored() {
        for (String bad : List.of(
                MANIFEST.replace(".apk", ".exe"),
                MANIFEST.replace(HASH, "bad"),
                MANIFEST.replace("android", "ios"),
                MANIFEST.replace(VERSION, "1.02.100"),
                MANIFEST.replace(VERSION, VERSION + "-rc.1"),
                MANIFEST.replace(VERSION, "1.2.10000000000000000"),
                MANIFEST.replace("\"file\"", "\"unsigned\":true,\"file\""))) {
            check(null, bad, null, 2);
        }
    }

    @Test public void onlyStrictlyHigherStableVersions() {
        assertTrue(ReleaseFeed.newer("1.10.1", "1.9.99"));
        assertFalse(ReleaseFeed.newer(VERSION, VERSION));
        assertFalse(ReleaseFeed.newer(VERSION, "2.0.0"));
        assertFalse(ReleaseFeed.newer(VERSION + "-rc", "1.2.99"));
        assertFalse(ReleaseFeed.newer("01.2.100", "1.2.99"));
        assertFalse(ReleaseFeed.newer(VERSION, null));
    }

    private static void check(String release, String manifest, String expected, int count) {
        List<Response> calls = new ArrayList<>();
        String value = ReleaseFeed.latest(url -> {
            assertEquals(calls.isEmpty() ? "https://api.github.com/repos/shihshdh/ebook/releases/latest"
                    : "https://raw.githubusercontent.com/shihshdh/ebook/main/latest.json", url.toString());
            Response response = new Response(url, calls.isEmpty() ? release : manifest);
            calls.add(response);
            return response;
        });
        assertEquals(expected, value);
        assertEquals(count, calls.size());
        for (Response call : calls) assertTrue(call.closed);
    }

    private static class Response extends HttpsURLConnection {
        private final String body;
        private boolean closed;
        Response(URL url, String body) { super(url); this.body = body; }
        @Override public InputStream getInputStream() {
            return new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8));
        }
        @Override public int getResponseCode() {
            assertFalse(getInstanceFollowRedirects());
            assertFalse(getUseCaches());
            assertTrue(getConnectTimeout() > 0 && getReadTimeout() > 0);
            return body == null ? 302 : 200;
        }
        @Override public void disconnect() { closed = true; }
        @Override public void connect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { return ""; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
    }
}
