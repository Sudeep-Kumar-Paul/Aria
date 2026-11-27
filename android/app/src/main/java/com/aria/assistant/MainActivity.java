package com.aria.assistant;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.aria.assistant.plugins.AriaBackgroundPlugin;
import com.aria.assistant.plugins.AriaSystemControlPlugin;

/**
 * Android entry point for the Capacitor application.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AriaBackgroundPlugin.class);
        registerPlugin(AriaSystemControlPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
