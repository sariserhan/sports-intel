"""Win/draw/away chances: the bookmakers' margin-free price, moved by fitted adjustments.

logit-scale score per outcome: z = b*log(price) + intercept + factor terms (draw is the base).
b above 1 means favourites win more often than priced. Fitted by weighted maximum likelihood,
recent matches weighing more (half-life in days), with a ridge penalty on the factor terms."""
import numpy as np
from scipy.optimize import minimize
from engine import FEATURES, fair

def arrays(rows,use=FEATURES):
    q=np.array([fair(r["odds"]) for r in rows]); X=np.array([[r["f"][k] for k in use] for r in rows]).reshape(len(rows),len(use))
    y=np.array([r["y"] for r in rows]); return np.log(q),X,y
def _z(theta,logq,X):
    nf=X.shape[1]; b,aH,aA=theta[:3]; cH,cA=theta[3:3+nf],theta[3+nf:]
    return np.column_stack([b*logq[:,0]+aH+X@cH, b*logq[:,1], b*logq[:,2]+aA+X@cA])
def probs(theta,logq,X):
    z=_z(theta,logq,X); z-=z.max(1,keepdims=True); e=np.exp(z); return e/e.sum(1,keepdims=True)
def fit(rows,ages_days=None,half_life=None,ridge=2.0,use=FEATURES):
    """Returns theta for the features in `use`; an empty `use` is the favourite correction alone."""
    logq,X,y=arrays(rows,use); n,nf=X.shape
    w=np.ones(n) if half_life is None else 0.5**(np.asarray(ages_days)/half_life)
    w=w*n/w.sum()
    def loss(theta):
        p=probs(theta,logq,X); ll=-(w*np.log(p[np.arange(n),y]+1e-12)).sum()
        return ll+ridge*(theta[3:]**2).sum()
    t0=np.zeros(3+2*nf); t0[0]=1.0
    return minimize(loss,t0,method="L-BFGS-B").x
BOOKMAKERS=np.array([1.0,0,0])   # the margin-free price as it is, no features
def predict(theta,rows,use=()):
    use=list(use); logq,X,_=arrays([{**r,"y":0} for r in rows],use); return probs(np.asarray(theta),logq,X)
