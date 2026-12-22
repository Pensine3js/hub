// Compresse les textures (KTX2 / Basis) et assemble assets/pensine/pensine.glb (Draco + KHR_texture_basisu).
// node tools/web/encode.mjs [dossier .build]      dépendances : voir tools/web/package.json
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { Worker, isMainThread, workerData, parentPort } from 'worker_threads';
const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, '../..');
const SRC = path.resolve(process.argv[2] || path.join(ROOT, '.build')), OUT = path.join(ROOT, 'assets/pensine'), TMP = path.join(SRC, 'ktx');

const JOBS = [];   // [source, sortie, options]
for (const k of ['basin', 'floor', 'bay']) JOBS.push(
  [`${k}_base`, `${k}_base`, { srgb: true, etc1s: 235 }], [`${k}_normal`, `${k}_normal`, { normal: true, rdo: 2.2 }],
  [`${k}_orm_ao`, `${k}_orm`, { etc1s: 225 }], [`${k}_light`, `${k}_light`, { rdo: 1.8, alpha: k === 'basin' ? 'basin_runes' : null }]);
JOBS.push(['detail', 'detail', { etc1s: 200 }]);

if (!isMainThread){
  const sharp = (await import('sharp')).default, { encodeToKTX2 } = await import('ktx2-encoder'); const [src, out, o] = workerData;
  let im = sharp(`${SRC_()}/${src}.png`).removeAlpha();
  const meta = await im.metadata(), px = await im.ensureAlpha().raw().toBuffer();
  if (o.alpha){ const a = await sharp(`${SRC_()}/${o.alpha}.png`).resize(meta.width, meta.height).greyscale().raw().toBuffer(); for (let i = 0; i < a.length; i++) px[i * 4 + 3] = a[i]; }
  const res = await encodeToKTX2(new Uint8Array(px), { imageDecoder: async () => ({ width: meta.width, height: meta.height, data: new Uint8Array(px) }), generateMipmap: true, isKTX2File: true,
    isPerceptual: !!o.srgb, isSetKTX2SRGBTransferFunc: !!o.srgb, ...(o.normal ? { isNormalMap: true } : {}),
    ...(o.etc1s ? { isUASTC: false, qualityLevel: o.etc1s, compressionLevel: 2 } : { isUASTC: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: o.rdo, uastcLDRQualityLevel: 1 }) });
  fs.writeFileSync(`${TMP_()}/${out}.ktx2`, res); parentPort.postMessage([out, res.length]);
}
function SRC_(){ return workerData[3]; } function TMP_(){ return workerData[4]; }

if (isMainThread){
  fs.mkdirSync(TMP, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
  const only = process.env.ONLY?.split(','), q = JOBS.filter(j => !only || only.some(s => j[1].includes(s))).filter(j => fs.existsSync(`${SRC}/${j[0]}.png`));
  const run = async () => { for (let j; (j = q.shift());) await new Promise((ok, ko) => new Worker(fileURLToPath(import.meta.url), { workerData: [...j, SRC, TMP] }).on('message', m => console.log('→', m[0], (m[1] / 1024 | 0) + ' Ko')).on('error', ko).on('exit', ok)); };
  await Promise.all([run(), run(), run(), run()]);
  for (const f of ['basin_light', 'floor_light', 'bay_light', 'detail']) fs.copyFileSync(`${TMP}/${f}.ktx2`, `${OUT}/${f}.ktx2`);
  fs.copyFileSync(`${SRC}/meta.json`, `${OUT}/meta.json`); fs.copyFileSync(`${SRC}/env.hdr`, `${OUT}/crypte.hdr`);

  const { NodeIO } = await import('@gltf-transform/core'), { KHRDracoMeshCompression, KHRTextureBasisu } = await import('@gltf-transform/extensions'), draco = (await import('draco3dgltf')).default;
  const io = new NodeIO().registerExtensions([KHRDracoMeshCompression, KHRTextureBasisu]).registerDependencies({ 'draco3d.decoder': await draco.createDecoderModule(), 'draco3d.encoder': await draco.createEncoderModule() });
  const doc = await io.read(`${SRC}/pensine_geo.glb`); doc.createExtension(KHRTextureBasisu).setRequired(true); doc.createExtension(KHRDracoMeshCompression).setRequired(true).setEncoderOptions({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 13 });
  const tx = n => doc.createTexture(n).setMimeType('image/ktx2').setImage(new Uint8Array(fs.readFileSync(`${TMP}/${n}.ktx2`)));
  for (const m of doc.getRoot().listMaterials()) if (['basin', 'floor', 'bay'].includes(m.getName())){ const n = m.getName(), orm = tx(n + '_orm');
    m.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(1).setRoughnessFactor(1).setBaseColorTexture(tx(n + '_base')).setNormalTexture(tx(n + '_normal')).setMetallicRoughnessTexture(orm).setOcclusionTexture(orm); }
  /* deux fichiers : la vasque et son estrade d'un côté, les murs de la crypte de l'autre (chargés seulement si on les voit) */
  const { cloneDocument, prune } = await import('@gltf-transform/functions'), WALLS = ['bay', 'pane'];
  for (const [file, keep] of [['pensine', n => !WALLS.includes(n)], ['crypte', n => WALLS.includes(n)]]){
    const d = cloneDocument(doc); for (const n of d.getRoot().listNodes()) if (n.getMesh() && !keep(n.getName())) n.dispose();
    await d.transform(prune({ keepAttributes: true })); await io.write(`${OUT}/${file}.glb`, d); }
  for (const f of fs.readdirSync(OUT)) console.log(f, (fs.statSync(`${OUT}/${f}`).size / 1024 | 0) + ' Ko');
}
