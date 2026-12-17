package app.smartframe;

import android.content.Context;
import android.content.pm.PackageManager;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.FileInputStream;
import java.net.URL;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;

/**
 * Fetches the grid for the page.
 *
 * The frame's own list of trusted certificate authorities dates from 2016 and
 * does not include the ones Cloudflare uses today, so the WebView cannot reach
 * the service. This class makes the request itself and trusts the root
 * certificates bundled in assets/roots.pem instead.
 */
public class GridFetcher {

    /** Receives the outcome on a background thread. */
    public interface Callback {
        /** pageFunction is the function in the page that takes the answer. */
        void onResult(String pageFunction, int status, String body);
    }

    private static final String TAG = "SmartFrame";
    private static final String WEATHER_SERVICE = "https://api.open-meteo.com/";
    private static final int TIMEOUT_MS = 20000;
    private static final int MAX_BODY_BYTES = 256 * 1024;

    private final Context context;
    private final Callback callback;
    private SSLSocketFactory socketFactory;

    public GridFetcher(Context context, Callback callback) {
        this.context = context.getApplicationContext();
        this.callback = callback;
    }

    /** Called from the page. Returns at once; the result arrives through the callback. */
    @JavascriptInterface
    public void fetch(String url, String token, int id) {
        request("Grid", "frameAnswers[" + id + "]", url, token);
    }

    /** As fetch, for the weather. No token is sent. The answer goes to frameAnswers[id]. */
    @JavascriptInterface
    public void fetchWeather(String url, int id) {
        if (url.startsWith(WEATHER_SERVICE)) {
            request("Weather", "frameAnswers[" + id + "]", url, null);
        } else {
            callback.onResult("frameAnswers[" + id + "]", 0, "");
        }
    }

    /**
     * Called from the page every 30 minutes: tells the service the frame is alive. The page
     * knows the address and token and when the grid last arrived; the temperature and version
     * are added here. Failures are only logged, and nothing is passed back to the page.
     */
    @JavascriptInterface
    public void heartbeat(String url, String token, String lastGridAt) {
        try {
            JSONObject body = new JSONObject();
            double temp = temperature();
            if (!Double.isNaN(temp)) body.put("temp_c", temp);
            body.put("app_version", context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName);
            if (lastGridAt != null && lastGridAt.length() > 0) body.put("last_grid_at", lastGridAt);
            request("Heartbeat", null, url, token, "POST", body.toString());
        } catch (Exception e) {
            Log.w(TAG, "Heartbeat failed: " + e);
        }
    }

    /** Degrees C from the frame's thermal sensor, or NaN. Some kernels give millidegrees. */
    private static double temperature() {
        try {
            InputStream in = new FileInputStream(new File("/sys/class/thermal/thermal_zone0/temp"));
            try {
                double value = Double.parseDouble(readAll(in).trim());
                return value > 200 ? value / 1000 : value;
            } finally {
                in.close();
            }
        } catch (Exception e) {
            return Double.NaN;
        }
    }

    private void request(final String what, final String pageFunction, final String url, final String token) {
        request(what, pageFunction, url, token, "GET", null);
    }

    /** A null pageFunction means nobody is waiting for the answer. */
    private void request(final String what, final String pageFunction, final String url, final String token,
                         final String method, final String postBody) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                int status = 0;
                String body = "";
                try {
                    HttpsURLConnection connection = (HttpsURLConnection) new URL(url).openConnection();
                    connection.setSSLSocketFactory(socketFactory());
                    connection.setConnectTimeout(TIMEOUT_MS);
                    connection.setReadTimeout(TIMEOUT_MS);
                    if (token != null) {
                        connection.setRequestProperty("Authorization", "Bearer " + token);
                    }
                    connection.setRequestProperty("Accept", "application/json");
                    if (postBody != null) {
                        connection.setRequestMethod(method);
                        connection.setRequestProperty("Content-Type", "application/json");
                        connection.setDoOutput(true);
                        OutputStream out = connection.getOutputStream();
                        out.write(postBody.getBytes("UTF-8"));
                        out.close();
                    }
                    try {
                        status = connection.getResponseCode();
                        InputStream in = status < 400 ? connection.getInputStream() : connection.getErrorStream();
                        body = in == null ? "" : readAll(in);
                    } finally {
                        connection.disconnect();
                    }
                } catch (Exception e) {
                    Log.w(TAG, what + " fetch failed: " + e);
                }
                Log.i(TAG, what + " fetch status " + status);
                if (pageFunction != null) callback.onResult(pageFunction, status, body);
            }
        }, "frame-fetch").start();
    }

    private synchronized SSLSocketFactory socketFactory() throws Exception {
        if (socketFactory == null) {
            KeyStore roots = KeyStore.getInstance(KeyStore.getDefaultType());
            roots.load(null, null);
            InputStream in = context.getAssets().open("roots.pem");
            try {
                int n = 0;
                for (Certificate root : CertificateFactory.getInstance("X.509").generateCertificates(in)) {
                    roots.setCertificateEntry("root" + n++, root);
                }
            } finally {
                in.close();
            }
            TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            trust.init(roots);
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, trust.getTrustManagers(), null);
            socketFactory = tls.getSocketFactory();
        }
        return socketFactory;
    }

    private static String readAll(InputStream in) throws Exception {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) != -1 && out.size() < MAX_BODY_BYTES) {
                out.write(buffer, 0, n);
            }
            return out.toString("UTF-8");
        } finally {
            in.close();
        }
    }
}
