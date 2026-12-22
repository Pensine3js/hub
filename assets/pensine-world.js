/* La crypte de La Pensine : chargement des assets Blender, éclairage cuit réactivable, reflets, atmosphère, post-traitement. */
import * as THREE from './vendor/pensine-vendor.js';
import { shared, NOISE, liquidMaterial, fugitives, MAX_ORBS } from './pensine-shaders.js';
import { JET, VISION, RUIN, bakeSky, buildVision } from './pensine-visions.js';

const ASSETS = new URL('.', import.meta.url).href;
const FLOOR_Y = -3.6;

/* Teintes et niveaux des trois groupes de lampes cuits séparément dans Cycles. */
export const LIGHT = {
  uMoon: { value: new THREE.Color(.50, .68, 1).multiplyScalar(.46) },
  uCandle: { value: new THREE.Color(1, .47, .17).multiplyScalar(1.4) },
  uGlowC: { value: new THREE.Color(.62, .80, 1).multiplyScalar(1.6) },
  uFlick: { value: 1 },
  uShaft: { value: .026 },
  uFogD: { value: .016 },
};

if (JET){
  LIGHT.uMoon.value.setRGB(...VISION.moon); LIGHT.uCandle.value.setRGB(...VISION.candle); LIGHT.uGlowC.value.setRGB(...VISION.glow); LIGHT.uShaft.value = VISION.shaft; LIGHT.uFogD.value = VISION.fog;
  shared.uInk.value.setRGB(...VISION.ink); shared.uDeep.value.setRGB(...VISION.deep); shared.uGalaxy.value = JET === 2 ? 1 : 0;
}
const RUNE_GAIN = (VISION.runeGain ?? 1).toFixed(2), RUNE = (VISION.rune ?? [.42, .70, 1]).map(x => x.toFixed(3)).join();

/* Brume analytique : absorption, nappe au sol et rai de lune (intersection rayon / cône exacte, sans surcoût de remplissage). */
export const FOG = /* glsl */`
uniform vec3 uMoon,uCandle,uGlowC; uniform float uShaft,uFogD,uFogTime;
float fh(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float fn(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(fh(i),fh(i+vec3(1,0,0)),f.x),mix(fh(i+vec3(0,1,0)),fh(i+vec3(1,1,0)),f.x),f.y),mix(mix(fh(i+vec3(0,0,1)),fh(i+vec3(1,0,1)),f.x),mix(fh(i+vec3(0,1,1)),fh(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec4 fogAt(vec3 wp){
  vec3 o=cameraPosition, d=wp-o; float L=length(d); d/=L;
  float b=.75, dy=d.y*L, h0=exp(-b*max(o.y-(${FLOOR_Y.toFixed(1)}),-.5)), k=b*dy;
  float low=h0*(abs(k)<1e-3?1.:(1.-exp(-k))/k)*L*.030;
  float T=exp(-uFogD*L-low);
  vec3 S=(uMoon*.020+uCandle*.012)*(1.-T)*1.6;
  float K=.104, Y=46.-o.y; float A=dot(d.xz,d.xz)-K*K*d.y*d.y, B=dot(o.xz,d.xz)+K*K*Y*d.y, C=dot(o.xz,o.xz)-K*K*Y*Y, D=B*B-A*C;
  if(D>0.&&A>1e-5){ D=sqrt(D); float a=clamp((-B-D)/A,0.,L), e=clamp((-B+D)/A,0.,L); if(e>a){
    vec3 m=o+d*(a+e)*.5; float n=.55+.9*fn(m*.42+vec3(uFogTime*.03,-uFogTime*.05,0.))*fn(m*1.3-vec3(0.,uFogTime*.09,0.))*2.;
    float ch=(e-a)/(2.*K*max(Y-d.y*(a+e)*.5,1.)); S+=uMoon*(e-a)*smoothstep(0.,1.05,ch)*uShaft*n*smoothstep(16.5,9.,m.y)*(.45+.55*smoothstep(-4.,6.,m.y)); } }
  return vec4(S,T);
}`;
const FOG_U = { uMoon: LIGHT.uMoon, uCandle: LIGHT.uCandle, uGlowC: LIGHT.uGlowC, uShaft: LIGHT.uShaft, uFogD: LIGHT.uFogD, uFogTime: shared.uTime };

/* Ajoute la brume à un ShaderMaterial maison. additive : on n'applique que l'absorption. */
export function withFog(mat, additive = false){
  Object.assign(mat.uniforms, FOG_U);
  mat.vertexShader = mat.vertexShader.replace('void main()', 'varying vec3 vFogP; void main()').replace(/}\s*$/, ' vec4 fp=inverse(projectionMatrix)*gl_Position; vFogP=(inverse(viewMatrix)*vec4(fp.xyz/fp.w,1.)).xyz; }');
  mat.fragmentShader = mat.fragmentShader.replace('void main()', FOG + '\nvarying vec3 vFogP;\nvoid main()').replace(/}\s*$/, ` vec4 fg=fogAt(vFogP); gl_FragColor.rgb=gl_FragColor.rgb*fg.a${additive ? '' : '+fg.rgb'}; if(!(dot(gl_FragColor.rgb,vec3(1.))<1e4)) gl_FragColor=vec4(0.,0.,0.,1.); }`);   // un seul NaN noircirait l'image entière via le bloom
  return mat;
}

/* Matériau PBR standard dont l'éclairage diffus vient des trois lightmaps Cycles (R lune, V bougies, B liquide). */
function litMaterial(src, { light, range, detail, detailScale, reflect, env = 1, runes = false, ruin = null }){
  const pair = !!reflect;   // sol : lightmap de 60° partagée par deux secteurs voisins
  const m = new THREE.MeshStandardMaterial({ map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, metalnessMap: src.metalnessMap, aoMap: src.aoMap ?? src.roughnessMap, lightMap: light, roughness: 1, metalness: 1, envMapIntensity: env });
  m.normalScale.copy(src.normalScale);
  const U = { ...FOG_U, uFlick: LIGHT.uFlick, uGlow: shared.uGlow, uRange: { value: new THREE.Vector3(...range) }, uDetail: { value: detail }, uDS: { value: new THREE.Vector2(...detailScale) }, uOrbN: shared.uOrbN, uOrbP: shared.uOrbP, uOrbC: shared.uOrbC, ...(reflect || {}) };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('void main() {', `varying vec3 vWP; ${reflect ? 'uniform mat4 uReflM; varying vec4 vRP;' : ''}\nvoid main() {`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n vec4 wq=vec4(transformed,1.);\n#ifdef USE_INSTANCING\n wq=instanceMatrix*wq;\n#endif\n wq=modelMatrix*wq; vWP=wq.xyz; ${pair ? 'vLightMapUv.x=(vLightMapUv.x+float(gl_InstanceID%2))*.5;' : ''} ${reflect ? 'vRP=uReflM*wq;' : ''}`);
    s.fragmentShader = s.fragmentShader.replace('void main() {', `varying vec3 vWP; uniform vec3 uRange; uniform sampler2D uDetail; uniform vec2 uDS; uniform float uFlick,uGlow; uniform int uOrbN; uniform vec4 uOrbP[${MAX_ORBS}]; uniform vec3 uOrbC[${MAX_ORBS}];
      ${reflect ? 'uniform sampler2D uRefl; uniform float uReflLod; varying vec4 vRP;' : ''}\n${FOG}\nvoid main() {\n${ruin ? ruin.cut : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n vec3 det=texture2D(uDetail,vMapUv*uDS).rgb; roughnessFactor=clamp(roughnessFactor+(det.b-.5)*.35*smoothstep(.08,.3,roughnessFactor),.03,1.);`)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale; mapN.xy += (det.rg*2.-1.)*.55*smoothstep(.08,.35,roughnessFactor);'))
      .replace('#include <emissivemap_fragment>', runes ? `float rune=texture2D(lightMap,vLightMapUv).a; totalEmissiveRadiance+=vec3(${RUNE})*${RUNE_GAIN}*rune*rune*(.30+1.1*uGlow*(.6+.4*sin(atan(vWP.z,vWP.x)*3.-uFogTime*.55)));` : ruin ? ruin.glow : '')
      .replace('#include <lights_fragment_maps>', /* glsl */`
        vec3 fwn=fwidth(normal); material.roughness=min(1.,sqrt(material.roughness*material.roughness+min(dot(fwn,fwn)*.35,.2)));   // anti-scintillement du relief
        vec3 lm=texture2D(lightMap,vLightMapUv).rgb; lm=lm*lm*uRange;
        vec3 E=lm.r*uMoon+lm.g*uCandle*uFlick+lm.b*uGlowC*uGlow;
        vec3 wn=inverseTransformDirection(normal,viewMatrix);
        for(int i=0;i<${MAX_ORBS};i++){ if(i>=uOrbN) break; vec3 l=uOrbP[i].xyz-vWP; float q=dot(l,l); E+=uOrbC[i]*uOrbP[i].w*max(dot(wn,l)/sqrt(q),0.)/(q+.4)*.16; }
        irradiance+=E*PI;
        float so=clamp(dot(E,vec3(.35,.45,.2))*5.,.04,1.);
        ${reflect ? `
        vec2 ruv=vRP.xy/vRP.w+wn.xz*.055; float rl=pow(material.roughness,.6)*uReflLod;
        vec3 rf=vec3(0.); for(int i=0;i<4;i++){ float a=float(i)*1.5708+fh(vec3(gl_FragCoord.xy,1.))*1.5708; rf+=textureLod(uRefl,ruv+vec2(cos(a),sin(a)*1.6)*material.roughness*.016,rl).rgb; }
        radiance+=min(rf*.25,vec3(14.))*3.;` : `radiance+=getIBLRadiance(geometryViewDir,geometryNormal,material.roughness)*mix(so,.45+so,metalnessFactor)*(1.+1.8*metalnessFactor);${runes ? `
        /* reflets directs des trois grappes de cierges les plus proches */
        vec3 vv=normalize(cameraPosition-vWP); float al=material.roughness*material.roughness+.02, a2=al*al, ci=floor(atan(vWP.z,vWP.x)/1.0471976)+.5;
        for(int i=-1;i<2;i++){ float an=(ci+float(i))*1.0471976; vec3 l=vec3(cos(an)*4.78,-2.45,sin(an)*4.78)-vWP; float q=dot(l,l); l/=sqrt(q); float nl=dot(wn,l); if(nl<=0.) continue;
          float nh=max(dot(wn,normalize(l+vv)),0.), dd=nh*nh*(a2-1.)+1.; reflectedLight.directSpecular+=uCandle*uFlick*material.specularColor*min(a2/(PI*dd*dd)*.25,30.)*nl*9./q; }` : ''}`}`)
      .replace('#include <fog_fragment>', 'vec4 fg=fogAt(vWP); gl_FragColor.rgb=gl_FragColor.rgb*fg.a+fg.rgb;');
  };
  m.customProgramCacheKey = () => `lit${!!reflect}${runes}${!!ruin}`;
  return m;
}

const ring = (geo, mat, n) => {
  const o = new THREE.InstancedMesh(geo, mat, n), q = new THREE.Matrix4();
  for (let i = 0; i < n; i++) o.setMatrixAt(i, q.makeRotationY(i / n * Math.PI * 2));
  o.frustumCulled = false; return o;
};

export async function loadWorld(renderer, onProgress = () => {}){
  const mgr = new THREE.LoadingManager(); mgr.onProgress = (_, a, b) => onProgress(a / Math.max(b, 12));
  const ktx = new THREE.KTX2Loader(mgr).setTranscoderPath(ASSETS + 'vendor/basis/').detectSupport(renderer);
  const draco = new THREE.DRACOLoader(mgr).setDecoderPath(ASSETS + 'vendor/draco/');
  const gltf = new THREE.GLTFLoader(mgr).setKTX2Loader(ktx).setDRACOLoader(draco);
  const tex = (f, wrap = true) => ktx.loadAsync(`${ASSETS}pensine/${f}.ktx2`).then(t => { t.colorSpace = THREE.NoColorSpace; if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; });
  const crypt = JET !== 2;   // au milieu des eaux, ni murs ni fenêtres : 8 Mo de moins à télécharger
  const [glb, hdr, meta, lBasin, lFloor, lBay, detail, walls] = await Promise.all([
    gltf.loadAsync(ASSETS + 'pensine/pensine.glb'), crypt ? new THREE.HDRLoader(mgr).loadAsync(ASSETS + 'pensine/crypte.hdr') : null, fetch(ASSETS + 'pensine/meta.json').then(r => r.json()),
    tex('basin_light'), tex('floor_light'), crypt ? tex('bay_light', false) : null, tex('detail'), crypt ? gltf.loadAsync(ASSETS + 'pensine/crypte.glb') : null]);
  ktx.dispose(); draco.dispose();
  const node = {}; for (const f of [glb, walls]) f?.scene.traverse(o => { if (o.isMesh) node[o.name] = o; });
  for (const k of ['basin', 'floor', 'bay']) if (node[k]) for (const s of ['map', 'normalMap', 'roughnessMap']){ const t = node[k].material[s]; if (t){ t.anisotropy = 8; if (k !== 'bay') t.wrapS = t.wrapT = THREE.RepeatWrapping; } }

  if (JET === 2){   // cierges à la dérive sur l'eau
    meta.clusters = meta.clusters.filter(c => c[0] < 10); for (let i = 0; i < 34; i++){ const r = 9 + 34 * Math.pow((i + .5) / 34, 1.25); meta.clusters.push([r, FLOOR_Y - .02, i * 137.5 + 20 * Math.sin(i * 5.1)]); }
  }
  if (hdr){ hdr.mapping = THREE.EquirectangularReflectionMapping; hdr.wrapS = THREE.RepeatWrapping; hdr.generateMipmaps = true; hdr.minFilter = THREE.LinearMipmapLinearFilter; hdr.needsUpdate = true; }
  const env = bakeSky(renderer, hdr); shared.uEnv.value = env;
  const pm = new THREE.PMREMGenerator(renderer), envMap = pm.fromEquirectangular(env).texture; pm.dispose();

  const g = new THREE.Group();
  /* reflet planaire du sol mouillé */
  const reflRT = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const reflect = { uRefl: { value: reflRT.texture }, uReflM: { value: new THREE.Matrix4() }, uReflLod: { value: 6 } };

  const basin = ring(node.basin.geometry, litMaterial(node.basin.material, { light: lBasin, range: meta.range.basin.map((x, i) => i ? x : x * .62), detail, detailScale: [5, 6], runes: true, env: 1.15 }), 3);
  const floor = ring(node.floor.geometry, litMaterial(node.floor.material, { light: lFloor, range: meta.range.floor, detail, detailScale: [4, 9], reflect }), 12);
  const bay = crypt && ring(node.bay.geometry, litMaterial(node.bay.material, { light: lBay, range: meta.range.bay, detail, detailScale: [11, 11], env: .55, ruin: RUIN }), 12);

  const pane = crypt && ring(node.pane.geometry, withFog(new THREE.ShaderMaterial({ uniforms: { uTime: shared.uTime },
    vertexShader: `varying vec2 vU; varying vec3 vP; void main(){ vU=uv; vP=position; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.); }`,
    fragmentShader: `${NOISE} varying vec2 vU; varying vec3 vP;
      void main(){ ${RUIN ? `vec3 vWP=vFogP; ${RUIN.cut}` : ''} float x=(vU.x-.5)*2., y=vP.y; vec2 q=vec2(x+y*.62,x-y*.62)*2.1, f=abs(fract(q)-.5); vec2 id=floor(q);
        float w=fwidth(y)*1.6, lead=smoothstep(.45-w,.485,max(f.x,f.y)); lead=max(lead,smoothstep(.045+w,.03,abs(x))); lead=max(lead,smoothstep(.05+w,.03,abs(fract(y*.55)-.5)));
        float c=.55+.6*h31(vec3(id,3.))+.5*(n3(vec3(q*3.,1.))-.5); float hz=smoothstep(-1.5,6.5,y);
        vec3 col=mix(vec3(.10,.19,.36),vec3(.40,.62,1.),hz)*c*(.30+.95*hz); gl_FragColor=vec4(col*(1.-lead*.97),1.); }` })), 12);

  /* ciel au-dessus de l'oculus */
  const sky = new THREE.Mesh(new THREE.CircleGeometry(4.6, 48), new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: `varying vec2 vU; void main(){ vU=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vU; void main(){ float r=length(vU); gl_FragColor=vec4(vec3(.50,.70,1.)*(.9+2.6*exp(-r*r*5.)),1.); }` }));
  sky.rotation.x = Math.PI / 2; sky.position.y = 16.6;

  /* cierges : cire translucide éclairée par sa flamme */
  const wax = new THREE.MeshStandardMaterial({ color: '#8d7a5c', roughness: .42, envMapIntensity: .7 });
  wax.onBeforeCompile = s => { s.uniforms.uFlick = LIGHT.uFlick; s.vertexShader = s.vertexShader.replace('void main() {', 'varying float vH; void main() {').replace('#include <begin_vertex>', '#include <begin_vertex>\n vH=1.-uv.y;');
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying float vH; uniform float uFlick; void main() {').replace('#include <emissivemap_fragment>', 'float gl=smoothstep(.12,.72,vH); totalEmissiveRadiance+=vec3(1.,.36,.085)*(gl*gl*1.15+.03)*uFlick;'); };
  const N = meta.clusters.length, candles = new THREE.InstancedMesh(node.candles.geometry, wax, N), M = new THREE.Matrix4(); candles.frustumCulled = false;
  const fp = [];
  meta.clusters.forEach(([r, z, deg], i) => { const a = deg * Math.PI / 180, x = r * Math.cos(a), y = -r * Math.sin(a); M.makeRotationY(a).setPosition(x, z, y); candles.setMatrixAt(i, M);
    meta.wicks.forEach(([wx, wy, h, wr]) => { const v = new THREE.Vector3(wx, h, -wy).applyMatrix4(M); fp.push(v.x, v.y, v.z, .75 + wr * 3); }); });
  const fg = new THREE.InstancedBufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); fg.setIndex([0, 1, 2, 0, 2, 3]);
  fg.setAttribute('aP', new THREE.InstancedBufferAttribute(new Float32Array(fp), 4)); fg.instanceCount = fp.length / 4;
  const flames = new THREE.Mesh(fg, withFog(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uFlick: LIGHT.uFlick },
    vertexShader: `attribute vec4 aP; varying vec2 vU; varying float vS; void main(){ vU=position.xy; vS=dot(aP.xyz,vec3(3.1,1.7,5.3)); vec3 R=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]));
      gl_Position=projectionMatrix*viewMatrix*vec4(aP.xyz+(R*position.x*.42+vec3(0.,position.y*.42+.09,0.))*aP.w,1.); }`,
    fragmentShader: `${NOISE} uniform float uTime,uFlick; varying vec2 vU; varying float vS;
      void main(){ vec2 p=vU*.42; float t=uTime*1.6+vS*7.; float y=(p.y+.085)/.235; p.x+=(n3(vec3(vS,y*1.4-t*1.2,t*.4))-.5)*.055*clamp(y,0.,1.);
        float w=.036*sqrt(max(y,0.)*1.7)*pow(max(1.-y,0.),.75)*1.75; float b=smoothstep(w,w*.35,abs(p.x))*step(0.,y)*step(y,1.);
        vec3 c=mix(vec3(1.,.40,.08),vec3(1.,.80,.42),smoothstep(w,0.,abs(p.x)))*b*(1.2+5.5*smoothstep(.02,.4,y)*smoothstep(1.05,.45,y)); c+=vec3(.05,.12,.5)*b*smoothstep(.22,0.,y)*2.;
        float r=length(vU); c+=vec3(1.,.42,.12)*(exp(-r*r*9.)*.16+exp(-r*r*40.)*.25)*smoothstep(1.,.6,r);
        gl_FragColor=vec4(c*uFlick,1.); }` }), true)); flames.frustumCulled = false;

  /* liquide + vapeur */
  const liquidMat = withFog(liquidMaterial()), liquid = new THREE.Mesh(new THREE.CircleGeometry(2.62, 96).rotateX(-Math.PI / 2), liquidMat); liquid.position.y = .07;
  const vapor = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.55, 1.7, 48, 1, false), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uGlow: shared.uGlow },
    vertexShader: `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${NOISE} uniform float uTime,uGlow; varying vec3 vW;
      void main(){ vec3 d=normalize(vW-cameraPosition),o=vW; float A=dot(d.xz,d.xz),B=dot(o.xz,d.xz),C=dot(o.xz,o.xz)-6.5; float e=(-B+sqrt(max(B*B-A*C,0.)))/max(A,1e-4);
        if(d.y<0.) e=min(e,(.08-o.y)/d.y); else e=min(e,(1.8-o.y)/max(d.y,1e-4)); e=max(e,0.); float s=e/9.,j=ign(gl_FragCoord.xy),v=0.;
        for(int i=0;i<9;i++){ vec3 p=o+d*(float(i)+j)*s; float r=length(p.xz)/2.55,y=(p.y-.08)/1.7; float a=uTime*.07+r*1.5; p.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz;
          float n=fbm3(vec3(p.x*1.3,p.y*1.5-uTime*.16,p.z*1.3))/.875; v+=smoothstep(.46,.82,n)*exp(-y*3.6)*smoothstep(1.,.55,r)*s; }
        gl_FragColor=vec4(vec3(.55,.74,1.)*v*.30*uGlow,1.); }` })); vapor.position.y = .93; vapor.renderOrder = 3;

  /* poussières en suspension, animées sur le GPU */
  const DN = 1100, dp = new Float32Array(DN * 4); for (let i = 0; i < DN; i++){ const a = Math.random() * 6.283, r = (i % 3 ? 5.2 : 14) * Math.sqrt(Math.random()); dp.set([Math.cos(a) * r, Math.random() * 13, Math.sin(a) * r, Math.random()], i * 4); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DN * 3), 3)); dg.setAttribute('aD', new THREE.BufferAttribute(dp, 4));
  const dust = new THREE.Points(dg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uMoon: LIGHT.uMoon, uPx: { value: 1 } },
    vertexShader: `attribute vec4 aD; uniform float uTime,uPx; uniform vec3 uMoon; varying vec3 vC; void main(){ vec3 p=aD.xyz; float s=aD.w*43.; p.y=mod(p.y-uTime*(.03+.05*aD.w),13.)-3.5; p.x+=sin(uTime*.21+s)*.35; p.z+=cos(uTime*.17+s*1.7)*.35;
      vec4 mv=viewMatrix*vec4(p,1.); float d=-mv.z, R=.104*(46.-p.y); float lit=.10+smoothstep(R,R*.55,length(p.xz)); float sz=(.012+.016*aD.w)*uPx/d, px=max(sz,1.6);
      vC=uMoon*lit*(.5+.5*sin(uTime*.7+s*3.))*1.1*min(1.,sz*sz/(px*px)*2.)*smoothstep(.6,2.,d); gl_PointSize=min(px,26.); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*smoothstep(1.,.2,r),1.); }` })); dust.frustumCulled = false;

  const escape = fugitives(); g.add(basin, floor, candles, flames, liquid, vapor, escape);
  if (crypt) g.add(bay, pane, dust);
  if (!JET) g.add(sky);
  const vision = buildVision(reflect, FLOOR_Y); if (vision) g.add(vision.group);

  /* bronze des armillaires */
  const cageMat = new THREE.MeshStandardMaterial({ color: '#8a5a2f', metalness: 1, roughness: .3, envMapIntensity: 1.5 });
  cageMat.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vO; void main() {').replace('#include <begin_vertex>', '#include <begin_vertex>\n vO=position;');
    s.fragmentShader = s.fragmentShader.replace('void main() {', `varying vec3 vO; ${NOISE} void main() {`)
      .replace('#include <metalnessmap_fragment>', `float pt=smoothstep(.44,.66,fbm3(vO*13.)/.875+(n3(vO*70.)-.5)*.25); float metalnessFactor=1.-.85*pt; roughnessFactor=mix(.24+.2*n3(vO*40.),.85,pt); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.10,.24,.20),pt);`); };

  /* reflet planaire */
  const vcam = new THREE.PerspectiveCamera(), plane = new THREE.Plane(), pv = new THREE.Vector4(), qv = new THREE.Vector4(), up = new THREE.Vector3();
  const hidden = [floor, liquid, vapor, dust, escape, ...(vision?.noReflect ?? [])];
  function renderReflection(scene, cam){
    const y = 2 * FLOOR_Y; cam.updateMatrixWorld();
    vcam.position.set(cam.position.x, y - cam.position.y, cam.position.z); up.set(0, 1, 0).applyQuaternion(cam.quaternion); vcam.up.set(up.x, -up.y, up.z);
    const t = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).add(cam.position); vcam.lookAt(t.x, y - t.y, t.z); vcam.updateMatrixWorld();
    vcam.projectionMatrix.copy(cam.projectionMatrix); vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert();
    reflect.uReflM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
    plane.set(new THREE.Vector3(0, 1, 0), -FLOOR_Y + .02).applyMatrix4(vcam.matrixWorldInverse); pv.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const p = vcam.projectionMatrix.elements; qv.set((Math.sign(pv.x) + p[8]) / p[0], (Math.sign(pv.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]); pv.multiplyScalar(2 / pv.dot(qv));
    p[2] = pv.x; p[6] = pv.y; p[10] = pv.z + 1; p[14] = pv.w; vcam.projectionMatrixInverse.copy(vcam.projectionMatrix).invert();
    const vis = hidden.map(o => o.visible); hidden.forEach(o => o.visible = false);
    vision?.mirror(true); renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, vcam); vision?.mirror(false); renderer.setRenderTarget(null); hidden.forEach((o, i) => o.visible = vis[i]);
  }

  return { group: g, vision, envMap, reflRT, basin, floor, bay, liquid, liquidMat, vapor, dust, cageGeo: node.cage.geometry, cageMat, renderReflection,
    setSize(w, h, scale){ const W = Math.max(256, w * scale | 0), H = Math.max(144, h * scale | 0); reflRT.setSize(W, H); reflect.uReflLod.value = Math.log2(H) - 3.6; dust.material.uniforms.uPx.value = h; if (vision) vision.uPx.value = h; },
    update(t){ LIGHT.uFlick.value = 1 + .055 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1) + .035 * Math.sin(t * 13.7 + 2) + .03 * Math.sin(t * 1.3); },
    drop(x, z, a = 1){ const d = liquidMat.uniforms.uDrops.value, i = this._d = ((this._d ?? -1) + 1) % d.length; d[i].set(x, z, shared.uTime.value, a); } };
}

/* Post-traitement : HDR 16 bits + MSAA, bloom réservé aux sources > 1, étalonnage, ACES. */
const shade = (VISION.shade ?? [.90, .97, 1.10]).map(x => x.toFixed(3)).join(), light = (VISION.light ?? [1.04, 1, .95]).map(x => x.toFixed(3)).join();
class Grade extends THREE.Effect {
  constructor(){ super('Grade', /* glsl */`
    float gh(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void mainImage(const in vec4 c,const in vec2 uv,out vec4 o){ vec3 x=c.rgb; float l=dot(x,vec3(.2126,.7152,.0722));
      x=mix(vec3(l),x,1.04); x*=mix(vec3(${shade}),vec3(${light}),smoothstep(0.,.5,l));           // ombres froides, hautes lumières chaudes
      vec2 q=uv-.5; q.x*=.9; x*=mix(1.,smoothstep(.86,.22,length(q)),.62);                                  // vignettage optique
      x+=(gh(uv*resolution+fract(time)*61.)-.5)*.018*(.03+sqrt(max(l,0.))); o=vec4(max(x,0.),c.a); }`, { blendFunction: THREE.BlendFunction.NORMAL }); }
}
export function createPost(renderer, scene, camera){
  renderer.toneMapping = THREE.NoToneMapping; renderer.toneMappingExposure = 1.35;
  const composer = new THREE.EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
  composer.addPass(new THREE.RenderPass(scene, camera));
  const dof = new THREE.DepthOfFieldEffect(camera, { focusDistance: .1, focusRange: 5, bokehScale: 2.2, resolutionScale: .5 }), dofPass = new THREE.EffectPass(camera, dof); dofPass.enabled = false; composer.addPass(dofPass);
  const bloom = new THREE.BloomEffect({ mipmapBlur: true, luminanceThreshold: 1, luminanceSmoothing: .35, intensity: VISION.bloom, radius: .68, levels: 7 });
  composer.addPass(new THREE.EffectPass(camera, bloom, new Grade(), new THREE.ToneMappingEffect({ mode: THREE.ToneMappingMode.ACES_FILMIC })));
  return { composer, dof, dofPass, bloom };
}
