package expo.modules.espusbserial

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbManager
import android.os.Build
import android.util.Base64
import android.view.WindowManager
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import com.hoho.android.usbserial.util.SerialInputOutputManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.IOException

private const val ACTION_USB_PERMISSION = "expo.modules.espusbserial.USB_PERMISSION"
private const val WRITE_TIMEOUT_MS = 3000

class UsbSerialException(message: String, cause: Throwable? = null) : CodedException("ERR_USB_SERIAL", message, cause)

/**
 * A plain serial port over USB, for flashing ESP32 boards from the phone (see src/flash in the app). It only moves
 * bytes and sets the DTR/RTS lines; the ESP32 bootloader protocol is in TypeScript.
 *
 * One port at a time. Data that arrives is buffered here until `read` takes it, so nothing is lost between reads.
 * Bytes cross the bridge as base64.
 */
class EspUsbSerialModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val usbManager: UsbManager
    get() = context.getSystemService(Context.USB_SERVICE) as UsbManager

  private val prober: UsbSerialProber by lazy {
    val table = UsbSerialProber.getDefaultProbeTable()
    // Espressif's built-in USB port (ESP32-S3/C3/C6 "USB-Serial/JTAG", and the ROM's USB download mode).
    table.addProduct(0x303A, 0x1001, CdcAcmSerialDriver::class.java)
    table.addProduct(0x303A, 0x0002, CdcAcmSerialDriver::class.java)
    UsbSerialProber(table)
  }

  private val lock = Object()
  private val received = ByteArrayOutputStream()
  private var ioError: Exception? = null
  private var port: UsbSerialPort? = null
  private var io: SerialInputOutputManager? = null

  override fun definition() = ModuleDefinition {
    Name("EspUsbSerial")

    AsyncFunction("listDevices") {
      prober.findAllDrivers(usbManager).map { describe(it) }
    }

    AsyncFunction("requestPermission") { deviceId: Int, promise: Promise ->
      requestUsbPermission(deviceId, promise)
    }

    AsyncFunction("open") { deviceId: Int, baudRate: Int ->
      openPort(deviceId, baudRate)
    }

    AsyncFunction("close") {
      closePort()
    }

    AsyncFunction("setBaudRate") { baudRate: Int ->
      guarded { requirePort().setParameters(baudRate, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE) }
    }

    AsyncFunction("setDtr") { on: Boolean ->
      guarded { requirePort().setDTR(on) }
    }

    AsyncFunction("setRts") { on: Boolean ->
      guarded { requirePort().setRTS(on) }
    }

    AsyncFunction("write") { base64: String ->
      val bytes = Base64.decode(base64, Base64.NO_WRAP)
      guarded { requirePort().write(bytes, WRITE_TIMEOUT_MS) }
    }

    AsyncFunction("read") { maxBytes: Int, timeoutMs: Int ->
      readBase64(maxBytes, timeoutMs)
    }

    AsyncFunction("flushInput") {
      synchronized(lock) { received.reset() }
    }

    // Flashing takes a minute or two; the screen going off would pause the app part-way.
    AsyncFunction("setKeepScreenOn") { on: Boolean ->
      keepScreenOn(on)
    }

    OnDestroy {
      closePort()
    }
  }

  private fun describe(driver: UsbSerialDriver): Map<String, Any?> {
    val device = driver.device
    return mapOf(
      "id" to device.deviceId,
      "vendorId" to device.vendorId,
      "productId" to device.productId,
      "name" to (device.productName ?: device.deviceName),
      "manufacturer" to device.manufacturerName,
      "driver" to driver.javaClass.simpleName,
      "hasPermission" to usbManager.hasPermission(device),
    )
  }

  private fun findDriver(deviceId: Int): UsbSerialDriver =
    prober.findAllDrivers(usbManager).firstOrNull { it.device.deviceId == deviceId }
      ?: throw UsbSerialException("The USB device was unplugged. Plug it in again.")

  private fun requestUsbPermission(deviceId: Int, promise: Promise) {
    val device = try {
      findDriver(deviceId).device
    } catch (e: UsbSerialException) {
      promise.reject(e)
      return
    }
    if (usbManager.hasPermission(device)) {
      promise.resolve(true)
      return
    }
    val ctx = context
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        if (intent.action != ACTION_USB_PERMISSION) return
        try {
          c.unregisterReceiver(this)
        } catch (_: IllegalArgumentException) {
        }
        promise.resolve(intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false) || usbManager.hasPermission(device))
      }
    }
    val filter = IntentFilter(ACTION_USB_PERMISSION)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      ctx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("UnspecifiedRegisterReceiverFlag")
      ctx.registerReceiver(receiver, filter)
    }
    // Explicit (setPackage) and mutable: the system adds EXTRA_PERMISSION_GRANTED to it.
    val intent = Intent(ACTION_USB_PERMISSION).setPackage(ctx.packageName)
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    usbManager.requestPermission(device, PendingIntent.getBroadcast(ctx, deviceId, intent, flags))
  }

  private fun openPort(deviceId: Int, baudRate: Int) {
    closePort()
    val driver = findDriver(deviceId)
    if (!usbManager.hasPermission(driver.device)) throw UsbSerialException("This app isn't allowed to use the USB device yet.")
    val connection = usbManager.openDevice(driver.device) ?: throw UsbSerialException("Couldn't open the USB device.")
    val p = driver.ports.firstOrNull() ?: throw UsbSerialException("The USB device has no serial port.")
    try {
      p.open(connection)
      p.setParameters(baudRate, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
    } catch (e: Exception) {
      try {
        p.close()
      } catch (_: IOException) {
      }
      throw UsbSerialException("Couldn't open the USB device: ${e.message}", e)
    }
    synchronized(lock) {
      received.reset()
      ioError = null
    }
    val manager = SerialInputOutputManager(p, object : SerialInputOutputManager.Listener {
      override fun onNewData(data: ByteArray) {
        synchronized(lock) {
          received.write(data, 0, data.size)
          lock.notifyAll()
        }
      }

      override fun onRunError(e: Exception) {
        synchronized(lock) {
          ioError = e
          lock.notifyAll()
        }
      }
    })
    port = p
    io = manager
    manager.start()
  }

  private fun closePort() {
    io?.let {
      it.listener = null
      it.stop()
    }
    io = null
    port?.let {
      try {
        it.close()
      } catch (_: IOException) {
      }
    }
    port = null
  }

  private fun requirePort(): UsbSerialPort {
    synchronized(lock) {
      ioError?.let { throw UsbSerialException("Lost the USB connection. Check the cable.", it) }
    }
    return port ?: throw UsbSerialException("The USB device isn't open.")
  }

  private inline fun guarded(block: () -> Unit) {
    try {
      block()
    } catch (e: IOException) {
      throw UsbSerialException("Lost the USB connection. Check the cable. (${e.message})", e)
    }
  }

  /** Up to `maxBytes` of what has arrived, waiting up to `timeoutMs` for the first byte. "" when nothing came. */
  private fun readBase64(maxBytes: Int, timeoutMs: Int): String {
    val deadline = System.currentTimeMillis() + timeoutMs
    synchronized(lock) {
      while (received.size() == 0 && ioError == null) {
        val left = deadline - System.currentTimeMillis()
        if (left <= 0) break
        lock.wait(left)
      }
      if (received.size() == 0) {
        ioError?.let { throw UsbSerialException("Lost the USB connection. Check the cable.", it) }
        return ""
      }
      val all = received.toByteArray()
      val n = minOf(all.size, maxOf(1, maxBytes))
      received.reset()
      if (n < all.size) received.write(all, n, all.size - n)
      return Base64.encodeToString(all, 0, n, Base64.NO_WRAP)
    }
  }

  private fun keepScreenOn(on: Boolean) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      if (on) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }
}
