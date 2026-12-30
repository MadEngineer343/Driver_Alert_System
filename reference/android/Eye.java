package app.drowsy.driver;

import android.content.Context;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.hardware.camera2.CameraAccessException;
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
import android.util.Range;
import android.util.Size;
import android.util.SizeF;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** The camera. Lists every lens the phone lets an app use, opens one, and keeps the newest picture as a JPEG. */
final class Eye {
    private final CameraManager manager;
    private HandlerThread thread;
    private Handler handler;
    private CameraDevice device;
    private CameraCaptureSession session;
    private ImageReader reader;
    private int opening; // changes each time, so that late answers from an old camera are ignored
    private byte[] frame;
    private long lastMs;
    volatile String error = "";
    volatile Lens lens;

    Eye(Context c) { manager = (CameraManager) c.getSystemService(Context.CAMERA_SERVICE); }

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

    /** Every usable lens, front ones first, widest first. */
    List<Lens> lenses() {
        List<Lens> out = new ArrayList<>();
        String[] ids;
        try { ids = manager.getCameraIdList(); } catch (Exception e) { error = String.valueOf(e.getMessage()); return out; }
        for (String id : ids) {
            try {
                CameraCharacteristics c = manager.getCameraCharacteristics(id);
                if (!has(c, CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE)) continue; // depth sensors and the like
                Lens normal = measure(c, id, null);
                add(out, normal);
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
        Image i = null;
        try {
            i = r.acquireLatestImage();
            long now = System.currentTimeMillis();
            if (i == null || mine != opening || now - lastMs < 38) return; // more than 25 a second would be wasted work
            lastMs = now;
            Image.Plane[] p = i.getPlanes();
            byte[] nv21 = nv21(i.getWidth(), i.getHeight(), p[0].getBuffer(), p[0].getRowStride(), p[1].getBuffer(), p[2].getBuffer(), p[1].getRowStride(), p[1].getPixelStride());
            ByteArrayOutputStream o = new ByteArrayOutputStream(120000);
            new YuvImage(nv21, ImageFormat.NV21, i.getWidth(), i.getHeight(), null).compressToJpeg(new Rect(0, 0, i.getWidth(), i.getHeight()), 85, o);
            synchronized (this) { if (mine == opening) frame = o.toByteArray(); }
        } catch (Exception e) { fail(mine, "picture failed: " + e.getMessage());
        } finally { if (i != null) i.close(); }
    }

    static byte[] nv21(int w, int h, ByteBuffer y, int yRow, ByteBuffer u, ByteBuffer v, int cRow, int cStep) {
        byte[] out = new byte[w * h + 2 * ((w + 1) / 2) * ((h + 1) / 2)];
        int at = 0;
        for (int r = 0; r < h; r++) { y.position(r * yRow); y.get(out, at, w); at += w; }
        int cw = w / 2, ch = h / 2;
        byte[] ur = new byte[(cw - 1) * cStep + 1], vr = new byte[ur.length];
        for (int r = 0; r < ch; r++) {
            u.position(r * cRow); u.get(ur); v.position(r * cRow); v.get(vr);
            for (int x = 0, k = 0; x < cw; x++, k += cStep) { out[at++] = vr[k]; out[at++] = ur[k]; }
        }
        return out;
    }

    /** The newest picture, once. Null when nothing new has arrived. */
    synchronized byte[] next() { byte[] f = frame; frame = null; return f; }

    synchronized void close() {
        opening++;
        try { if (session != null) session.close(); } catch (Exception ignored) { }
        try { if (device != null) device.close(); } catch (Exception ignored) { }
        try { if (reader != null) reader.close(); } catch (Exception ignored) { }
        if (thread != null) thread.quitSafely();
        session = null; device = null; reader = null; thread = null; frame = null;
    }
}
