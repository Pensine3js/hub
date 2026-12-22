/* Shaders de La Pensine : liquide, filaments, sphères de verre, brume. */
import * as THREE from './vendor/pensine-vendor.js';

export const MAX_ORBS = 16;
/* Uniformes partagés par tous les matériaux : une seule mise à jour par image. */
export const shared = {
  uTime: { value: 0 },
  uGlow: { value: 1 },                 // pulsation du liquide
  uEnv: { value: null },               // HDRI équirectangulaire de la crypte
  uSkyA: { value: 0 },                 // azimut de l'astre (visions mystiques)
  uInk: { value: new THREE.Color(.80, .90, 1) },    // lueur des filaments et du liquide
  uDeep: { value: new THREE.Color(.22, .42, .78) },
  uGalaxy: { value: 0 },               // étoiles dans le liquide
  uOrbN: { value: 0 },
  uOrbP: { value: Array.from({ length: MAX_ORBS }, () => new THREE.Vector4()) },   // xyz + intensité
  uOrbC: { value: Array.from({ length: MAX_ORBS }, () => new THREE.Color()) },
};

export const NOISE = /* glsl */`
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float n3(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm3(vec3 p){ return n3(p)*.5+n3(p*2.03+7.1)*.25+n3(p*4.1+3.7)*.125; }
float fbm4(vec3 p){ return fbm3(p)+n3(p*8.3+1.3)*.0625; }`;

const ENV = /* glsl */`
uniform sampler2D uEnv; uniform float uSkyA;
vec3 envDir(vec3 d,float lod){ return textureLod(uEnv,vec2((atan(d.z,d.x)-uSkyA)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5),lod).rgb; }`;

const ORBS = /* glsl */`
uniform int uOrbN; uniform vec4 uOrbP[${MAX_ORBS}]; uniform vec3 uOrbC[${MAX_ORBS}];
/* Reflet analytique des souvenirs : distance du rayon réfléchi à chaque sphère. */
vec3 orbReflect(vec3 p,vec3 r,float rough){ vec3 c=vec3(0.);
  for(int i=0;i<${MAX_ORBS};i++){ if(i>=uOrbN) break; vec3 d=uOrbP[i].xyz-p; float t=max(dot(d,r),0.); float m=length(d-r*t);
    float w=.34+rough*t; c+=uOrbC[i]*uOrbP[i].w*(exp(-m*m/(w*w))*.34*.34/(w*w)*1.6); } return c; }`;

/* ── Liquide : vif-argent translucide. Relief animé, volume de souvenirs sous la surface, reflets. ── */
export function liquidMaterial(){
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uDrops: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -99, 0)) }, uR: { value: 2.6 } },
    vertexShader: /* glsl */`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: /* glsl */`${NOISE}${ENV}${ORBS}
    uniform float uTime,uGlow,uR,uGalaxy; uniform vec3 uInk,uDeep; uniform vec4 uDrops[6]; varying vec3 vW;
    vec2 swirl(vec2 p,float k){ float r=length(p)/uR, a=uTime*.05+k*(1.-r)*(1.-r)*2.6; float c=cos(a),s=sin(a); return mat2(c,-s,s,c)*p; }
    float height(vec2 p){
      vec2 q=swirl(p,1.); vec2 w=vec2(n3(vec3(q*1.1,uTime*.09)),n3(vec3(q*1.1+9.,uTime*.08)))-.5;
      float h=(n3(vec3(q*1.5+w*2.4,uTime*.13))-.5)*.075+(n3(vec3(q*4.2+w*3.,uTime*.2))-.5)*.014;
      for(int i=0;i<6;i++){ float t=uTime-uDrops[i].z; if(t<0.||t>5.) continue; float d=length(p-uDrops[i].xy), f=t*1.25;
        h+=uDrops[i].w*.05*sin((d-f)*13.)*exp(-pow((d-f)*2.6,2.))*exp(-t*.9)/(1.+d); }
      float e=uR-length(p); return h*smoothstep(0.,.5,e)+.035*exp(-e*22.);   // ménisque
    }
    void main(){
      vec2 p=vW.xz; float r=length(p)/uR; vec3 V=normalize(cameraPosition-vW);
      float px=max(length(fwidth(p)),.004), h=height(p);
      vec3 N=normalize(vec3(h-height(p+vec2(px,0.)),px,h-height(p+vec2(0.,px))));
      vec3 T=refract(-V,N,.75);
      /* volume : filaments lumineux intégrés le long du rayon réfracté */
      vec3 glow=vec3(0.); float tr=1., j=.04;
      for(int i=0;i<12;i++){ float z=j+float(i)*.085; vec2 q=swirl(p+T.xz/max(-T.y,.35)*z,1.+z*.8);
        vec3 s=vec3(q*1.25,z*1.7-uTime*.06); vec2 w=vec2(n3(s),n3(s+5.2))-.5; float f=fbm3(vec3(q*1.9+w*3.2,z*2.+uTime*.05))/.875;
        float wisp=pow(max(1.-abs(f-.5)*10.,0.),3.5)*.8, haze=smoothstep(.5,.85,f)*.10; float d=wisp+haze;
        glow+=tr*d*mix(uInk,uDeep,z); tr*=exp(-(.13+d*.55)); }
      float core=exp(-r*r*3.2);
      if(uGalaxy>0.){ vec2 q=swirl(p+T.xz/max(-T.y,.35)*.4,1.3); float R=length(q)/uR, arm=.5+.5*cos(2.*atan(q.y,q.x)+log(R+.05)*5.2-uTime*.05), neb=fbm4(vec3(q*1.7,uTime*.03))/.94;   // bras de galaxie
        arm=pow(arm,2.2)*smoothstep(1.,.25,R)*smoothstep(.25,.75,neb); glow=glow*(.16+.5*arm+.5*core)+mix(vec3(.05,.34,.44),vec3(.34,.20,.62),smoothstep(.35,.7,n3(vec3(q*.9,3.))))*arm*1.5+vec3(1.,.90,.74)*exp(-R*R*26.)*1.3; }
      if(uGalaxy>0.) for(int i=0;i<3;i++){ float z=.15+float(i)*.3; vec2 q=swirl(p+T.xz/max(-T.y,.35)*z,1.6)*(9.+float(i)*5.), c=floor(q); float k=h31(vec3(c,float(i)+3.)); vec2 o=vec2(h31(vec3(c,7.)),h31(vec3(c,11.)))*.6+.2;
        glow+=uGalaxy*smoothstep(.72,1.,k)*exp(-dot(fract(q)-o,fract(q)-o)*160.)*(.6+.4*sin(uTime*2.+k*80.))*mix(uInk,vec3(1.,.86,.66),h31(vec3(c,5.)))*(5.-float(i)); }
      vec3 body=glow*(.24+.72*core)*uGlow+vec3(.006,.012,.022);
      float F=.12+.88*pow(max(1.-dot(N,V),0.),5.); vec3 R=reflect(-V,N); R.y=abs(R.y);
      vec3 col=body*(1.-F)+(envDir(R,1.)+orbReflect(vW,R,.05))*F;
      col+=uInk*.25*exp(-(1.-r)*34.)*uGlow;
      gl_FragColor=vec4(col,1.);
    }`,
  });
}

/* ── Filaments : rubans fins orientés vers la caméra, un seul appel de rendu par branche. ── */
export function strandGeometry(curve, { strands = 26, seg = 150, radius = .2, seed = 0, dir = 1 } = {}){
  const fr = curve.computeFrenetFrames(seg, false), P = [], T = [], A = [], I = [];
  const pts = Array.from({ length: seg + 1 }, (_, i) => curve.getPointAt(i / seg));
  const rnd = k => { const x = Math.sin((k + seed * 17.3) * 127.1) * 43758.5453; return x - Math.floor(x); };
  const v = new THREE.Vector3(), all = [];
  for (let s = 0; s < strands; s++){
    const ph = rnd(s) * 6.283, turns = (1.2 + rnd(s + 50) * 2.6) * dir, amp = radius * Math.pow(rnd(s + 90), .8), w = s < 3 ? 1 : .25 + .5 * rnd(s + 130);
    const line = pts.map((p, i) => { const u = i / seg, a = ph + u * turns * 6.283, k = amp * (.12 + Math.sin(Math.PI * Math.min(u * 1.04, 1)) ** .7) * (1 + .5 * Math.sin(u * 19 + ph * 3));
      return v.clone().copy(p).addScaledVector(fr.normals[i], Math.cos(a) * k).addScaledVector(fr.binormals[i], Math.sin(a) * k); });
    all.push([line, ph, w]);
  }
  for (const [line, ph, w] of all) for (let i = 0; i <= seg; i++){
    const a = line[Math.max(i - 1, 0)], b = line[Math.min(i + 1, seg)]; v.subVectors(b, a).normalize();
    for (const sd of [-1, 1]){ P.push(line[i].x, line[i].y, line[i].z); T.push(v.x, v.y, v.z); A.push(i / seg, sd, ph, w); }
    if (i < seg){ const n = P.length / 3 - 2; I.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(T, 3)); g.setAttribute('aS', new THREE.Float32BufferAttribute(A, 4)); g.setIndex(I);
  g.computeBoundingSphere(); g.boundingSphere.radius += .5; return g;
}
export function strandMaterial(color, { width = .013, gain = 1 } = {}){
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uTime: shared.uTime, uInk: shared.uInk, uColor: { value: new THREE.Color(color) }, uProgress: { value: 0 }, uHead: { value: 0 }, uDim: { value: 1 }, uWidth: { value: width }, uGain: { value: gain } },
    vertexShader: /* glsl */`${NOISE}
    attribute vec3 aT; attribute vec4 aS; uniform float uTime,uWidth; varying vec3 vS; varying float vPh;
    void main(){
      vec3 p=position; float u=aS.x, e=smoothstep(0.,.08,u)*smoothstep(1.,.94,u);
      vec3 q=p*1.1+vec3(0.,-uTime*.22,aS.z); p+=(vec3(n3(q),n3(q+17.),n3(q+31.))-.5)*.16*e;     // dérive lente
      vec3 V=normalize(cameraPosition-p), S=normalize(cross(aT,V)); float d=distance(cameraPosition,p);
      float w=max(uWidth*aS.w,d*.0008); vS=vec3(u,aS.y,aS.w*min(1.,uWidth*aS.w/w)); vPh=aS.z;
      gl_Position=projectionMatrix*viewMatrix*vec4(p+S*aS.y*w,1.);
    }`,
    fragmentShader: /* glsl */`
    uniform float uTime,uProgress,uHead,uDim,uGain; uniform vec3 uColor,uInk; varying vec3 vS; varying float vPh;
    void main(){
      if(vS.x>uProgress) discard;
      float prof=1.-vS.y*vS.y; prof*=prof;
      float flow=.45+.55*sin(vS.x*23.-uTime*1.3+vPh*4.), pulse=pow(.5+.5*sin(vS.x*9.-uTime*.9+vPh),14.);
      float head=smoothstep(uProgress-.07,uProgress,vS.x)*uHead;
      vec3 c=mix(uInk,uColor,smoothstep(.05,.95,vS.x)*.62);
      gl_FragColor=vec4(c*prof*vS.z*(.13+.24*flow+1.1*pulse+3.*head)*uGain*uDim,1.);
    }`,
  });
}

/* ── Souvenir : bille de verre. Reflets Fresnel de la salle, fumée lumineuse intégrée dans le volume. ── */
export function orbMaterial(color, seed = 0){
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: new THREE.Color(color) }, uDim: { value: 1 }, uBoost: { value: 0 }, uSeed: { value: seed * 10 } },
    vertexShader: /* glsl */`varying vec3 vW,vO,vN; varying vec3 vC; void main(){ vO=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal);
      vC=(inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: /* glsl */`${NOISE}${ENV}
    uniform float uTime,uDim,uBoost,uSeed; uniform vec3 uColor; varying vec3 vW,vO,vN,vC;
    void main(){
      vec3 V=normalize(cameraPosition-vW), N=normalize(vN); float nv=max(dot(N,V),0.), F=.04+.96*pow(max(1.-nv,0.),5.);
      vec3 n=normalize(vO), rd=refract(normalize(vO-vC),n,.69); float R=length(vO), L=-2.*dot(vO,rd);
      vec3 acc=vec3(0.); float tr=1., st=L/18., j=.4+.2*ign(gl_FragCoord.xy);
      for(int i=0;i<18;i++){ vec3 p=(vO+rd*(float(i)+j)*st)/R; float r=length(p); float a=uTime*.25+r*2.5+uSeed; float c=cos(a),s=sin(a); p.xz=mat2(c,-s,s,c)*p.xz;
        vec3 w=vec3(n3(p*1.8+uSeed),n3(p*1.8+uSeed+11.),n3(p*1.8+uSeed+23.))-.5; float f=fbm3(p*2.1+w*2.4+vec3(0.,-uTime*.12,uSeed))/.875;
        float wisp=pow(max(1.-abs(f-.5)*8.,0.),3.)*smoothstep(1.,.55,r), core=exp(-r*r*9.);
        float d=wisp*1.5+core*.8; acc+=tr*d*mix(uColor,vec3(.92,.96,1.),clamp(wisp*.45+core*.55,0.,1.))*st/R; tr*=exp(-d*.55*st/R); }
      vec3 ex=normalize(refract(rd,-normalize(vO+rd*L),1.45)+rd*.001);                         // décor vu à travers, inversé comme dans une vraie bille
      vec3 col=envDir(ex,2.)*vec3(.86,.93,.95)*tr*.8*(1.-F);
      col+=acc*(1.25+1.2*uBoost)*mix(.08,1.,uDim)*(1.-F);
      vec3 rf=reflect(-V,N); col+=envDir(rf,.5)*F*1.25+envDir(reflect(-V,-normalize(vO+rd*L)),2.)*.05;
      gl_FragColor=vec4(col,1.);
    }`,
  });
}

/* ── Fugitifs : des filaments très légers se dressent hors du liquide, hésitent, puis retombent ou se dissipent. Un seul appel de rendu. ── */
export function fugitives(n = 15, fibres = 5, seg = 44){
  const P = [], I = []; for (let i = 0; i <= seg; i++){ P.push(i / seg, -1, 0, i / seg, 1, 0); if (i < seg){ const k = i * 2; I.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.instanceCount = n * fibres;
  const F = [], K = []; for (let i = 0; i < n; i++){ const f = [Math.random(), Math.random(), Math.random(), Math.random()]; for (let k = 0; k < fibres; k++){ F.push(...f); K.push(k); } }   // chaque fugitif = une mèche de fibres
  g.setAttribute('aF', new THREE.InstancedBufferAttribute(new Float32Array(F), 4)); g.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(K), 1));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uInk: shared.uInk, uGlow: shared.uGlow },
    vertexShader: /* glsl */`${NOISE}
    attribute vec4 aF; attribute float aK; uniform float uTime; varying vec3 vL; float T,ID,FREE,H,RISE,LIFT; vec2 ROOT;
    vec3 at(float u){
      float y=u*H*RISE, s=ID*7.3+aF.w*40.; vec3 q=vec3(ROOT.x*.9,y*1.2-uTime*.28,s);
      vec2 w=vec2(n3(q),n3(q+19.))-.5, w2=vec2(n3(q*2.7+5.),n3(q*2.7+31.))-.5; float curl=u*u*(5.+3.*aF.x)*(aF.y<.5?-1.:1.)+uTime*.35+s;
      vec2 p=ROOT+(w*1.0+w2*.30)*u*(.35+RISE)+vec2(cos(curl),sin(curl))*.17*u*u*RISE;
      float k=aK*2.4+s; p+=vec2(cos(k+u*2.2),sin(k+u*2.2))*(.006+.085*u*(.55+.45*sin(u*3.+k)))*RISE*min(aK,1.);
      return vec3(p.x,.075+y-(.10*u*u*u*H)*(1.-RISE)+LIFT*(.5+u),p.y);
    }
    void main(){
      float c=uTime/(8.+6.*aF.x)+aF.y*9.; ID=floor(c); T=fract(c); float h=h31(vec3(ID,aF.z*50.,1.)), h2=h31(vec3(ID,aF.z*50.,2.)); FREE=step(.62,h31(vec3(ID,aF.z*50.,3.)));
      float a=h*6.2832+uTime*.05, r=.55+1.6*sqrt(h2); ROOT=vec2(cos(a),sin(a))*r; H=.60+.80*h*h2+.25*aF.w;
      RISE=smoothstep(0.,.52,T)*(1.-.10*sin(T*40.)*smoothstep(.3,.5,T)*smoothstep(.7,.55,T))*mix(1.-smoothstep(.62,.98,T),1.,FREE); LIFT=FREE*pow(smoothstep(.55,1.,T),2.)*.75;
      float u=position.x; vec3 p=at(u), t=normalize(at(u+.02)-at(u-.02)+1e-5), V=normalize(cameraPosition-p), S=normalize(cross(t,V)); float d=distance(cameraPosition,p);
      float w0=(aK<.5?.0075:.0042)*(1.-.6*u), w=max(w0,d*.0008); float tail=mix(1.,smoothstep(LIFT*1.1-.25,LIFT*1.1+.1,u+.12),FREE);
      vL=vec3(u,position.y,smoothstep(0.,.10,T)*smoothstep(1.,mix(.93,.66,FREE),T)*tail*w0/w);
      gl_Position=projectionMatrix*viewMatrix*vec4(p+S*position.y*w,1.);
    }`,
    fragmentShader: /* glsl */`uniform vec3 uInk; uniform float uTime,uGlow; varying vec3 vL;
    void main(){ float b=1.-vL.y*vL.y; float k=b*b*vL.z*smoothstep(0.,.42,vL.x)*pow(max(1.-vL.x,0.),.7)*(.55+.45*sin(vL.x*11.-uTime*1.6)); gl_FragColor=vec4(mix(uInk,vec3(1.),.35)*k*.66*uGlow,1.); }` }));
  m.frustumCulled = false; m.renderOrder = 4; return m;
}
