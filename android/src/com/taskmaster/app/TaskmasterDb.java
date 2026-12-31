package com.taskmaster.app;

import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

public class TaskmasterDb extends SQLiteOpenHelper {
    private static final String DB_NAME = "taskmaster.db";
    private static final int DB_VERSION = 1;
    private static final String PREFS_NAME = "taskmaster_prefs";
    private static final String PREF_SESSION_TOKEN = "session_token";
    private static final long SESSION_TTL_MS = 30L * 24L * 60L * 60L * 1000L;
    private static final int MAX_TITLE_LENGTH = 200;
    private static final int MAX_NAME_LENGTH = 80;
    private static final int MIN_PASSWORD_LENGTH = 8;
    private static final int MAX_PASSWORD_LENGTH = 128;
    private static final int PBKDF2_ITERATIONS = 50000;
    private static final Pattern EMAIL_PATTERN =
            Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    private static final Pattern TASK_ID_PATTERN =
            Pattern.compile("^/api/tasks/([^/]+)$");

    private final SharedPreferences prefs;
    private final SecureRandom random = new SecureRandom();

    public TaskmasterDb(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
        this.prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        super.onConfigure(db);
        db.setForeignKeyConstraintsEnabled(true);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL(
                "CREATE TABLE IF NOT EXISTS users (" +
                        "id TEXT PRIMARY KEY," +
                        "email TEXT NOT NULL UNIQUE," +
                        "display_name TEXT NOT NULL," +
                        "password_hash TEXT NOT NULL," +
                        "created_at INTEGER NOT NULL)"
        );
        db.execSQL(
                "CREATE TABLE IF NOT EXISTS sessions (" +
                        "token_hash TEXT PRIMARY KEY," +
                        "user_id TEXT NOT NULL," +
                        "expires_at INTEGER NOT NULL," +
                        "created_at INTEGER NOT NULL," +
                        "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)"
        );
        db.execSQL(
                "CREATE TABLE IF NOT EXISTS tasks (" +
                        "id TEXT PRIMARY KEY," +
                        "user_id TEXT NOT NULL," +
                        "title TEXT NOT NULL," +
                        "completed INTEGER NOT NULL DEFAULT 0," +
                        "created_at INTEGER NOT NULL," +
                        "completed_at INTEGER," +
                        "updated_at INTEGER NOT NULL," +
                        "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)"
        );
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tasks_user_created ON tasks(user_id, created_at DESC)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // Initial schema version.
    }

    public String handleRequest(String method, String path, String bodyJson) {
        try {
            String upperMethod = method == null ? "GET" : method.toUpperCase(Locale.ROOT);
            String cleanPath = path == null ? "/" : path;
            int qIdx = cleanPath.indexOf('?');
            if (qIdx >= 0) {
                cleanPath = cleanPath.substring(0, qIdx);
            }
            JSONObject body = (bodyJson == null || bodyJson.trim().isEmpty())
                    ? new JSONObject()
                    : new JSONObject(bodyJson);

            if ("/api/health".equals(cleanPath) && "GET".equals(upperMethod)) {
                return response(200, new JSONObject().put("status", "ok"));
            }

            if ("/api/auth/register".equals(cleanPath) && "POST".equals(upperMethod)) {
                return register(body);
            }

            if ("/api/auth/login".equals(cleanPath) && "POST".equals(upperMethod)) {
                return login(body);
            }

            if ("/api/auth/logout".equals(cleanPath) && "POST".equals(upperMethod)) {
                return logout();
            }

            if ("/api/auth/me".equals(cleanPath) && "GET".equals(upperMethod)) {
                JSONObject user = getCurrentUser();
                if (user == null) {
                    return error(401, "Please log in to continue.");
                }
                return response(200, new JSONObject().put("user", user));
            }

            if ("/api/tasks".equals(cleanPath) || cleanPath.startsWith("/api/tasks/")) {
                JSONObject user = getCurrentUser();
                if (user == null) {
                    return error(401, "Please log in to manage your tasks.");
                }
                String userId = user.getString("id");

                if ("/api/tasks".equals(cleanPath) && "GET".equals(upperMethod)) {
                    return listTasks(userId);
                }

                if ("/api/tasks".equals(cleanPath) && "POST".equals(upperMethod)) {
                    return createTask(userId, body);
                }

                if ("/api/tasks/completed".equals(cleanPath) && "DELETE".equals(upperMethod)) {
                    return clearCompleted(userId);
                }

                Matcher m = TASK_ID_PATTERN.matcher(cleanPath);
                if (m.matches()) {
                    String taskId = android.net.Uri.decode(m.group(1));
                    if ("PATCH".equals(upperMethod)) {
                        return updateTask(userId, taskId, body);
                    }
                    if ("DELETE".equals(upperMethod)) {
                        return deleteTask(userId, taskId);
                    }
                }
            }

            return error(404, "Not found.");
        } catch (Exception e) {
            return error(500, "Something went wrong. Please try again.");
        }
    }

    private String register(JSONObject body) throws Exception {
        String email = normalizeEmail(body.optString("email", ""));
        String password = body.optString("password", "");
        String rawName = body.optString("name", "").trim();

        if (!isValidEmail(email)) {
            return error(400, "Please enter a valid email address.");
        }
        if (password.length() < MIN_PASSWORD_LENGTH) {
            return error(400, "Password must be at least " + MIN_PASSWORD_LENGTH + " characters long.");
        }
        if (password.length() > MAX_PASSWORD_LENGTH) {
            return error(400, "Password must be at most " + MAX_PASSWORD_LENGTH + " characters long.");
        }
        if (rawName.length() > MAX_NAME_LENGTH) {
            return error(400, "Name must be at most " + MAX_NAME_LENGTH + " characters long.");
        }

        SQLiteDatabase db = getWritableDatabase();
        try (Cursor c = db.rawQuery("SELECT id FROM users WHERE email = ?", new String[]{email})) {
            if (c.moveToFirst()) {
                return error(409, "An account with this email already exists.");
            }
        }

        String defaultName = email.substring(0, email.indexOf('@'));
        String displayName = rawName.isEmpty()
                ? defaultName.substring(0, Math.min(defaultName.length(), MAX_NAME_LENGTH))
                : rawName;
        String userId = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        String passwordHash = hashPassword(password);

        ContentValues values = new ContentValues();
        values.put("id", userId);
        values.put("email", email);
        values.put("display_name", displayName);
        values.put("password_hash", passwordHash);
        values.put("created_at", now);
        db.insertOrThrow("users", null, values);

        createSession(userId);
        JSONObject user = new JSONObject()
                .put("id", userId)
                .put("email", email)
                .put("name", displayName)
                .put("createdAt", now);
        return response(201, new JSONObject().put("user", user));
    }

    private String login(JSONObject body) throws Exception {
        String email = normalizeEmail(body.optString("email", ""));
        String password = body.optString("password", "");
        if (email.isEmpty() || password.isEmpty()) {
            return error(400, "Please enter both your email and password.");
        }

        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery(
                "SELECT id, email, display_name, password_hash, created_at FROM users WHERE email = ?",
                new String[]{email})) {
            if (!c.moveToFirst()) {
                return error(401, "Incorrect email or password.");
            }
            String storedHash = c.getString(3);
            if (!verifyPassword(password, storedHash)) {
                return error(401, "Incorrect email or password.");
            }
            String userId = c.getString(0);
            JSONObject user = new JSONObject()
                    .put("id", userId)
                    .put("email", c.getString(1))
                    .put("name", c.getString(2))
                    .put("createdAt", c.getLong(4));
            createSession(userId);
            return response(200, new JSONObject().put("user", user));
        }
    }

    private String logout() {
        String token = prefs.getString(PREF_SESSION_TOKEN, null);
        if (token != null && !token.isEmpty()) {
            SQLiteDatabase db = getWritableDatabase();
            db.delete("sessions", "token_hash = ?", new String[]{sha256Hex(token)});
            prefs.edit().remove(PREF_SESSION_TOKEN).apply();
        }
        return response(204, null);
    }

    private String listTasks(String userId) throws Exception {
        SQLiteDatabase db = getReadableDatabase();
        JSONArray tasks = new JSONArray();
        try (Cursor c = db.rawQuery(
                "SELECT id, title, completed, created_at, completed_at, updated_at " +
                        "FROM tasks WHERE user_id = ? ORDER BY created_at DESC, rowid DESC",
                new String[]{userId})) {
            while (c.moveToNext()) {
                tasks.put(taskFromCursor(c));
            }
        }
        return response(200, new JSONObject().put("tasks", tasks));
    }

    private String createTask(String userId, JSONObject body) throws Exception {
        String title = body.optString("title", "").trim();
        if (title.isEmpty()) {
            return error(400, "Please enter a task name.");
        }
        if (title.length() > MAX_TITLE_LENGTH) {
            return error(400, "Task name must be at most " + MAX_TITLE_LENGTH + " characters long.");
        }

        String id = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        ContentValues values = new ContentValues();
        values.put("id", id);
        values.put("user_id", userId);
        values.put("title", title);
        values.put("completed", 0);
        values.put("created_at", now);
        values.putNull("completed_at");
        values.put("updated_at", now);
        getWritableDatabase().insertOrThrow("tasks", null, values);

        JSONObject task = new JSONObject()
                .put("id", id)
                .put("title", title)
                .put("completed", false)
                .put("createdAt", now)
                .put("completedAt", JSONObject.NULL)
                .put("updatedAt", now);
        return response(201, new JSONObject().put("task", task));
    }

    private String updateTask(String userId, String taskId, JSONObject body) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        String existingTitle;
        int existingCompleted;
        Long existingCompletedAt;
        long createdAt;

        try (Cursor c = db.rawQuery(
                "SELECT title, completed, completed_at, created_at FROM tasks WHERE id = ? AND user_id = ?",
                new String[]{taskId, userId})) {
            if (!c.moveToFirst()) {
                return error(404, "Task not found.");
            }
            existingTitle = c.getString(0);
            existingCompleted = c.getInt(1);
            existingCompletedAt = c.isNull(2) ? null : c.getLong(2);
            createdAt = c.getLong(3);
        }

        String nextTitle = existingTitle;
        int nextCompleted = existingCompleted;
        Long nextCompletedAt = existingCompletedAt;

        if (body.has("title")) {
            String candidate = body.optString("title", "").trim();
            if (candidate.isEmpty()) {
                return error(400, "Task name cannot be empty.");
            }
            if (candidate.length() > MAX_TITLE_LENGTH) {
                return error(400, "Task name must be at most " + MAX_TITLE_LENGTH + " characters long.");
            }
            nextTitle = candidate;
        }

        if (body.has("completed")) {
            Object raw = body.opt("completed");
            if (!(raw instanceof Boolean)) {
                return error(400, "Completed must be a boolean.");
            }
            boolean done = (Boolean) raw;
            nextCompleted = done ? 1 : 0;
            nextCompletedAt = done
                    ? (existingCompletedAt != null ? existingCompletedAt : System.currentTimeMillis())
                    : null;
        }

        long now = System.currentTimeMillis();
        ContentValues values = new ContentValues();
        values.put("title", nextTitle);
        values.put("completed", nextCompleted);
        if (nextCompletedAt == null) {
            values.putNull("completed_at");
        } else {
            values.put("completed_at", nextCompletedAt);
        }
        values.put("updated_at", now);
        db.update("tasks", values, "id = ? AND user_id = ?", new String[]{taskId, userId});

        JSONObject task = new JSONObject()
                .put("id", taskId)
                .put("title", nextTitle)
                .put("completed", nextCompleted == 1)
                .put("createdAt", createdAt)
                .put("completedAt", nextCompletedAt == null ? JSONObject.NULL : nextCompletedAt)
                .put("updatedAt", now);
        return response(200, new JSONObject().put("task", task));
    }

    private String deleteTask(String userId, String taskId) {
        int rows = getWritableDatabase().delete(
                "tasks", "id = ? AND user_id = ?", new String[]{taskId, userId});
        if (rows == 0) {
            return error(404, "Task not found.");
        }
        return response(204, null);
    }

    private String clearCompleted(String userId) throws Exception {
        int deleted = getWritableDatabase().delete(
                "tasks", "user_id = ? AND completed = 1", new String[]{userId});
        return response(200, new JSONObject().put("deleted", deleted));
    }

    private JSONObject getCurrentUser() throws Exception {
        String token = prefs.getString(PREF_SESSION_TOKEN, null);
        if (token == null || token.isEmpty()) {
            return null;
        }
        String tokenHash = sha256Hex(token);
        SQLiteDatabase db = getWritableDatabase();
        try (Cursor c = db.rawQuery(
                "SELECT u.id, u.email, u.display_name, u.created_at, s.expires_at " +
                        "FROM sessions s JOIN users u ON u.id = s.user_id " +
                        "WHERE s.token_hash = ?",
                new String[]{tokenHash})) {
            if (!c.moveToFirst()) {
                prefs.edit().remove(PREF_SESSION_TOKEN).apply();
                return null;
            }
            if (c.getLong(4) <= System.currentTimeMillis()) {
                db.delete("sessions", "token_hash = ?", new String[]{tokenHash});
                prefs.edit().remove(PREF_SESSION_TOKEN).apply();
                return null;
            }
            return new JSONObject()
                    .put("id", c.getString(0))
                    .put("email", c.getString(1))
                    .put("name", c.getString(2))
                    .put("createdAt", c.getLong(3));
        }
    }

    private void createSession(String userId) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = toHex(bytes);
        long now = System.currentTimeMillis();
        SQLiteDatabase db = getWritableDatabase();
        db.delete("sessions", "expires_at <= ?", new String[]{String.valueOf(now)});
        ContentValues values = new ContentValues();
        values.put("token_hash", sha256Hex(token));
        values.put("user_id", userId);
        values.put("expires_at", now + SESSION_TTL_MS);
        values.put("created_at", now);
        db.insertOrThrow("sessions", null, values);
        prefs.edit().putString(PREF_SESSION_TOKEN, token).apply();
    }

    private JSONObject taskFromCursor(Cursor c) throws Exception {
        return new JSONObject()
                .put("id", c.getString(0))
                .put("title", c.getString(1))
                .put("completed", c.getInt(2) == 1)
                .put("createdAt", c.getLong(3))
                .put("completedAt", c.isNull(4) ? JSONObject.NULL : c.getLong(4))
                .put("updatedAt", c.getLong(5));
    }

    private String hashPassword(String password) throws Exception {
        byte[] salt = new byte[16];
        random.nextBytes(salt);
        String algo = resolvePbkdf2Algorithm();
        byte[] hash = derivePbkdf2(password, salt, algo);
        return algo + ":" + toHex(salt) + ":" + toHex(hash);
    }

    private boolean verifyPassword(String password, String storedHash) throws Exception {
        if (storedHash == null) return false;
        String[] parts = storedHash.split(":");
        if (parts.length != 3) return false;
        byte[] salt = fromHex(parts[1]);
        byte[] expected = fromHex(parts[2]);
        byte[] actual = derivePbkdf2(password, salt, parts[0]);
        return MessageDigest.isEqual(actual, expected);
    }

    private String resolvePbkdf2Algorithm() {
        try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            return "PBKDF2WithHmacSHA256";
        } catch (NoSuchAlgorithmException e) {
            return "PBKDF2WithHmacSHA1";
        }
    }

    private byte[] derivePbkdf2(String password, byte[] salt, String algo) throws Exception {
        KeySpec spec = new PBEKeySpec(password.toCharArray(), salt, PBKDF2_ITERATIONS, 256);
        SecretKeyFactory factory = SecretKeyFactory.getInstance(algo);
        return factory.generateSecret(spec).getEncoded();
    }

    private static String normalizeEmail(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private static boolean isValidEmail(String email) {
        return email.length() > 3 && email.length() <= 254 && EMAIL_PATTERN.matcher(email).matches();
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return toHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static byte[] fromHex(String hex) {
        int len = hex.length();
        byte[] out = new byte[len / 2];
        for (int i = 0; i < len; i += 2) {
            out[i / 2] = (byte) Integer.parseInt(hex.substring(i, i + 2), 16);
        }
        return out;
    }

    private static String error(int status, String message) {
        try {
            return response(status, new JSONObject().put("error", message));
        } catch (Exception e) {
            return "{\"status\":500,\"body\":{\"error\":\"Internal error.\"}}";
        }
    }

    private static String response(int status, JSONObject body) {
        try {
            JSONObject wrapper = new JSONObject();
            wrapper.put("status", status);
            wrapper.put("body", body == null ? JSONObject.NULL : body);
            return wrapper.toString();
        } catch (Exception e) {
            return "{\"status\":500,\"body\":{\"error\":\"Internal error.\"}}";
        }
    }
}
