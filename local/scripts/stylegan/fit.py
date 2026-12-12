# Direcciones de edad y sexo del generador para el modo bebé (baby_latent.bin, float32):
#   avg[512] · edad[512] · sexo[512] · niño[1] · hombre[1]
# - edad: dirección unitaria niño − adulto (diferencia de medias en W), sin la componente de sexo
# - sexo: dirección unitaria hombre − mujer, ortogonal a la de edad
# - niño / hombre: posición media de los niños y de los hombres a lo largo de cada dirección
# Entrada: labels_*.npz de label.py (caras generadas al azar, etiquetadas con InsightFace).
import os, sys, glob, numpy as np
S = os.environ.get('WORK', '.') + '/'
parts = [np.load(f) for f in sorted(glob.glob(S + 'genw/labels_*.npz'))]
W = np.concatenate([p['w'] for p in parts]).astype(np.float64)
age = np.concatenate([p['age'] for p in parts]); gen = np.concatenate([p['gender'] for p in parts])
avg = np.fromfile(S + 'genw/latent_avg.bin', np.float32).astype(np.float64)
X = W - avg
kid, adult = age < 13, (age >= 22) & (age <= 50)
print('caras', len(X), 'niños', kid.sum(), 'adultos', adult.sum())
u = lambda v: v / np.linalg.norm(v)
g = u(X[gen == 1].mean(0) - X[gen == 0].mean(0))
a = X[kid].mean(0) - X[adult].mean(0); a = u(a - (a @ g) * g)
g = u(g - (g @ a) * a)
kid_pos = float((X[kid] @ a).mean()); male_pos = float((X[gen == 1] @ g).mean())
print('posición niño %.2f adulto %.2f · hombre %.2f mujer %.2f' % (kid_pos, (X[adult] @ a).mean(), male_pos, (X[gen == 0] @ g).mean()))
np.concatenate([avg, a, g, [kid_pos, male_pos]]).astype(np.float32).tofile(sys.argv[1])
