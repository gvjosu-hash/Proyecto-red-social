import os, sys, time, torch, numpy as np, cv2
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sg2 import load512
from insightface.app import FaceAnalysis
S=os.environ.get('WORK', '.') + '/'
torch.set_num_threads(3)
fa=FaceAnalysis(name='buffalo_l',root=S,allowed_modules=['detection','genderage','recognition'],providers=['CPUExecutionProvider']); fa.prepare(ctx_id=-1,det_size=(320,320))
m,g,avg=load512(S+'gen/dl2/sg2.pt')
N=int(sys.argv[1]); rng=torch.Generator().manual_seed(int(sys.argv[2]))
W=[];Z=[];AGE=[];GEN=[];EMB=[]
t0=time.time()
with torch.no_grad():
    for i in range(N):
        z=torch.randn(1,512,generator=rng); w=m(z)
        img=g(w[:,None].repeat(1,18,1))[0]
        im=((img.clamp(-1,1)+1)*127.5).permute(1,2,0).numpy()[:,:,::-1].astype(np.uint8)
        im=cv2.resize(im,(256,256),interpolation=cv2.INTER_AREA)
        fs=fa.get(im)
        if not fs: continue
        f=max(fs,key=lambda f:f.bbox[2]-f.bbox[0])
        W.append(w[0].numpy()); Z.append(z[0].numpy()); AGE.append(f.age); GEN.append(f.gender); EMB.append(f.normed_embedding)
        if i%100==0:
            print(i,len(W),'%.0fs'%(time.time()-t0),flush=True)
            np.savez(S+'genw/labels_%s.npz'%sys.argv[2],w=np.array(W),z=np.array(Z),age=np.array(AGE),gender=np.array(GEN),emb=np.array(EMB))
np.savez(S+'genw/labels_%s.npz'%sys.argv[2],w=np.array(W),z=np.array(Z),age=np.array(AGE),gender=np.array(GEN),emb=np.array(EMB))
print('done',len(W))
