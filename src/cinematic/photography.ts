import * as THREE from 'three';
import skyMetadata from './realisticSky.json';

/** Small, reusable photographic textures for the inexpensive ocean renderer. */
export class OceanPhotography {
  sky: THREE.Texture;
  detail: THREE.Texture;
  readonly available = { sky: false, detail: false };
  readonly rotation = { value: new THREE.Vector2(1, 0) };
  readonly strength = { value: 0 };

  constructor(sky: THREE.Texture, detail: THREE.Texture) {
    this.sky = sky;
    this.detail = detail;
  }

  static async load(): Promise<OceanPhotography> {
    const loader = new THREE.TextureLoader();
    const placeholder = (rgba: number[]) => {
      const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
      t.needsUpdate = true;
      return t;
    };
    const photo = new OceanPhotography(placeholder([120, 165, 205, 255]), placeholder([128, 128, 255, 255]));
    const load = async (url: string, sky: boolean) => {
      try {
        const loaded = await loader.loadAsync(url);
        loaded.colorSpace = sky ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        loaded.wrapS = THREE.RepeatWrapping;
        loaded.wrapT = sky ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
        loaded.minFilter = THREE.LinearMipmapLinearFilter;
        loaded.magFilter = THREE.LinearFilter;
        if (sky) { photo.sky.dispose(); photo.sky = loaded; photo.available.sky = true; }
        else { photo.detail.dispose(); photo.detail = loaded; photo.available.detail = true; }
      } catch (error) {
        console.warn('Photographic texture unavailable, using procedural fallback', url, error);
      }
    };
    await Promise.all([
      load('/assets/realistic-sky.webp', true),
      load('/assets/realistic-water-detail.png', false),
    ]);
    return photo;
  }

  /** Rotate the panorama to the sun azimuth. Use the procedural sky at other elevations. */
  setSun(sun: THREE.Vector3, cloudCoverage: number): void {
    const elevation = Math.asin(THREE.MathUtils.clamp(sun.y, -1, 1));
    const azimuth = Math.atan2(sun.z, sun.x);
    const yaw = azimuth - skyMetadata.azimuth;
    this.rotation.value.set(Math.cos(yaw), Math.sin(yaw));
    this.strength.value = this.available.sky && Math.abs(elevation - skyMetadata.elevation) < 0.16
      && Math.abs(cloudCoverage - 0.36) < 0.20 ? 1 : 0;
  }

  dispose(): void { this.sky.dispose(); this.detail.dispose(); }
}
