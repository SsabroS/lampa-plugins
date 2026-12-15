package local.ssabros.synoprogress;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ProgressService extends Service {
    private static final String CHANNEL = "syno-progress";
    static final String DEFAULT_SYNO = "http://192.168.1.118:8788";
    private static final Uri HISTORY = Uri.parse("content://cn.formovie.fengos.videoplayer.db/history");
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final Map<String, Long> sent = new HashMap<>();
    private boolean historyConfirmed;
    static final String DEFAULT_QNAP = "http://192.168.1.62:8787";
    static volatile boolean running;
    private volatile boolean immediate = true;
    private long nextRun;
    private String lastSyno = "", lastQnap = "";
    private static android.content.SharedPreferences settings(Context c) {
        return c.getSharedPreferences("nas_settings", Context.MODE_PRIVATE);
    }
    static String endpoint(Context c, boolean qnap) {
        return settings(c).getString(qnap ? "qnap_url" : "syno_url", qnap ? DEFAULT_QNAP : DEFAULT_SYNO);
    }
    static void report(Context c, String source, String message) {
        android.content.SharedPreferences p = c.getSharedPreferences("nas_status", Context.MODE_PRIVATE);
        String now = new java.text.SimpleDateFormat("dd.MM HH:mm:ss", java.util.Locale.getDefault()).format(new java.util.Date());
        synchronized (ProgressService.class) {
            String previous = p.getString(source, "");
            android.content.SharedPreferences.Editor editor = p.edit().putString(source, message);
            if (!message.equals(previous) || message.startsWith("Отправлено")) {
                String log = now + " · " + source + " · " + message + "\n" + p.getString("log", "");
                String[] lines = log.split("\n");
                StringBuilder out = new StringBuilder();
                for (int i=0;i<Math.min(40,lines.length);i++) out.append(lines[i]).append("\n");
                editor.putString("log", out.toString());
            }
            editor.apply();
        }
    }
    private void tick() {
        long now = android.os.SystemClock.elapsedRealtime();
        if (!immediate && now < nextRun) return;
        immediate = false;
        android.content.SharedPreferences p = settings(this);
        String syno = endpoint(this, false), qnap = endpoint(this, true);
        if (!syno.equals(lastSyno)) { sent.clear(); lastSyno = syno; }
        if (!qnap.equals(lastQnap)) { qnapSent.clear(); lastQnap = qnap; }
        if (p.getBoolean("syno_enabled", true)) sync();
        else report(this, "Synology", "Выключено");
        if (p.getBoolean("qnap_enabled", true)) syncQnap();
        else report(this, "QNAP", "Выключено");
        nextRun = android.os.SystemClock.elapsedRealtime() + Math.max(3, p.getInt("interval",6)) * 1000L;
    }
    static int test(Context c, boolean qnap) throws Exception {
        HttpURLConnection conn = (HttpURLConnection)new URL(endpoint(c,qnap) +
            (qnap ? "/progress/companion" : "/companion-progress")).openConnection();
        try {
            conn.setConnectTimeout(3000); conn.setReadTimeout(3000);
            conn.setRequestMethod("POST"); conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + BuildConfig.BRIDGE_KEY);
            byte[] body = "[]".getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = conn.getOutputStream()) { out.write(body); }
            return conn.getResponseCode();
        } finally { conn.disconnect(); }
    }
    private final Map<String, Long> qnapSent = new HashMap<>();

    private String qnapPath(String address) {
        try {
            Uri uri = Uri.parse(address);
            String host = uri.getHost();
            if (host == null || (!host.equals(Uri.parse(endpoint(this,true)).getHost()) && !"ssabros.crazedns.ru".equals(host))) return null;
            if (!"get_viewer".equals(uri.getQueryParameter("func"))) return null;
            String parent = uri.getQueryParameter("source_path");
            String file = uri.getQueryParameter("source_file");
            if (parent == null || file == null || file.contains("/") || !parent.startsWith("/Public")) return null;
            return parent.replaceAll("/+$", "") + "/" + file;
        } catch (Exception e) { return null; }
    }

    private void syncQnap() {
        try (Cursor cursor = getContentResolver().query(HISTORY, null, null, null, null)) {
            if (cursor == null) return;
            int path = cursor.getColumnIndexOrThrow("path");
            int time = cursor.getColumnIndexOrThrow("position");
            int length = cursor.getColumnIndexOrThrow("duration");
            int stamp = cursor.getColumnIndexOrThrow("date");
            Map<String, JSONObject> latest = new HashMap<>();
            Map<String, Long> pending = new HashMap<>();
            while (cursor.moveToNext()) {
                String address = cursor.getString(path);
                if (address == null) continue;
                String name = qnapPath(address);
                if (name == null) continue;
                long date = cursor.getLong(stamp);
                long duration = cursor.getLong(length), position = cursor.getLong(time);
                if (duration <= 0 || position < 0 || position > duration ||
                    (qnapSent.containsKey(name) && qnapSent.get(name) >= date) ||
                    (pending.containsKey(name) && pending.get(name) >= date)) continue;
                latest.put(name, new JSONObject().put("path", name).put("time_ms", position)
                    .put("duration_ms", duration).put("date", date));
                pending.put(name, date);
            }
            if (latest.isEmpty()) return;
            JSONArray rows = new JSONArray();
            for (JSONObject row : latest.values()) rows.put(row);
            HttpURLConnection connection = (HttpURLConnection) new URL(endpoint(this,true) + "/progress/companion").openConnection();
            try {
                connection.setConnectTimeout(2500);
                connection.setReadTimeout(2500);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + BuildConfig.BRIDGE_KEY);
                byte[] request = rows.toString().getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(request.length);
                try (OutputStream out = connection.getOutputStream()) { out.write(request); }
                int code = connection.getResponseCode();
                if (code == 200) { qnapSent.putAll(pending); report(this,"QNAP","Отправлено: " + rows.length()); }
                else report(this,"QNAP","HTTP " + code);
            } finally { connection.disconnect(); }
        } catch (Exception error) { Log.w("NasProgress", "QNAP " + error.getClass().getSimpleName()); report(this,"QNAP",error.getClass().getSimpleName()); }
    }

    static void start(Context context) {
        Intent intent = new Intent(context, ProgressService.class);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(
                CHANNEL, "NAS Media Progress", NotificationManager.IMPORTANCE_LOW));
        }
        Notification.Builder notification = Build.VERSION.SDK_INT >= 26 ?
            new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        Intent activity = new Intent(this, MainActivity.class);
        startForeground(27, notification.setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("NAS Media Progress")
            .setContentText("Сохраняет прогресс Synology и QNAP")
            .setContentIntent(PendingIntent.getActivity(this, 0, activity, PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true).build());
        worker.scheduleWithFixedDelay(new Runnable() {
            @Override public void run() { try { tick(); } catch(Exception e) { report(ProgressService.this,"Служба",e.getClass().getSimpleName()); } }
        }, 0, 1, TimeUnit.SECONDS);
    }

    private void sync() {
        try (Cursor cursor = getContentResolver().query(HISTORY, null, null, null, null)) {
            if (cursor == null) return;
            int path = cursor.getColumnIndexOrThrow("path");
            int time = cursor.getColumnIndexOrThrow("position");
            int length = cursor.getColumnIndexOrThrow("duration");
            int stamp = cursor.getColumnIndexOrThrow("date");
            if (!historyConfirmed) {
                Log.i("SynoProgress", "Formovie history accessible");
                historyConfirmed = true;
            }
            JSONArray rows = new JSONArray();
            Map<String, Long> pending = new HashMap<>();
            while (cursor.moveToNext()) {
                String address = cursor.getString(path);
                String prefix = endpoint(this,false) + "/stream/";
                if (address == null || !address.startsWith(prefix)) continue;
                String token = address.substring(prefix.length());
                if (!token.matches("[0-9a-f]{64}")) continue;
                long date = cursor.getLong(stamp);
                if (sent.containsKey(token) && sent.get(token) >= date) continue;
                long duration = cursor.getLong(length);
                if (duration <= 0 || cursor.getLong(time) < 0) continue;
                rows.put(new JSONObject().put("id", token).put("time", cursor.getLong(time))
                    .put("duration", duration).put("date", date));
                pending.put(token, date);
            }
            if (rows.length() == 0) return;
            HttpURLConnection connection = (HttpURLConnection) new URL(
                endpoint(this,false) + "/companion-progress").openConnection();
            try {
                connection.setConnectTimeout(2500);
                connection.setReadTimeout(2500);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + BuildConfig.BRIDGE_KEY);
                byte[] request = rows.toString().getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(request.length);
                try (OutputStream out = connection.getOutputStream()) { out.write(request); }
                int code = connection.getResponseCode();
                if (code == 200) { sent.putAll(pending); report(this,"Synology","Отправлено: " + rows.length()); }
                else report(this,"Synology","HTTP " + code);
            } finally {
                connection.disconnect();
            }
        } catch (Exception error) {
            Log.w("SynoProgress", error.getClass().getSimpleName()); report(this,"Synology",error.getClass().getSimpleName());
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) { immediate = true; return START_STICKY; }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onDestroy() { running = false; worker.shutdownNow(); super.onDestroy(); }
}
