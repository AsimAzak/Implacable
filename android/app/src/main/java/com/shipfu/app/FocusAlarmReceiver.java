package com.shipfu.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class FocusAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && FocusTimerController.ACTION_FINISH.equals(intent.getAction())) {
            FocusTimerController.onAlarm(context);
        }
    }
}
