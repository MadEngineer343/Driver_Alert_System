package app.driveralert.pilot

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.FacePreviewManagerDelegate
import com.facebook.react.viewmanagers.FacePreviewManagerInterface
import java.lang.ref.WeakReference
import kotlin.math.max
import kotlin.math.min

/** Shows what the camera sees, with the eyelids and the head's upright line drawn on top. */
class FacePreviewView(context: Context) : View(context) {
  private val lock = Any()
  private var picture: Bitmap? = null
  private var pixels = IntArray(0)
  private val lines = Path()
  private var mirror = false
  private val smooth = Paint(Paint.FILTER_BITMAP_FLAG)
  private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 1.6f; color = CALM }

  init { current = WeakReference(this) }

  fun setAlert(on: Boolean) { pen.color = if (on) LOUD else CALM; invalidate() }

  fun show(p: Picture, face: Face?, front: Boolean) {
    val per = max(p.width, p.height) / 360.0; val w = (p.width / per).toInt(); val h = (p.height / per).toInt()
    synchronized(lock) {
      var b = picture
      if (b == null || b.width != w || b.height != h) { b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888); picture = b; pixels = IntArray(w * h) }
      p.cut(pixels, w, h, p.width / 2.0, p.height / 2.0, per, 0.0)
      b.setPixels(pixels, 0, w, 0, 0, w, h)
      lines.reset(); mirror = front
      if (face != null) for (ring in RINGS) ring.forEachIndexed { n, i ->
        val x = (face.points[i * 2] / per).toFloat(); val y = (face.points[i * 2 + 1] / per).toFloat()
        if (n == 0) lines.moveTo(x, y) else lines.lineTo(x, y)
      }
    }
    postInvalidate()
  }

  override fun onDraw(canvas: Canvas) {
    synchronized(lock) {
      val b = picture ?: return
      val k = min(width.toFloat() / b.width, height.toFloat() / b.height)
      canvas.translate((width - b.width * k) / 2, (height - b.height * k) / 2); canvas.scale(k, k)
      if (mirror) canvas.scale(-1f, 1f, b.width / 2f, 0f) // as in a mirror
      canvas.drawBitmap(b, 0f, 0f, smooth); canvas.drawPath(lines, pen)
    }
  }

  companion object {
    private val CALM = Color.rgb(255, 198, 26); private val LOUD = Color.rgb(255, 90, 82)
    @Volatile var current: WeakReference<FacePreviewView>? = null
    private val RINGS = listOf(
      intArrayOf(10, 9, 4, 152),
      intArrayOf(33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7, 33),
      intArrayOf(362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382, 362),
    )
  }
}

class FacePreviewManager : SimpleViewManager<FacePreviewView>(), FacePreviewManagerInterface<FacePreviewView> {
  private val delegate = FacePreviewManagerDelegate(this)
  override fun getDelegate(): ViewManagerDelegate<FacePreviewView> = delegate
  override fun getName() = NAME
  override fun createViewInstance(context: ThemedReactContext) = FacePreviewView(context)
  @ReactProp(name = "alert") override fun setAlert(view: FacePreviewView, value: Boolean) = view.setAlert(value)
  companion object { const val NAME = "FacePreview" }
}

class DriverAlertPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == WatcherModule.NAME) WatcherModule(reactContext) else null
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = listOf(FacePreviewManager())
  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(WatcherModule.NAME to ReactModuleInfo(WatcherModule.NAME, WatcherModule.NAME, false, false, false, true))
  }
}
