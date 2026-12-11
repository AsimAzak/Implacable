package com.shipfu.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.auth.api.identity.RevokeAccessRequest;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.io.IOException;
import java.net.URL;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

@CapacitorPlugin(name = "GoogleCalendar")
public class GoogleCalendarPlugin extends Plugin {
    public static final int AUTHORIZATION_REQUEST_CODE = 9381;

    private static final String CALENDAR_EVENTS_SCOPE =
        "https://www.googleapis.com/auth/calendar.events";
    private static final String FREE_BUSY_SCOPE =
        "https://www.googleapis.com/auth/calendar.events.freebusy";
    private static final String KEYSTORE_ALIAS = "shipfu-google-calendar-token";
    private static final String PREFERENCES = "shipfu_google_calendar";
    private static final long TOKEN_LIFETIME_MS = 50L * 60L * 1000L;
    private static final String API_BASE = "https://www.googleapis.com";
    private static final MediaType JSON_MEDIA_TYPE = MediaType.get("application/json; charset=utf-8");
    private static final List<Scope> REQUESTED_SCOPES = Arrays.asList(
        new Scope(CALENDAR_EVENTS_SCOPE),
        new Scope(FREE_BUSY_SCOPE)
    );

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final OkHttpClient httpClient = new OkHttpClient.Builder()
        .connectTimeout(15, java.util.concurrent.TimeUnit.SECONDS)
        .readTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
        .followRedirects(false)
        .build();
    private PluginCall authorizationCall;
    private String pendingPath;
    private String pendingMethod;
    private String pendingBody;

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("connected", preferences().getBoolean("connected", false));
        call.resolve(result);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        beginAuthorization(call, null, null, null);
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        RevokeAccessRequest request = RevokeAccessRequest.builder()
            .setScopes(REQUESTED_SCOPES)
            .build();

        Identity.getAuthorizationClient(getActivity())
            .revokeAccess(request)
            .addOnSuccessListener(unused -> {
                clearCredentials();
                JSObject result = new JSObject();
                result.put("connected", false);
                call.resolve(result);
            })
            .addOnFailureListener(error -> {
                clearCredentials();
                call.reject(
                    "Calendar access was removed from this device, but Google could not confirm revocation. Reconnect before using Calendar again.",
                    "REVOCATION_FAILED",
                    error
                );
            });
    }

    @PluginMethod
    public void request(PluginCall call) {
        String path = call.getString("path");
        String method = call.getString("method", "GET");
        String body = call.getString("body");

        if (!isAllowedRequest(path, method, body)) {
            call.reject("The requested Calendar API operation is not allowed.", "INVALID_REQUEST");
            return;
        }

        if (!preferences().getBoolean("connected", false)) {
            call.reject("Connect a Google account before using Calendar.", "AUTH_REQUIRED");
            return;
        }

        String token;
        try {
            token = getCachedToken();
        } catch (Exception error) {
            clearCredentials();
            call.reject("The saved Calendar authorization could not be opened. Reconnect your Google account.", "AUTH_REQUIRED", error);
            return;
        }

        if (token != null) {
            executeRequest(call, path, method, body, token);
            return;
        }

        beginAuthorization(call, path, method, body);
    }

    public void handleAuthorizationActivityResult(int resultCode, Intent data) {
        PluginCall call = authorizationCall;
        authorizationCall = null;
        if (call == null) {
            return;
        }

        if (resultCode != android.app.Activity.RESULT_OK || data == null) {
            clearPendingRequest();
            call.reject("Google Calendar access was not granted.", "AUTH_CANCELLED");
            return;
        }

        try {
            AuthorizationResult result = Identity.getAuthorizationClient(getActivity())
                .getAuthorizationResultFromIntent(data);
            finishAuthorization(call, result);
        } catch (ApiException error) {
            clearPendingRequest();
            clearCredentials();
            call.reject("Google Calendar authorization failed. Reconnect your account.", "AUTH_REQUIRED", error);
        }
    }

    private void beginAuthorization(PluginCall call, String path, String method, String body) {
        if (authorizationCall != null) {
            call.reject("Another Google Calendar authorization request is already in progress.", "BUSY");
            return;
        }

        authorizationCall = call;
        pendingPath = path;
        pendingMethod = method;
        pendingBody = body;

        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(REQUESTED_SCOPES)
            .build();

        Identity.getAuthorizationClient(getActivity())
            .authorize(request)
            .addOnSuccessListener(result -> {
                if (result.hasResolution()) {
                    launchAuthorization(result.getPendingIntent(), call);
                } else {
                    finishAuthorization(call, result);
                }
            })
            .addOnFailureListener(error -> {
                if (authorizationCall == call) {
                    authorizationCall = null;
                }
                clearPendingRequest();
                call.reject("Google Calendar authorization failed. Check your Google Cloud configuration and reconnect.", "AUTH_REQUIRED", error);
            });
    }

    private void launchAuthorization(PendingIntent pendingIntent, PluginCall call) {
        try {
            getActivity().startIntentSenderForResult(
                pendingIntent.getIntentSender(),
                AUTHORIZATION_REQUEST_CODE,
                null,
                0,
                0,
                0
            );
        } catch (Exception error) {
            if (authorizationCall == call) {
                authorizationCall = null;
            }
            clearPendingRequest();
            call.reject("Google Calendar permission could not be requested.", "AUTH_REQUIRED", error);
        }
    }

    private void finishAuthorization(PluginCall call, AuthorizationResult result) {
        if (authorizationCall == call) {
            authorizationCall = null;
        }
        String token = result.getAccessToken();
        if (token == null || token.isEmpty()) {
            clearCredentials();
            clearPendingRequest();
            call.reject("Google did not return a Calendar access token.", "AUTH_REQUIRED");
            return;
        }

        if (!result.getGrantedScopes().contains(CALENDAR_EVENTS_SCOPE)
            || !result.getGrantedScopes().contains(FREE_BUSY_SCOPE)) {
            clearCredentials();
            clearPendingRequest();
            call.reject("Both Calendar event access and availability access are required.", "SCOPE_DENIED");
            return;
        }

        try {
            storeToken(token);
        } catch (Exception error) {
            clearCredentials();
            clearPendingRequest();
            call.reject("Calendar authorization could not be secured on this device.", "SECURE_STORAGE_ERROR", error);
            return;
        }

        preferences().edit().putBoolean("connected", true).apply();
        String path = pendingPath;
        String method = pendingMethod;
        String body = pendingBody;
        clearPendingRequest();

        if (path == null) {
            JSObject resultObject = new JSObject();
            resultObject.put("connected", true);
            call.resolve(resultObject);
        } else {
            executeRequest(call, path, method, body, token);
        }
    }

    private void executeRequest(PluginCall call, String path, String method, String body, String token) {
        executor.execute(() -> {
            try {
                RequestBody requestBody = body == null || body.isEmpty()
                    ? null
                    : RequestBody.create(body, JSON_MEDIA_TYPE);
                Request.Builder requestBuilder = new Request.Builder()
                    .url(new URL(API_BASE + path))
                    .header("Authorization", "Bearer " + token)
                    .header("Accept", "application/json");

                if ("GET".equals(method)) {
                    requestBuilder.get();
                } else if ("DELETE".equals(method)) {
                    requestBuilder.delete();
                } else {
                    requestBuilder.method(method, requestBody);
                }

                try (Response response = httpClient.newCall(requestBuilder.build()).execute()) {
                    ResponseBody responseContent = response.body();
                    String responseBody = responseContent == null ? "" : responseContent.string();
                    int statusCode = response.code();
                    if (statusCode == 401) {
                        clearCredentials();
                    }

                    JSObject result = new JSObject();
                    result.put("status", statusCode);
                    result.put("body", responseBody);
                    getActivity().runOnUiThread(() -> call.resolve(result));
                }
            } catch (IOException error) {
                getActivity().runOnUiThread(() ->
                    call.reject("Google Calendar could not be reached. Check your connection and try again.", "NETWORK_ERROR", error)
                );
            } catch (Exception error) {
                getActivity().runOnUiThread(() ->
                    call.reject("The Google Calendar request failed.", "REQUEST_FAILED", error)
                );
            }
        });
    }

    private static boolean isAllowedRequest(String path, String method, String body) {
        if (path == null || path.length() > 4096 || path.contains("://")
            || path.contains("\r") || path.contains("\n") || path.contains("..")
            || !(path.startsWith("/calendar/v3/calendars/primary/events")
                || path.equals("/calendar/v3/freeBusy"))) {
            return false;
        }

        if (!("GET".equals(method) || "POST".equals(method)
            || "PATCH".equals(method) || "DELETE".equals(method))) {
            return false;
        }

        return body == null || body.length() <= 1000000;
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private String getCachedToken() throws Exception {
        SharedPreferences values = preferences();
        long expiresAt = values.getLong("expires_at", 0L);
        if (expiresAt <= System.currentTimeMillis()) {
            clearCredentials();
            return null;
        }

        String encryptedValue = values.getString("token", null);
        if (encryptedValue == null) {
            return null;
        }

        byte[] encrypted = Base64.decode(encryptedValue, Base64.NO_WRAP);
        byte[] iv = Arrays.copyOfRange(encrypted, 0, 12);
        byte[] ciphertext = Arrays.copyOfRange(encrypted, 12, encrypted.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    private void storeToken(String token) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
        byte[] encrypted = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, encrypted, 0, iv.length);
        System.arraycopy(ciphertext, 0, encrypted, iv.length, ciphertext.length);

        preferences().edit()
            .putString("token", Base64.encodeToString(encrypted, Base64.NO_WRAP))
            .putLong("expires_at", System.currentTimeMillis() + TOKEN_LIFETIME_MS)
            .apply();
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEYSTORE_ALIAS, null);
        }

        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore"
        );
        generator.init(new KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    private void clearCredentials() {
        preferences().edit().clear().apply();
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
                keyStore.deleteEntry(KEYSTORE_ALIAS);
            }
        } catch (Exception error) {
            android.util.Log.e("GoogleCalendarPlugin", "Unable to clear the Calendar encryption key.", error);
        }
    }

    private void clearPendingRequest() {
        pendingPath = null;
        pendingMethod = null;
        pendingBody = null;
    }
}
