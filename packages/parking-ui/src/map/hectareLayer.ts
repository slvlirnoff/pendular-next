/* Copied from apps/prisme/src/lib/hectareLayer.ts (9 Dec 2026), the same drawing approach as Prism; Prism keeps its own copy. */
import type { CustomLayerInterface, Map as MlMap } from 'maplibre-gl';
import { lv95ToWgs84 } from '@pareto/reach/geo';

/**
 * The hectares on the map, drawn by WebGL: one square per hectare, coloured by its class. A field
 * is 70,000 to 150,000 squares, too many for a GeoJSON layer that changes with every move of a
 * slider; here a change of class is one small buffer.
 *
 * Positions are kept relative to the site and the site is added in the matrix (in double
 * precision): a hectare is 2e-6 of the world, too fine for 32-bit positions counted from its edge.
 * Far out, where a hectare is smaller than a pixel, squares are drawn at least a pixel wide and
 * those that count are drawn over the others.
 */
const VERT = `
uniform mat4 u_matrix;
uniform float u_half;
uniform float u_pass;
uniform float u_alpha;
uniform vec4 u_pal[24];
attribute vec2 a_center;
attribute vec2 a_corner;
attribute float a_cls;
varying vec4 v_color;
void main() {
  int c = int(a_cls + 0.5);
  bool base = c == 0 || c == 14 || c == 15;
  if ((u_pass < 0.5) != base) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  v_color = u_pal[c] * u_alpha;
  gl_Position = u_matrix * vec4(a_center + a_corner * u_half, 0.0, 1.0);
}`;
const FRAG = `
precision mediump float;
varying vec4 v_color;
void main() { gl_FragColor = v_color; }`;

const EARTH = 40_075_016.686;
const mercX = (lon: number): number => (lon + 180) / 360;
const mercY = (lat: number): number => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const CORNERS = [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1];
const FADE_MS = 500;

interface Batch {
  n: number;
  geom: WebGLBuffer;
  cls: WebGLBuffer;
  born: number;
}

export interface GridFrame {
  /** LV95 corner of cell (0, 0) and the side of a cell. */
  e0: number;
  n0: number;
  cellM: number;
  /** The site: the origin positions are counted from. */
  lat: number;
  lon: number;
}

export class HectareLayer implements CustomLayerInterface {
  readonly id = 'pendular-hectares';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private map: MlMap | null = null;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private loc: { matrix: WebGLUniformLocation | null; half: WebGLUniformLocation | null; pass: WebGLUniformLocation | null; alpha: WebGLUniformLocation | null; pal: WebGLUniformLocation | null; center: number; corner: number; cls: number } | null = null;
  private batches: Batch[] = [];
  private frame: GridFrame | null = null;
  private origin = { x: 0, y: 0 };
  private halfCell = 0;
  private palette = new Float32Array(96);
  /** What was asked before the layer had its context. */
  private waiting: (() => void)[] = [];

  onAdd(map: MlMap, gl: WebGLRenderingContext): void {
    this.map = map;
    this.gl = gl;
    const shader = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
    this.program = p;
    this.loc = {
      matrix: gl.getUniformLocation(p, 'u_matrix'),
      half: gl.getUniformLocation(p, 'u_half'),
      pass: gl.getUniformLocation(p, 'u_pass'),
      alpha: gl.getUniformLocation(p, 'u_alpha'),
      pal: gl.getUniformLocation(p, 'u_pal'),
      center: gl.getAttribLocation(p, 'a_center'),
      corner: gl.getAttribLocation(p, 'a_corner'),
      cls: gl.getAttribLocation(p, 'a_cls'),
    };
    for (const w of this.waiting.splice(0)) w();
  }

  onRemove(): void {
    this.drop();
    if (this.gl && this.program) this.gl.deleteProgram(this.program);
    this.gl = null;
    this.program = null;
    this.map = null;
  }

  private ready(then: () => void): void {
    if (this.gl) then();
    else this.waiting.push(then);
  }

  private drop(): void {
    for (const b of this.batches) {
      this.gl?.deleteBuffer(b.geom);
      this.gl?.deleteBuffer(b.cls);
    }
    this.batches = [];
  }

  /** Empties the layer and sets the grid of the next hectares. */
  reset(frame: GridFrame): void {
    this.ready(() => {
      this.drop();
      this.frame = frame;
      this.origin = { x: mercX(frame.lon), y: mercY(frame.lat) };
      this.halfCell = frame.cellM / 2 / (EARTH * Math.cos((frame.lat * Math.PI) / 180));
      this.map?.triggerRepaint();
    });
  }

  clear(): void {
    this.ready(() => {
      this.drop();
      this.map?.triggerRepaint();
    });
  }

  /** The colours of classes 0 to 7, premultiplied. */
  setPalette(colors: [number, number, number, number][]): void {
    this.palette.fill(0);
    colors.forEach((c, i) => this.palette.set(c, i * 4));
    this.map?.triggerRepaint();
  }

  /** Adds hectares by column and row, with their classes; they fade in when `fade`. Returns the number of the batch. */
  add(x: Uint16Array, y: Uint16Array, cls: Uint8Array, fade: boolean): void {
    this.ready(() => {
      const gl = this.gl!;
      const f = this.frame;
      if (!f) return;
      const n = x.length;
      // Per vertex: the centre (two floats), then the corner (two signed bytes, two unused).
      const geom = new ArrayBuffer(n * 6 * 12);
      const view = new DataView(geom);
      for (let i = 0; i < n; i++) {
        const { lat, lon } = lv95ToWgs84(f.e0 + (x[i]! + 0.5) * f.cellM, f.n0 + (y[i]! + 0.5) * f.cellM);
        const cx = mercX(lon) - this.origin.x;
        const cy = mercY(lat) - this.origin.y;
        for (let v = 0; v < 6; v++) {
          const o = (i * 6 + v) * 12;
          view.setFloat32(o, cx, true);
          view.setFloat32(o + 4, cy, true);
          view.setInt8(o + 8, CORNERS[v * 2]!);
          view.setInt8(o + 9, CORNERS[v * 2 + 1]!);
        }
      }
      const b: Batch = { n, geom: gl.createBuffer()!, cls: gl.createBuffer()!, born: fade ? performance.now() : 0 };
      gl.bindBuffer(gl.ARRAY_BUFFER, b.geom);
      gl.bufferData(gl.ARRAY_BUFFER, geom, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.cls);
      gl.bufferData(gl.ARRAY_BUFFER, perVertex(cls), gl.DYNAMIC_DRAW);
      this.batches.push(b);
      this.map?.triggerRepaint();
    });
  }

  /** New classes for the hectares of the first batch (the field). */
  setClasses(cls: Uint8Array): void {
    this.ready(() => {
      const b = this.batches[0];
      if (!b || b.n !== cls.length) return;
      const gl = this.gl!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b.cls);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, perVertex(cls));
      this.map?.triggerRepaint();
    });
  }

  render(gl: WebGLRenderingContext, matrix: ArrayLike<number>): void {
    const map = this.map;
    const loc = this.loc;
    if (!map || !loc || !this.program || this.batches.length === 0) return;
    // The matrix with the site added: positions are counted from it.
    const m = new Float32Array(16);
    for (let i = 0; i < 16; i++) m[i] = matrix[i]!;
    for (let i = 0; i < 4; i++) m[12 + i] = matrix[i]! * this.origin.x + matrix[4 + i]! * this.origin.y + matrix[12 + i]!;
    // Half the side of a square: a hectare with a hairline between neighbours once it is large, never less than about a pixel.
    const px = 1 / (512 * 2 ** map.getZoom());
    const cellPx = (this.halfCell * 2) / px;
    const half = Math.max(this.halfCell - (cellPx > 8 ? 0.5 * px : 0), 0.65 * px);

    gl.useProgram(this.program);
    gl.uniformMatrix4fv(loc.matrix, false, m);
    gl.uniform1f(loc.half, half);
    gl.uniform4fv(loc.pal, this.palette);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enableVertexAttribArray(loc.center);
    gl.enableVertexAttribArray(loc.corner);
    gl.enableVertexAttribArray(loc.cls);
    const now = performance.now();
    let fading = false;
    // The hectares outside the count first, those that count over them.
    for (const pass of [0, 1]) {
      gl.uniform1f(loc.pass, pass);
      for (const b of this.batches) {
        const alpha = b.born ? Math.min(1, (now - b.born) / FADE_MS) : 1;
        if (alpha < 1) fading = true;
        gl.uniform1f(loc.alpha, alpha);
        gl.bindBuffer(gl.ARRAY_BUFFER, b.geom);
        gl.vertexAttribPointer(loc.center, 2, gl.FLOAT, false, 12, 0);
        gl.vertexAttribPointer(loc.corner, 2, gl.BYTE, false, 12, 8);
        gl.bindBuffer(gl.ARRAY_BUFFER, b.cls);
        gl.vertexAttribPointer(loc.cls, 1, gl.UNSIGNED_BYTE, false, 1, 0);
        gl.drawArrays(gl.TRIANGLES, 0, b.n * 6);
      }
    }
    gl.disableVertexAttribArray(loc.center);
    gl.disableVertexAttribArray(loc.corner);
    gl.disableVertexAttribArray(loc.cls);
    if (fading) map.triggerRepaint();
  }
}

/** One class per hectare as one per vertex of its square. */
function perVertex(cls: Uint8Array): Uint8Array {
  const out = new Uint8Array(cls.length * 6);
  for (let i = 0; i < cls.length; i++) out.fill(cls[i]!, i * 6, i * 6 + 6);
  return out;
}
