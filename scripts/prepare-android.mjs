import fs from 'node:fs';
import path from 'node:path';

const APP_VERSION = '1.1.0';
const VERSION_CODE = 11;
const MIN_SDK = 24;
const COMPILE_SDK = 36;
const TARGET_SDK = 36;
const PLAY_BILLING_VERSION = '8.0.0';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const groovyPath = path.resolve('android/app/build.gradle');
const ktsPath = path.resolve('android/app/build.gradle.kts');
const variablesPath = path.resolve('android/variables.gradle');
const stringsXmlPath = path.resolve('android/app/src/main/res/values/strings.xml');
const proguardPath = path.resolve('android/app/proguard-rules.pro');
const pluginsJsonPath = path.resolve('android/app/src/main/assets/capacitor.plugins.json');

if (!fs.existsSync(manifestPath)) {
  throw new Error('Android manifest missing. Run npx cap add android and npx cap sync android first.');
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
for (const permission of [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.BLUETOOTH',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'com.android.vending.BILLING',
]) {
  if (!manifest.includes(`android:name="${permission}"`)) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, match => `${match}\n    <uses-permission android:name="${permission}" />`);
  }
}
for (const feature of [
  'android.hardware.microphone',
  'android.hardware.camera',
]) {
  if (!manifest.includes(`android:name="${feature}"`)) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, match => `${match}\n    <uses-feature android:name="${feature}" android:required="false" />`);
  }
}
// Enable Android Picture-in-Picture (PiP) on MainActivity so broadcasts stay alive in a mini-window when opening another app/notification
manifest = manifest.replace(/<activity\b([^>]*android:name="[^"]*MainActivity"[^>]*)>/, (fullTag, attrs) => {
  let updated = fullTag;
  if (!attrs.includes('android:supportsPictureInPicture')) {
    updated = updated.replace('<activity', '<activity android:supportsPictureInPicture="true"');
  }
  if (!attrs.includes('android:resizeableActivity')) {
    updated = updated.replace('<activity', '<activity android:resizeableActivity="true"');
  }
  if (attrs.includes('android:configChanges=')) {
    updated = updated.replace(/android:configChanges="([^"]*)"/, (_m, existing) => {
      const parts = new Set(String(existing).split('|').map(s => s.trim()).filter(Boolean));
      for (const req of ['orientation', 'keyboardHidden', 'keyboard', 'screenSize', 'smallestScreenSize', 'screenLayout', 'locale']) {
        parts.add(req);
      }
      return `android:configChanges="${Array.from(parts).join('|')}"`;
    });
  } else {
    updated = updated.replace('<activity', '<activity android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|locale"');
  }
  if (!attrs.includes('android:windowSoftInputMode')) {
    updated = updated.replace('<activity', '<activity android:windowSoftInputMode="adjustNothing"');
  } else {
    updated = updated.replace(/android:windowSoftInputMode="[^"]*"/, 'android:windowSoftInputMode="adjustNothing"');
  }
  return updated;
});
fs.writeFileSync(manifestPath, manifest);

// Ensure Android MainActivity:
// 1) Registers FirebaseAuthenticationPlugin BEFORE super.onCreate.
// 2) Requests runtime RECORD_AUDIO, CAMERA, and Android 13+ POST_NOTIFICATIONS permissions.
// 3) Exposes window.PardaisAndroidBridge for native OS Device Notifications + Picture-in-Picture mini-window!
const mainActivityPath = path.resolve('android/app/src/main/java/com/pardaisparty/app/MainActivity.java');
if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.pardaisparty.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.View;
import android.webkit.JavascriptInterface;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int MEDIA_PERMISSION_REQ_CODE = 1042;
    private static final String NOTIF_CHANNEL_ID = "pardais_party_alerts";
    private volatile boolean liveSessionActive = false;
    private volatile String liveSessionTitle = "Pardais Party Live";
    private int lastReportedKbDp = -1;
    private PardaisPlayBilling playBilling;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FirebaseAuthenticationPlugin.class);
        super.onCreate(savedInstanceState);
        createAlertNotificationChannel();
        ensureRuntimeMediaPermissions();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new PardaisAndroidBridge(), "PardaisAndroidBridge");
            playBilling = new PardaisPlayBilling(this, this.bridge.getWebView());
            this.bridge.getWebView().addJavascriptInterface(playBilling, "PardaisPlayBilling");
        }
        setupKeyboardHeightObserver();
    }

    @Override
    public void onDestroy() {
        if (playBilling != null) {
            playBilling.destroy();
            playBilling = null;
        }
        super.onDestroy();
    }

    private void emitKeyboardHeightToWeb(int kbPx) {
        final float density = getResources().getDisplayMetrics().density;
        final int kbDp = kbPx > 0 && density > 0f ? Math.round(kbPx / density) : 0;
        if (kbDp == lastReportedKbDp) return;
        lastReportedKbDp = kbDp;
        if (this.bridge != null && this.bridge.getWebView() != null) {
            final String js = "window.__PP_NATIVE_KB_HEIGHT__=" + kbDp
                + ";document.documentElement.style.setProperty('--pp-kb-offset','" + kbDp + "px');"
                + "window.dispatchEvent(new CustomEvent('pardais:keyboard-height',{detail:{height:" + kbDp + "}}));";
            runOnUiThread(() -> this.bridge.getWebView().evaluateJavascript(js, null));
        }
    }

    private void setupKeyboardHeightObserver() {
        final View decor = getWindow() != null ? getWindow().getDecorView() : null;
        if (decor == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            int imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            int navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
            int effective = Math.max(0, imeBottom - navBottom);
            emitKeyboardHeightToWeb(effective > 80 ? effective : 0);
            return ViewCompat.onApplyWindowInsets(v, insets);
        });
        decor.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            Rect r = new Rect();
            decor.getWindowVisibleDisplayFrame(r);
            int totalH = decor.getRootView().getHeight();
            int diff = totalH - r.bottom;
            if (diff > totalH * 0.16) {
                emitKeyboardHeightToWeb(diff);
            } else if (lastReportedKbDp > 0 && diff < totalH * 0.1) {
                emitKeyboardHeightToWeb(0);
            }
        });
    }

    private void createAlertNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                NOTIF_CHANNEL_ID,
                "Pardais Party Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Live broadcasts, Party rooms, messages, gifts and account alerts.");
            channel.enableVibration(true);
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void ensureRuntimeMediaPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), MEDIA_PERMISSION_REQ_CODE);
        }
    }

    private boolean triggerNativePictureInPicture() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            try {
                PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(9, 16));
                enterPictureInPictureMode(builder.build());
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }
        return false;
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (liveSessionActive) {
            triggerNativePictureInPicture();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            final String js = "window.dispatchEvent(new CustomEvent('pardais:pip-change',{detail:{inPip:" + (isInPictureInPictureMode ? "true" : "false") + "}}));";
            runOnUiThread(() -> this.bridge.getWebView().evaluateJavascript(js, null));
        }
    }

    private class PardaisAndroidBridge {
        @JavascriptInterface
        public void setLiveSessionActive(boolean active, String title) {
            liveSessionActive = active;
            if (title != null && !title.trim().isEmpty()) {
                liveSessionTitle = title.trim();
            }
        }

        @JavascriptInterface
        public boolean enterPictureInPicture() {
            final boolean[] ok = new boolean[]{false};
            runOnUiThread(() -> ok[0] = triggerNativePictureInPicture());
            return true;
        }

        @JavascriptInterface
        public boolean showSystemNotification(String title, String body, String tag, String actionType, String actionTarget) {
            try {
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
                Intent intent = new Intent(MainActivity.this, MainActivity.class);
                intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent pi = PendingIntent.getActivity(
                    MainActivity.this,
                    (int) (System.currentTimeMillis() & 0xffff),
                    intent,
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT
                );
                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, NOTIF_CHANNEL_ID)
                    .setSmallIcon(getApplicationInfo().icon)
                    .setContentTitle(title != null && !title.isEmpty() ? title : "Pardais Party")
                    .setContentText(body != null ? body : "")
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setContentIntent(pi);
                NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager != null) {
                    manager.notify((tag != null ? tag.hashCode() : (int) System.currentTimeMillis()), builder.build());
                    return true;
                }
            } catch (Exception ignored) {
                return false;
            }
            return false;
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource);

  // Generate official Google Play Billing Library v8 (8.0.0) bridge class alongside MainActivity.java
  const playBillingPath = path.resolve('android/app/src/main/java/com/pardaisparty/app/PardaisPlayBilling.java');
  const playBillingSource = `package com.pardaisparty.app;

import android.app.Activity;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ConsumeParams;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryProductDetailsResult;
import com.android.billingclient.api.QueryPurchasesParams;
import com.android.billingclient.api.UnfetchedProduct;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

public class PardaisPlayBilling implements PurchasesUpdatedListener {
    private final Activity activity;
    private final WebView webView;
    private final BillingClient billingClient;
    private final Map<String, ProductDetails> productCache = new ConcurrentHashMap<>();
    private final Object connectLock = new Object();
    private final List<Runnable> pendingReadyCallbacks = new ArrayList<>();
    private volatile boolean isConnecting = false;

    public PardaisPlayBilling(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        this.billingClient = BillingClient.newBuilder(activity)
            .setListener(this)
            .enablePendingPurchases(
                PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()
            )
            .enableAutoServiceReconnection()
            .build();
    }

    public void destroy() {
        try {
            if (billingClient.isReady()) {
                billingClient.endConnection();
            }
        } catch (Exception ignored) {}
    }

    private void emitEvent(JSONObject detail) {
        if (webView == null || activity == null) return;
        final String js = "window.dispatchEvent(new CustomEvent('pardais:play-billing-event',{detail:" + detail.toString() + "}));";
        activity.runOnUiThread(() -> webView.evaluateJavascript(js, null));
    }

    private void withBillingReady(Runnable onReady, Runnable onFailed) {
        if (billingClient.isReady()) {
            onReady.run();
            return;
        }
        boolean shouldStart = false;
        synchronized (connectLock) {
            pendingReadyCallbacks.add(onReady);
            if (!isConnecting) {
                isConnecting = true;
                shouldStart = true;
            }
        }
        if (!shouldStart) return;

        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult billingResult) {
                List<Runnable> callbacks;
                synchronized (connectLock) {
                    isConnecting = false;
                    callbacks = new ArrayList<>(pendingReadyCallbacks);
                    pendingReadyCallbacks.clear();
                }
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    for (Runnable cb : callbacks) {
                        cb.run();
                    }
                } else if (onFailed != null) {
                    onFailed.run();
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                synchronized (connectLock) {
                    isConnecting = false;
                }
            }
        });
    }

    private JSONObject serializePurchase(Purchase purchase) {
        JSONObject obj = new JSONObject();
        try {
            String state = "UNSPECIFIED";
            if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                state = "PURCHASED";
            } else if (purchase.getPurchaseState() == Purchase.PurchaseState.PENDING) {
                state = "PENDING";
            }
            List<String> products = purchase.getProducts();
            String productId = (products != null && !products.isEmpty()) ? products.get(0) : "";
            obj.put("state", state);
            obj.put("productId", productId);
            obj.put("purchaseToken", purchase.getPurchaseToken() != null ? purchase.getPurchaseToken() : "");
            obj.put("orderId", purchase.getOrderId() != null ? purchase.getOrderId() : "");
            obj.put("packageName", purchase.getPackageName() != null ? purchase.getPackageName() : activity.getPackageName());
            obj.put("purchaseTime", purchase.getPurchaseTime());
        } catch (Exception ignored) {}
        return obj;
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult billingResult, @Nullable List<Purchase> purchases) {
        int code = billingResult.getResponseCode();
        if (code == BillingClient.BillingResponseCode.OK && purchases != null) {
            for (Purchase p : purchases) {
                try {
                    JSONObject event = new JSONObject();
                    event.put("type", "purchase_updated");
                    event.put("purchase", serializePurchase(p));
                    emitEvent(event);
                } catch (Exception ignored) {}
            }
            return;
        }
        if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
            try {
                JSONObject event = new JSONObject();
                event.put("type", "purchase_canceled");
                event.put("responseCode", code);
                event.put("debugMessage", billingResult.getDebugMessage());
                emitEvent(event);
            } catch (Exception ignored) {}
            return;
        }
        if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) {
            queryUnconsumedPurchases();
            return;
        }
        try {
            JSONObject event = new JSONObject();
            event.put("type", "purchase_error");
            event.put("responseCode", code);
            event.put("debugMessage", billingResult.getDebugMessage());
            emitEvent(event);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return true;
    }

    @JavascriptInterface
    public String getPackageName() {
        return activity.getPackageName();
    }

    @JavascriptInterface
    public void queryProducts(String productIdsJson) {
        List<QueryProductDetailsParams.Product> productList = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(productIdsJson != null ? productIdsJson : "[]");
            for (int i = 0; i < arr.length(); i++) {
                String pid = arr.optString(i, "").trim();
                if (!pid.isEmpty()) {
                    productList.add(
                        QueryProductDetailsParams.Product.newBuilder()
                            .setProductId(pid)
                            .setProductType(BillingClient.ProductType.INAPP)
                            .build()
                    );
                }
            }
        } catch (Exception ignored) {}

        if (productList.isEmpty()) {
            try {
                JSONObject event = new JSONObject();
                event.put("type", "products");
                event.put("ok", true);
                event.put("products", new JSONArray());
                emitEvent(event);
            } catch (Exception ignored) {}
            return;
        }

        withBillingReady(() -> {
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(productList)
                .build();
            billingClient.queryProductDetailsAsync(params, (billingResult, queryProductDetailsResult) -> {
                try {
                    JSONObject event = new JSONObject();
                    event.put("type", "products");
                    boolean ok = billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK;
                    event.put("ok", ok);
                    event.put("responseCode", billingResult.getResponseCode());
                    event.put("debugMessage", billingResult.getDebugMessage());
                    JSONArray out = new JSONArray();
                    List<ProductDetails> productDetailsList = queryProductDetailsResult != null
                        ? queryProductDetailsResult.getProductDetailsList()
                        : null;
                    if (ok && productDetailsList != null) {
                        for (ProductDetails pd : productDetailsList) {
                            productCache.put(pd.getProductId(), pd);
                            ProductDetails.OneTimePurchaseOfferDetails offer = pd.getOneTimePurchaseOfferDetails();
                            JSONObject item = new JSONObject();
                            item.put("productId", pd.getProductId());
                            item.put("title", pd.getTitle() != null ? pd.getTitle() : pd.getName());
                            item.put("description", pd.getDescription() != null ? pd.getDescription() : "");
                            item.put("formattedPrice", offer != null && offer.getFormattedPrice() != null ? offer.getFormattedPrice() : "");
                            item.put("priceAmountMicros", offer != null ? offer.getPriceAmountMicros() : 0L);
                            item.put("priceCurrencyCode", offer != null && offer.getPriceCurrencyCode() != null ? offer.getPriceCurrencyCode() : "PKR");
                            out.put(item);
                        }
                    }
                    JSONArray unfetchedOut = new JSONArray();
                    List<UnfetchedProduct> unfetchedList = queryProductDetailsResult != null
                        ? queryProductDetailsResult.getUnfetchedProductList()
                        : null;
                    if (unfetchedList != null) {
                        for (UnfetchedProduct unfetched : unfetchedList) {
                            JSONObject u = new JSONObject();
                            u.put("productId", unfetched.getProductId() != null ? unfetched.getProductId() : "");
                            u.put("productType", unfetched.getProductType() != null ? unfetched.getProductType() : "");
                            u.put("statusCode", unfetched.getStatusCode());
                            unfetchedOut.put(u);
                        }
                    }
                    event.put("products", out);
                    event.put("unfetchedProducts", unfetchedOut);
                    emitEvent(event);
                } catch (Exception ignored) {}
            });
        }, () -> {
            try {
                JSONObject event = new JSONObject();
                event.put("type", "products");
                event.put("ok", false);
                event.put("debugMessage", "Google Play Billing service could not connect.");
                event.put("products", new JSONArray());
                emitEvent(event);
            } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public void launchPurchase(String productId, String obfuscatedAccountId) {
        final String pid = productId != null ? productId.trim() : "";
        final String accountId = obfuscatedAccountId != null ? obfuscatedAccountId.trim() : "";
        if (pid.isEmpty()) return;

        withBillingReady(() -> {
            ProductDetails cached = productCache.get(pid);
            if (cached != null) {
                launchWithDetails(cached, accountId);
                return;
            }
            QueryProductDetailsParams.Product single = QueryProductDetailsParams.Product.newBuilder()
                .setProductId(pid)
                .setProductType(BillingClient.ProductType.INAPP)
                .build();
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(Collections.singletonList(single))
                .build();
            billingClient.queryProductDetailsAsync(params, (billingResult, queryProductDetailsResult) -> {
                List<ProductDetails> list = queryProductDetailsResult != null
                    ? queryProductDetailsResult.getProductDetailsList()
                    : null;
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK && list != null && !list.isEmpty()) {
                    ProductDetails pd = list.get(0);
                    productCache.put(pd.getProductId(), pd);
                    launchWithDetails(pd, accountId);
                } else {
                    try {
                        JSONObject event = new JSONObject();
                        event.put("type", "purchase_error");
                        event.put("responseCode", billingResult.getResponseCode());
                        event.put("debugMessage", "Product " + pid + " is not available on Google Play yet.");
                        emitEvent(event);
                    } catch (Exception ignored) {}
                }
            });
        }, () -> {
            try {
                JSONObject event = new JSONObject();
                event.put("type", "purchase_error");
                event.put("responseCode", BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE);
                event.put("debugMessage", "Google Play Billing service unavailable.");
                emitEvent(event);
            } catch (Exception ignored) {}
        });
    }

    private void launchWithDetails(ProductDetails pd, String obfuscatedAccountId) {
        activity.runOnUiThread(() -> {
            BillingFlowParams.ProductDetailsParams pdParams = BillingFlowParams.ProductDetailsParams.newBuilder()
                .setProductDetails(pd)
                .build();
            BillingFlowParams.Builder flowBuilder = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(Collections.singletonList(pdParams));
            if (obfuscatedAccountId != null && !obfuscatedAccountId.isEmpty()) {
                flowBuilder.setObfuscatedAccountId(obfuscatedAccountId);
            }
            BillingResult result = billingClient.launchBillingFlow(activity, flowBuilder.build());
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                try {
                    JSONObject event = new JSONObject();
                    event.put("type", "purchase_error");
                    event.put("responseCode", result.getResponseCode());
                    event.put("debugMessage", result.getDebugMessage());
                    emitEvent(event);
                } catch (Exception ignored) {}
            }
        });
    }

    @JavascriptInterface
    public void queryUnconsumedPurchases() {
        withBillingReady(() -> {
            QueryPurchasesParams params = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build();
            billingClient.queryPurchasesAsync(params, (billingResult, purchases) -> {
                try {
                    JSONObject event = new JSONObject();
                    event.put("type", "unconsumed_purchases");
                    boolean ok = billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK;
                    event.put("ok", ok);
                    JSONArray out = new JSONArray();
                    if (ok && purchases != null) {
                        for (Purchase p : purchases) {
                            out.put(serializePurchase(p));
                        }
                    }
                    event.put("purchases", out);
                    emitEvent(event);
                } catch (Exception ignored) {}
            });
        }, () -> {
            try {
                JSONObject event = new JSONObject();
                event.put("type", "unconsumed_purchases");
                event.put("ok", false);
                event.put("purchases", new JSONArray());
                emitEvent(event);
            } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public void consumePurchase(String purchaseToken) {
        final String token = purchaseToken != null ? purchaseToken.trim() : "";
        if (token.isEmpty()) return;
        withBillingReady(() -> {
            ConsumeParams consumeParams = ConsumeParams.newBuilder()
                .setPurchaseToken(token)
                .build();
            billingClient.consumeAsync(consumeParams, (billingResult, outToken) -> {
                try {
                    JSONObject event = new JSONObject();
                    event.put("type", "purchase_consumed");
                    event.put("purchaseToken", outToken != null ? outToken : token);
                    event.put("ok", billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK);
                    event.put("responseCode", billingResult.getResponseCode());
                    event.put("debugMessage", billingResult.getDebugMessage());
                    emitEvent(event);
                } catch (Exception ignored) {}
            });
        }, () -> {
            try {
                JSONObject event = new JSONObject();
                event.put("type", "purchase_consumed");
                event.put("purchaseToken", token);
                event.put("ok", false);
                event.put("responseCode", BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE);
                emitEvent(event);
            } catch (Exception ignored) {}
        });
    }
}
`;
  fs.writeFileSync(playBillingPath, playBillingSource);
}

const gradlePath = fs.existsSync(groovyPath) ? groovyPath : ktsPath;
if (!fs.existsSync(gradlePath)) {
  throw new Error('Android app Gradle file missing after Capacitor sync.');
}
let appGradle = fs.readFileSync(gradlePath, 'utf8');

if (gradlePath.endsWith('.kts')) {
  appGradle = appGradle
    .replace(/versionCode\s*=\s*\d+/, `versionCode = ${VERSION_CODE}`)
    .replace(/versionName\s*=\s*["'][^"']*["']/, `versionName = "${APP_VERSION}"`)
    .replace(/minSdk\s*=\s*\d+/, `minSdk = ${MIN_SDK}`)
    .replace(/compileSdk\s*=\s*\d+/, `compileSdk = ${COMPILE_SDK}`);
  if (/com\.android\.billingclient:billing:[^"'\s)]+/.test(appGradle)) {
    appGradle = appGradle.replace(
      /com\.android\.billingclient:billing:[^"'\s)]+/g,
      `com.android.billingclient:billing:${PLAY_BILLING_VERSION}`,
    );
  } else {
    appGradle = appGradle.replace(
      /(dependencies\s*\{)/,
      `$1\n    implementation("com.android.billingclient:billing:${PLAY_BILLING_VERSION}")`,
    );
  }
} else {
  appGradle = appGradle
    .replace(/versionCode\s+\d+/, `versionCode ${VERSION_CODE}`)
    .replace(/versionName\s+["'][^"']*["']/, `versionName '${APP_VERSION}'`)
    .replace(/minSdkVersion\s+\d+/, `minSdkVersion ${MIN_SDK}`);
  if (/com\.android\.billingclient:billing:[^"'\s)]+/.test(appGradle)) {
    appGradle = appGradle.replace(
      /com\.android\.billingclient:billing:[^"'\s)]+/g,
      `com.android.billingclient:billing:${PLAY_BILLING_VERSION}`,
    );
  } else {
    appGradle = appGradle.replace(
      /(dependencies\s*\{)/,
      `$1\n    implementation 'com.android.billingclient:billing:${PLAY_BILLING_VERSION}'`,
    );
  }
  if (!appGradle.includes('signingConfigs') && /buildTypes\s*\{/.test(appGradle)) {
    const signingBlock = `signingConfigs {
        release {
            if (System.getenv("RELEASE_STORE_FILE")) {
                storeFile file(System.getenv("RELEASE_STORE_FILE"))
                storePassword System.getenv("RELEASE_STORE_PASSWORD")
                keyAlias System.getenv("RELEASE_KEY_ALIAS")
                keyPassword System.getenv("RELEASE_KEY_PASSWORD")
                enableV1Signing true
                enableV2Signing true
            }
        }
    }
    buildTypes {`;
    appGradle = appGradle.replace(/buildTypes\s*\{/, signingBlock);
  }
  if (!appGradle.includes('signingConfig signingConfigs.release') && /release\s*\{/.test(appGradle)) {
    appGradle = appGradle.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      `$1\n            if (System.getenv("RELEASE_STORE_FILE")) {\n                signingConfig signingConfigs.release\n            }`,
    );
  }
  if (!appGradle.includes('com.google.gms.google-services')) {
    appGradle += `\napply plugin: 'com.google.gms.google-services'\n`;
  }
}

if (!new RegExp(`versionCode\\s*(?:=)?\\s*${VERSION_CODE}\\b`).test(appGradle) ||
    !new RegExp(`versionName\\s*(?:=)?\\s*["']${APP_VERSION}["']`).test(appGradle)) {
  throw new Error(`Could not set Android version ${APP_VERSION} / code ${VERSION_CODE}.`);
}
if (!appGradle.includes(`com.android.billingclient:billing:${PLAY_BILLING_VERSION}`)) {
  throw new Error(`Could not enforce Play Billing Library ${PLAY_BILLING_VERSION} in ${gradlePath}.`);
}
fs.writeFileSync(gradlePath, appGradle);

// Capacitor's generated Android project keeps SDK levels in variables.gradle.
// Set compile + target SDK 36 there so the app module and Capacitor plugins use one consistent SDK.
if (!fs.existsSync(variablesPath)) {
  throw new Error('android/variables.gradle is missing after Capacitor sync; cannot safely enforce SDK 36.');
}
let variables = fs.readFileSync(variablesPath, 'utf8');
function setGradleExtValue(source, key, value) {
  const isString = typeof value === 'string' && !/^(true|false|\d+)$/.test(value);
  const formatted = isString ? `'${value}'` : String(value);
  const patterns = [
    new RegExp(`(${key}\\s*=\\s*)[^\\n]+`),
    new RegExp(`(${key}\\s+)(?:true|false|\\d+|'[^']*'|"[^"]*")`),
  ];
  for (const pattern of patterns) {
    if (pattern.test(source)) return source.replace(pattern, `$1${formatted}`);
  }
  if (!/ext\s*\{/.test(source)) throw new Error(`Could not find Gradle ext block to add ${key}.`);
  return source.replace(/ext\s*\{/, match => `${match}\n    ${key} = ${formatted}`);
}
variables = setGradleExtValue(variables, 'minSdkVersion', MIN_SDK);
variables = setGradleExtValue(variables, 'compileSdkVersion', COMPILE_SDK);
variables = setGradleExtValue(variables, 'targetSdkVersion', TARGET_SDK);

// Capawesome Firebase Authentication Google Sign-In: align Credential Manager + Play Services Auth versions
variables = setGradleExtValue(variables, 'rgcfaIncludeGoogle', 'true');
variables = setGradleExtValue(variables, 'androidxCredentialsVersion', '1.3.0');
variables = setGradleExtValue(variables, 'androidxCredentialsPlayServicesAuthVersion', '1.3.0');
variables = setGradleExtValue(variables, 'librariesIdentityGoogleidVersion', '1.1.1');
fs.writeFileSync(variablesPath, variables);

const rootGoogleServicesPath = path.resolve('google-services.json');
const androidGoogleServicesPath = path.resolve('android/app/google-services.json');
const rootGradlePath = path.resolve('android/build.gradle');

if (!fs.existsSync(rootGoogleServicesPath)) {
  throw new Error('Root google-services.json is missing. Place Firebase Android google-services.json in repository root.');
}
const googleServices = JSON.parse(fs.readFileSync(rootGoogleServicesPath, 'utf8'));
const pardaisClient = Array.isArray(googleServices?.client)
  ? googleServices.client.find((entry) => entry?.client_info?.android_client_info?.package_name === 'com.pardaisparty.app')
  : null;
if (!pardaisClient) {
  throw new Error('google-services.json does not contain an Android client entry for com.pardaisparty.app.');
}
const webOAuthClient = Array.isArray(pardaisClient?.oauth_client)
  ? pardaisClient.oauth_client.find((entry) => Number(entry?.client_type) === 3 && entry?.client_id)
  : null;
if (!webOAuthClient?.client_id) {
  throw new Error('google-services.json is missing the Web OAuth client (client_type: 3) needed for Android Google Sign-In.');
}
fs.copyFileSync(rootGoogleServicesPath, androidGoogleServicesPath);

// Ensure R.string.default_web_client_id is always defined even before/alongside google-services plugin processing
if (fs.existsSync(stringsXmlPath)) {
  let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
  const webClientId = String(webOAuthClient.client_id).trim();
  if (stringsXml.includes('name="default_web_client_id"')) {
    stringsXml = stringsXml.replace(
      /<string name="default_web_client_id"[^>]*>[^<]*<\/string>/,
      `<string name="default_web_client_id" translatable="false">${webClientId}</string>`,
    );
  } else {
    stringsXml = stringsXml.replace(
      /<\/resources>/,
      `    <string name="default_web_client_id" translatable="false">${webClientId}</string>\n</resources>`,
    );
  }
  fs.writeFileSync(stringsXmlPath, stringsXml);
}

// Keep Capacitor + FirebaseAuthenticationPlugin + Google Play Billing classes intact in Release APK / Play Store AAB (R8/ProGuard)
const keepRules = `
# Pardais Party: Keep Capacitor plugins, Google Sign-In & Play Billing classes for Release APK and Play Store AAB
-keep class io.capawesome.capacitorjs.plugins.firebase.authentication.** { *; }
-keep class com.getcapacitor.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class androidx.credentials.** { *; }
-keep class com.android.billingclient.** { *; }
-keep class com.pardaisparty.app.PardaisPlayBilling { *; }
-keepclassmembers class com.pardaisparty.app.PardaisPlayBilling {
    @android.webkit.JavascriptInterface <methods>;
}
`;
if (fs.existsSync(proguardPath)) {
  const existingProguard = fs.readFileSync(proguardPath, 'utf8');
  if (!existingProguard.includes('com.android.billingclient')) {
    fs.writeFileSync(proguardPath, existingProguard + '\n' + keepRules);
  }
} else {
  fs.writeFileSync(proguardPath, keepRules.trimStart());
}

if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  if (!rootGradle.includes('com.google.gms:google-services')) {
    rootGradle = rootGradle.replace(
      /(dependencies\s*\{)/,
      "$1\n        classpath 'com.google.gms:google-services:4.4.2'",
    );
    fs.writeFileSync(rootGradlePath, rootGradle);
  }
}

// Verify Capacitor actually registered FirebaseAuthenticationPlugin in capacitor.plugins.json
if (fs.existsSync(pluginsJsonPath)) {
  const pluginsJson = JSON.parse(fs.readFileSync(pluginsJsonPath, 'utf8'));
  const hasFirebaseAuthPlugin = Array.isArray(pluginsJson) && pluginsJson.some(
    (entry) => String(entry?.classpath || '').includes('FirebaseAuthenticationPlugin'),
  );
  if (!hasFirebaseAuthPlugin) {
    throw new Error('FirebaseAuthenticationPlugin is missing from android/app/src/main/assets/capacitor.plugins.json. Ensure @capacitor-firebase/authentication is installed and run npx cap sync android.');
  }
}

for (const [key, expected] of [
  ['minSdkVersion', MIN_SDK],
  ['compileSdkVersion', COMPILE_SDK],
  ['targetSdkVersion', TARGET_SDK],
]) {
  const match = variables.match(new RegExp(`${key}\\s*(?:=)?\\s*(\\d+)`));
  if (!match || Number(match[1]) !== expected) {
    throw new Error(`${key} was not set to ${expected} in android/variables.gradle.`);
  }
}
console.log(
  `Android prepared: ${APP_VERSION} (code ${VERSION_CODE}), minSdk ${MIN_SDK}, compileSdk ${COMPILE_SDK}, targetSdk ${TARGET_SDK}, Play Billing ${PLAY_BILLING_VERSION}, FirebaseAuthenticationPlugin registered, google-services.json synced for com.pardaisparty.app (project ${googleServices?.project_info?.project_id || 'unknown'}).`,
);
