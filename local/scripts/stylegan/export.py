import os, sys, torch
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sg2 import load512
S=os.environ.get('WORK', '.') + '/'
m, g, avg = load512(S+'gen/dl2/sg2.pt')
print('params synth', sum(p.numel() for p in g.parameters())/1e6, 'M; mapping', sum(p.numel() for p in m.parameters())/1e6)
with torch.no_grad():
    torch.onnx.export(m, (torch.randn(1,512),), S+'genw/sg2_mapping.onnx', input_names=['z'], output_names=['w'], opset_version=17, dynamo=False)
    torch.onnx.export(g, (torch.randn(1,18,512),), S+'genw/sg2_synthesis.onnx', input_names=['w'], output_names=['image'], opset_version=17, dynamo=False)
torch.save(avg, S+'genw/latent_avg.pt'); avg.numpy().astype('float32').tofile(S+'genw/latent_avg.bin')
