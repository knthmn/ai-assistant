package app.knthmn.assistant;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ShareTarget")
public class ShareTargetPlugin extends Plugin {

    private static final String EVENT = "shareReceived";
    private static final String UNKNOWN_TYPE = "application/octet-stream";
    private static final long FILE_MAX_BYTES = 100L * 1024 * 1024;
    private static final int FILES_MAX = 10;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final List<JSObject> pending = new ArrayList<>();

    @Override
    public void load() {
        executor.execute(() -> delete(root()));
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            return;
        }
        List<Uri> uris = streams(intent);
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String type = intent.getType();
        executor.execute(() -> {
            JSObject share = copy(uris, text, type);
            getBridge().execute(() -> deliver(share));
        });
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdown();
    }

    @PluginMethod
    public void takePending(PluginCall call) {
        JSArray shares = new JSArray();
        for (JSObject share : pending) {
            shares.put(share);
        }
        pending.clear();
        JSObject result = new JSObject();
        result.put("shares", shares);
        call.resolve(result);
    }

    @PluginMethod
    public void release(PluginCall call) {
        UUID id;
        try {
            id = UUID.fromString(call.getString("id", ""));
        } catch (IllegalArgumentException e) {
            call.reject("Invalid share ID");
            return;
        }
        executor.execute(() -> {
            delete(new File(root(), id.toString()));
            call.resolve();
        });
    }

    private void deliver(JSObject share) {
        if (hasListeners(EVENT)) {
            notifyListeners(EVENT, share);
        } else {
            pending.add(share);
        }
    }

    private JSObject copy(List<Uri> uris, CharSequence text, String intentType) {
        String id = UUID.randomUUID().toString();
        File folder = new File(root(), id);
        JSArray files = new JSArray();
        int skipped = 0;
        for (Uri uri : uris.subList(0, Math.min(uris.size(), FILES_MAX))) {
            try {
                files.put(copyFile(uri, new File(folder, String.valueOf(files.length())), intentType));
            } catch (IOException | RuntimeException e) {
                skipped++;
            }
        }
        JSObject share = new JSObject();
        share.put("id", id);
        share.put("text", text == null ? "" : text.toString());
        share.put("files", files);
        share.put("skipped", skipped);
        share.put("extra", Math.max(0, uris.size() - FILES_MAX));
        return share;
    }

    private JSObject copyFile(Uri uri, File target, String intentType) throws IOException {
        if (!isForeignContent(uri)) {
            throw new IOException("Not a content URI of another app: " + uri);
        }
        File folder = target.getParentFile();
        if (folder != null && !folder.isDirectory() && !folder.mkdirs()) {
            throw new IOException("Could not create " + folder);
        }
        ContentResolver resolver = getContext().getContentResolver();
        long size = 0;
        try (InputStream input = resolver.openInputStream(uri); OutputStream output = new FileOutputStream(target)) {
            if (input == null) {
                throw new IOException("No content for " + uri);
            }
            byte[] buffer = new byte[64 * 1024];
            int read;
            while (size <= FILE_MAX_BYTES && (read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
                size += read;
            }
        }
        JSObject file = new JSObject();
        file.put("name", displayName(resolver, uri));
        file.put("type", mediaType(resolver, uri, intentType));
        if (size > FILE_MAX_BYTES) {
            target.delete();
            file.put("tooLarge", true);
        } else {
            file.put("path", target.getAbsolutePath());
            file.put("size", size);
        }
        return file;
    }

    private boolean isForeignContent(Uri uri) {
        String authority = uri.getAuthority();
        String packageName = getContext().getPackageName();
        return (
            ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) &&
            authority != null &&
            !authority.equals(packageName) &&
            !authority.startsWith(packageName + ".")
        );
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        String name = null;
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                name = cursor.getString(0);
            }
        }
        if (name == null || name.trim().isEmpty()) {
            name = uri.getLastPathSegment();
        }
        return name == null || name.trim().isEmpty() ? "shared-file" : name;
    }

    private static String mediaType(ContentResolver resolver, Uri uri, String intentType) {
        String type = resolver.getType(uri);
        if (type != null) {
            return type;
        }
        return intentType == null || intentType.contains("*") ? UNKNOWN_TYPE : intentType;
    }

    private static List<Uri> streams(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> list = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (list != null) {
                uris.addAll(list);
            }
        } else {
            Uri uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (uri != null) {
                uris.add(uri);
            }
        }
        return uris;
    }

    private File root() {
        return new File(getContext().getCacheDir(), "share-target");
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                delete(child);
            }
        }
        file.delete();
    }
}
