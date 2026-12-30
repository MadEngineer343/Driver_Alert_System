package app.driveralert.pilot;

import android.content.Context;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.OutputConfiguration;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Range;
import android.util.Size;
import android.util.SizeF;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** The camera. Lists every lens the phone lets an app use, opens one, and hands over each picture. */
final class Eye {
    /** Called on the camera thread. While it works, newer pictures replace each other, so it never falls behind. */
    interface Sink { void picture(Picture p, Lens lens); }

    private final Sink sink;
    private final CameraManager manager;
    private HandlerThread thread;
    private Handler handler;
    private CameraDevice device;
    private CameraCaptureSession session;
    private ImageReader reader;
    private int opening; // changes each time, so that late answers from an old camera are ignored
    private long lastMs;
    private List<String> unlisted; // looked for once
    volatile String error = "";
    volatile Lens lens;

    Eye(Context c, Sink sink) { this.sink = sink; manager = (CameraManager) c.getSystemService(Context.CAMERA_SERVICE); }

    private static Lens measure(CameraCharacteristics c, String id, String physical) {
        Lens l = new Lens();
        l.id = id; l.physicalId = physical;
        Integer facing = c.get(CameraCharacteristics.LENS_FACING), turn = c.get(CameraCharacteristics.SENSOR_ORIENTATION);
        l.front = facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT;
        l.sensorTurn = turn == null ? 90 : turn;
        SizeF mm = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        float[] focal = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        Rect active = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        Size all = c.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE);
        if (mm == null || focal == null || focal.length == 0 || focal[0] <= 0) return l;
        double w = mm.getWidth(), h = mm.getHeight();
        if (active != null && all != null && all.getWidth() > 0 && all.getHeight() > 0) {
            w *= (double) active.width() / all.getWidth(); h *= (double) active.height() / all.getHeight();
        }
        l.longSide = Lens.angle(Math.max(w, h), focal[0], 1);
        l.diagonal = Lens.angle(Math.hypot(w, h), focal[0], 1);
        return l;
    }

    private static boolean has(CameraCharacteristics c, int capability) {
        int[] all = c.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
        if (all != null) for (int a : all) if (a == capability) return true;
        return false;
    }

    /** Some makers leave the ultra-wide camera out of the list but still let an app open it by its number. */
    private List<String> unlisted(List<String> listed) {
        List<String> found = new ArrayList<>();
        for (int n = 0; n < 64; n++) {
            String id = String.valueOf(n);
            if (listed.contains(id)) continue;
            try { if (manager.getCameraCharacteristics(id) != null) found.add(id); } catch (Exception ignored) { } // no such camera
        }
        return found;
    }

    /** The view when a camera can zoom out past its normal lens, or null. */
    private static Lens zoomedOut(CameraCharacteristics c, String id, Lens normal) {
        if (Build.VERSION.SDK_INT < 30 || normal.diagonal <= 0) return null;
        Range<Float> z = c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
        if (z == null || z.getLower() >= 0.95f || z.getLower() <= 0) return null;
        Lens l = new Lens();
        l.id = id; l.front = normal.front; l.sensorTurn = normal.sensorTurn; l.zoom = z.getLower(); l.unlisted = normal.unlisted;
        l.diagonal = Lens.widen(normal.diagonal, l.zoom); l.longSide = Lens.widen(normal.longSide, l.zoom);
        return l;
    }

    /** Every usable lens, front ones first, widest first. */
    List<Lens> lenses() {
        List<Lens> out = new ArrayList<>();
        List<String> ids;
        try { ids = new ArrayList<>(Arrays.asList(manager.getCameraIdList())); } catch (Exception e) { error = String.valueOf(e.getMessage()); return out; }
        if (unlisted == null) unlisted = unlisted(ids);
        ids.addAll(unlisted);
        for (String id : ids) {
            try {
                CameraCharacteristics c = manager.getCameraCharacteristics(id);
                if (!has(c, CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE)) continue; // depth sensors and the like
                Lens normal = measure(c, id, null);
                normal.unlisted = unlisted.contains(id);
                if (normal.unlisted && normal.diagonal <= 0) continue;
                add(out, normal);
                Lens wide = zoomedOut(c, id, normal);
                if (wide != null) add(out, wide);
                if (Build.VERSION.SDK_INT < 28 || !has(c, CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA)) continue;
                Lens widest = null;
                for (String p : c.getPhysicalCameraIds()) {
                    try {
                        Lens l = measure(manager.getCameraCharacteristics(p), id, p);
                        l.front = normal.front; l.sensorTurn = normal.sensorTurn;
                        if (widest == null || l.diagonal > widest.diagonal) widest = l;
                    } catch (Exception ignored) { }
                }
                if (widest == null || widest.diagonal < normal.diagonal * 1.12) continue;
                if (Build.VERSION.SDK_INT >= 30) {
                    Range<Float> z = c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                    if (z != null && z.getLower() < 0.95f) { widest.zoom = z.getLower(); widest.physicalId = null; }
                }
                add(out, widest);
            } catch (Exception ignored) { }
        }
        Collections.sort(out, new Comparator<Lens>() {
            @Override public int compare(Lens a, Lens b) { return a.front != b.front ? (a.front ? -1 : 1) : Double.compare(b.diagonal, a.diagonal); }
        });
        return out;
    }

    private static void add(List<Lens> out, Lens l) {
        for (Lens o : out) if (o.front == l.front && Math.abs(o.diagonal - l.diagonal) < 1.5) return; // the same lens listed twice
        out.add(l);
    }

    /** Largest 4:3 size up to maxWidth: 4:3 uses the whole sensor, while 16:9 would cut off part of the view. */
    static Size choose(Size[] sizes, int maxWidth) {
        Size best = null, any = null;
        for (Size s : sizes) {
            if (s.getWidth() > maxWidth || s.getWidth() < 480) continue;
            if (any == null || s.getWidth() * s.getHeight() > any.getWidth() * any.getHeight()) any = s;
            if (Math.abs(s.getWidth() * 3 - s.getHeight() * 4) > s.getWidth() / 20) continue;
            if (best == null || s.getWidth() > best.getWidth()) best = s;
        }
        return best != null ? best : any != null ? any : sizes[0];
    }

    synchronized void open(final Lens l) {
        close();
        error = ""; lens = l;
        final int mine = opening;
        thread = new HandlerThread("camera"); thread.start(); handler = new Handler(thread.getLooper());
        try {
            final CameraCharacteristics c = manager.getCameraCharacteristics(l.id);
            StreamConfigurationMap map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Size size = choose(map.getOutputSizes(ImageFormat.YUV_420_888), l.diagonal > 90 ? 1280 : 800);
            reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 3);
            reader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
                @Override public void onImageAvailable(ImageReader r) { take(r, mine); }
            }, handler);
            manager.openCamera(l.id, new CameraDevice.StateCallback() {
                @Override public void onOpened(CameraDevice d) {
                    synchronized (Eye.this) { if (mine != opening) { d.close(); return; } device = d; }
                    start(d, c, l, mine);
                }
                @Override public void onDisconnected(CameraDevice d) { d.close(); fail(mine, "another app took the camera"); }
                @Override public void onError(CameraDevice d, int code) { d.close(); fail(mine, "camera error " + code); }
            }, handler);
        } catch (SecurityException e) { fail(mine, "camera not allowed");
        } catch (Exception e) { fail(mine, e.getClass().getSimpleName() + " " + e.getMessage()); }
    }

    private void fail(int mine, String why) { if (mine == opening) error = why; }

    private void start(CameraDevice d, final CameraCharacteristics c, final Lens l, final int mine) {
        try {
            final CaptureRequest.Builder b = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            b.addTarget(reader.getSurface());
            b.set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_OFF); // it crops the view
            Range<Integer> fps = pace(c.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES));
            if (fps != null) b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fps);
            if (Build.VERSION.SDK_INT >= 30 && l.zoom < 1f) b.set(CaptureRequest.CONTROL_ZOOM_RATIO, l.zoom);
            OutputConfiguration out = new OutputConfiguration(reader.getSurface());
            if (Build.VERSION.SDK_INT >= 28 && l.physicalId != null) out.setPhysicalCameraId(l.physicalId);
            d.createCaptureSessionByOutputConfigurations(Collections.singletonList(out), new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession s) {
                    synchronized (Eye.this) { if (mine != opening) return; session = s; }
                    try { s.setRepeatingRequest(b.build(), null, handler); }
                    catch (Exception e) { fail(mine, "could not start: " + e.getMessage()); }
                }
                @Override public void onConfigureFailed(CameraCaptureSession s) { fail(mine, "this lens cannot be used by other apps"); }
            }, handler);
        } catch (Exception e) { fail(mine, "could not start: " + e.getMessage()); }
    }

    /** About 30 pictures a second, letting it slow down in the dark so the picture stays bright. */
    static Range<Integer> pace(Range<Integer>[] all) {
        Range<Integer> best = null;
        if (all != null) for (Range<Integer> r : all) {
            if (r.getUpper() > 30 || r.getUpper() < 15 || r.getLower() < 10) continue;
            if (best == null || r.getUpper() > best.getUpper() || (r.getUpper().equals(best.getUpper()) && r.getLower() < best.getLower())) best = r;
        }
        return best;
    }

    private void take(ImageReader r, int mine) {
        Picture picture;
        synchronized (this) { // close() waits for this, so the picture's memory is not taken away while it is copied
            if (mine != opening) return;
            Image i = null;
            try {
                i = r.acquireLatestImage();
                long now = SystemClock.elapsedRealtime();
                if (i == null || now - lastMs < 38) return; // more than 25 a second would be wasted work
                lastMs = now;
                picture = Picture.copy(i);
            } catch (Exception e) { fail(mine, "picture failed: " + e.getMessage()); return;
            } finally { if (i != null) i.close(); }
        }
        try { sink.picture(picture, lens); } catch (Exception e) { fail(mine, "face tracking failed: " + e.getMessage()); }
    }
    synchronized void close() {
        opening++;
        try { if (session != null) session.close(); } catch (Exception ignored) { }
        try { if (device != null) device.close(); } catch (Exception ignored) { }
        try { if (reader != null) reader.close(); } catch (Exception ignored) { }
        if (thread != null) thread.quitSafely();
        session = null; device = null; reader = null; thread = null;
    }
}
