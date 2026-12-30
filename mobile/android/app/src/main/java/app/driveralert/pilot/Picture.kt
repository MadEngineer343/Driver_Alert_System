package app.driveralert.pilot

import android.media.Image
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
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
    for (j in 0 until outH) for (i in 0 until outW) {
      var red = 0; var green = 0; var blue = 0
      for (k in 0 until all) {
        val p = i + (k % n + 0.5) / n - outW / 2.0; val q = j + (k / n + 0.5) / n - outH / 2.0
        val x = cx + p * cos - q * sin; val yy = cy + p * sin + q * cos
        val sx: Double; val sy: Double
        when (turn) {
          90 -> { sx = yy; sy = h - x }
          180 -> { sx = w - x; sy = h - yy }
          270 -> { sx = w - yy; sy = x }
          else -> { sx = x; sy = yy }
        }
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) { red += 128; green += 128; blue += 128; continue }
        val bright = brightness(sx - 0.5, sy - 0.5)
        val at = (sy.toInt() / 2).coerceAtMost(h / 2 - 1) * cRow + (sx.toInt() / 2).coerceAtMost(w / 2 - 1) * cStep
        val cb = (u[at].toInt() and 255) - 128; val cr = (v[at].toInt() and 255) - 128
        red += (bright + 1.402 * cr).toInt().coerceIn(0, 255)
        green += (bright - 0.344 * cb - 0.714 * cr).toInt().coerceIn(0, 255)
        blue += (bright + 1.772 * cb).toInt().coerceIn(0, 255)
      }
      out[j * outW + i] = (255 shl 24) or ((red / all) shl 16) or ((green / all) shl 8) or (blue / all)
    }
  }

  private fun brightness(x: Double, yy: Double): Double {
    val x0 = floor(x).toInt(); val y0 = floor(yy).toInt(); val fx = x - x0; val fy = yy - y0
    fun at(c: Int, r: Int) = (y[r.coerceIn(0, h - 1) * yRow + c.coerceIn(0, w - 1)].toInt() and 255).toDouble()
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
  }

  companion object {
    @JvmStatic fun copy(i: Image): Picture {
      val p = i.planes
      val parts = p.map { ByteArray(it.buffer.remaining()).also { b -> it.buffer.get(b) } }
      return Picture(i.width, i.height, parts[0], p[0].rowStride, parts[1], parts[2], p[1].rowStride, p[1].pixelStride)
    }
  }
}
