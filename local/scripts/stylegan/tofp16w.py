# Pesos fp32 → fp16 (la mitad de descarga) con un Cast a fp32 delante: el cálculo sigue en fp32.
import sys, onnx, numpy as np
from onnx import numpy_helper, helper, TensorProto
src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src)
g = m.graph
new_inits, casts = [], []
for init in g.initializer:
    a = numpy_helper.to_array(init)
    if a.dtype == np.float32 and a.size >= 1024:
        h = numpy_helper.from_array(a.astype(np.float16), init.name + '__h')
        new_inits.append(h)
        casts.append(helper.make_node('Cast', [init.name + '__h'], [init.name], to=TensorProto.FLOAT, name=init.name + '__cast'))
    else:
        new_inits.append(init)
del g.initializer[:]
g.initializer.extend(new_inits)
nodes = list(g.node)
del g.node[:]
g.node.extend(casts + nodes)
onnx.checker.check_model(m)
onnx.save(m, dst)
