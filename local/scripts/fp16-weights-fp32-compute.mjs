// Convierte un modelo ONNX fp16 (con entradas/salidas fp32) en uno que GUARDA
// los pesos en fp16 (mismo tamaño de descarga) pero CALCULA en fp32:
//   · cada peso fp16 W pasa a llamarse W__h y se añade un nodo Cast(W__h → W, float)
//     al principio (ONNX Runtime lo pliega al crear la sesión);
//   · los Cast a float16 del grafo pasan a float; las constantes fp16, a fp32;
//   · los tipos intermedios float16 de value_info pasan a float.
// Así funciona en GPUs sin soporte "shader-f16" (WebGPU) y en CPU.
//
// Reescribe el protobuf a mano: solo toca los campos necesarios y copia el
// resto byte a byte (sin dependencias).
//
// Uso: node fp16-weights-fp32-compute.mjs entrada.onnx salida.onnx
import { readFileSync, writeFileSync } from "node:fs";

const FLOAT = 1, FLOAT16 = 10;

// ------------------------------------------------------------ protobuf mínimo
function readVarint(b, o) {
  let v = 0n, s = 0n, x;
  do {
    x = b[o++];
    v |= BigInt(x & 0x7f) << s;
    s += 7n;
  } while (x & 0x80);
  return [v, o];
}
function varint(v) {
  v = BigInt(v);
  const out = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v) byte |= 0x80;
    out.push(byte);
  } while (v);
  return Buffer.from(out);
}
/** Divide un mensaje en campos { f, wt, val (varint), bytes (len-delimited), raw (bytes originales) } */
function parse(b) {
  const fields = [];
  let o = 0;
  while (o < b.length) {
    const start = o;
    let key;
    [key, o] = readVarint(b, o);
    const f = Number(key >> 3n), wt = Number(key & 7n);
    const fld = { f, wt };
    if (wt === 0) [fld.val, o] = readVarint(b, o);
    else if (wt === 2) {
      let len;
      [len, o] = readVarint(b, o);
      fld.bytes = b.subarray(o, o + Number(len));
      o += Number(len);
    } else if (wt === 1) o += 8;
    else if (wt === 5) o += 4;
    else throw new Error(`wire type ${wt} no soportado`);
    fld.raw = b.subarray(start, o);
    fields.push(fld);
  }
  return fields;
}
const key = (f, wt) => varint((BigInt(f) << 3n) | BigInt(wt));
const lenField = (f, buf) => Buffer.concat([key(f, 2), varint(buf.length), buf]);
const intField = (f, v) => Buffer.concat([key(f, 0), varint(v)]);
const strField = (f, s) => lenField(f, Buffer.from(s, "utf8"));
const str = (fields, f) => fields.find((x) => x.f === f && x.wt === 2)?.bytes.toString("utf8");
const num = (fields, f) => {
  const x = fields.find((y) => y.f === f && y.wt === 0);
  return x ? Number(x.val) : undefined;
};
const join = (fields) => Buffer.concat(fields.map((x) => x.raw));

// ------------------------------------------------------------ fp16 -> fp32
function halfToFloat(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (m / 1024);
  if (e === 31) return m ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + m / 1024);
}

/** TensorProto fp16 (raw_data o int32_data) -> TensorProto fp32 con raw_data. */
function tensorToFloat(t) {
  const fields = parse(t);
  const halves = [];
  const raw = fields.find((x) => x.f === 9);
  if (raw) for (let i = 0; i < raw.bytes.length; i += 2) halves.push(raw.bytes.readUInt16LE(i));
  for (const x of fields.filter((y) => y.f === 5)) {
    if (x.wt === 2) {
      let o = 0;
      while (o < x.bytes.length) {
        let v;
        [v, o] = readVarint(x.bytes, o);
        halves.push(Number(v));
      }
    } else halves.push(Number(x.val));
  }
  const data = Buffer.alloc(halves.length * 4);
  halves.forEach((h, i) => data.writeFloatLE(halfToFloat(h), i * 4));
  const keep = fields.filter((x) => x.f !== 2 && x.f !== 5 && x.f !== 9);
  return Buffer.concat([...keep.map((x) => x.raw), intField(2, FLOAT), lenField(9, data)]);
}

// ------------------------------------------------------------ transformaciones
let castCount = 0, constCount = 0, viCount = 0;

function fixAttribute(a) {
  const fields = parse(a);
  // AttributeProto: name=1, t=5 (TensorProto)
  const t = fields.find((x) => x.f === 5 && x.wt === 2);
  if (t && num(parse(t.bytes), 2) === FLOAT16) {
    constCount++;
    return Buffer.concat(fields.map((x) => (x === t ? lenField(5, tensorToFloat(t.bytes)) : x.raw)));
  }
  return a;
}

function fixNode(n) {
  const fields = parse(n);
  const op = str(fields, 4);
  const out = fields.map((x) => {
    if (x.f !== 5 || x.wt !== 2) return x.raw; // attribute = 5
    const af = parse(x.bytes);
    if (op === "Cast" && str(af, 1) === "to" && num(af, 3) === FLOAT16) {
      castCount++;
      return lenField(5, Buffer.concat(af.map((y) => (y.f === 3 && y.wt === 0 ? intField(3, FLOAT) : y.raw))));
    }
    return lenField(5, fixAttribute(x.bytes));
  });
  return Buffer.concat(out);
}

function fixValueInfo(v) {
  // ValueInfoProto{type=2: TypeProto{tensor_type=1: Tensor{elem_type=1}}}
  const vf = parse(v);
  return Buffer.concat(
    vf.map((x) => {
      if (x.f !== 2 || x.wt !== 2) return x.raw;
      const tf = parse(x.bytes);
      return lenField(2, Buffer.concat(tf.map((y) => {
        if (y.f !== 1 || y.wt !== 2) return y.raw;
        const ef = parse(y.bytes);
        if (num(ef, 1) !== FLOAT16) return y.raw;
        viCount++;
        return lenField(1, Buffer.concat(ef.map((z) => (z.f === 1 && z.wt === 0 ? intField(1, FLOAT) : z.raw))));
      })));
    }),
  );
}

function castNode(input, output) {
  const attr = Buffer.concat([strField(1, "to"), intField(3, FLOAT), intField(20, 2 /* INT */)]);
  return Buffer.concat([strField(1, input), strField(2, output), strField(3, `${output}__cast`), strField(4, "Cast"), lenField(5, attr)]);
}

function fixGraph(g) {
  const fields = parse(g);
  const casts = [];
  const rest = fields.map((x) => {
    if (x.wt !== 2) return x.raw;
    if (x.f === 5) {
      // initializer: TensorProto{name=8, data_type=2}
      const tf = parse(x.bytes);
      if (num(tf, 2) !== FLOAT16) return x.raw;
      const name = str(tf, 8);
      casts.push(lenField(1, castNode(`${name}__h`, name)));
      return lenField(5, Buffer.concat(tf.map((y) => (y.f === 8 ? strField(8, `${name}__h`) : y.raw))));
    }
    if (x.f === 1) return lenField(1, fixNode(x.bytes));
    if (x.f === 13) return lenField(13, fixValueInfo(x.bytes));
    return x.raw;
  });
  // Los Cast de los pesos van delante de cualquier otro nodo (orden topológico).
  const firstNode = fields.findIndex((x) => x.f === 1);
  rest.splice(firstNode < 0 ? rest.length : firstNode, 0, ...casts);
  console.log(`  pesos fp16: ${casts.length} · Cast→float: ${castCount} · constantes: ${constCount} · tipos: ${viCount}`);
  return Buffer.concat(rest);
}

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error("Uso: node fp16-weights-fp32-compute.mjs entrada.onnx salida.onnx");
  process.exit(1);
}
const model = readFileSync(input);
const out = Buffer.concat(parse(model).map((x) => (x.f === 7 && x.wt === 2 ? lenField(7, fixGraph(x.bytes)) : x.raw)));
writeFileSync(output, out);
console.log(`  ${input} → ${output} (${(out.length / 1e6).toFixed(1)} MB)`);
