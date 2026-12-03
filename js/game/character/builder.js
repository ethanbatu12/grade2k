// Geometry builder for lofted, skinned surfaces.
// A "tube" is a stack of cross-section rings; each ring carries bone weights, so the
// resulting surface bends smoothly with the skeleton (like a game character's skin).
import * as THREE from 'three';

export class SkinBuilder {
  constructor() {
    this.pos = []; this.uv = []; this.idx = []; this.si = []; this.sw = [];
    this.seams = []; // [vertA, vertB] pairs that share a normal across the UV seam
  }
  get count() { return this.pos.length / 3; }

  _vert(x, y, z, u, v, w) {
    this.pos.push(x, y, z); this.uv.push(u, v);
    const ww = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = ww.reduce((s, p) => s + p[1], 0) || 1;
    for (let k = 0; k < 4; k++) {
      this.si.push(ww[k] ? ww[k][0] : 0);
      this.sw.push(ww[k] ? ww[k][1] / tot : 0);
    }
    return this.count - 1;
  }

  /**
   * rings: [{ c:[x,y,z], rx, ry, ax?:[..], ay?:[..], w:[[boneIndex, weight],..], v? }]
   * opts.mod(theta, ring, j) -> radius multiplier (muscles, shapes)
   * opts.skip(thetaMid, j) -> true to leave a quad out (arm holes)
   */
  tube(rings, seg, opts = {}) {
    const { mod = null, skip = null, capStart = false, capEnd = false, uOffset = 0 } = opts;
    const base = this.count;
    const row = seg + 1;
    rings.forEach((r, j) => {
      const ax = r.ax || [1, 0, 0], ay = r.ay || [0, 0, 1];
      for (let i = 0; i <= seg; i++) {
        const th = (i / seg) * Math.PI * 2;
        const s = mod ? mod(th, r, j) : 1;
        const cx = Math.cos(th) * r.rx * s, sy = Math.sin(th) * r.ry * s;
        this._vert(
          r.c[0] + ax[0] * cx + ay[0] * sy,
          r.c[1] + ax[1] * cx + ay[1] * sy,
          r.c[2] + ax[2] * cx + ay[2] * sy,
          i / seg + uOffset, r.v ?? j / Math.max(1, rings.length - 1), r.w);
      }
      this.seams.push([base + j * row, base + j * row + seg]);
    });
    // decide winding so faces point outward
    let flip = false;
    {
      const P = this.pos, a = base, b = base + 1, c = base + row;
      const v = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
      const A = v(a), Bv = v(b), C = v(c);
      const e1 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], e2 = [Bv[0] - A[0], Bv[1] - A[1], Bv[2] - A[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const rc = rings[0].c;
      const rad = [A[0] - rc[0], A[1] - rc[1], A[2] - rc[2]];
      flip = n[0] * rad[0] + n[1] * rad[1] + n[2] * rad[2] < 0;
    }
    const tri = (p, q, r) => flip ? this.idx.push(p, r, q) : this.idx.push(p, q, r);
    for (let j = 0; j < rings.length - 1; j++) {
      for (let i = 0; i < seg; i++) {
        if (skip && skip(((i + 0.5) / seg) * Math.PI * 2, j)) continue;
        const a = base + j * row + i, b = a + 1, c = a + row, d = c + 1;
        tri(a, c, b); tri(b, c, d);
      }
    }
    const cap = (j, nb) => {
      const r = rings[j], o = rings[nb].c;
      const want = [r.c[0] - o[0], r.c[1] - o[1], r.c[2] - o[2]]; // away from the tube
      const ci = this._vert(r.c[0], r.c[1], r.c[2], 0.5, r.v ?? 0, r.w);
      const P = this.pos;
      const a0 = base + j * row, b0 = a0 + 1;
      const e1 = [P[a0 * 3] - r.c[0], P[a0 * 3 + 1] - r.c[1], P[a0 * 3 + 2] - r.c[2]];
      const e2 = [P[b0 * 3] - r.c[0], P[b0 * 3 + 1] - r.c[1], P[b0 * 3 + 2] - r.c[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const same = n[0] * want[0] + n[1] * want[1] + n[2] * want[2] > 0;
      for (let i = 0; i < seg; i++) {
        const a = base + j * row + i, b = a + 1;
        if (same) this.idx.push(ci, a, b); else this.idx.push(ci, b, a);
      }
    };
    if (capStart) cap(0, 1);
    if (capEnd) cap(rings.length - 1, rings.length - 2);
    return this;
  }

  build(skinned = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (skinned) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    }
    g.setIndex(this.idx);
    g.computeVertexNormals();
    // smooth the UV seam so no hard crease shows down each limb
    const n = g.attributes.normal;
    for (const [a, b] of this.seams) {
      const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b);
      const l = Math.hypot(x, y, z) || 1;
      n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
    }
    g.computeBoundingSphere();
    return g;
  }
}

export const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
export const gauss = (x, s) => Math.exp(-(x * x) / (2 * s * s));
