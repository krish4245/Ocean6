/**
 * `Ocean`: simulation provider + clipmap mesh + water material + sky, as one
 * `Object3D`. Add it to a scene, call `update(camera, t, dt)` every frame.
 *
 * The simulation is any `CascadeProvider`: by default the gpu layer's
 * `OceanSim`; the render e2e page injects a CPU stub instead.
 */
import * as THREE from "three";
import { cloneParams, tierConfig, type OceanParams } from "../core/params";
import { NULL_TIMER, type GpuTimer } from "../gpu/gpuTimer";
import { OceanSim } from "../gpu/oceanSim";
import type { CascadeProvider } from "./cascadeTextures";
import { clipmapChunks, snapCamera } from "./clipmap";
import { ScenePass } from "./scenePass";
import { Sky } from "./sky";
import { WaterMaterial } from "./waterMaterial";
import { build4kWaterNormalTarget } from "./waterNormalAtlas";

export interface OceanOptions {
  /** Rings around the centre grid (default 10 → ±32 km at 64 segments / 1 m). */
  rings?: number;
  /** Centre-grid cell in metres (default 1). */
  baseCell?: number;
  /** Simulation to render; defaults to a new `OceanSim` on the renderer. */
  sim?: CascadeProvider;
  /** GPU section timer (`gpu/gpuTimer`); the sim and the pre-pass report into it. */
  timer?: GpuTimer;
}

export class Ocean extends THREE.Object3D {
  readonly sim: CascadeProvider;
  readonly sky: Sky;
  /** Scene colour + depth pre-pass the water reads for shallows and reflections (spec §1.11, §1.12). */
  readonly scenePass: ScenePass;
  /** Replaced (not mutated) on a quality change; re-read after `setParams`. */
  material!: WaterMaterial;
  /** Core surface mesh (kept for compatibility); outer sectors live in `chunks`. */
  mesh!: THREE.Mesh;
  private chunks: { mesh: THREE.Mesh; bounds: THREE.Box3; isCore: boolean }[] = [];
  private params: OceanParams;
  private readonly baseCell: number;
  private readonly rings: number;
  private readonly renderer: THREE.WebGLRenderer;
  private terrain: { tex: THREE.Texture; x: number; z: number; extent: number } | null = null;
  private waterNormalsTarget: THREE.WebGLRenderTarget | null = null;
  private readonly drawSize = new THREE.Vector2(1, 1);
  private readonly frustum = new THREE.Frustum();
  private readonly projView = new THREE.Matrix4();
  private readonly tmpBox = new THREE.Box3();
  private readonly timer: GpuTimer;
  /** `Sky.version` the material's sky uniforms were last bound from. */
  private skyVersion = -1;
  private simAccum = 1;
  private simInitialized = false;

  constructor(renderer: THREE.WebGLRenderer, params: OceanParams, opts: OceanOptions = {}) {
    super();
    this.name = "Ocean";
    this.renderer = renderer;
    this.params = cloneParams(params);
    this.timer = opts.timer ?? NULL_TIMER;
    this.sim = opts.sim ?? new OceanSim(renderer, this.params);
    if (this.sim instanceof OceanSim) this.sim.timer = this.timer;
    this.baseCell = opts.baseCell ?? 1;
    this.rings = opts.rings ?? 7;

    this.sky = new Sky(renderer);
    this.add(this.sky.skybox);
    this.scenePass = new ScenePass(renderer);
    this.waterNormalsTarget = build4kWaterNormalTarget(renderer);
    this.buildSurface();
  }

  setParams(p: OceanParams): void {
    const prevQuality = this.params.quality;
    this.params = cloneParams(p);
    this.sim.setParams(this.params);
    // A tier change alters the cascade count (a shader define) and the
    // clipmap density: the material and geometry must be rebuilt, not patched.
    if (p.quality !== prevQuality) this.buildSurface();
    else this.material.setParams(this.params);
  }

  /**
   * After a WebGL context restore: three re-uploads textures, programs and
   * geometry on its own, but render-target *contents* (h0 spectra, foam,
   * the sky cubemap) and the readback PBOs are gone. Rebuild the sim and
   * the surface the way a tier change does, and re-render the sky.
   */
  contextRestored(): void {
    this.sim.contextRestored?.();
    this.sky.invalidate();
    this.waterNormalsTarget = build4kWaterNormalTarget(this.renderer);
    this.buildSurface(true);
  }

  /**
   * (Re)create the water mesh + material for the current tier and cascades.
   * With `afterLoss` the old ones are dropped rather than disposed: their GL
   * objects died with the context, and three would only report each delete
   * of a dead object as an error.
   */
  private buildSurface(afterLoss = false): void {
    if (this.chunks.length > 0) {
      for (const ch of this.chunks) {
        this.remove(ch.mesh);
        if (!afterLoss) ch.mesh.geometry.dispose();
      }
      this.chunks.length = 0;
      if (!afterLoss) this.material.dispose();
    }
    const tier = tierConfig(this.params.quality);
    this.material = new WaterMaterial(this.sim.cascades.length);
    this.material.setParams(this.params);
    this.material.setSky(this.sky.cubemap, this.sky.sunDirection, this.sky.moonDirection, this.sky.moonIntensity);
    this.skyVersion = this.sky.version;
    this.material.setCascades(this.sim.cascades);
    this.material.setScene(this.scenePass.color, this.scenePass.depth);
    if (this.terrain) this.material.setTerrain(this.terrain.tex, this.terrain.x, this.terrain.z, this.terrain.extent);
    if (this.waterNormalsTarget) this.material.setWaterNormals(this.waterNormalsTarget.texture);
    const built = clipmapChunks(tier.meshSegments, this.rings, this.baseCell);
    for (let i = 0; i < built.length; i++) {
      const b = built[i]!;
      const m = new THREE.Mesh(b.geometry, this.material);
      m.frustumCulled = false;
      m.name = b.isCore ? "OceanSurface" : `OceanChunk${i}`;
      this.add(m);
      this.chunks.push({ mesh: m, bounds: b.bounds, isCore: b.isCore });
      if (b.isCore) this.mesh = m;
    }
  }

  update(camera: THREE.Camera, t: number, dt: number): void {
    // Pace FFT passes on high-refresh displays (120–144+ Hz) so the sim runs
    // smoothly at ~64 Hz while the camera, boat, and water render at max FPS.
    const fastTier = this.params.quality === "low" || this.params.quality === "medium";
    this.simAccum += Math.max(0, dt);
    if (!this.simInitialized || !fastTier || this.simAccum >= 1 / 64 || dt <= 0) {
      this.simInitialized = true;
      const simDt = fastTier && dt > 0 ? Math.min(this.simAccum, 0.05) : dt;
      this.simAccum = 0;
      const prevTarget = this.renderer.getRenderTarget();
      this.sim.update(t, simDt);
      this.renderer.setRenderTarget(prevTarget);
    }
    this.sky.update(this.params.sky.timeOfDay, this.params.sky.cloudCoverage, this.params.fog, t);
    if (this.sky.version !== this.skyVersion) {
      this.skyVersion = this.sky.version;
      this.material.setSky(this.sky.cubemap, this.sky.sunDirection, this.sky.moonDirection, this.sky.moonIntensity);
    }
    // Every frame: the foam textures ping-pong, so the bound texture changes.
    this.material.setCascades(this.sim.cascades);
    this.material.setTime(t);
    const [x, z] = snapCamera(camera.position.x, camera.position.z, this.baseCell * 2);
    this.material.setOrigin(x, z, this.baseCell);
    this.renderer.getDrawingBufferSize(this.drawSize);
    this.material.setResolution(this.drawSize.x, this.drawSize.y);

    // Only render outer ocean chunks inside the camera's active viewing frustum.
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    for (const ch of this.chunks) {
      if (ch.isCore) {
        ch.mesh.visible = true;
        continue;
      }
      this.tmpBox.copy(ch.bounds);
      this.tmpBox.min.x += x;
      this.tmpBox.max.x += x;
      this.tmpBox.min.z += z;
      this.tmpBox.max.z += z;
      this.tmpBox.min.y = -12;
      this.tmpBox.max.y = 12;
      ch.mesh.visible = this.frustum.intersectsBox(this.tmpBox);
    }
  }

  /** Terrain heightmap for wave shoaling (kept across tier rebuilds); see `WaterMaterial.setTerrain`. */
  setTerrain(tex: THREE.Texture | null, x = 0, z = 0, extent = 0): void {
    this.terrain = tex ? { tex, x, z, extent } : null;
    this.material.setTerrain(tex, x, z, extent);
  }

  /**
   * Render the scene pre-pass (objects tagged `userData.castsWaterDepth`:
   * colour + depth) for this frame. Call after `update` and before the main
   * render; if it is never called the water behaves as over an infinitely
   * deep sea with nothing to reflect but the sky.
   */
  renderSceneDepth(scene: THREE.Scene, camera: THREE.Camera): void {
    this.timer.begin("prepass");
    this.scenePass.render(scene, camera);
    this.timer.end();
    this.material.setScene(this.scenePass.color, this.scenePass.depth);
  }

  /** Disable scene pre-pass sampling so water skips depth/refraction lookups. */
  clearSceneDepth(): void {
    this.material.clearScene();
  }

  /** Draw calls and triangles the ocean's visible meshes (surface, skybox) submit. */
  stats(): { draws: number; tris: number } {
    let draws = 0;
    let tris = 0;
    this.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = o.geometry as THREE.BufferGeometry;
      draws++;
      tris += (g.index ? g.index.count : g.getAttribute("position").count) / 3;
    });
    return { draws, tris };
  }

  override dispose(): void {
    for (const ch of this.chunks) ch.mesh.geometry.dispose();
    this.material.dispose();
    this.sky.dispose();
    this.scenePass.dispose();
    this.waterNormalsTarget?.dispose();
    this.sim.dispose();
  }
}
