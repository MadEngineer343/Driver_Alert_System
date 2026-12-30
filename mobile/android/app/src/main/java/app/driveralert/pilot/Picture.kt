package app.driveralert.pilot

import android.media.Image
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** One camera picture, copied out of the camera's memory. Colours are read only where they are needed. */
class Picture(
  private val w: Int, private val h: Int,
  private val y: ByteArray, private val yRow: Int,
  private val u: ByteArray, private val v: ByteArray, private val cRow: Int, private val cStep: Int,
) {
  /** Clockwise turn, in degrees, that makes the picture upright. */
  var turn = 0
  val width get() = if (turn % 180 == 0) w else h
  val height get() = if (turn % 180 == 0) h else w

  /** Average brightness, 0 to 255. */
  fun light(): Double {
    var sum = 0L; var n = 0
    for (r in 0 until h step 16) for (c in 0 until w step 16) { sum += y[r * yRow + c].toInt() and 255; n++ }
    return sum.toDouble() / n
  }

  /**
   * Fills out with an outW by outH cut-out centred on (cx, cy) of the upright picture. Each output
   * pixel covers per picture pixels, and the cut-out is turned clockwise by angle degrees.
   * Parts beyond the picture's edge are grey.
   */
  fun cut(out: IntArray, outW: Int, outH: Int, cx: Double, cy: Double, per: Double, angle: Double) {
    val a = Math.toRadians(angle); val cos = cos(a) * per; val sin = sin(a) * per
    // When shrinking a lot, average several points for each output pixel.
    val n = ceil(per / 1.5).toInt().coerceIn(1, 3); val all = n * n
    // This runs for every camera picture, so positions are whole numbers counting 1/65536 of a pixel.
    // A step right or down in the cut-out is always the same step in the camera's own picture.
    val rx: Double; val ry: Double; val dx: Double; val dy: Double; val mx: Double; val my: Double // right, down, middle
    when (turn) {
      90 -> { rx = sin; ry = -cos; dx = cos; dy = sin; mx = cy; my = h - cx }
      180 -> { rx = -cos; ry = -sin; dx = sin; dy = -cos; mx = w - cx; my = h - cy }
      270 -> { rx = -sin; ry = cos; dx = -cos; dy = -sin; mx = w - cy; my = cx }
      else -> { rx = cos; ry = sin; dx = -sin; dy = cos; mx = cx; my = cy }
    }
    fun fix(v: Double) = Math.round(v * 65536).toInt()
    val stepX = fix(rx); val stepY = fix(ry); val endX = w shl 16; val endY = h shl 16
    val partX = IntArray(all) { k -> fix(rx * (k % n + 0.5) / n + dx * (k / n + 0.5) / n) }
    val partY = IntArray(all) { k -> fix(ry * (k % n + 0.5) / n + dy * (k / n + 0.5) / n) }
    val y = y; val u = u; val v = v
    var o = 0
    for (j in 0 until outH) {
      var px = fix(mx - rx * outW / 2 + dx * (j - outH / 2.0)); var py = fix(my - ry * outW / 2 + dy * (j - outH / 2.0))
      for (i in 0 until outW) {
        var red = 0; var green = 0; var blue = 0
        for (k in 0 until all) {
          val sx = px + partX[k]; val sy = py + partY[k]
          if (sx < 0 || sy < 0 || sx >= endX || sy >= endY) { red += 128; green += 128; blue += 128; continue }
          // Brightness, blended from the four nearest points.
          val bx = sx - 32768; val by = sy - 32768; val fx = (bx shr 8) and 255; val fy = (by shr 8) and 255
          val c0 = max(bx shr 16, 0); val c1 = min((bx shr 16) + 1, w - 1)
          val r0 = max(by shr 16, 0) * yRow; val r1 = min((by shr 16) + 1, h - 1) * yRow
          val top = (y[r0 + c0].toInt() and 255) * (256 - fx) + (y[r0 + c1].toInt() and 255) * fx
          val low = (y[r1 + c0].toInt() and 255) * (256 - fx) + (y[r1 + c1].toInt() and 255) * fx
          val bright = (top * (256 - fy) + low * fy) shr 16
          val at = min(sy shr 17, h / 2 - 1) * cRow + min(sx shr 17, w / 2 - 1) * cStep
          val cb = (u[at].toInt() and 255) - 128; val cr = (v[at].toInt() and 255) - 128
          red += min(max(bright + (359 * cr shr 8), 0), 255)
          green += min(max(bright - (88 * cb + 183 * cr shr 8), 0), 255)
          blue += min(max(bright + (454 * cb shr 8), 0), 255)
        }
        if (all > 1) { red /= all; green /= all; blue /= all }
        out[o++] = (255 shl 24) or (red shl 16) or (green shl 8) or blue
        px += stepX; py += stepY
      }
    }
  }

  companion object {
    @JvmStatic fun copy(i: Image): Picture {
      val p = i.planes
      val parts = p.map { ByteArray(it.buffer.remaining()).also { b -> it.buffer.get(b) } }
      return Picture(i.width, i.height, parts[0], p[0].rowStride, parts[1], parts[2], p[1].rowStride, p[1].pixelStride)
    }
  }
}
