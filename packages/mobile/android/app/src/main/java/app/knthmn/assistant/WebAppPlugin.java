package app.knthmn.assistant;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "WebApp")
public class WebAppPlugin extends Plugin {

    @PluginMethod
    public void serverOrigin(PluginCall call) {
        JSObject result = new JSObject();
        result.put("origin", getBridge().getServerUrl());
        call.resolve(result);
    }

    @PluginMethod
    public void clearHttpCache(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            getBridge().getWebView().clearCache(true);
            call.resolve();
        });
    }
}
