package app.knthmn.assistant;

import android.app.DownloadManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.webkit.WebView;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import java.net.URLDecoder;
import java.io.UnsupportedEncodingException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {

    private static final Pattern ENCODED_FILE_NAME = Pattern.compile("filename\\*\\s*=\\s*UTF-8''([^;]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern QUOTED_FILE_NAME = Pattern.compile("filename\\s*=\\s*\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppSettingsPlugin.class);
        registerPlugin(ShareTargetPlugin.class);
        registerPlugin(WebAppPlugin.class);
        if (savedInstanceState != null) {
            setIntent(new Intent(Intent.ACTION_MAIN));
        }
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new AppWebViewClient(getBridge()));
        WebView webView = getBridge().getWebView();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(
                webView.getSettings(),
                WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP
            );
        }
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) ->
            download(url, userAgent, contentDisposition, mimeType)
        );
    }

    private void download(String url, String userAgent, String contentDisposition, String mimeType) {
        Uri uri = Uri.parse(url);
        Uri app = Uri.parse(getBridge().getServerUrl());
        if (!"https".equals(uri.getScheme()) || app.getAuthority() == null || !app.getAuthority().equals(uri.getAuthority())) {
            return;
        }
        String fileName = fileName(url, contentDisposition, mimeType);
        String cookie = CookieManager.getInstance().getCookie(url);
        DownloadManager.Request request = new DownloadManager.Request(uri)
            .setMimeType(mimeTypeOf(fileName, mimeType))
            .addRequestHeader("User-Agent", userAgent)
            .setTitle(fileName)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
        if (cookie != null) {
            request.addRequestHeader("Cookie", cookie);
        }
        getSystemService(DownloadManager.class).enqueue(request);
    }

    private static String fileName(String url, String contentDisposition, String mimeType) {
        String name = null;
        if (contentDisposition != null) {
            Matcher encoded = ENCODED_FILE_NAME.matcher(contentDisposition);
            Matcher quoted = QUOTED_FILE_NAME.matcher(contentDisposition);
            if (encoded.find()) {
                try {
                    name = URLDecoder.decode(encoded.group(1).trim(), "UTF-8");
                } catch (IllegalArgumentException | UnsupportedEncodingException e) {
                    name = null;
                }
            }
            if ((name == null || name.trim().isEmpty()) && quoted.find()) {
                name = quoted.group(1);
            }
        }
        if (name == null || name.trim().isEmpty()) {
            name = URLUtil.guessFileName(url, contentDisposition, mimeType);
        }
        return name.replaceAll("[/\\\\\\x00-\\x1f]", "_");
    }

    private static String mimeTypeOf(String fileName, String fallback) {
        int dot = fileName.lastIndexOf('.');
        if (dot < 0) {
            return fallback;
        }
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(fileName.substring(dot + 1).toLowerCase(Locale.ROOT));
        return type == null ? fallback : type;
    }
}
