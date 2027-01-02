package app.knthmn.assistant;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

public class AppWebViewClient extends BridgeWebViewClient {

    private static final int FIRST_SERVER_ERROR = 500;

    public AppWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
        if (errorResponse.getStatusCode() >= FIRST_SERVER_ERROR) {
            super.onReceivedHttpError(view, request, errorResponse);
        }
    }
}
