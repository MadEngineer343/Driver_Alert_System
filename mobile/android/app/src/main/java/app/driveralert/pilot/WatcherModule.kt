package app.driveralert.pilot

import android.hardware.display.DisplayManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.view.Display
import android.view.WindowManager
import app.driveralert.pilot.specs.NativeWatcherSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.roundToInt

/** Lends the React Native side the camera, face tracking, siren and voice. Pictures never leave this class. */
class WatcherModule(private val context: ReactApplicationContext) : NativeWatcherSpec(context) {
  private val eye = Eye(context) { p, lens -> picture(p, lens) }
  private val siren = Siren(context)
  private val worker = Executors.newSingleThreadExecutor()
  private val painter = Executors.newSingleThreadExecutor()
  private val drawing = AtomicBoolean(false)
  private val main = Handler(Looper.getMainLooper())
  private val displays = context.getSystemService(DisplayManager::class.java)
  private var voice: TextToSpeech? = null
  @Volatile private var voiceReady = false
  @Volatile private var tracker: FaceTracker? = null
  @Volatile private var run = 0        // changes on every start and stop
  @Volatile private var watching = false
  @Volatile private var pictureAt = 0L
  @Volatile private var answerAt = 0L
  private var previewAt = 0L

  init {
    voice = TextToSpeech(context) { status ->
      val v = voice
      if (status == TextToSpeech.SUCCESS && v != null) {
        if (v.setLanguage(Locale("en", "IN")) < 0) v.setLanguage(Locale.ENGLISH)
        v.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        voiceReady = true
      }
    }
  }

  override fun lenses(promise: Promise) {
    worker.execute {
      val list = Arguments.createArray()
      for (l in eye.lenses()) list.pushMap(Arguments.createMap().apply {
        putString("key", l.key()); putString("label", l.label()); putBoolean("front", l.front); putDouble("degrees", l.diagonal.roundToInt().toDouble())
      })
      promise.resolve(list)
    }
  }

  /** Resolves once the first picture has arrived, which proves that the camera and face tracking work. */
  override fun start(key: String, promise: Promise) {
    val mine = ++run
    worker.execute {
      try {
        if (tracker == null) tracker = FaceTracker(context)
        tracker?.restart()
        val all = eye.lenses()
        val lens = all.firstOrNull { it.key() == key } ?: all.firstOrNull() ?: throw IllegalStateException("no camera found")
        if (mine != run) throw IllegalStateException("stopped")
        pictureAt = 0; watching = true; eye.open(lens)
        val end = SystemClock.elapsedRealtime() + 8000
        while (pictureAt == 0L) {
          if (mine != run) throw IllegalStateException("stopped")
          if (eye.error.isNotEmpty()) throw IllegalStateException(eye.error)
          if (SystemClock.elapsedRealtime() > end) throw IllegalStateException("no picture arrived")
          Thread.sleep(40)
        }
        answerAt = SystemClock.elapsedRealtime()
        main.post { if (mine == run) { keepScreenOn(true); guard(mine) } }
        promise.resolve(lens.label())
      } catch (e: Throwable) { // Throwable: a missing native library is an Error, not an Exception
        if (mine == run) { watching = false; eye.close() }
        promise.reject("camera", e.message ?: e.javaClass.simpleName)
      }
    }
  }

  override fun stop() {
    run++; watching = false; siren.set(0)
    worker.execute { if (!watching) eye.close() }
    main.post { if (!watching) keepScreenOn(false) }
  }

  /** The app calls this after every picture, so it also shows that the decision rules are still running. */
  override fun alarm(kind: Double) {
    answerAt = SystemClock.elapsedRealtime()
    if (watching) siren.set(kind.toInt())
  }

  override fun speak(text: String) { if (voiceReady) voice?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "v") }

  override fun chime() {
    try {
      val tone = ToneGenerator(AudioManager.STREAM_ALARM, 90)
      tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 400)
      main.postDelayed({ tone.release() }, 600)
    } catch (ignored: RuntimeException) { }
  }

  override fun invalidate() {
    stop(); voice?.shutdown(); voice = null; worker.shutdown(); painter.shutdown()
    super.invalidate()
  }

  // Runs on the camera thread.
  private fun picture(p: Picture, lens: Lens) {
    val find = tracker ?: return
    if (!watching) return
    val t = SystemClock.elapsedRealtime()
    val screen = (displays.getDisplay(Display.DEFAULT_DISPLAY)?.rotation ?: 0) * 90
    p.turn = Lens.upright(lens.sensorTurn, screen, lens.front)
    val face = find.find(p, t); val took = SystemClock.elapsedRealtime() - t
    // Drawn on its own thread, so that showing the picture never slows down watching the driver.
    val view = FacePreviewView.current?.get()
    if (view != null && t - previewAt > 120 && drawing.compareAndSet(false, true)) {
      previewAt = t
      try { painter.execute { try { view.show(p, face, lens.front) } finally { drawing.set(false) } } } catch (e: RejectedExecutionException) { drawing.set(false) }
    }
    pictureAt = SystemClock.elapsedRealtime()
    if (!watching) return
    emitOnFace(Arguments.createMap().apply {
      putDouble("t", t.toDouble()); putBoolean("face", face != null); putDouble("light", p.light())
      putDouble("earL", face?.earL ?: 0.0); putDouble("earR", face?.earR ?: 0.0)
      putDouble("mouth", face?.mouth ?: 0.0); putDouble("camYaw", face?.camYaw ?: 0.0)
      putDouble("blink", face?.blink ?: 0.0); putDouble("lookDown", face?.lookDown ?: 0.0); putDouble("took", took.toDouble())
      putArray("r", Arguments.createArray().apply { face?.r?.forEach { pushDouble(it) } })
    })
  }

  // Fail-safe: the driver must be told if watching stops for any reason. Checked here, outside JavaScript.
  private fun guard(mine: Int) {
    if (mine != run) return
    val now = SystemClock.elapsedRealtime()
    val why = when {
      eye.error.isNotEmpty() -> eye.error
      now - max(pictureAt, 0) > 5000 -> "the camera stopped sending pictures"
      now - answerAt > 5000 -> "the app stopped responding"
      else -> null
    }
    if (why == null) { main.postDelayed({ guard(mine) }, 1000); return }
    stop(); chime(); speak("Warning. Driver Alert has stopped watching.")
    emitOnStopped(Arguments.createMap().apply { putString("reason", why) })
  }

  private fun keepScreenOn(on: Boolean) {
    val window = context.currentActivity?.window ?: return
    if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
  }

  companion object { const val NAME = "Watcher" }
}
