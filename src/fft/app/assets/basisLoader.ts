import { LoadingManager, type WebGLRenderer } from "three";
import type { WebGPURenderer } from "three/webgpu";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import wrapperUrl from "three/examples/jsm/libs/basis/basis_transcoder.js?url";
import wasmUrl from "three/examples/jsm/libs/basis/basis_transcoder.wasm?url";

/** Resolve Three's transcoder through Vite so static deployments stay self-contained. */
export function createBasisLoader(renderer: WebGLRenderer | WebGPURenderer): KTX2Loader {
  const manager = new LoadingManager();
  manager.setURLModifier(url => {
    if (url === "basis/basis_transcoder.js") return wrapperUrl;
    if (url === "basis/basis_transcoder.wasm") return wasmUrl;
    return url;
  });
  return new KTX2Loader(manager).setTranscoderPath("basis/").setWorkerLimit(1).detectSupport(renderer);
}
