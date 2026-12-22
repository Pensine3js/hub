// Point d'entrée du paquet assets/vendor/pensine-vendor.js (voir tools/web/build.mjs)
export * from 'three';
export { OrbitControls } from 'three/addons/controls/OrbitControls.js';
export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
export { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
export { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
export { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
export { EffectComposer, RenderPass, EffectPass, Effect, BloomEffect, DepthOfFieldEffect, VignetteEffect, ToneMappingEffect, ToneMappingMode, BlendFunction } from 'postprocessing';
