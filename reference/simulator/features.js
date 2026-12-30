// Finds the driver's face in a camera picture and turns it into the few numbers detector.js needs.
// Only this file depends on MediaPipe. A wide lens makes the face small and lets it sit anywhere in
// the picture, so the face model is given a square cut-out that follows the face, turned upright.
(function (root) {
  const RIGHT = [33, 160, 158, 133, 153, 144], LEFT = [362, 385, 387, 263, 373, 380], SIDE = 384, RAD = Math.PI / 180;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // Eye aspect ratio (Soukupova and Cech, 2016): eye height divided by eye width.
  const ear = (p, i) => (dist(p[i[1]], p[i[5]]) + dist(p[i[2]], p[i[4]])) / (2 * dist(p[i[0]], p[i[3]]) || 1);

  class FaceTracker {
    constructor(landmarker) {
      this.lm = landmarker; this.roi = null; this.miss = 0;
      this.c = document.createElement('canvas'); this.c.width = this.c.height = SIDE;
      this.g = this.c.getContext('2d', { alpha: false });
    }
    // Where to look: near the last face first, then the whole picture, then parts of it, then tilted.
    look(W, H) {
      const big = Math.max(W, H), part = big * 0.55, small = big * 0.36, r = this.roi, k = this.miss;
      if (r && k === 0) return r;
      const at = (x, y, size, a) => ({ x: W * x, y: H * y, size, a });
      const list = [at(.5, .5, big, 0), at(.5, .5, part, 0), at(.5, .5, small, 0), at(.25, .5, part, 0), at(.75, .5, part, 0)];
      for (const [x, y] of [[.5, .3], [.3, .5], [.7, .5], [.3, .32], [.7, .32], [.5, .7], [.3, .68], [.7, .68]]) list.push(at(x, y, small, 0));
      list.push(at(.5, .5, big * .8, 40), at(.5, .5, big * .8, -40), at(.5, .5, big, 90), at(.5, .5, big, -90), at(.5, .5, big, 180));
      if (r) list.unshift({ ...r, size: r.size * 1.5 }, { ...r, size: r.size * 1.5, a: 0 });
      return list[(r ? k - 1 : k) % list.length];
    }
    detect(source, W, H, t) {
      const r = this.look(W, H), g = this.g, s = SIDE / r.size, cos = Math.cos(r.a * RAD), sin = Math.sin(r.a * RAD);
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#808080'; g.fillRect(0, 0, SIDE, SIDE);
      g.translate(SIDE / 2, SIDE / 2); g.rotate(-r.a * RAD); g.scale(s, s); g.translate(-r.x, -r.y); g.drawImage(source, 0, 0, W, H);
      const res = this.lm.detectForVideo(this.c, t);
      if (!res.faceLandmarks || !res.faceLandmarks.length) { this.miss++; if (this.miss > 60) this.roi = null; return { t, face: false }; }
      this.miss = 0;
      const cut = res.faceLandmarks[0];
      const p = cut.map(q => { const u = (q.x - .5) * r.size, v = (q.y - .5) * r.size; return { x: r.x + u * cos - v * sin, y: r.y + u * sin + v * cos }; });

      // Follow the face, but move the cut-out only when needed, because each move restarts tracking.
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const q of p) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, size = Math.max(x1 - x0, y1 - y0) * 2.1;
      const lean = Math.atan2(p[10].x - p[152].x, p[152].y - p[10].y) / RAD; // clockwise in the picture
      const turn = ((lean - r.a + 540) % 360) - 180;
      if (r !== this.roi || Math.hypot(cx - r.x, cy - r.y) > r.size * .16 || size / r.size > 1.35 || size / r.size < .7 || Math.abs(turn) > 28)
        this.roi = { x: cx, y: cy, size, a: Math.abs(lean) > 25 ? lean : 0 };

      const b = {}; for (const c of (res.faceBlendshapes[0] || { categories: [] }).categories) b[c.categoryName] = c.score;
      const m = res.facialTransformationMatrixes[0].data, M = (i, j) => m[j * 4 + i]; // column-major
      const R = [0, 1, 2].map(j => [M(0, j) * cos + M(1, j) * sin, -M(0, j) * sin + M(1, j) * cos, M(2, j)]); // columns, upright again
      for (const c of R) { const n = Math.hypot(...c); c[0] /= n; c[1] /= n; c[2] /= n; }
      return {
        t, face: true, points: p, faceSize: Math.max(x1 - x0, y1 - y0), R, // R: head's right, up and forward directions, as the camera sees them
        earR: ear(cut, RIGHT), earL: ear(cut, LEFT), blinkR: b.eyeBlinkRight || 0, blinkL: b.eyeBlinkLeft || 0,
        mouth: dist(cut[13], cut[14]) / (dist(cut[78], cut[308]) || 1),
        camYaw: Math.atan2(R[2][0], R[2][2]) / RAD // how far the face is turned from the camera itself
      };
    }
  }
  root.FaceTracker = FaceTracker;
})(typeof window === 'undefined' ? module.exports : window);
