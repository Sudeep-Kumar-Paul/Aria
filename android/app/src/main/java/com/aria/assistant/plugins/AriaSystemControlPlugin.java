package com.aria.assistant.plugins;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.ContactsContract;
import android.telecom.TelecomManager;
import android.telephony.TelephonyManager;
import android.util.Log;
import android.view.KeyEvent;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AriaSystemControl")
public class AriaSystemControlPlugin extends Plugin {
    private static final String TAG = "AriaSystemControl";

    private static String lastIncomingNumber = null;
    private static String lastCallerName = null;
    private static boolean isCurrentlyRinging = false;
    private static boolean isCurrentlyOffHook = false;
    private static boolean isTorchOn = false;

    private BroadcastReceiver phoneStateReceiver;

    @Override
    public void load() {
        super.load();
        registerPhoneStateReceiver();
    }

    private void registerPhoneStateReceiver() {
        try {
            Context context = getContext();
            if (context == null) return;

            phoneStateReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context ctx, Intent intent) {
                    try {
                        String action = intent.getAction();
                        if (TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(action)) {
                            String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
                            String number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER);

                            if (TelephonyManager.EXTRA_STATE_RINGING.equals(state)) {
                                isCurrentlyRinging = true;
                                isCurrentlyOffHook = false;
                                if (number != null && !number.isEmpty()) {
                                    lastIncomingNumber = number;
                                    lastCallerName = resolveContactName(ctx, number);
                                }
                                Log.i(TAG, "Phone RINGING from: " + lastIncomingNumber + " (" + lastCallerName + ")");
                            } else if (TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)) {
                                isCurrentlyRinging = false;
                                isCurrentlyOffHook = true;
                                Log.i(TAG, "Phone OFFHOOK (Call in progress)");
                            } else if (TelephonyManager.EXTRA_STATE_IDLE.equals(state)) {
                                isCurrentlyRinging = false;
                                isCurrentlyOffHook = false;
                                lastIncomingNumber = null;
                                lastCallerName = null;
                                Log.i(TAG, "Phone IDLE");
                            }
                        }
                    } catch (Exception e) {
                        Log.w(TAG, "Error in phoneStateReceiver: " + e.getMessage());
                    }
                }
            };

            IntentFilter filter = new IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED);
            context.registerReceiver(phoneStateReceiver, filter);
        } catch (Exception e) {
            Log.w(TAG, "Could not register phone state receiver: " + e.getMessage());
        }
    }

    private String resolveContactName(Context ctx, String phoneNumber) {
        if (phoneNumber == null || phoneNumber.isEmpty() || ctx == null) return null;
        try {
            if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
                return null;
            }
            Uri uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(phoneNumber));
            ContentResolver resolver = ctx.getContentResolver();
            try (Cursor cursor = resolver.query(uri, new String[]{ContactsContract.PhoneLookup.DISPLAY_NAME}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIndex = cursor.getColumnIndex(ContactsContract.PhoneLookup.DISPLAY_NAME);
                    if (nameIndex != -1) {
                        return cursor.getString(nameIndex);
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not resolve contact name: " + e.getMessage());
        }
        return null;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // VOLUME CONTROL
    // ─────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void setVolume(PluginCall call) {
        try {
            Context ctx = getContext();
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("Audio service not available");
                return;
            }

            String streamStr = call.getString("stream", "media");
            int percent = call.getInt("levelPercent", 50);
            boolean showUI = call.getBoolean("showUI", true);

            int streamType = getStreamType(streamStr);
            int maxVol = am.getStreamMaxVolume(streamType);
            int targetVol = Math.round((percent / 100.0f) * maxVol);
            targetVol = Math.max(0, Math.min(targetVol, maxVol));

            int flags = showUI ? AudioManager.FLAG_SHOW_UI : 0;
            am.setStreamVolume(streamType, targetVol, flags);

            int actualVol = am.getStreamVolume(streamType);
            int actualPercent = Math.round(((float) actualVol / maxVol) * 100);

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("stream", streamStr);
            ret.put("levelPercent", actualPercent);
            ret.put("currentVolume", actualVol);
            ret.put("maxVolume", maxVol);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set volume: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void adjustVolume(PluginCall call) {
        try {
            Context ctx = getContext();
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("Audio service not available");
                return;
            }

            String streamStr = call.getString("stream", "media");
            String direction = call.getString("direction", "up");
            boolean showUI = call.getBoolean("showUI", true);

            int streamType = getStreamType(streamStr);
            int adjustDir = "down".equalsIgnoreCase(direction)
                ? AudioManager.ADJUST_LOWER
                : AudioManager.ADJUST_RAISE;

            int flags = showUI ? AudioManager.FLAG_SHOW_UI : 0;
            am.adjustStreamVolume(streamType, adjustDir, flags);

            int maxVol = am.getStreamMaxVolume(streamType);
            int actualVol = am.getStreamVolume(streamType);
            int actualPercent = Math.round(((float) actualVol / maxVol) * 100);

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("stream", streamStr);
            ret.put("direction", direction);
            ret.put("levelPercent", actualPercent);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to adjust volume: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void setMute(PluginCall call) {
        try {
            Context ctx = getContext();
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("Audio service not available");
                return;
            }

            boolean mute = call.getBoolean("mute", true);
            String streamStr = call.getString("stream", "media");
            int streamType = getStreamType(streamStr);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.adjustStreamVolume(streamType, mute ? AudioManager.ADJUST_MUTE : AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI);
            } else {
                am.setStreamMute(streamType, mute);
            }

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("isMuted", mute);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set mute: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getVolume(PluginCall call) {
        try {
            Context ctx = getContext();
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("Audio service not available");
                return;
            }

            int mediaMax = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int mediaCurrent = am.getStreamVolume(AudioManager.STREAM_MUSIC);
            int ringMax = am.getStreamMaxVolume(AudioManager.STREAM_RING);
            int ringCurrent = am.getStreamVolume(AudioManager.STREAM_RING);

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("mediaPercent", Math.round(((float) mediaCurrent / mediaMax) * 100));
            ret.put("ringPercent", Math.round(((float) ringCurrent / ringMax) * 100));
            ret.put("ringerMode", getRingerModeString(am.getRingerMode()));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to get volume: " + e.getMessage(), e);
        }
    }

    private int getStreamType(String stream) {
        if ("ring".equalsIgnoreCase(stream)) return AudioManager.STREAM_RING;
        if ("call".equalsIgnoreCase(stream) || "voice".equalsIgnoreCase(stream)) return AudioManager.STREAM_VOICE_CALL;
        if ("alarm".equalsIgnoreCase(stream)) return AudioManager.STREAM_ALARM;
        if ("notification".equalsIgnoreCase(stream)) return AudioManager.STREAM_NOTIFICATION;
        return AudioManager.STREAM_MUSIC;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // PHONE CALL MANAGEMENT & SCREENING
    // ─────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void checkCallStatus(PluginCall call) {
        try {
            Context ctx = getContext();
            TelephonyManager tm = (TelephonyManager) ctx.getSystemService(Context.TELEPHONY_SERVICE);

            int callState = TelephonyManager.CALL_STATE_IDLE;
            if (tm != null) {
                callState = tm.getCallState();
            }

            boolean ringing = isCurrentlyRinging || (callState == TelephonyManager.CALL_STATE_RINGING);
            boolean offhook = isCurrentlyOffHook || (callState == TelephonyManager.CALL_STATE_OFFHOOK);

            String stateStr = ringing ? "ringing" : (offhook ? "offhook" : "idle");

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("state", stateStr);
            ret.put("isRinging", ringing);
            ret.put("isOnCall", offhook);
            ret.put("incomingNumber", lastIncomingNumber != null ? lastIncomingNumber : "");
            ret.put("callerName", lastCallerName != null ? lastCallerName : "");

            if (ringing) {
                String callerDesc = (lastCallerName != null && !lastCallerName.isEmpty())
                    ? lastCallerName
                    : (lastIncomingNumber != null && !lastIncomingNumber.isEmpty() ? lastIncomingNumber : "Unknown Caller");
                ret.put("announcement", "Incoming call from " + callerDesc);
            } else if (offhook) {
                ret.put("announcement", "You are currently on a call.");
            } else {
                ret.put("announcement", "No incoming calls. Phone is idle.");
            }

            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "checkCallStatus error: " + e.getMessage(), e);
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("state", "idle");
            ret.put("isRinging", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void requestCallPermissions(PluginCall call) {
        try {
            if (getActivity() != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                getActivity().runOnUiThread(() -> {
                    String[] perms;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        perms = new String[]{
                            Manifest.permission.ANSWER_PHONE_CALLS,
                            Manifest.permission.READ_PHONE_STATE,
                            Manifest.permission.READ_CALL_LOG,
                            Manifest.permission.READ_CONTACTS
                        };
                    } else {
                        perms = new String[]{
                            Manifest.permission.READ_PHONE_STATE,
                            Manifest.permission.READ_CONTACTS
                        };
                    }
                    ActivityCompat.requestPermissions(getActivity(), perms, 1001);
                });
            }
            JSObject ret = new JSObject();
            ret.put("success", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not request call permissions: " + e.getMessage());
        }
    }

    @PluginMethod
    public void answerCall(PluginCall call) {
        try {
            Context ctx = getContext();
            boolean answered = false;

            // Method 1: TelecomManager.acceptRingingCall() (Android 8.0+)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    TelecomManager telecomManager = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
                    if (telecomManager != null && ContextCompat.checkSelfPermission(ctx, Manifest.permission.ANSWER_PHONE_CALLS) == PackageManager.PERMISSION_GRANTED) {
                        telecomManager.acceptRingingCall();
                        answered = true;
                        Log.i(TAG, "Call answered via TelecomManager.acceptRingingCall()");
                    }
                } catch (Exception e) {
                    Log.w(TAG, "TelecomManager answer failed, trying media key fallback: " + e.getMessage());
                }
            }

            // Method 2: Media button headset hook dispatch (universal OEM fallback for all Android devices)
            if (!answered) {
                try {
                    AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
                    if (am != null) {
                        KeyEvent down = new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_HEADSETHOOK);
                        KeyEvent up = new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_HEADSETHOOK);
                        am.dispatchMediaKeyEvent(down);
                        am.dispatchMediaKeyEvent(up);
                        answered = true;
                        Log.i(TAG, "Call answered via KEYCODE_HEADSETHOOK media key");
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Media key answer failed: " + e.getMessage());
                }
            }

            // Immediately switch audio mode to speakerphone so Aria and caller can hear each other!
            try {
                AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
                if (am != null) {
                    am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                    am.setSpeakerphoneOn(true);
                    Log.i(TAG, "Speakerphone turned ON for in-call conversation.");
                }
            } catch (Exception e) {
                Log.w(TAG, "Could not enable speakerphone: " + e.getMessage());
            }

            isCurrentlyRinging = false;
            isCurrentlyOffHook = true;

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("answered", answered);
            ret.put("speakerphoneOn", true);
            ret.put("message", "Call answered and speakerphone activated.");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to answer call: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void setSpeakerphone(PluginCall call) {
        try {
            Context ctx = getContext();
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("Audio manager not available");
                return;
            }
            boolean enable = call.getBoolean("enabled", true);
            am.setMode(enable ? AudioManager.MODE_IN_COMMUNICATION : AudioManager.MODE_NORMAL);
            am.setSpeakerphoneOn(enable);

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("speakerphoneOn", enable);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set speakerphone: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void endCall(PluginCall call) {
        try {
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                TelecomManager telecomManager = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
                if (telecomManager != null) {
                    if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ANSWER_PHONE_CALLS) == PackageManager.PERMISSION_GRANTED) {
                        boolean ok = telecomManager.endCall();
                        isCurrentlyRinging = false;
                        isCurrentlyOffHook = false;
                        lastIncomingNumber = null;
                        lastCallerName = null;
                        JSObject ret = new JSObject();
                        ret.put("success", ok);
                        ret.put("message", ok ? "Call ended." : "Could not end call.");
                        call.resolve(ret);
                        return;
                    }
                }
            }
            call.reject("Ending calls requires Android 9.0 (Pie) or newer and ANSWER_PHONE_CALLS permission.");
        } catch (Exception e) {
            call.reject("Failed to end call: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void setRingerMode(PluginCall call) {
        try {
            Context ctx = getContext();
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("Audio service not available");
                return;
            }

            String modeStr = call.getString("mode", "normal");
            int mode = AudioManager.RINGER_MODE_NORMAL;
            if ("silent".equalsIgnoreCase(modeStr)) {
                mode = AudioManager.RINGER_MODE_SILENT;
            } else if ("vibrate".equalsIgnoreCase(modeStr)) {
                mode = AudioManager.RINGER_MODE_VIBRATE;
            }

            am.setRingerMode(mode);
            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("mode", getRingerModeString(mode));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set ringer mode: " + e.getMessage(), e);
        }
    }

    private String getRingerModeString(int mode) {
        switch (mode) {
            case AudioManager.RINGER_MODE_SILENT: return "silent";
            case AudioManager.RINGER_MODE_VIBRATE: return "vibrate";
            case AudioManager.RINGER_MODE_NORMAL:
            default: return "normal";
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // FLASHLIGHT / TORCH
    // ─────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void setFlashlight(PluginCall call) {
        try {
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
                if (cm != null) {
                    String[] ids = cm.getCameraIdList();
                    if (ids != null && ids.length > 0) {
                        boolean enable = call.getBoolean("enabled", !isTorchOn);
                        cm.setTorchMode(ids[0], enable);
                        isTorchOn = enable;
                        JSObject ret = new JSObject();
                        ret.put("success", true);
                        ret.put("flashlightOn", isTorchOn);
                        ret.put("message", isTorchOn ? "Flashlight turned on." : "Flashlight turned off.");
                        call.resolve(ret);
                        return;
                    }
                }
            }
            call.reject("Flashlight not available on this device.");
        } catch (Exception e) {
            call.reject("Failed to toggle flashlight: " + e.getMessage(), e);
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // DEVICE & BATTERY INFO
    // ─────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            IntentFilter ifilter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
            Intent batteryStatus = ctx.registerReceiver(null, ifilter);

            int level = -1;
            int scale = -1;
            boolean isCharging = false;

            if (batteryStatus != null) {
                level = batteryStatus.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                scale = batteryStatus.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                int status = batteryStatus.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                             status == BatteryManager.BATTERY_STATUS_FULL;
            }

            int batteryPct = (level >= 0 && scale > 0) ? Math.round((level / (float) scale) * 100) : -1;

            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            int mediaVol = 0;
            int mediaMax = 1;
            if (am != null) {
                mediaVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                mediaMax = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            }

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("batteryPercent", batteryPct);
            ret.put("isCharging", isCharging);
            ret.put("mediaVolumePercent", Math.round(((float) mediaVol / mediaMax) * 100));
            ret.put("isRinging", isCurrentlyRinging);
            ret.put("isTorchOn", isTorchOn);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to get device info: " + e.getMessage(), e);
        }
    }
}
