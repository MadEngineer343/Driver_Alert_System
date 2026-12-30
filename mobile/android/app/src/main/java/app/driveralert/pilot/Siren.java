package app.driveralert.pilot;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.VibrationEffect;
import android.os.Vibrator;

/** The loud alarm. It plays as an alarm clock does, so silent mode does not mute it, at full alarm volume. */
final class Siren {
    private static final int RATE = 22050;
    private final AudioManager audio;
    private final Vibrator vibrator;
    private AudioTrack track;
    private int kind, before = -1;

    Siren(Context c) {
        audio = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        vibrator = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
    }

    /** Kind 2: fast beeps. Kind 3: a siren sweeping 800 to 3000 Hz, where phone speakers are loudest. */
    static short[] sound(int kind) {
        int n = kind == 2 ? RATE * 2 / 5 : RATE * 3 / 5;
        short[] s = new short[n];
        double phase = 0;
        for (int i = 0; i < n; i++) {
            double t = (double) i / RATE, part = (double) i / n;
            double hz = kind == 2 ? 2600 : 800 + 2200 * (1 - Math.abs(2 * part - 1));
            phase += 2 * Math.PI * hz / RATE;
            double on = kind == 2 ? ((t % 0.2) < 0.13 ? 1 : 0) : 1;
            double wave = Math.max(-1, Math.min(1, 2.2 * Math.sin(phase)));
            s[i] = (short) (wave * on * 32000);
        }
        return s;
    }

    synchronized void set(int wanted) {
        if (wanted == kind) return;
        stop();
        kind = wanted;
        if (wanted < 2) return;
        try {
            before = audio.getStreamVolume(AudioManager.STREAM_ALARM);
            audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
        } catch (Exception ignored) { }
        try {
            short[] s = sound(wanted);
            track = new AudioTrack(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
                new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
                s.length * 2, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE);
            track.write(s, 0, s.length);
            track.setLoopPoints(0, s.length, -1);
            track.play();
        } catch (Exception ignored) { }
        try { vibrator.vibrate(VibrationEffect.createWaveform(wanted == 2 ? new long[] {0, 180, 120} : new long[] {0, 600, 100}, 0)); } catch (Exception ignored) { }
    }

    private void stop() {
        if (track != null) { try { track.pause(); track.flush(); track.release(); } catch (Exception ignored) { } track = null; }
        try { vibrator.cancel(); } catch (Exception ignored) { }
        if (before >= 0) { try { audio.setStreamVolume(AudioManager.STREAM_ALARM, before, 0); } catch (Exception ignored) { } before = -1; }
    }
}
