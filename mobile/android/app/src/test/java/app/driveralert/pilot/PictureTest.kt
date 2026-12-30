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

  @Test fun lensAnglesAndTurns() {
    assertEquals(90.0, Lens.angle(2.0, 1.0, 1.0), .01)
    assertEquals(270, Lens.upright(270, 0, true)); assertEquals(0, Lens.upright(90, 90, false))
  }
}