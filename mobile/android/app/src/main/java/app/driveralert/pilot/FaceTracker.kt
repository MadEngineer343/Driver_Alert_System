package app.driveralert.pilot

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sin

/** What detector.js needs from one picture. points are x, y pairs in the upright picture. */
class Face(
  val earL: Double, val earR: Double, val mouth: Double, val camYaw: Double,
  /** Nine numbers: the head's right, up and forward directions, as the camera sees them. */
  val r: DoubleArray, val points: FloatArray,
  /** The face model's own scores, 0 to 1. */
  val blink: Double, val lookDown: Double,
)

/**
 * Finds the driver's face. A port of the simulator's features.js: a wide lens makes the face small and
 * lets it sit anywhere, so the face model is given a square cut-out that follows the face, turned upright.
 */
class FaceTracker(context: Context) {
  private class Area(val x: Double, val y: Double, val size: Double, val a: Double)

  private val model = FaceLandmarker.createFromOptions(
    context,
    FaceLandmarker.FaceLandmarkerOptions.builder()
      .setBaseOptions(BaseOptions.builder().setModelAssetPath("face_landmarker.task").setDelegate(Delegate.CPU).build())
      .setRunningMode(RunningMode.VIDEO).setNumFaces(1).setOutputFacialTransformationMatrixes(true).setOutputFaceBlendshapes(true).build(),
  )
  private val pixels = IntArray(SIDE * SIDE)
  private val cut = Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888)
  private var area: Area? = null
  private var miss = 0

  fun restart() { area = null; miss = 0 }

  // Where to look: near the last face first, then the whole picture, then parts of it, then tilted.
  private fun look(w: Int, h: Int): Area {
    val last = area
    if (last != null && miss == 0) return last
    // Every other try goes back to where the face was, because it usually turns up there again.
    if (last != null && miss % 2 == 1) return Area(last.x, last.y, last.size * 1.5, if (miss % 4 == 1) last.a else 0.0)
    val big = max(w, h).toDouble(); val part = big * .55; val small = big * .36
    fun at(x: Double, y: Double, size: Double, a: Double = 0.0) = Area(w * x, h * y, size, a)
    val list = mutableListOf(at(.5, .5, big), at(.5, .5, part), at(.5, .5, small), at(.25, .5, part), at(.75, .5, part))
    for ((x, y) in SPOTS) list.add(at(x, y, small))
    list += listOf(at(.5, .5, big * .8, 40.0), at(.5, .5, big * .8, -40.0), at(.5, .5, big, 90.0), at(.5, .5, big, -90.0), at(.5, .5, big, 180.0))
    return list[(if (last != null) miss / 2 - 1 else miss) % list.size]
  }

  fun find(p: Picture, t: Long): Face? {
    val r = look(p.width, p.height); val cos = cos(Math.toRadians(r.a)); val sin = sin(Math.toRadians(r.a))
    p.cut(pixels, SIDE, SIDE, r.x, r.y, r.size / SIDE, r.a)
    cut.setPixels(pixels, 0, SIDE, 0, 0, SIDE, SIDE)
    val found = model.detectForVideo(BitmapImageBuilder(cut).build(), t)
    val marks = found.faceLandmarks().firstOrNull()
    val matrix = found.facialTransformationMatrixes().orElse(null)?.firstOrNull()
    if (marks == null || matrix == null) { miss++; if (miss > 60) area = null; return null }
    miss = 0

    val points = FloatArray(marks.size * 2)
    var x0 = 1e9; var x1 = -1e9; var y0 = 1e9; var y1 = -1e9
    marks.forEachIndexed { i, q ->
      val u = (q.x() - .5) * r.size; val v = (q.y() - .5) * r.size
      val x = r.x + u * cos - v * sin; val y = r.y + u * sin + v * cos
      points[i * 2] = x.toFloat(); points[i * 2 + 1] = y.toFloat()
      x0 = minOf(x0, x); x1 = maxOf(x1, x); y0 = minOf(y0, y); y1 = maxOf(y1, y)
    }
    // Follow the face, but move the cut-out only when needed, because each move restarts tracking.
    val cx = (x0 + x1) / 2; val cy = (y0 + y1) / 2; val size = max(x1 - x0, y1 - y0) * 2.1
    val lean = Math.toDegrees(atan2((points[20] - points[304]).toDouble(), (points[305] - points[21]).toDouble()))
    val turn = (lean - r.a + 540) % 360 - 180
    if (r !== area || hypot(cx - r.x, cy - r.y) > r.size * .16 || size / r.size > 1.35 || size / r.size < .7 || abs(turn) > 28) {
      area = Area(cx, cy, size, if (abs(lean) > 25) lean else 0.0)
    }

    fun gap(a: Int, b: Int) = hypot(marks[a].x().toDouble() - marks[b].x(), marks[a].y().toDouble() - marks[b].y())
    // Eye aspect ratio (Soukupova and Cech, 2016): eye height divided by eye width.
    fun ear(e: IntArray) = (gap(e[1], e[5]) + gap(e[2], e[4])) / (2 * gap(e[0], e[3])).coerceAtLeast(1e-6)
    val out = DoubleArray(9)
    for (j in 0..2) { // the matrix is stored column by column
      val a = matrix[j * 4].toDouble(); val b = matrix[j * 4 + 1].toDouble(); val c = matrix[j * 4 + 2].toDouble()
      val x = a * cos + b * sin; val y = -a * sin + b * cos; val n = Math.sqrt(x * x + y * y + c * c)
      out[j * 3] = x / n; out[j * 3 + 1] = y / n; out[j * 3 + 2] = c / n
    }
    val scores = found.faceBlendshapes().orElse(null)?.firstOrNull()
    fun score(name: String) = scores?.filter { it.categoryName().startsWith(name) }?.map { it.score().toDouble() }?.average()?.takeIf { it.isFinite() } ?: 0.0
    return Face(
      ear(LEFT), ear(RIGHT), gap(13, 14) / gap(78, 308).coerceAtLeast(1e-6), Math.toDegrees(atan2(out[6], out[8])), out, points,
      score("eyeBlink"), score("eyeLookDown"),
    )
  }

  companion object {
    private const val SIDE = 384
    private val RIGHT = intArrayOf(33, 160, 158, 133, 153, 144)
    private val LEFT = intArrayOf(362, 385, 387, 263, 373, 380)
    private val SPOTS = listOf(.5 to .3, .3 to .5, .7 to .5, .3 to .32, .7 to .32, .5 to .7, .3 to .68, .7 to .68)
  }
}
