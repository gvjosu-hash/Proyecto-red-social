# StyleGAN2 (config-f) sin operaciones a medida, exportable a ONNX. Claves = formato rosinality.
import math, torch, torch.nn as nn, torch.nn.functional as F
CH = {4:512, 8:512, 16:512, 32:512, 64:512, 128:256, 256:128, 512:64, 1024:32}
SQ2 = math.sqrt(2)
def blur_k(): k = torch.tensor([1., 3, 3, 1]); k = k[None] * k[:, None]; return k / k.sum()

class Mapping(nn.Module):
    def __init__(s, sd):
        super().__init__()
        s.W = nn.ParameterList([nn.Parameter(sd[f'style.{i}.weight'] * (0.01 / math.sqrt(512))) for i in range(1, 9)])
        s.B = nn.ParameterList([nn.Parameter(sd[f'style.{i}.bias'] * 0.01) for i in range(1, 9)])
    def forward(s, z):
        x = z * torch.rsqrt((z * z).mean(1, keepdim=True) + 1e-8)
        for W, B in zip(s.W, s.B): x = F.leaky_relu(F.linear(x, W) + B, 0.2) * SQ2
        return x

class ModConv(nn.Module):
    """Modula la entrada (x·estilo), conv con pesos fijos, y demodula la salida: equivale a la conv modulada."""
    def __init__(s, sd, p, demod=True, up=False):
        super().__init__()
        w = sd[p + '.weight'][0]                      # (out, in, k, k)
        cin, k = w.shape[1], w.shape[2]
        s.w = nn.Parameter(w * (1 / math.sqrt(cin * k * k)))
        s.mw = nn.Parameter(sd[p + '.modulation.weight'] * (1 / math.sqrt(512)))
        s.mb = nn.Parameter(sd[p + '.modulation.bias'])
        s.demod, s.up, s.k = demod, up, k
        if demod: s.register_buffer('wsq', (s.w ** 2).sum((2, 3)).t().contiguous())  # (in, out)
        if up: s.register_buffer('blur', (blur_k() * 4)[None, None].repeat(w.shape[0], 1, 1, 1))
    def forward(s, x, style):
        st = F.linear(style, s.mw, s.mb)               # (1, in)
        x = x * st[:, :, None, None]
        if s.up:
            x = F.conv_transpose2d(x, s.w.transpose(0, 1), stride=2)
            x = F.conv2d(x, s.blur, padding=1, groups=s.blur.shape[0])
        else:
            x = F.conv2d(x, s.w, padding=s.k // 2)
        if s.demod:
            d = torch.rsqrt((st * st) @ s.wsq + 1e-8)  # (1, out)
            x = x * d[:, :, None, None]
        return x

class StyledConv(nn.Module):
    def __init__(s, sd, p, noise, up=False):
        super().__init__()
        s.conv = ModConv(sd, p + '.conv', True, up)
        s.register_buffer('noise', noise * sd[p + '.noise.weight'])
        s.b = nn.Parameter(sd[p + '.activate.bias'][None, :, None, None])
    def forward(s, x, st): return F.leaky_relu(s.conv(x, st) + s.noise + s.b, 0.2) * SQ2

class ToRGB(nn.Module):
    def __init__(s, sd, p, up):
        super().__init__()
        s.conv = ModConv(sd, p + '.conv', False)
        s.b = nn.Parameter(sd[p + '.bias'])
        s.up = up
        if up: s.register_buffer('k', (blur_k() * 4)[None, None].repeat(3, 1, 1, 1))
    def forward(s, x, st, skip=None):
        out = s.conv(x, st) + s.b
        if skip is not None: out = out + F.conv_transpose2d(skip, s.k, stride=2, padding=1, groups=3)
        return out

class Synthesis(nn.Module):
    def __init__(s, sd, res=512):
        super().__init__()
        nz = [sd[f'noises.noise_{i}'] for i in range(17)]
        s.const = nn.Parameter(sd['input.input'])
        s.conv1 = StyledConv(sd, 'conv1', nz[0])
        s.rgb1 = ToRGB(sd, 'to_rgb1', False)
        n = int(math.log2(res)) - 2
        s.convs = nn.ModuleList()
        s.rgbs = nn.ModuleList()
        for i in range(n):
            s.convs.append(StyledConv(sd, f'convs.{2*i}', nz[2*i+1], up=True))
            s.convs.append(StyledConv(sd, f'convs.{2*i+1}', nz[2*i+2]))
            s.rgbs.append(ToRGB(sd, f'to_rgbs.{i}', True))
        s.n_latent = 2 * n + 2
    def forward(s, w):                                   # w: (1, n_latent, 512)
        x = s.conv1(s.const, w[:, 0])
        skip = s.rgb1(x, w[:, 1])
        i = 1
        for j, rgb in enumerate(s.rgbs):
            x = s.convs[2*j](x, w[:, i]); x = s.convs[2*j+1](x, w[:, i+1])
            skip = rgb(x, w[:, i+2], skip); i += 2
        return skip

def load(path, res=512):
    d = torch.load(path, map_location='cpu', weights_only=True)
    sd = d['g_ema']
    return Mapping(sd).eval(), Synthesis(sd, res).eval(), d['latent_avg']

class Synthesis512(Synthesis):
    """Genera a 512 px pero aplica también el último bloque (el de 1024) sin ampliar: aporta color y contraste."""
    def __init__(s, sd):
        super().__init__(sd, 512)
        s.last1 = StyledConv(sd, 'convs.14', F.avg_pool2d(sd['noises.noise_15'], 2) * 2)
        s.last2 = StyledConv(sd, 'convs.15', F.avg_pool2d(sd['noises.noise_16'], 2) * 2)
        s.lastrgb = ToRGB(sd, 'to_rgbs.7', False)
        s.n_latent = 18
    def forward(s, w):
        x = s.conv1(s.const, w[:, 0])
        skip = s.rgb1(x, w[:, 1])
        i = 1
        for j, rgb in enumerate(s.rgbs):
            x = s.convs[2*j](x, w[:, i]); x = s.convs[2*j+1](x, w[:, i+1])
            skip = rgb(x, w[:, i+2], skip); i += 2
        x = s.last1(x, w[:, i]); x = s.last2(x, w[:, i+1])
        return s.lastrgb(x, w[:, i+2]) + skip

def load512(path):
    d = torch.load(path, map_location='cpu', weights_only=True)
    sd = d['g_ema']
    return Mapping(sd).eval(), Synthesis512(sd).eval(), d['latent_avg']
