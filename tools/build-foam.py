"""Makes public/foam.webp: foam as it forms. Bubbles are carried about by turbulent water and gather where the surface converges.
Red, green and blue are three sizes of it. Every value covers the same area, so "denser than 0.7" is always 30% of the sea. Tiles."""
from pathlib import Path
import numpy as np
from scipy.ndimage import map_coordinates, gaussian_filter
from PIL import Image
QUALITY=82
N=1024; rng=np.random.default_rng(5)
def field(M, lo, hi, slope, r):
    k=np.fft.fftfreq(M)*M; kx,ky=np.meshgrid(k,k); m=np.hypot(kx,ky); m[0,0]=1
    a=np.where((m>=lo)&(m<=hi), m**slope, 0)
    return kx,ky,m,a,(r.normal(size=(M,M))+1j*r.normal(size=(M,M)))*a
def flow(M, lo, hi, slope, conv, r):
    kx,ky,m,a,psi=field(M,lo,hi,slope,r); phi=field(M,lo,hi,slope,r)[4]
    u=np.real(np.fft.ifft2(1j*ky*psi*(1-conv)+1j*kx*phi*conv)); v=np.real(np.fft.ifft2(-1j*kx*psi*(1-conv)+1j*ky*phi*conv))
    s=np.sqrt((u*u+v*v).mean()); return u/s, v/s
def gather(lo, hi, steps, dist, conv, n, seed):
    """n bubbles drift through a slowly changing flow; returns how many ended up in each pixel."""
    r=np.random.default_rng(seed); M=512; p=r.random((2,n)).astype(np.float32)*M
    a=flow(M,lo,hi,-2.6,conv,r); b=flow(M,lo,hi,-2.6,conv,r)
    for i in range(steps):
        t=i/steps; c=np.cos(t*np.pi/2); s=np.sin(t*np.pi/2)
        u=(a[0]*c+b[0]*s).astype(np.float32); v=(a[1]*c+b[1]*s).astype(np.float32); d=dist/steps
        du=map_coordinates(u,(p[1],p[0]),order=1,mode='grid-wrap'); dv=map_coordinates(v,(p[1],p[0]),order=1,mode='grid-wrap')
        p[0]=(p[0]+du*d)%M; p[1]=(p[1]+dv*d)%M
    q=p*(N/M); x=q[0].astype(int)%N; y=q[1].astype(int)%N
    return np.bincount(y*N+x,minlength=N*N).reshape(N,N).astype(np.float32)/(n/N/N)
def rank(a):
    """Evens out the values, so a threshold of 0.3 leaves 30% covered, whatever the picture."""
    o=np.empty(a.size,np.float32); o[np.argsort(a,axis=None,kind='stable')]=np.linspace(0,1,a.size); return o.reshape(a.shape)
if __name__=='__main__':
    n=int(3.2e6)
    big=gather(2,14,26,34,.50,n,1); mid=gather(6,34,22,13,.55,n,2); fine=gather(20,90,16,4.6,.6,n,3)
    g=lambda a,s:gaussian_filter(a,s,mode='wrap')
    L=lambda a:np.log1p(a)
    A=L(g(big,1.1)); B=L(g(mid,1.0)); C=L(g(fine,.8)); soft=L(g(big,7))
    web=rank(A*1.0+soft*.9+B*.42+C*.2+g(rng.normal(size=(N,N)),.7)*.16)
    lace=rank(B*1.0+L(g(mid,5))*.7+C*.35+g(rng.normal(size=(N,N)),.7)*.16)
    bub=rank(C+g(rng.normal(size=(N,N)),.9)*.5)
    out=np.stack([web,lace,bub],-1)
    Image.fromarray((out*255).astype(np.uint8)).save(Path(__file__).parent.parent/'public/foam.webp',quality=QUALITY)
