package app.driveralert.pilot;

/** One way of using a camera: which lens, how far it is zoomed out, and how much it can see. */
final class Lens {
    String id;          // camera to open
    String physicalId;  // a lens inside that camera, or null
    float zoom = 1f;    // below 1 means zoomed out to the ultra-wide lens
    boolean front;
    boolean unlisted;   // the phone does not offer it to apps, so it may refuse to open
    int sensorTurn;
    double diagonal, longSide; // field of view in degrees

    String key() { return id + "/" + (physicalId == null ? "" : physicalId) + "/" + zoom; }

    /** Angle seen across a sensor length (mm) by a lens of this focal length (mm), zoomed by zoom. */
    static double angle(double length, double focal, double zoom) {
        return 2 * Math.toDegrees(Math.atan(length / (2 * focal * zoom)));
    }

    /** The angle seen once a view of this angle is zoomed, below 1 meaning zoomed out. */
    static double widen(double angle, double zoom) { return 2 * Math.toDegrees(Math.atan(Math.tan(Math.toRadians(angle) / 2) / zoom)); }

    /** Clockwise turn that makes the camera picture upright on a screen turned by screenTurn degrees. */
    static int upright(int sensorTurn, int screenTurn, boolean front) {
        return front ? (sensorTurn + screenTurn) % 360 : (sensorTurn - screenTurn + 360) % 360;
    }

    String label() {
        String side = front ? "Front" : "Back";
        String kind = diagonal >= 100 ? " ultra-wide" : diagonal >= 86 ? " wide" : diagonal < 50 ? " zoom" : "";
        return side + kind + ", sees about " + Math.round(diagonal) + "\u00b0" + (unlisted ? " (may not work)" : "");
    }
}
