/**
 * Optional WebGL renderer for the isometric view: zones as extruded blocks and
 * up to thousands of agents as GPU points. Raw WebGL 1, no dependencies.
 * Labels, markers and the mode watermark come from the Canvas 2D overlay.
 * If WebGL is unavailable or the context is lost, the scene falls back to 2D.
 */
import type { FestiEvent } from '@festiflow/contracts';
import { isoLift, project, transformFor } from '../../lib/camera.ts';
import { ACTIVITY_COLOURS } from './draw.ts';
import type { SceneInput } from './draw.ts';

const VS = `
attribute vec2 a_pos;
attribute vec3 a_col;
uniform vec2 u_scale;
uniform vec2 u_offset;
uniform vec2 u_viewport;
uniform float u_point;
varying vec3 v_col;
void main() {
  vec2 px = a_pos * u_scale + u_offset;
  vec2 clip = (px / u_viewport) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = u_point;
  v_col = a_col;
}`;
const FS = `
precision mediump float;
varying vec3 v_col;
uniform float u_round;
void main() {
  if (u_round > 0.5) {
    vec2 d = gl_PointCoord - vec2(0.5);
    if (dot(d, d) > 0.25) discard;
  }
  gl_FragColor = vec4(v_col, 1.0);
}`;

const ZONE_RGB: Record<string, [number, number, number]> = {
  entrance: [0.89, 0.91, 0.94], path: [0.93, 0.95, 0.96], stage: [0.91, 0.88, 0.95], queue: [0.98, 0.91, 0.83], activity: [0.87, 0.93, 0.87],
};
const BLOCK: Record<string, number> = { queue: 2.6, activity: 3.2, stage: 1.2 };
const hex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
const AGENT_RGB = ACTIVITY_COLOURS.map(hex);

export class IsoGlRenderer {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private zoneBuf: WebGLBuffer;
  private zoneCount = 0;
  private agentBuf: WebGLBuffer;
  private agentData = new Float32Array(0);
  private loc: { pos: number; col: number; scale: WebGLUniformLocation; offset: WebGLUniformLocation; viewport: WebGLUniformLocation; point: WebGLUniformLocation; round: WebGLUniformLocation };
  private eventId: string | null = null;
  lost = false;

  static create(canvas: HTMLCanvasElement): IsoGlRenderer | null {
    try {
      const gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true }) as WebGLRenderingContext | null;
      return gl ? new IsoGlRenderer(gl, canvas) : null;
    } catch {
      return null;
    }
  }

  private constructor(gl: WebGLRenderingContext, canvas: HTMLCanvasElement) {
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    this.zoneBuf = gl.createBuffer()!;
    this.agentBuf = gl.createBuffer()!;
    this.loc = {
      pos: gl.getAttribLocation(p, 'a_pos'), col: gl.getAttribLocation(p, 'a_col'),
      scale: gl.getUniformLocation(p, 'u_scale')!, offset: gl.getUniformLocation(p, 'u_offset')!,
      viewport: gl.getUniformLocation(p, 'u_viewport')!, point: gl.getUniformLocation(p, 'u_point')!, round: gl.getUniformLocation(p, 'u_round')!,
    };
  }

  /** Zone geometry in iso plane units (static per event). */
  private buildZones(event: FestiEvent, live: Map<string, number> | null) {
    const v: number[] = [];
    const tri = (a: [number, number], b: [number, number], c: [number, number], col: [number, number, number]) => v.push(a[0], a[1], ...col, b[0], b[1], ...col, c[0], c[1], ...col);
    const max = live ? Math.max(1, ...live.values()) : 1;
    const zones = [...event.zones].sort((a, b) => (b.polygon[0]![0] + b.polygon[0]![1]) - (a.polygon[0]![0] + a.polygon[0]![1]));
    for (const z of zones) {
      let col = ZONE_RGB[z.kind] ?? [0.9, 0.9, 0.9];
      if (live) {
        const n = live.get(z.id) ?? 0;
        const a = n > 0 ? 0.18 + 0.6 * Math.min(1, n / max) : 0;
        col = [1 - a * (1 - 0.18), 1 - a * (1 - 0.43), 1 - a * (1 - 0.71)];
      }
      const lift = isoLift(BLOCK[z.kind] ?? 0);
      const pts = z.polygon.map(([x, y]) => project('iso', x, y));
      const top = pts.map(([u, vv]) => [u, vv - lift] as [number, number]);
      for (let i = 1; i + 1 < pts.length; i++) tri(pts[0]!, pts[i]!, pts[i + 1]!, col);
      if (lift > 0) {
        const minX = Math.min(...z.polygon.map((p) => p[0]));
        const minY = Math.min(...z.polygon.map((p) => p[1]));
        for (let i = 0; i < z.polygon.length; i++) {
          const j = (i + 1) % z.polygon.length;
          const [ax, ay] = z.polygon[i]!;
          const [bx, by] = z.polygon[j]!;
          const south = ay === by && ay === minY;
          const west = ax === bx && ax === minX;
          if (!south && !west) continue;
          const f = south ? 0.86 : 0.78;
          const sc: [number, number, number] = [col[0] * f, col[1] * f, col[2] * f];
          tri(pts[i]!, pts[j]!, top[j]!, sc);
          tri(pts[i]!, top[j]!, top[i]!, sc);
        }
        for (let i = 1; i + 1 < top.length; i++) tri(top[0]!, top[i]!, top[i + 1]!, col);
      }
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.zoneBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    this.zoneCount = v.length / 5;
  }

  draw(s: SceneInput): boolean {
    const gl = this.gl;
    if (this.lost || gl.isContextLost()) return false;
    const live = s.mode === 'live' ? s.zones : null;
    if (live || this.eventId !== s.event.id) { this.buildZones(s.event, live); this.eventId = live ? null : s.event.id; }
    const { width, height } = s.viewport;
    const dpr = gl.canvas.width / Math.max(1, width);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    const bg = s.mode === 'synthetic' ? [0.969, 0.961, 0.984] : [0.961, 0.976, 0.969];
    gl.clearColor(bg[0]!, bg[1]!, bg[2]!, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    const t = transformFor('iso', s.viewport, s.camera);
    gl.uniform2f(this.loc.scale, t.k * dpr, t.k * dpr);
    gl.uniform2f(this.loc.offset, t.ox * dpr, t.oy * dpr);
    gl.uniform2f(this.loc.viewport, gl.canvas.width, gl.canvas.height);
    const bind = (buf: WebGLBuffer) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(this.loc.pos);
      gl.vertexAttribPointer(this.loc.pos, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(this.loc.col);
      gl.vertexAttribPointer(this.loc.col, 3, gl.FLOAT, false, 20, 8);
    };
    bind(this.zoneBuf);
    gl.uniform1f(this.loc.round, 0);
    gl.uniform1f(this.loc.point, 1);
    gl.drawArrays(gl.TRIANGLES, 0, this.zoneCount);
    if (s.mode === 'synthetic' && s.positions && s.activities && s.agentCount > 0) {
      if (this.agentData.length !== s.agentCount * 5) this.agentData = new Float32Array(s.agentCount * 5);
      const d = this.agentData;
      for (let i = 0; i < s.agentCount; i++) {
        const [u, v] = project('iso', s.positions[i * 2]!, s.positions[i * 2 + 1]!);
        const c = AGENT_RGB[s.activities[i]!] ?? AGENT_RGB[0]!;
        d.set([u, v - 0.35, c[0], c[1], c[2]], i * 5);
      }
      bind(this.agentBuf);
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
      gl.uniform1f(this.loc.round, 1);
      gl.uniform1f(this.loc.point, Math.max(2.5, Math.min(7, t.k * 0.55)) * dpr);
      gl.drawArrays(gl.POINTS, 0, s.agentCount);
    }
    return true;
  }
}
