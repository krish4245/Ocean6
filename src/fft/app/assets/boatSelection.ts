import type * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import type { QualityTier } from "../../core/params";
import type { Ship } from "../ship/ship";
import { BOAT_CONFIG } from "../ship/config";
import { buildPredatorBoat } from "./predatorBoat";
import { loadCenterConsoleGltf } from "./shipLoader";

export type Boat = "procedural" | "reference" | "gltf";
type Lod = 0 | 1 | 2;
const ORDER: Boat[] = ["procedural", "reference", "gltf"];
const LABELS: Record<Boat, string> = { procedural: "Procedural", reference: "Bluefin", gltf: "Mint" };

/** Keep the finer level until the camera passes the outer threshold. */
export function selectBoatLod(quality: QualityTier, distance: number, current: Lod | null): Lod {
  if (quality === "low") return 2;
  if (current === 2 && distance > 70) return 2;
  if (distance > 90) return 2;
  const high = quality === "high" || quality === "ultra" || quality === "max";
  return high && distance < (current === 0 ? 30 : 22) ? 0 : 1;
}

/** Switch only the visual skin. The ship keeps the same physics and worker. */
export class BoatSelection {
  private desired: Boat = "procedural";
  private current: Boat = "procedural";
  private level: Lod | null = null;
  private high = false;
  private quality: QualityTier = "medium";
  private distance = 0;
  private camera: THREE.Camera | null = null;
  private version = 0;
  private pending = false;
  private readonly button: HTMLButtonElement;

  constructor(private readonly ship: Ship, private readonly renderer: THREE.WebGLRenderer | WebGPURenderer, parent: HTMLElement) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "boat-toggle";
    this.button.title = "Cycle the procedural, Bluefin and Mint boats";
    this.button.addEventListener("click", () => this.cycle());
    parent.appendChild(this.button);
    this.paint();
  }

  private paint(message?: string): void {
    this.button.textContent = message ?? `Boat: ${LABELS[this.current]} · B`;
    this.button.setAttribute("aria-label", this.button.textContent);
  }

  cycle(): void {
    this.desired = ORDER[(ORDER.indexOf(this.desired) + 1) % ORDER.length]!;
    void this.load();
  }

  async select(kind: Boat): Promise<void> {
    if (!ORDER.includes(kind)) throw new Error("Unknown boat: " + kind);
    this.desired = kind;
    await this.load();
    if (this.current !== kind) throw new Error("Could not select " + kind);
  }

  update(quality: QualityTier, camera: THREE.Camera): void {
    this.quality = quality;
    this.camera = camera;
    this.distance = camera.position.distanceTo(this.ship.position);
    if (this.desired !== "reference" || this.current !== "reference" || this.pending) return;
    const level = selectBoatLod(quality, this.distance, this.level);
    const high = quality === "high" || quality === "ultra" || quality === "max";
    if (level !== this.level || high !== this.high) void this.load();
  }

  private async load(): Promise<void> {
    const version = ++this.version;
    const kind = this.desired;
    this.pending = false;
    if (kind === "procedural") {
      if (this.current !== kind) {
        const boat = buildPredatorBoat(BOAT_CONFIG);
        this.ship.setModel(boat.model, kind, boat.dispose, boat.rig);
      }
      this.current = kind; this.level = null; this.paint();
      return;
    }
    if (kind === this.current && kind === "gltf") { this.paint(); return; }
    this.pending = true;
    this.paint(`Loading ${LABELS[kind]}…`);
    const level = selectBoatLod(this.quality, this.distance, this.current === "reference" ? this.level : null);
    const high = this.quality === "high" || this.quality === "ultra" || this.quality === "max";
    try {
      if (kind === "reference") {
        const { loadReferenceBoat } = await import("./referenceBoat");
        const boat = await loadReferenceBoat(this.renderer, level, high);
        try {
          if (this.camera && this.ship.parent && version === this.version) {
            await this.renderer.compileAsync(boat.model, this.camera, this.ship.parent as THREE.Scene);
          }
        } catch (error) {
          boat.dispose();
          throw error;
        }
        if (version !== this.version) { boat.dispose(); return; }
        this.ship.setModel(boat.model, kind, boat.dispose, null, boat.animator);
        this.level = level; this.high = high;
      } else {
        const boat = await loadCenterConsoleGltf(this.renderer);
        if (version !== this.version) { boat.dispose(); return; }
        this.ship.setModel(boat.model, kind, boat.dispose);
      }
      this.current = kind;
      this.paint();
    } catch (error) {
      if (version !== this.version) return;
      console.warn("Boat could not be loaded", error);
      this.desired = this.current;
      this.paint();
      this.button.title = "Boat failed to load. Click to try again.";
    } finally {
      if (version === this.version) this.pending = false;
    }
  }

  dispose(): void { this.version++; this.button.remove(); }
}
