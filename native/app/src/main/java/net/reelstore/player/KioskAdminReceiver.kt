package net.reelstore.player

import android.app.admin.DeviceAdminReceiver

/**
 * Lets the app be the device owner of a dedicated tablet (set once with `dpm set-device-owner`), which is what allows
 * lock task mode: no Home, no Recents, no status bar. It does nothing else and holds no policies of its own.
 */
class KioskAdminReceiver : DeviceAdminReceiver()
