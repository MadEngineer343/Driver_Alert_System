package app.driveralert.pilot

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PictureTest {
  // An 80 x 60 grey picture with one bright 20 x 20 block at its top left, as the sensor sees it.
  private fun picture(turn: Int): Picture {
    val y = ByteArray(80 * 60) { i -> if (i % 80 < 20 && i / 80 < 20) 200.toByte() else 50 }
    val c = ByteArray(40 * 30) { 128.toByte() }
    return Picture(80, 60, y, 80, c, c, 40, 1).also { it.turn = turn }
  }
  private fun Picture.at(x: Double, y: Double, angle: Double = 0.0): Int {
    val out = IntArray(1); cut(out, 1, 1, x, y, 1.0, angle); return out[0] and 255
  }

  @Test fun turnsClockwise() {
    // Turned clockwise, the block moves from top left to top right, bottom right, then bottom left.
    for ((turn, spot) in mapOf(0 to (10.0 to 10.0), 90 to (50.0 to 10.0), 180 to (70.0 to 50.0), 270 to (10.0 to 70.0))) {
      val p = picture(turn)
      assertEquals(if (turn % 180 == 0) 80 else 60, p.width)
      for (x in listOf(10.0, p.width - 10.0)) for (y in listOf(10.0, p.height - 10.0)) {
        assertEquals("turn $turn at $x,$y", if (x == spot.first && y == spot.second) 200 else 50, p.at(x, y))
      }
    }
  }

  @Test fun angledCutFollowsTheAngle() {
    val out = IntArray(9); picture(0).cut(out, 3, 3, 25.0, 10.0, 15.0, 90.0)
    assertEquals(50, out[1] and 255)      // up in the cut-out is right in the picture
    assertEquals(200, out[7] and 255)     // down in the cut-out is left in the picture
  }

  @Test fun outsideIsGreyAndColoursAreRight() {
    assertEquals(128, picture(0).at(-5.0, 10.0))
    val red = Picture(2, 2, ByteArray(4) { 76 }, 2, byteArrayOf(85), byteArrayOf(255.toByte()), 1, 1)
    val out = IntArray(1); red.cut(out, 1, 1, 1.0, 1.0, 1.0, 0.0)
    assertTrue((out[0] shr 16 and 255) > 240); assertTrue((out[0] and 255) < 10)
  }

  // The plain way to cut, one formula per point, to check the fast way against.
  private class Plain(val w: Int, val h: Int, val y: ByteArray, val u: ByteArray, val v: ByteArray, val turn: Int) {
    fun cut(out: IntArray, outW: Int, outH: Int, cx: Double, cy: Double, per: Double, angle: Double) {
      val a = Math.toRadians(angle); val cos = Math.cos(a) * per; val sin = Math.sin(a) * per
      val n = Math.ceil(per / 1.5).toInt().coerceIn(1, 3); val all = n * n
      for (j in 0 until outH) for (i in 0 until outW) {
        val sum = DoubleArray(3)
        for (k in 0 until all) {
          val p = i + (k % n + 0.5) / n - outW / 2.0; val q = j + (k / n + 0.5) / n - outH / 2.0
          val x = cx + p * cos - q * sin; val yy = cy + p * sin + q * cos
          val (sx, sy) = when (turn) { 90 -> yy to h - x; 180 -> w - x to h - yy; 270 -> w - yy to x; else -> x to yy }
          if (sx < 0 || sy < 0 || sx >= w || sy >= h) { for (c in 0..2) sum[c] += 128.0; continue }
          val x0 = Math.floor(sx - .5).toInt(); val y0 = Math.floor(sy - .5).toInt(); val fx = sx - .5 - x0; val fy = sy - .5 - y0
          fun at(c: Int, r: Int) = (y[r.coerceIn(0, h - 1) * w + c.coerceIn(0, w - 1)].toInt() and 255).toDouble()
          val b = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
          val spot = sy.toInt() / 2 * (w / 2) + sx.toInt() / 2
          val cb = (u[spot].toInt() and 255) - 128; val cr = (v[spot].toInt() and 255) - 128
          sum[0] += (b + 1.402 * cr).coerceIn(0.0, 255.0); sum[1] += (b - .344 * cb - .714 * cr).coerceIn(0.0, 255.0); sum[2] += (b + 1.772 * cb).coerceIn(0.0, 255.0)
        }
        out[j * outW + i] = (sum[0] / all).toInt() shl 16 or ((sum[1] / all).toInt() shl 8) or (sum[2] / all).toInt()
      }
    }
  }

  @Test fun fastCutMatchesThePlainWay() {
    val w = 800; val h = 600; val dice = java.util.Random(7)
    val y = ByteArray(w * h) { i -> (128 + 90 * Math.sin(i % w / 9.0) * Math.cos(i / w / 7.0)).toInt().toByte() }
    val u = ByteArray(w * h / 4) { i -> (128 + 60 * Math.sin(i % (w / 2) / 40.0)).toInt().toByte() }; val v = ByteArray(w * h / 4) { i -> (128 + 60 * Math.cos(i / (w / 2) / 30.0)).toInt().toByte() }
    var fast = 0L; var plain = 0L
    for (turn in listOf(0, 90, 180, 270)) repeat(6) {
      val p = Picture(w, h, y, w, u, v, w / 2, 1).also { it.turn = turn }
      val size = 200 + dice.nextDouble() * 900; val side = 384; val a = IntArray(side * side); val b = IntArray(side * side)
      val cx = p.width * dice.nextDouble(); val cy = p.height * dice.nextDouble(); val angle = dice.nextDouble() * 360 - 180
      val t0 = System.nanoTime(); p.cut(a, side, side, cx, cy, size / side, angle)
      val t1 = System.nanoTime(); Plain(w, h, y, u, v, turn).cut(b, side, side, cx, cy, size / side, angle)
      fast += t1 - t0; plain += System.nanoTime() - t1
      val off = a.indices.count { i -> listOf(0, 8, 16).any { s -> Math.abs((a[i] shr s and 255) - (b[i] shr s and 255)) > 4 } }
      assertTrue("turn $turn size $size angle $angle: $off points differ", off < side * side / 200) // only along the picture's edge
    }
    println("fast ${fast / 24_000_000.0} ms, plain ${plain / 24_000_000.0} ms for each cut")
  }

  @Test fun lensAnglesAndTurns() {
    assertEquals(90.0, Lens.angle(2.0, 1.0, 1.0), .01)
    assertEquals(Lens.angle(2.0, 1.0, .6), Lens.widen(90.0, .6), .01)
    assertEquals(270, Lens.upright(270, 0, true)); assertEquals(0, Lens.upright(90, 90, false))
  }
}