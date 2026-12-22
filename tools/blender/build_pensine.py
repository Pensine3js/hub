#!/usr/bin/env python3
"""La Pensine — construction reproductible des assets dans Blender (headless).

  python build_pensine.py tex      textures PBR (couleur, relief, occlusion/rugosité/métal)
  python build_pensine.py bake     éclairage global cuit dans Cycles (lune / bougies / liquide séparés) + AO
  python build_pensine.py env      HDRI équirectangulaire rendu depuis le centre de la crypte
  python build_pensine.py export   géométrie .glb (Draco) + textures sources pour tools/web/encode.mjs

Repère Blender (Z en haut). La crypte est symétrique : le bassin est un secteur de 120° répété 3 fois,
le sol et les travées sont des secteurs de 30° répétés 12 fois. On ne cuit qu'un secteur, à pleine résolution.
"""
import sys, os, json, time
import numpy as np
import bpy
from scipy.ndimage import gaussian_filter1d, gaussian_filter, distance_transform_edt
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pensine_tex import (Field, rotz, ss, runes, braid, normal_map, cavity, _fbm)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(os.environ.get('PENSINE_BUILD', os.path.join(HERE, '..', '..', '.build')))
os.makedirs(OUT, exist_ok=True)
Q = float(os.environ.get('PENSINE_Q', 1))        # taille des textures (0.25 = brouillon)
LQ = float(os.environ.get('PENSINE_LQ', 1))      # taille des lightmaps
SPP = float(os.environ.get('PENSINE_SPP', 1))    # multiplicateur d'échantillons
PI = np.pi
FLOOR = -3.6
R_COL, R_WALL, R_OCU, Z_SPRING, Z_DOME, Z_OCU = 17., 18.8, 3.2, 3.5, 9.8, 16.
CLUSTERS = [(4.78, FLOOR + .25, 30 + 60 * i) for i in range(6)] + [(15.1, FLOOR, 30 * i) for i in range(12)]


def log(*a):
    print('[pensine]', *a, flush=True)


# ───────────────────────── profils de révolution ─────────────────────────
class Profile:
    """Polyligne (rayon, hauteur) adoucie, paramétrée par longueur d'arc."""
    def __init__(self, pts, smooth):
        p = np.array(pts, float)
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        self.L, self.s, n = d[-1], d, 6000
        self.t = np.linspace(0, self.L, n)
        k = smooth / (self.L / n)
        self.r = gaussian_filter1d(np.interp(self.t, d, p[:, 0]), k, mode='nearest')
        self.z = gaussian_filter1d(np.interp(self.t, d, p[:, 1]), k, mode='nearest')
        dr, dz = np.gradient(self.r), np.gradient(self.z)
        l = np.hypot(dr, dz) + 1e-12
        self.nr, self.nz = -dz / l, dr / l       # normale extérieure (parcours intérieur → extérieur → bas)
        self.curv = gaussian_filter1d(np.gradient(np.unwrap(np.arctan2(dz, dr)), self.t), k)

    def at(self, v, *names):
        return [np.interp(v * self.L, self.t, getattr(self, n)) for n in names]

    def zone(self, v, a, b, e=.004):
        s = v * self.L
        return ss(self.s[a] - e, self.s[a] + e, s) * (1 - ss(self.s[b] - e, self.s[b] + e, s))

    def y(self, v, a, b):
        return v * self.L - (self.s[a] + self.s[b]) / 2

    def rings(self, n):
        """Répartit n anneaux de maillage en les serrant là où le profil tourne."""
        c = np.cumsum(1 + np.abs(self.curv) * .35)
        return np.interp(np.linspace(c[0], c[-1], n + 1), c, self.t / self.L)


BASIN = Profile([
    (2.2, -.45), (2.56, -.08), (2.63, .17), (2.67, .265), (3.05, .285), (3.11, .23), (3.11, .15), (3.07, .13), (3.07, -.13), (3.12, -.15),
    (3.15, -.2), (3.12, -.27), (3.0, -.33), (2.93, -.5), (2.72, -.8), (2.3, -1.16), (1.75, -1.47), (1.2, -1.73), (.84, -1.92),
    (.86, -1.97), (.97, -2.03), (.97, -2.12), (.84, -2.19), (.68, -2.26), (.61, -2.42), (.61, -2.56), (.68, -2.7), (.86, -2.75),
    (.92, -2.82), (1.12, -2.86), (1.36, -2.9), (1.52, -2.95), (1.56, -3.0), (1.56, -3.12)], .016)
FLOORP = Profile([
    (1.2, -3.1), (4.22, -3.1), (4.27, -3.14), (4.27, -3.32), (4.3, -3.35), (5.3, -3.35), (5.35, -3.39), (5.35, -3.57),
    (5.38, -3.6), (18.9, -3.6)], .012)


def dome_rz(t):
    a = t * PI / 2
    return R_OCU + (R_COL - R_OCU) * np.clip(np.cos(a), 0, 1) ** .92, Z_DOME + (Z_OCU - Z_DOME) * np.sin(a)


def lancet(x, z, hw, z0, zs, c):
    """Distance signée approchée à une baie en ogive (> 0 dedans)."""
    x = np.abs(x)
    low = np.minimum(hw - x, z - z0)
    top = (hw + c) - np.hypot(x + c, z - zs)
    return np.where(z < zs, low, np.minimum(top, z - z0))


A15 = PI / 12
ARC_C, HALF = 1.5, R_COL * np.sin(A15)


def arch_z(a):
    x = HALF * (1 - np.abs(a) / A15)
    return Z_SPRING + np.sqrt(np.maximum((HALF + ARC_C) ** 2 - (x + ARC_C) ** 2, 0))


ARCH_SEC = np.array([(-.5, .36), (-.5, -.05), (-.40, -.13), (-.36, -.26), (-.24, -.3), (-.2, -.42), (0, -.48),
                     (.2, -.42), (.24, -.3), (.36, -.26), (.40, -.13), (.5, -.05), (.5, .36)])
RIB_SEC = np.array([(-.34, -.1), (-.34, .06), (-.2, .14), (-.16, .3), (0, .4), (.16, .3), (.2, .14), (.34, .06), (.34, -.1)])


def section(S, t):
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(S, axis=0).T))]
    return np.interp(t * d[-1], d, S[:, 0]), np.interp(t * d[-1], d, S[:, 1])


def cyl(r, a, z):
    r, a, z = np.broadcast_arrays(r, a, z)
    return np.stack([r * np.cos(a), r * np.sin(a), z], -1)


# ───────────────────────── surfaces (u, v) → position ─────────────────────────
def s_basin(u, v):
    r, z, nr, nz = BASIN.at(v, 'r', 'z', 'nr', 'nz')
    th = u * 2 * PI / 3
    d = .15 * (np.abs(np.cos(12 * th)) ** .8 - .45) * BASIN.zone(v, 14, 18, .14) * np.clip(r / 2.2, .35, 1.1)   # godrons
    d = d - .035 * np.abs(np.cos(6 * th)) ** .6 * BASIN.zone(v, 23, 26, .06)                                     # cannelures du fût
    return cyl(r + nr * d, th, z + nz * d)


def s_floor(u, v):
    r, z = FLOORP.at(v, 'r', 'z')
    return cyl(r, u * PI / 6, z)


def s_wall(u, v):
    a = (u * 2 - 1) * A15
    z = FLOOR + v * (Z_DOME - FLOOR)
    ins = lancet((A15 - np.abs(a)) * R_WALL, z, 1.0, -.6, 5.0, 1.0)
    r = R_WALL + .55 * ss(-.05, .5, ins) - .12 * ss(-.34, -.28, ins) * (1 - ss(-.1, -.04, ins))
    r = r - .35 * (1 - ss(FLOOR + .7, FLOOR + .95, z)) - .2 * ss(7.6, 7.75, z) * (1 - ss(8.05, 8.2, z))
    return cyl(r, a, z)


def s_col(u, v):
    t = u * 2 * PI
    z = FLOOR + v * (Z_SPRING + 1.3 - FLOOR)
    h = z - FLOOR
    c, s = np.abs(np.cos(t)), np.abs(np.sin(t))
    lobe = np.abs(np.cos(4 * t))
    r = .5 + .2 * lobe ** .55
    r = r + .42 * (1 - ss(.35, .42, h)) + .26 * np.exp(-((h - .55) / .09) ** 2) + .16 * np.exp(-((h - .78) / .05) ** 2)
    r = r + .1 * np.exp(-((h - 3.6) / .07) ** 2)
    k = ss(Z_SPRING - .95, Z_SPRING - .1, z)
    r = r + .55 * k ** 1.7 + .12 * np.exp(-((z - (Z_SPRING - .98)) / .05) ** 2)
    r = r + .13 * lobe * np.sin(np.clip((z - Z_SPRING + .95) / .75, 0, 1) * PI) * ss(0, .1, k)       # feuilles du chapiteau
    sq = .92 / np.maximum(c, s) ** .75
    aba = ss(Z_SPRING - .1, Z_SPRING - .04, z)
    r = r * (1 - aba) + sq * aba                                                                    # tailloir carré
    r = np.where(h < .38, .5 * r + .5 * np.minimum(r, .98 / np.maximum(c, s) ** .8), r)
    top = ss(Z_SPRING + .2, Z_SPRING + .26, z)
    r = r * (1 - top) + top * .56 / np.maximum(c, s) ** .8 * (1 - ss(Z_SPRING + 1.22, Z_SPRING + 1.3, z) * .999)
    return np.stack([R_COL + r * np.cos(t), r * np.sin(t), z], -1)


def s_arch(u, v):
    a = (v * 2 - 1) * A15
    q, n = section(ARCH_SEC, u)
    aa = np.clip(np.abs(a), 1e-4, A15)
    x = (HALF * (1 - aa / A15) + ARC_C) / (HALF + ARC_C)
    nz, nt = np.sqrt(np.maximum(1 - x * x, 0)), -x * np.where(a < 0, -1., 1.)
    return cyl(R_COL + q, a + nt * n / R_COL, arch_z(aa) + nz * n)


def s_span(u, v):
    a = (u * 2 - 1) * A15
    z0 = arch_z(a) + .1
    z = z0 + v * (Z_DOME + .05 - z0)
    return cyl(R_COL - .25 - .3 * ss(Z_DOME - .75, Z_DOME - .6, z) - .18 * ss(Z_DOME - .35, Z_DOME - .25, z), a, z)


def s_dome(u, v):
    r, z = dome_rz(v)
    return cyl(r, (u * 2 - 1) * A15, z)


def s_rib(u, v):
    vv = np.clip(v, 0, .999)
    r, z = dome_rz(vv)
    r2, z2 = dome_rz(vv + 1e-3)
    tr, tz = r2 - r, z2 - z
    l = np.hypot(tr, tz) + 1e-12
    q, n = section(RIB_SEC, u)
    k = .55 + .45 * np.clip(r / 9, 0, 1)
    return np.stack([r - tz / l * n * k, q * k, z + tr / l * n * k], -1)     # saillie vers l'intérieur


BAY = {  # nom : (surface, région d'atlas u0 v0 u1 v1, maillage nu × nv, sens d'enroulement inversé)
    'wall': (s_wall, (.002, .002, .448, .64), (76, 84)), 'dome': (s_dome, (.455, .002, .80, .72), (16, 40)),
    'rib': (s_rib, (.807, .002, .862, .72), (16, 36)), 'arch': (s_arch, (.872, .002, .998, .72), (24, 48)),
    'col': (s_col, (.002, .65, .34, .998), (56, 72)), 'span': (s_span, (.35, .73, .998, .998), (60, 16))}


# ───────────────────────── outils de texture ─────────────────────────
def metric(P):
    return (np.linalg.norm(np.gradient(P, axis=1), axis=-1) + 1e-4, np.linalg.norm(np.gradient(P, axis=0), axis=-1) + 1e-4)


def uvgrid(W, H):
    return np.meshgrid((np.arange(W) + .5) / W, (np.arange(H) + .5) / H)


def save(name, A):
    Image.fromarray((np.clip(A, 0, 1)[::-1] * 255 + .5).astype(np.uint8)).save(f'{OUT}/{name}.png', compress_level=1)


def mix(a, b, m):
    m = m[..., None]
    return a * (1 - m) + np.asarray(b, np.float32) * m


def col(*c):
    return np.array(c, np.float32)


def to_srgb(c):
    return np.where(c < .0031308, c * 12.92, 1.055 * np.clip(c, 0, 1) ** (1 / 2.4) - .055)


# ───────────────────────── matières ─────────────────────────
def stone(F, base, seed=0, scale=1.):
    """Pierre vieillie : couleur, relief d'érosion, rugosité."""
    big, med, fine = F.fbm(.55 * scale, 5, seed), F.fbm(2.6 * scale, 6, seed + 20), F.fbm(16 * scale, 5, seed + 40)
    pit, pit2 = F.pits(9 * scale, seed), F.pits(26 * scale, seed + 3)
    pm = ss(.05, .35, F.fbm(1.7 * scale, 3, seed + 60))
    vein = ss(.88, .985, F.ridge(1.1 * scale, 5, seed + 70))
    h = .016 * med + .0045 * fine - .014 * pm * (1 - ss(.12, .42, pit)) - .0045 * (1 - ss(.1, .4, pit2)) - .006 * vein
    c = np.ones(F.sh + (3,), np.float32) * col(*base) * (1 + .55 * big + .45 * med + .35 * fine)[..., None]
    c = mix(c, col(*base) * col(1.25, 1.05, .82), .6 * ss(-.1, .4, F.fbm(.9 * scale, 4, seed + 80)))
    c = mix(c, col(*base) * 1.9, .35 * vein)
    return c, h, .74 + .18 * med + .22 * fine


def bronze(F, h, seed=5):
    """Bronze oxydé : métal poli sur les arêtes, vert-de-gris dans les creux."""
    cav = cavity(h, 7)
    n1, n2 = F.fbm(3.2, 6, seed), F.fbm(20, 4, seed + 9)
    pat = np.clip(ss(-.12, .28, n1 + .35 * n2 + cav * 55), 0, 1)
    one = np.ones(F.sh + (3,), np.float32)
    met = mix(one * col(.50, .315, .165), col(.23, .135, .075), ss(-.2, .3, n2 + .5 * n1))
    ver = mix(one * col(.105, .235, .20), col(.22, .37, .31), ss(0, .4, n2))
    return mix(met, ver, pat * .92), .30 + .2 * n2 + .5 * pat, 1 - .9 * pat


def finish(P, c, h, r, m, wrap=True, wear=.5):
    du, dv = metric(P)
    cav, big = cavity(h, 5), cavity(h, 18)
    occ = np.clip(1 - 24 * np.clip(cav, 0, .03) - 14 * np.clip(big, 0, .04), .12, 1)
    dirt, edge = np.clip(cav * 70 + big * 30, 0, 1), np.clip(-cav * 75, 0, 1)
    c = mix(c, c * col(.34, .33, .30), dirt * .85 * (1 - m))
    c = mix(c, c * 1.65 + .012, edge * wear * (1 - m))
    return dict(c=np.clip(c, .004, .95), n=normal_map(h, du, dv, wrap), r=np.clip(r + .15 * dirt * (1 - m), .04, 1), m=m, o=occ)


def write(name, T):
    save(name + '_base', to_srgb(T['c']))
    save(name + '_normal', T['n'])
    save(name + '_orm', np.stack([T['o'], T['r'], T['m']], -1))


def tex_basin():
    W = H = int(2048 * Q)
    u, v = uvgrid(W, H)
    P = s_basin(u, v)
    F = Field(P, u, 2 * PI / 3)
    c, h, r = stone(F, (.105, .108, .112), 1, 1.25)
    th, sv, dv = u * 2 * PI / 3, v * BASIN.L, BASIN.L / H
    Z, S = (lambda a, b, e=.004: BASIN.zone(v, a, b, e)), BASIN.s
    chip = ss(3, 14, np.abs(BASIN.at(v, 'curv')[0])) * ss(.08, .3, F.fbm(3.4, 4, 300))        # éclats sur les arêtes vives
    h = h - .022 * chip * (.6 + .8 * F.fbm(9, 3, 310))
    # margelle : 24 runes gravées entre deux filets
    yl = BASIN.y(v, 3, 4)
    e = runes(W, H, (S[3] + .055) / BASIN.L, (S[4] - .055) / BASIN.L, 24, 2 * PI / 3 * 2.86 / W, dv, .030, flip=True)
    h = h - .030 * ss(0, .013, e) * np.clip(.75 + .5 * F.fbm(1.6, 3, 330), .45, 1.1)
    for y0 in (-.158, .158):
        h = h - .011 * np.exp(-((yl - y0) / .0075) ** 2) * Z(3, 4)
    glow = ss(.002, .012, e) * np.clip(.55 + .9 * F.fbm(1.1, 3, 340), .15, 1)
    # bandeau de bronze : tresse à trois brins et joncs
    zb, yb = Z(6, 9), BASIN.y(v, 7, 8)
    hb = braid(th * 3.07, yb, 2 * PI / 3 * 3.07 / 18, .058, .030) * 1.1
    hb = np.maximum(hb, .02 * np.sqrt(np.clip(1 - ((np.abs(yb) - .108) / .014) ** 2, 0, 1)))
    hb = hb + .004 * F.fbm(14, 3, 350) - .004 * (1 - ss(.1, .4, F.pits(12, 9)))
    h = h * (1 - zb) + hb * zb
    h = h - .018 * Z(9, 12) * np.exp(-((np.abs((u * 30) % 1 - .5)) / .09) ** 2)                # frise sous le bandeau
    h = h - .02 * np.exp(-(np.abs(np.cos(12 * th)) / .12) ** 2) * Z(14, 18, .1)                  # filets entre godrons
    # frise d'entrelacs sculptée dans la pierre, sous la lèvre
    ykn = (sv - (S[12] + S[14]) / 2) + .01
    kn = braid(th * 2.9, ykn, 2 * PI / 3 * 2.9 / 8, .125, .052)
    zk = ss(.255, .245, np.abs(ykn))
    h = h + zk * (kn * .95 - .03) + .022 * np.exp(-((np.abs(ykn) - .262) / .016) ** 2)
    zr = Z(19, 22)
    h = h * (1 - zr) + zr * (.012 * np.abs(np.cos(30 * th)) ** 2 + .004 * F.fbm(12, 3, 360))     # bague de bronze du fût
    m = np.clip(zb + zr, 0, 1)
    cb, rb, mb = bronze(F, h)
    c, r = mix(c, cb, m), r * (1 - m) + rb * m
    # coulures de vert-de-gris sous le bandeau
    row = int(H * .2)
    streak = np.repeat(F.fbm(5, 4, 380)[row:row + 1], H, 0)
    s = sv - S[9]
    run = ss(0, .35, streak + .35 * F.fbm(6, 3, 390)) * np.exp(-np.clip(s, 0, 9) / .75) * (s > 0) * (1 - m)
    c = mix(c, col(.13, .215, .185), .62 * run)
    # pierre mouillée au contact du liquide
    wet = 1 - ss(S[2] - .02, S[3] + .03, sv + .05 * F.fbm(4, 3, 400))
    c, r = mix(c, c * .55, wet * .8), r * (1 - .72 * wet)
    # mousse discrète au pied
    moss = ss(.12, .4, F.fbm(1.8, 5, 410) + .3 * F.fbm(11, 3, 420)) * ss(S[26], S[33], sv) * (1 - m)
    c, r = mix(c, col(.055, .075, .03), .7 * moss), r + .1 * moss
    write('basin', finish(P, c, h, r, m * mb))
    save('basin_runes', np.repeat(glow[..., None], 3, -1))


def tex_floor():
    W, H = int(1024 * Q), int(2048 * Q)
    u, v = uvgrid(W, H)
    P = s_floor(u, v)
    F = Field(P, u, PI / 6)
    c, h, r = stone(F, (.105, .108, .112), 7, .9)
    rr = np.hypot(P[..., 0], P[..., 1])
    arc = PI / 6 * rr
    rings = np.array([1.2, 2.3, 3.35, 4.27, 5.35, 6.5, 7.55, 8.8, 10., 11.3, 12.6, 14., 15.4, 17., 19.])
    count = [1, 2, 2, 2, 0, 2, 3, 3, 4, 4, 5, 5, 6, 6]
    d, idv, tilt = np.full_like(h, 9.), np.zeros_like(h), np.zeros_like(h)
    rng = np.random.default_rng(4)
    for i in range(len(rings) - 1):
        z = (rr >= rings[i]) & (rr < rings[i + 1])
        dd = np.minimum(rr - rings[i], rings[i + 1] - rr)
        if count[i]:
            q = (u * count[i] + (.5 if i % 2 else .12)) % count[i]
            k = np.minimum(np.floor(q).astype(int), count[i] - 1)
            f = q - k
            dd = np.minimum(dd, np.minimum(f, 1 - f) * arc / count[i])
            rv, tv = rng.random(count[i]), rng.normal(size=(count[i], 2))
            idv = np.where(z, rv[k], idv)
            tilt = np.where(z, (tv[k, 0] * (f - .5) + tv[k, 1] * ((rr - rings[i]) / (rings[i + 1] - rings[i]) - .5)) * .014, tilt)
        d = np.where(z, dd, d)
    d = d + .018 * F.fbm(1.7, 3, 500)
    slab, joint = ss(.008, .06, d), 1 - ss(.006, .026, d)
    chip = ss(.1, .32, F.fbm(2.8, 4, 510)) * (1 - ss(.03, .16, d))
    h = h * .8 + .030 * (slab - 1) - .018 * chip + tilt * slab + .012 * (idv - .5) * slab
    c = mix(c * (.72 + .56 * idv)[..., None], col(.03, .028, .024), joint * .9)
    r = r + .2 * joint
    # anneau runique incrusté de bronze autour du parvis
    o, L = FLOORP.s[8] - 5.38, FLOORP.L
    e = runes(W, H, (o + 5.62) / L, (o + 6.24) / L, 9, PI / 6 * 5.93 / W, L / H, .062, [3, 8, 0, 14, 22, 6, 17, 11, 20], .24, True)
    e = np.maximum(np.maximum(e, .024 - np.abs(rr - 5.5)), .024 - np.abs(rr - 6.36))
    inl = ss(.001, .007, e)
    h = h * (1 - inl) + inl * (h * .25 - .012 + .002 * F.fbm(15, 3, 520))
    cb, rb, mb = bronze(F, h, 31)
    c, r = mix(c, cb, inl), r * (1 - inl) + (rb + .05) * inl
    # humidité : flaques lisses dans les creux
    low = F.fbm(.34, 4, 530) * 1.3 + cavity(h, 30) * 9 + .12 * F.fbm(3, 3, 540)
    wet = (.35 + .65 * ss(-.3, .2, low)) * ss(4.0, 6.4, rr + .6 * F.fbm(1, 3, 545))
    pud = ss(.05, .24, low) * ss(5.7, 6.9, rr)
    c = c * (1 - .52 * wet)[..., None]
    r = r * (1 - .72 * wet) * (1 - pud) + .045 * pud
    h = h * (1 - .9 * pud) - .011 * pud
    write('floor', finish(P, c, h, r, inl * mb * (1 - pud * .5), wear=.45))


def tex_bay():
    S = int(2048 * Q)
    A = {k: np.zeros((S, S, n), np.float32) for k, n in (('c', 3), ('n', 3), ('o', 1), ('r', 1), ('m', 1))}
    frac = lambda x: x - np.floor(x)
    for i, (nm, (fn, (u0, v0, u1, v1), _)) in enumerate(BAY.items()):
        x0, y0, x1, y1 = int(u0 * S), int(v0 * S), int(u1 * S), int(v1 * S)
        u, v = uvgrid(x1 - x0, y1 - y0)
        P = fn(u, v)
        F = Field(P)
        c, h, r = stone(F, (.20, .185, .165), 11, .8)
        du, dv = metric(P)
        along, z, wob = np.cumsum(dv, 0), P[..., 2], .03 * F.fbm(1.2, 3, 600 + i)
        if nm in ('wall', 'span', 'dome'):                                                      # appareil de blocs décalés
            t, ch, n = (along, .8, 4.) if nm == 'dome' else (z - FLOOR, .96, 4.)
            row = np.floor(t / ch)
            fz, q = t - row * ch, u * n + .5 * (row % 2)
            k = np.floor(q)
            fx = q - k
            d = np.minimum(np.minimum(fz, ch - fz), np.minimum(fx, 1 - fx) * du * u.shape[1] / n) + wob
            hid = frac(np.sin(row * 12.9898 + (k % n) * 78.233) * 43758.5453)
        else:                                                                                   # tambours et claveaux
            t, L = (z - FLOOR, 1.25) if nm == 'col' else (along, .62)
            row = np.floor(t / L)
            fz = t - row * L
            d = np.minimum(fz, L - fz) + wob * .6
            hid = frac(np.sin(row * 12.9898) * 43758.5453)
            if nm == 'col':
                d = np.where((z > Z_SPRING - 1.05) | (t < .9), 9, d)
        slab, joint = ss(.004, .07, d), 1 - ss(.004, .03, d)
        h = h * 1.7 + .05 * (slab - 1) + .022 * (hid - .5) * slab - .03 * ss(.12, .35, F.fbm(1.9, 4, 620)) * (1 - ss(.05, .25, d))
        c = mix(c * (.66 + .68 * hid)[..., None], col(.05, .046, .04), joint * .75)
        damp = ss(-.15, .35, F.fbm(.33, 4, 640) - .05 * (z - FLOOR))
        c, r = mix(c, c * col(.42, .47, .42), .8 * damp), r - .22 * damp
        if nm in ('wall', 'span', 'col'):                                                       # coulures verticales
            p = P.reshape(-1, 3).astype(np.float64) * np.array([1, 1, .06])
            c = mix(c, c * .45, .55 * ss(0, .4, _fbm(p, 2.2, 5, 650, False).reshape(P.shape[:2])))
        T = finish(P, c, h, r, np.zeros_like(h), nm == 'col', wear=.4)
        for k in 'cn':
            A[k][y0:y1, x0:x1] = T[k]
        for k in 'orm':
            A[k][y0:y1, x0:x1, 0] = T[k]
    idx = distance_transform_edt(A['c'].sum(-1) == 0, return_distances=False, return_indices=True)   # marges entre îlots
    A = {k: a[idx[0], idx[1]] for k, a in A.items()}
    save('bay_base', to_srgb(A['c']))
    save('bay_normal', A['n'])
    save('bay_orm', np.concatenate([A['o'], A['r'], A['m']], -1))


def tex_detail():
    """Micro-relief de pierre carrelable : RG = pente, B = variation de rugosité."""
    N, r = 512, 1.3
    u, v = uvgrid(N, N)
    a = np.stack([np.cos(u * 2 * PI) * r, np.sin(u * 2 * PI) * r, np.cos(v * 2 * PI) * r], -1)
    b = np.stack([np.sin(v * 2 * PI) * r, np.cos(v * 2 * PI) * r, np.sin(u * 2 * PI) * r + 7], -1)
    A, B = Field(a), Field(b)
    h = A.fbm(3, 6, 1) + B.fbm(3.4, 6, 2) - .5 * (1 - ss(.05, .35, A.pits(6, 4)))
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * .01 * N, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * .01 * N
    l = np.sqrt(gx ** 2 + gy ** 2 + 1)
    save('detail', np.stack([-gx / l * .5 + .5, -gy / l * .5 + .5, np.clip(.5 + h * .6, 0, 1)], -1))


# ───────────────────────── maillages ─────────────────────────
def grid(fn, nu, nv, reg=(0, 0, 1, 1), vs=None, toward=None):
    """Maille une surface (u,v). `toward(P)` donne la direction approximative de l'extérieur, pour orienter les faces."""
    vs = np.linspace(0, 1, nv + 1) if vs is None else vs
    nv = len(vs) - 1
    u, v = np.meshgrid(np.linspace(0, 1, nu + 1), vs)
    P, e = fn(u, v), 1e-4
    N = np.cross(fn(u + e, v) - fn(u - e, v), fn(u, np.minimum(v + e, 1)) - fn(u, np.maximum(v - e, 0)))
    N /= np.linalg.norm(N, axis=-1, keepdims=True) + 1e-20
    i = np.arange((nu + 1) * (nv + 1)).reshape(nv + 1, nu + 1)
    q = np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, 1:], i[1:, :-1]], -1).reshape(-1, 4)
    if toward is not None and np.median(np.sum(N * toward(P), -1)) < 0:
        N, q = -N, q[:, ::-1]
    uv = np.stack([reg[0] + u * (reg[2] - reg[0]), reg[1] + v * (reg[3] - reg[1])], -1)
    return P.reshape(-1, 3), N.reshape(-1, 3), uv.reshape(-1, 2), q


def make(name, parts, mat):
    V, N, U, F, o = [], [], [], [], 0
    for p, n, uv, q in parts:
        V.append(p); N.append(n); U.append(uv); F.append(q + o)
        o += len(p)
    V, N, U, F = map(np.concatenate, (V, N, U, F))
    me = bpy.data.meshes.new(name)
    me.from_pydata(V.tolist(), [], F.tolist())
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    lv = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', lv)
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', U[lv].astype(np.float32).ravel())
    me.normals_split_custom_set_from_vertices(N.tolist())
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def pbr(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    b = t.nodes['Principled BSDF']

    def tx(suffix, srgb):
        n = t.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(f'{OUT}/{name}_{suffix}.png')
        n.image.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
        return n.outputs[0]
    t.links.new(tx('base', True), b.inputs['Base Color'])
    nm, sp = t.nodes.new('ShaderNodeNormalMap'), t.nodes.new('ShaderNodeSeparateColor')
    t.links.new(tx('normal', False), nm.inputs['Color'])
    t.links.new(nm.outputs[0], b.inputs['Normal'])
    t.links.new(tx('orm', False), sp.inputs[0])
    t.links.new(sp.outputs[1], b.inputs['Roughness'])
    t.links.new(sp.outputs[2], b.inputs['Metallic'])
    return m


def flat(name, c, rough=.5, metal=0., emit=None, k=0.):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*c, 1)
    b.inputs['Roughness'].default_value, b.inputs['Metallic'].default_value = rough, metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = k
    return m


def turned(prof, x=0., y=0., s=1.):
    """Petit objet tourné autour d'un axe vertical."""
    def fn(u, v):
        r, z = prof.at(v, 'r', 'z')
        return np.stack([x + r * np.cos(u * 2 * PI), y + r * np.sin(u * 2 * PI), s * z], -1)
    return fn


def candle_parts():
    """Grappe de six cierges fondus. Renvoie les pièces et les mèches (x, y, z, rayon)."""
    rng, parts, wicks = np.random.default_rng(3), [], []
    for (x, y, r, h) in [(0, 0, .115, .78), (.24, .07, .095, .5), (-.21, .12, .1, .6), (.06, -.24, .085, .34), (-.15, -.17, .075, .42), (.2, -.17, .06, .22)]:
        ph, drip = rng.random(4) * 6.28, rng.random(3) * 6.28
        prof = Profile([(r * 1.75, 0), (r * 1.5, .02), (r * 1.08, .05), (r, .1), (r * .97, h - .03), (r * 1.03, h), (r * .9, h + .015), (r * .72, h - .02), (.004, h - .045)], .006)

        def fn(u, v, prof=prof, ph=ph, drip=drip, r=r, h=h, x=x, y=y):
            rr, z = prof.at(v, 'r', 'z')
            a = u * 2 * PI
            w = 1 + .05 * np.sin(3 * a + ph[0] + 5 * z) + .035 * np.sin(7 * a + ph[1])
            for i, d in enumerate(drip):
                dd, L = np.angle(np.exp(1j * (a - d))), h * (.35 + i / 6)
                w = w + .24 * np.exp(-(dd / .24) ** 2) * ss(h - L - .05, h - L + .06, z) * (rr > r * .8) * (1 - .3 * ss(h - .1, h, z))
            z = z + .02 * np.sin(a + ph[2]) * ss(h * .7, h * .9, z)
            return np.stack([x + rr * w * np.cos(a), y + rr * w * np.sin(a), z], -1)
        out = lambda P, x=x, y=y: P - np.array([x, y, .2])
        parts.append(grid(fn, 22, 0, vs=prof.rings(22), toward=out))
        parts.append(grid(turned(Profile([(.008, h - .05), (.007, h + .03), (.001, h + .034)], .001), x, y), 6, 3, toward=out))
        wicks.append((x, y, h, r))
    return parts, wicks


def cage_parts():
    """Armillaire de bronze qui porte une sphère de verre de rayon 0,36."""
    def ring(R, w, t, M):
        def fn(u, v):
            a, b = u * 2 * PI, v * 2 * PI
            ca, sa = np.cos(b), np.sin(b)
            sq = 1 / (np.abs(ca) ** 4 + np.abs(sa) ** 4) ** .25
            k = 1 + .16 * ss(.72, 1, np.cos(a * 8))
            r = R + t * ca * sq * k
            return np.stack([r * np.cos(a), r * np.sin(a), w * sa * sq * k], -1) @ M.T

        def out(P):
            q = P @ M
            return (q - np.concatenate([q[..., :2] / (np.linalg.norm(q[..., :2], axis=-1, keepdims=True) + 1e-9) * R, q[..., 2:] * 0], -1)) @ M.T
        return grid(fn, 96, 12, toward=out)
    parts = [ring(.415, .030, .011, np.eye(3)), ring(.442, .020, .009, np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float))]
    fin = Profile([(.001, .60), (.012, .575), (.008, .545), (.026, .515), (.026, .49), (.012, .47), (.018, .435), (.001, .42)], .004)
    return parts + [grid(turned(fin, s=s), 14, 18, toward=lambda P: P * np.array([1, 1, 0])) for s in (1, -1)]


def pane_part():
    """Vitrage de la baie en ogive, à cheval sur la jonction entre deux travées."""
    def fn(u, v):
        z = -.6 + v * 6.7
        hw = np.where(z < 5, 1., np.maximum(2 * np.sqrt(np.clip(1 - ((z - 5) / 2) ** 2, 0, 1)) - 1, .01))
        return cyl(R_WALL + .5, A15 + (u * 2 - 1) * hw / R_WALL, z)
    return grid(fn, 8, 40, toward=inward)


def inward(P):
    return -P * np.array([1, 1, 0])


def bay_out(nm):
    if nm == 'col':
        return lambda P: (P - np.array([R_COL, 0, 0])) * np.array([1, 1, 0])
    if nm == 'arch':
        return lambda P: np.stack([P[..., 0] * 0, P[..., 0] * 0, -np.ones(P.shape[:2])], -1)
    if nm in ('dome', 'rib'):
        return lambda P: np.array([0, 0, 2.]) - P
    return inward


def scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    S, O = bpy.context.scene, {}
    S.world = bpy.data.worlds.new('monde')
    S.world.use_nodes = True
    bg = S.world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs[1].default_value = 0
    O['basin'] = make('basin', [grid(s_basin, 96, 0, vs=BASIN.rings(170), toward=lambda P: P * np.array([1, 1, 0]))], pbr('basin'))
    O['floor'] = make('floor', [grid(s_floor, 16, 0, vs=FLOORP.rings(60), toward=lambda P: np.array([0, 0, 1.]))], pbr('floor'))
    O['bay'] = make('bay', [grid(f, *n, reg, toward=bay_out(k)) for k, (f, reg, n) in BAY.items()], pbr('bay'))
    parts, O['wicks'] = candle_parts()
    O['candles'] = make('candles', parts, flat('wax', (.78, .66, .47), .42))
    O['cage'] = make('cage', cage_parts(), flat('bronze', (.42, .27, .14), .34, 1.))
    O['pane'] = make('pane', [pane_part()], flat('glass', (.1, .14, .2), .2))
    for o in O.values():
        if not isinstance(o, list):
            me = o.data
            log(o.name, len(me.vertices), 'sommets,', sum(len(p.vertices) - 2 for p in me.polygons), 'triangles')
    return O


# ───────────────────────── éclairage et cuisson ─────────────────────────
def ring_copies(O):
    link = bpy.context.scene.collection.objects.link
    for k, n in (('basin', 3), ('floor', 12), ('bay', 12), ('pane', 12)):
        for i in range(1, n):
            c = O[k].copy()
            c.rotation_euler[2] = 2 * PI * i / n
            link(c)
    O['cage'].hide_render = True
    for i, (r, z, a) in enumerate(CLUSTERS):
        c = O['candles'] if i == 0 else O['candles'].copy()
        if i:
            link(c)
        a = np.radians(a)
        c.location, c.rotation_euler[2] = (r * np.cos(a), r * np.sin(a), z), a


def lights(O, group):
    """Allume un groupe. En cuisson les lampes sont blanches : la teinte est appliquée dans le shader."""
    L, S = [], bpy.context.scene
    tint = (lambda *c: c) if group == 'all' else (lambda *c: (1, 1, 1))

    def add(kind, name, loc, energy, color, **k):
        d = bpy.data.lights.new(name, kind)
        d.energy, d.color = energy, color
        for a, b in k.items():
            setattr(d, a, b)
        o = bpy.data.objects.new(name, d)
        o.location = loc
        S.collection.objects.link(o)
        L.append(o)
        return o
    glass = O['pane'].data.materials[0].node_tree.nodes['Principled BSDF']
    glass.inputs['Emission Strength'].default_value = 0
    if group in ('moon', 'all'):
        c = tint(.62, .78, 1.)
        add('SPOT', 'lune', (0, 0, 46), 260000, c, spot_size=np.radians(11.5), spot_blend=.25, shadow_soft_size=1.1)
        add('AREA', 'ciel', (0, 0, Z_OCU - .1), 700, c, shape='DISK', size=2 * R_OCU - .2)
        glass.inputs['Emission Color'].default_value = (*c, 1)
        glass.inputs['Emission Strength'].default_value = 2.2
    if group in ('candle', 'all'):
        for r, z, a in CLUSTERS:
            a = np.radians(a)
            add('POINT', 'bougie', ((r - .1) * np.cos(a), (r - .1) * np.sin(a), z + 1.), 95 if r < 10 else 190, tint(1, .52, .2), shadow_soft_size=.16)
    if group in ('glow', 'all'):
        c = tint(.7, .84, 1.)
        add('AREA', 'liquide', (0, 0, .1), 420, c, shape='DISK', size=5.1).rotation_euler[0] = PI
        add('POINT', 'filaments', (0, 0, 1.5), 260, c, shadow_soft_size=.7)
    return L


def cycles(spp):
    S = bpy.context.scene
    S.render.engine = 'CYCLES'
    c = S.cycles
    c.device, c.samples = 'CPU', max(4, int(spp * SPP))
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces = 5, 4, 2
    c.sample_clamp_indirect, c.use_adaptive_sampling = 6, False
    c.caustics_reflective = c.caustics_refractive = False


def bake_one(o, W, H, kind, **kw):
    im = bpy.data.images.new('cuisson', W, H, float_buffer=True, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    t = o.data.materials[0].node_tree
    n = t.nodes.new('ShaderNodeTexImage')
    n.image = im
    for x in t.nodes:
        x.select = x == n
    t.nodes.active = n
    for x in bpy.context.scene.objects:
        x.select_set(x == o)
    bpy.context.view_layer.objects.active = o
    if 'FINISHED' not in bpy.ops.object.bake(type=kind, margin=8, use_clear=True, **kw):
        raise RuntimeError(f'cuisson {kind} annulée')
    a = np.empty(W * H * 4, np.float32)
    im.pixels.foreach_get(a)
    t.nodes.remove(n)
    bpy.data.images.remove(im)
    return a.reshape(H, W, 4)[..., :3].copy()


def smooth(a, guide=None, r=5, s=.9, eps=.18):
    """Débruitage non local simplifié : bilatéral en log-luminance, guidé par la normal map pour garder les gravures."""
    l = np.log(a.mean(-1) + 1e-3)
    ref = gaussian_filter(l, 1.4)
    num, den = np.zeros_like(l), np.zeros_like(l)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy > r * r:
                continue
            sh = lambda x: np.roll(x, (dy, dx), (0, 1))
            w = np.exp(-(dx * dx + dy * dy) / (2 * (r * .5) ** 2) - ((sh(ref) - ref) / eps) ** 2)
            if guide is not None:
                w = w * np.exp(-((sh(guide) - guide) ** 2).sum(-1) / (2 * .12 ** 2))
            num += w * sh(np.exp(l))
            den += w
    return num / den


SIZES = {'basin': (2048, 2048, 32), 'floor': (2048, 2048, 24), 'bay': (2048, 2048, 16)}


def wide_floor(O):
    """Les cierges de l'estrade reviennent tous les 60° : la lumière du sol se cuit sur deux secteurs de 30°."""
    mat = pbr('floor')
    t = mat.node_tree
    uv, mp = t.nodes.new('ShaderNodeTexCoord'), t.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (2, 1, 1)
    t.links.new(uv.outputs['UV'], mp.inputs['Vector'])
    for n in t.nodes:
        if n.type == 'TEX_IMAGE':
            t.links.new(mp.outputs[0], n.inputs['Vector'])
    o = make('floor_wide', [grid(lambda u, v: s_floor(u * 2, v), 32, 0, vs=FLOORP.rings(60), toward=lambda P: np.array([0, 0, 1.]))], mat)
    for x in [x for x in bpy.context.scene.objects if x.type == 'MESH' and x.data == O['floor'].data and x.rotation_euler[2] < PI / 6 + .01]:
        bpy.data.objects.remove(x)
    return o


def bake(objs=('basin', 'floor', 'bay'), groups=('moon', 'candle', 'glow')):
    O = scene()
    ring_copies(O)
    candles = [x for x in bpy.context.scene.objects if x.type == 'MESH' and x.data == O['candles'].data]
    if 'floor' in objs:
        O['floor'] = wide_floor(O)
    make('fond', [grid(lambda u, v: cyl(2.6 * v + 1e-4, u * 2 * PI, .03), 48, 2)], flat('noir', (.02, .025, .03), 1))
    for k in objs:
        W, H, spp = SIZES[k]
        W, H = int(W * LQ), int(H * LQ)
        nrm = np.asarray(Image.open(f'{OUT}/{k}_normal.png').resize((W // 2 if k == 'floor' else W, H)), np.float32)[::-1] / 127.5 - 1
        if k == 'floor':
            nrm = np.concatenate([nrm, nrm], 1)
        t0 = time.time()
        cycles(32)
        for c in candles:
            c.hide_render = True
        ao = smooth(bake_one(O[k], W // 2, H // 2, 'AO'))
        for c in candles:
            c.hide_render = False
        np.save(f'{OUT}/{k}_ao.npy', (ao[:, :W // 4] if k == 'floor' else ao).astype(np.float16))
        log(k, 'ao', round(time.time() - t0, 1), 's')
        for g in groups:
            t0 = time.time()
            L = lights(O, g)
            cycles(spp)
            a = smooth(bake_one(O[k], W, H, 'DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}), nrm)
            np.save(f'{OUT}/{k}_{g}.npy', a.astype(np.float16))
            for x in L:
                bpy.data.objects.remove(x)
            log(k, g, f'max {np.percentile(a, 99.9):.3f} moy {a.mean():.4f}', round(time.time() - t0, 1), 's')


def full_scene():
    O = scene()
    ring_copies(O)
    lights(O, 'all')
    fl = flat('flamme', (1, .6, .2), emit=(1, .55, .2), k=90.)
    for r, z, a in CLUSTERS:
        a = np.radians(a)
        ca, sa = np.cos(a), np.sin(a)
        for x, y, h, _ in O['wicks']:
            X, Y = r * ca + x * ca - y * sa, r * sa + x * sa + y * ca
            make('f', [grid(lambda u, v: np.stack([X + .03 * np.sin(v * PI) * np.cos(u * 2 * PI), Y + .03 * np.sin(v * PI) * np.sin(u * 2 * PI), z + h + .02 + .14 * (1 - v)], -1), 8, 6)], fl)
    make('lune', [grid(lambda u, v: cyl((R_OCU + .4) * v + 1e-4, u * 2 * PI, Z_OCU + .2), 32, 1)], flat('ciel', (0, 0, 0), emit=(.62, .78, 1.), k=9.))
    for o in bpy.context.scene.objects:
        if o.type == 'LIGHT':
            o.visible_camera = False
        if o.name.startswith('lune') and o.type == 'MESH':
            o.visible_shadow = False
    return O


def render(cam_setup, w, h, spp, path, fmt, transform):
    S = bpy.context.scene
    cam = bpy.data.cameras.new('cam')
    co = bpy.data.objects.new('cam', cam)
    S.collection.objects.link(co)
    S.camera = co
    cam_setup(co, cam)
    cycles(spp)
    S.cycles.use_denoising = True
    S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = w, h, 100
    S.view_settings.view_transform = transform
    S.render.image_settings.file_format = fmt
    S.render.filepath = path
    bpy.ops.render.render(write_still=True)


def env():
    full_scene()
    for o in bpy.context.scene.objects:
        if o.type == 'MESH' and o.data.name == 'basin':
            o.hide_render = True

    def cam(o, c):
        c.type, c.panorama_type = 'PANO', 'EQUIRECTANGULAR'
        o.location, o.rotation_euler = (0, 0, 1.3), (PI / 2, 0, 0)
    render(cam, 1024, 512, 160, f'{OUT}/env.hdr', 'HDR', 'Raw')


def preview():
    """Rendu Cycles de contrôle, à comparer avec la version temps réel."""
    full_scene()

    def cam(o, c):
        c.lens = 30
        o.location = (1.5, -13.5, 3.2)
        o.rotation_euler = (np.radians(84), 0, np.radians(6))
    render(cam, 960, 540, 48, f'{OUT}/preview.png', 'PNG', 'AgX')


def export():
    O = scene()
    meta = {'clusters': CLUSTERS, 'wicks': O['wicks'], 'floor': FLOOR, 'range': {}}
    for k in ('basin', 'floor', 'bay'):
        ch = []
        for g in ('moon', 'candle', 'glow'):
            a = np.load(f'{OUT}/{k}_{g}.npy').astype(np.float32)
            mx = float(np.percentile(a, 99.95))
            ch.append(np.sqrt(np.clip(a / mx, 0, 1)))
            meta['range'].setdefault(k, []).append(round(mx, 5))
        save(f'{k}_light', np.stack(ch, -1))
        orm = np.asarray(Image.open(f'{OUT}/{k}_orm.png'))[::-1].copy()
        ao = np.asarray(Image.fromarray(np.load(f'{OUT}/{k}_ao.npy').astype(np.float32)).resize(orm.shape[1::-1], Image.BICUBIC))
        orm[..., 0] = np.clip(orm[..., 0] * ao, 0, 255)
        Image.fromarray(orm[::-1]).save(f'{OUT}/{k}_orm_ao.png', compress_level=1)
    with open(f'{OUT}/meta.json', 'w') as f:
        json.dump(meta, f)
    for o in bpy.context.scene.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=f'{OUT}/pensine_geo.glb', export_format='GLB', export_image_format='NONE', export_yup=True, export_normals=True, export_texcoords=True,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7, export_draco_position_quantization=14,
        export_draco_normal_quantization=10, export_draco_texcoord_quantization=12)
    log('glb', os.path.getsize(f'{OUT}/pensine_geo.glb') // 1024, 'Ko')


STAGES = {'detail': tex_detail, 'basin': tex_basin, 'floor': tex_floor, 'bay': tex_bay, 'env': env, 'preview': preview, 'export': export}
if __name__ == '__main__':
    for a in sys.argv[1:] or ['tex', 'bake', 'env', 'export']:
        t = time.time()
        if a == 'tex':
            tex_detail(); tex_basin(); tex_floor(); tex_bay()
        elif a.startswith('bake'):
            bake(*(x.split(',') for x in a.split(':')[1:]))              # ex. bake:basin,floor:moon
        else:
            STAGES[a]()
        log('✓', a, round(time.time() - t, 1), 's')
