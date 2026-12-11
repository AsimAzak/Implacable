package com.shipfu.app;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.text.InputType;
import android.util.Base64;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONObject;

@CapacitorPlugin(name = "OpenAI")
public class OpenAIPlugin extends Plugin {
    private static final String API_URL = "https://api.openai.com/v1/responses";
    private static final String PREFERENCES = "shipfu_openai";
    private static final String KEYSTORE_ALIAS = "shipfu-openai-api-key";
    private static final String JSON_MEDIA_TYPE = "application/json; charset=utf-8";
    private static final int MAX_REQUEST_LENGTH = 1000000;
    private static final int MAX_KEY_LENGTH = 1024;
    private static final MediaType JSON = MediaType.get(JSON_MEDIA_TYPE);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final OkHttpClient httpClient = new OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .followRedirects(false)
        .build();
    private boolean keyDialogOpen;

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("configured", preferences().contains("api_key"));
        call.resolve(result);
    }

    @PluginMethod
    public void configureApiKey(PluginCall call) {
        getActivity().runOnUiThread(() -> showApiKeyDialog(call));
    }

    @PluginMethod
    public void clearApiKey(PluginCall call) {
        try {
            preferences().edit().remove("api_key").apply();
            deleteKeystoreKey();
            JSObject result = new JSObject();
            result.put("configured", false);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Secure API key storage could not be cleared.", "SECURE_STORAGE_ERROR");
        }
    }

    @PluginMethod
    public void createResponse(PluginCall call) {
        String body = call.getString("body");
        String requestId = call.getString("requestId");
        if (body == null || body.isEmpty() || body.length() > MAX_REQUEST_LENGTH
            || requestId == null || !requestId.matches("[A-Za-z0-9_-]{1,100}")) {
            call.reject("The AI request is invalid or too large.", "INVALID_REQUEST");
            return;
        }

        executor.execute(() -> executeResponse(call, body, requestId));
    }

    private void showApiKeyDialog(PluginCall call) {
        if (keyDialogOpen) {
            call.reject("API key setup is already open.", "BUSY");
            return;
        }

        keyDialogOpen = true;
        EditText keyInput = new EditText(getContext());
        keyInput.setSingleLine(true);
        keyInput.setHint("OpenAI API key");
        keyInput.setInputType(
            InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        );
        keyInput.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);

        LinearLayout container = new LinearLayout(getContext());
        int padding = (int) (20 * getContext().getResources().getDisplayMetrics().density);
        container.setPadding(padding, 0, padding, 0);
        container.addView(keyInput);

        AlertDialog dialog = new AlertDialog.Builder(getActivity())
            .setTitle("Secure OpenAI API key")
            .setMessage("The key stays on this device and is encrypted with Android Keystore.")
            .setView(container)
            .setPositiveButton("Save key", null)
            .setNegativeButton("Cancel", (unused, which) -> {
                keyDialogOpen = false;
                call.reject("API key setup was cancelled.", "CANCELLED");
            })
            .setCancelable(false)
            .create();

        dialog.setOnShowListener(unused -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            .setOnClickListener(view -> {
                String apiKey = keyInput.getText().toString().trim();
                if (apiKey.length() < 20 || apiKey.length() > MAX_KEY_LENGTH
                    || apiKey.matches(".*\\s+.*")) {
                    keyInput.setError("Enter a valid API key without spaces.");
                    return;
                }

                try {
                    storeApiKey(apiKey);
                    keyInput.setText("");
                    keyDialogOpen = false;
                    JSObject result = new JSObject();
                    result.put("configured", true);
                    call.resolve(result);
                    dialog.dismiss();
                } catch (Exception error) {
                    keyInput.setText("");
                    keyDialogOpen = false;
                    call.reject("The API key could not be secured on this device.", "SECURE_STORAGE_ERROR");
                    dialog.dismiss();
                }
            }));

        dialog.setOnDismissListener(unused -> {
            ((InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE))
                .hideSoftInputFromWindow(keyInput.getWindowToken(), 0);
            keyInput.setText("");
        });
        dialog.show();
        keyInput.requestFocus();
        dialog.getWindow().setSoftInputMode(
            android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
        );
    }

    private void executeResponse(PluginCall call, String body, String requestId) {
        try {
            String apiKey = readApiKey();
            if (apiKey == null) {
                rejectOnUiThread(call, "Add an OpenAI API key in Implacable settings.", "API_KEY_MISSING");
                return;
            }

            Request request = new Request.Builder()
                .url(API_URL)
                .header("Authorization", "Bearer " + apiKey)
                .header("Accept", "text/event-stream, application/json")
                .post(RequestBody.create(body, JSON))
                .build();

            try (Response response = httpClient.newCall(request).execute()) {
                ResponseBody responseBody = response.body();
                String contentType = response.header("Content-Type", "");
                String responseText;

                if (!response.isSuccessful()) {
                    responseText = responseBody == null ? "" : responseBody.string();
                } else if (contentType.contains("text/event-stream")) {
                    responseText = readResponseStream(responseBody, requestId);
                } else {
                    responseText = responseBody == null ? "" : responseBody.string();
                }

                JSObject result = new JSObject();
                result.put("status", response.code());
                result.put("body", responseText);
                resolveOnUiThread(call, result);
            }
        } catch (IOException error) {
            rejectOnUiThread(
                call,
                "Implacable could not reach OpenAI. Check your connection and try again.",
                "NETWORK_ERROR"
            );
        } catch (Exception error) {
            rejectOnUiThread(call, "Implacable could not complete that AI request.", "REQUEST_FAILED");
        }
    }

    private String readResponseStream(ResponseBody body, String requestId) throws Exception {
        if (body == null) {
            throw new IOException("The OpenAI response stream was empty.");
        }

        String eventName = "";
        StringBuilder eventData = new StringBuilder();
        String completedResponse = null;
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(body.byteStream(), StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isEmpty()) {
                    completedResponse = processStreamEvent(
                        eventName,
                        eventData.toString(),
                        requestId,
                        completedResponse
                    );
                    eventName = "";
                    eventData.setLength(0);
                    continue;
                }

                if (line.startsWith("event:")) {
                    eventName = line.substring(6).trim();
                } else if (line.startsWith("data:")) {
                    if (eventData.length() > 0) {
                        eventData.append('\n');
                    }
                    eventData.append(line.substring(5).trim());
                }
            }
        }

        if (completedResponse == null) {
            throw new IOException("The OpenAI response stream ended before completion.");
        }
        return completedResponse;
    }

    private String processStreamEvent(
        String eventName,
        String data,
        String requestId,
        String completedResponse
    ) throws Exception {
        if (data.isEmpty() || "[DONE]".equals(data)) {
            return completedResponse;
        }

        JSONObject event = new JSONObject(data);
        String type = event.optString("type", eventName);
        if ("response.output_text.delta".equals(type)) {
            String delta = event.optString("delta", "");
            if (!delta.isEmpty()) {
                JSObject update = new JSObject();
                update.put("requestId", requestId);
                update.put("delta", delta);
                getActivity().runOnUiThread(() -> notifyListeners("responseDelta", update));
            }
        } else if ("response.completed".equals(type) || "response.failed".equals(type)) {
            JSONObject response = event.optJSONObject("response");
            if (response != null) {
                return response.toString();
            }
        } else if ("error".equals(type)) {
            throw new IOException("The OpenAI response stream reported an error.");
        }
        return completedResponse;
    }

    private void storeApiKey(String apiKey) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] encryptedValue = cipher.doFinal(apiKey.getBytes(StandardCharsets.UTF_8));
        byte[] packed = new byte[iv.length + encryptedValue.length];
        System.arraycopy(iv, 0, packed, 0, iv.length);
        System.arraycopy(encryptedValue, 0, packed, iv.length, encryptedValue.length);
        preferences().edit()
            .putString("api_key", Base64.encodeToString(packed, Base64.NO_WRAP))
            .apply();
    }

    private String readApiKey() throws Exception {
        String stored = preferences().getString("api_key", null);
        if (stored == null) {
            return null;
        }

        byte[] packed = Base64.decode(stored, Base64.NO_WRAP);
        if (packed.length <= 12) {
            throw new IOException("The encrypted API key is invalid.");
        }

        byte[] iv = Arrays.copyOfRange(packed, 0, 12);
        byte[] encryptedValue = Arrays.copyOfRange(packed, 12, packed.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encryptedValue), StandardCharsets.UTF_8);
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

    private void deleteKeystoreKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
            keyStore.deleteEntry(KEYSTORE_ALIAS);
        }
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private void resolveOnUiThread(PluginCall call, JSObject result) {
        getActivity().runOnUiThread(() -> call.resolve(result));
    }

    private void rejectOnUiThread(PluginCall call, String message, String code) {
        getActivity().runOnUiThread(() -> call.reject(message, code));
    }
}
