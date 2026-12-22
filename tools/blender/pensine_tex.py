"""Bruits 3D, runes et motifs sculptés pour les textures de La Pensine (numpy + numba)."""
import numpy as np
from numba import njit, prange
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter

@njit(inline='always')
def _h(x, y, z, s):
    n = (x*374761393 + y*668265263 + z*1274126177 + s*974711) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    return (n ^ (n >> 16)) & 0xffffffff

@njit(inline='always')
def _g(h, x, y, z):
    h &= 15
    u = x if h < 8 else y
    v = y if h < 4 else (x if (h == 12 or h == 14) else z)
    return (u if (h & 1) == 0 else -u) + (v if (h & 2) == 0 else -v)

@njit(inline='always')
def _perlin(x, y, z, s):
    xi, yi, zi = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
    x -= xi; y -= yi; z -= zi
    u, v, w = x*x*x*(x*(x*6-15)+10), y*y*y*(y*(y*6-15)+10), z*z*z*(z*(z*6-15)+10)
    r = 0.0
    for i in range(2):
        for j in range(2):
            for k in range(2):
                r += (u if i else 1-u)*(v if j else 1-v)*(w if k else 1-w)*_g(_h(xi+i, yi+j, zi+k, s), x-i, y-j, z-k)
    return r

@njit(parallel=True, cache=True)
def _fbm(P, f, octv, s, ridged):
    n = P.shape[0]; out = np.empty(n, np.float32)
    for i in prange(n):
        a, ff, v, tot = 0.5, f, 0.0, 0.0
        for o in range(octv):
            q = _perlin(P[i, 0]*ff, P[i, 1]*ff, P[i, 2]*ff, s+o)
            v += a*((1-2*abs(q)) if ridged else q); tot += a
            a *= .5; ff *= 2.03
        out[i] = v/tot
    return out

@njit(parallel=True, cache=True)
def _worley(P, f, s):
    n = P.shape[0]; out = np.empty((n, 3), np.float32)
    for i in prange(n):
        x, y, z = P[i, 0]*f, P[i, 1]*f, P[i, 2]*f
        a, b, c = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
        d1 = d2 = 9.0; cid = 0
        for u in range(-1, 2):
            for v in range(-1, 2):
                for w in range(-1, 2):
                    h = _h(a+u, b+v, c+w, s)
                    dx = a+u+(h & 1023)/1023-x; dy = b+v+((h >> 10) & 1023)/1023-y; dz = c+w+((h >> 20) & 1023)/1023-z
                    d = dx*dx+dy*dy+dz*dz
                    if d < d1: d2 = d1; d1 = d; cid = h
                    elif d < d2: d2 = d
        out[i, 0] = np.sqrt(d1); out[i, 1] = np.sqrt(d2); out[i, 2] = ((cid*7919) & 65535)/65535
    return out

def rotz(P, a):
    c, s = np.cos(a), np.sin(a)
    return np.stack([P[..., 0]*c-P[..., 1]*s, P[..., 0]*s+P[..., 1]*c, P[..., 2]], -1)

class Field:
    """Bruit évalué sur la surface 3D, rendu périodique d'un secteur angulaire à l'autre par fondu."""
    def __init__(self, P, U=None, alpha=None, band=.18):
        self.sh = P.shape[:2]; self.P = P.reshape(-1, 3).astype(np.float64); self.w = None
        if alpha:
            w = np.clip(U/band, 0, 1); self.w = (w*w*(3-2*w)).ravel()
            self.m = np.where(self.w < 1)[0]; self.Q = rotz(self.P[self.m], alpha)
            self.k = np.sqrt(self.w**2+(1-self.w)**2)[self.m]
    def _mix(self, fn, mean=0., blend=True):
        a = fn(self.P)
        if self.w is not None:
            w = self.w[self.m]; b = fn(self.Q)
            a = a.copy(); a[self.m] = mean + ((a[self.m]-mean)*w+(b-mean)*(1-w))/(self.k if blend else 1)
        return a.reshape(self.sh)
    def fbm(self, f, o=5, s=0): return self._mix(lambda p: _fbm(p, f, o, s, False))
    def ridge(self, f, o=4, s=0): return self._mix(lambda p: _fbm(p, f, o, s, True), .55)
    def pits(self, f, s=0): return self._mix(lambda p: _worley(p, f, s)[:, 0], .5, False)
    def cells(self, f, s=0): return self._mix(lambda p: (lambda w: w[:, 1]-w[:, 0])(_worley(p, f, s)), .3, False)

def ss(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1); return t*t*(3-2*t)

# Futhark ancien : 24 runes, segments dans une boîte 0..1 × 0..1 (y vers le haut)
FUTHARK = [
 [(.2,0,.2,1),(.2,.45,.8,.85),(.2,.7,.75,1.05)], [(.2,0,.2,1),(.2,1,.8,.65),(.8,.65,.8,0)],
 [(.25,0,.25,1),(.25,.75,.7,.5),(.7,.5,.25,.25)], [(.25,0,.25,1),(.25,1,.75,.7),(.25,.68,.75,.38)],
 [(.2,0,.2,1),(.2,1,.7,.78),(.7,.78,.2,.52),(.2,.52,.8,0)], [(.75,.95,.25,.5),(.25,.5,.75,.05)],
 [(.15,0,.85,1),(.15,1,.85,0)], [(.25,0,.25,1),(.25,1,.7,.75),(.7,.75,.25,.5)],
 [(.2,0,.2,1),(.8,0,.8,1),(.2,.65,.8,.35)], [(.5,0,.5,1),(.2,.65,.8,.35)], [(.5,0,.5,1)],
 [(.55,1,.2,.72),(.2,.72,.5,.45),(.5,.58,.8,.3),(.8,.3,.45,0)], [(.5,0,.5,1),(.5,1,.8,.75),(.5,0,.2,.25)],
 [(.25,0,.25,1),(.25,1,.55,.75),(.55,.75,.85,.95),(.25,0,.55,.25),(.55,.25,.85,.05)],
 [(.5,0,.5,1),(.5,.5,.15,1),(.5,.5,.85,1)], [(.75,1,.3,.68),(.3,.68,.7,.36),(.7,.36,.25,0)],
 [(.5,0,.5,1),(.5,1,.2,.7),(.5,1,.8,.7)], [(.25,0,.25,1),(.25,1,.7,.75),(.7,.75,.25,.5),(.25,.5,.7,.25),(.7,.25,.25,0)],
 [(.15,0,.15,1),(.85,0,.85,1),(.15,1,.5,.6),(.5,.6,.85,1)], [(.15,0,.15,1),(.85,0,.85,1),(.15,1,.85,.5),(.85,1,.15,.5)],
 [(.35,0,.35,1),(.35,1,.75,.7)], [(.5,.9,.15,.5),(.15,.5,.5,.1),(.5,.1,.85,.5),(.85,.5,.5,.9)],
 [(.15,0,.15,1),(.85,0,.85,1),(.15,1,.85,0),(.85,1,.15,0)], [(.15,0,.75,.6),(.75,.6,.5,1),(.5,1,.25,.6),(.25,.6,.85,0)]]

def runes(W, H, v0, v1, n, du, dv, stroke, order=None, pad=.2, flip=False):
    """Distance (unités monde) au bord intérieur du sillon des runes : >0 dans le sillon. du,dv = taille d'un texel."""
    y0, y1 = int(v0*H), int(v1*H); h = y1-y0; S = 2
    im = Image.new('L', (W*S, h*S), 0); d = ImageDraw.Draw(im); lw = max(2, int(stroke/du*S))
    cw = W*S/n
    for i in range(n):
        for (xa, ya, xb, yb) in FUTHARK[(order[i] if order is not None else i) % 24]:
            if flip: ya, yb = 1-ya, 1-yb
            f = lambda x, y: (cw*(i+pad+(1-2*pad)*x), h*S*(.1+.8*y))
            a, b = f(xa, ya), f(xb, yb); d.line([a, b], fill=255, width=lw)
            for c in (a, b): d.ellipse([c[0]-lw/2, c[1]-lw/2, c[0]+lw/2, c[1]+lw/2], fill=255)
    e = distance_transform_edt(np.asarray(im) > 127, sampling=(dv/S, du/S)).astype(np.float32)
    e = e.reshape(h, S, W, S).mean((1, 3)); out = np.zeros((H, W), np.float32); out[y0:y1] = e
    return out

def braid(x, y, period, amp, w):
    """Tresse à trois brins. x le long de la bande, y centré ; renvoie une hauteur ≥ 0."""
    h = np.zeros(np.broadcast(x, y).shape, np.float32); k = 2*np.pi/period
    for i in range(3):
        ph = k*x+i*2*np.pi/3
        d = np.abs(y-amp*np.sin(ph))/np.sqrt(1+(amp*k*np.cos(ph))**2)/w
        body = np.sqrt(np.clip(1-d*d, 0, 1))*w*(.75+.5*np.sin(2*ph+.6))
        body -= .18*w*np.exp(-(d/.16)**2)*(d < 1)
        h = np.maximum(h, body)
    return h

def normal_map(Hh, du, dv, wrap_u=True):
    """Relief → normal map tangente (convention OpenGL, v vers le haut). du/dv : mètres par texel (peuvent varier par ligne)."""
    if wrap_u: gx = (np.roll(Hh, -1, 1)-np.roll(Hh, 1, 1))/2
    else: gx = np.gradient(Hh, axis=1)
    gy = np.gradient(Hh, axis=0)
    nx, ny = -gx/du, -gy/dv; l = np.sqrt(nx*nx+ny*ny+1)
    return np.stack([nx/l, ny/l, 1/l], -1)*.5+.5

def cavity(Hh, r):
    return gaussian_filter(Hh, r, mode=('nearest', 'wrap'))-Hh   # >0 : creux
