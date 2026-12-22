// The small part of Node that ../src uses, for a runtime that has none of it.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    text += BASE64[a >> 2] + BASE64[((a & 3) << 4) | (b >> 4)];
    text += i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >> 6)] : '=';
    text += i + 2 < bytes.length ? BASE64[c & 63] : '=';
  }
  return text;
}

function fromBase64(text) {
  const clean = String(text).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let size = 0;
  let at = 0;
  for (const char of clean) {
    bits = ((bits << 6) | BASE64.indexOf(char)) & 0xffffff;
    size += 6;
    if (size >= 8) {
      size -= 8;
      bytes[at++] = (bits >> size) & 255;
    }
  }
  return bytes;
}

export class Buffer extends Uint8Array {
  static from(value, encoding = 'utf8') {
    if (typeof value !== 'string') {
      const source = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
      const copy = new Buffer(source.length);
      copy.set(source);
      return copy;
    }
    if (encoding === 'base64' || encoding === 'base64url') return Buffer.from(fromBase64(value));
    if (encoding === 'hex') return Buffer.from((value.match(/../g) || []).map(pair => parseInt(pair, 16)));
    return Buffer.from(encoder.encode(value));
  }

  static alloc(size) {
    return new Buffer(size);
  }

  static isBuffer(value) {
    return value instanceof Buffer;
  }

  static byteLength(value) {
    return typeof value === 'string' ? encoder.encode(value).length : value.byteLength;
  }

  static concat(parts) {
    const joined = new Buffer(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      joined.set(part, offset);
      offset += part.length;
    }
    return joined;
  }

  toString(encoding = 'utf8') {
    if (encoding === 'hex') return Array.from(this, byte => byte.toString(16).padStart(2, '0')).join('');
    if (encoding === 'base64') return toBase64(this);
    if (encoding === 'base64url') return toBase64(this).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return decoder.decode(this);
  }

  writeUInt16LE(value, offset) {
    new DataView(this.buffer, this.byteOffset).setUint16(offset, value, true);
    return offset + 2;
  }

  writeUInt32LE(value, offset) {
    new DataView(this.buffer, this.byteOffset).setUint32(offset, value, true);
    return offset + 4;
  }
}

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

// WebCrypto only has an async digest, and the bot's code hashes synchronously.
function sha256(data) {
  const length = Math.ceil((data.length + 9) / 64) * 64;
  const bytes = new Uint8Array(length);
  bytes.set(data);
  bytes[data.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(length - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(length - 4, (data.length * 8) >>> 0);
  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotate = (x, n) => (x >>> n) | (x << (32 - n));
  for (let start = 0; start < length; start += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(start + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, last] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (last + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, last].forEach((value, i) => { h[i] += value; });
  }
  const digest = Buffer.alloc(32);
  const out = new DataView(digest.buffer);
  h.forEach((value, i) => out.setUint32(i * 4, value));
  return digest;
}

function hmac(secret) {
  const block = new Uint8Array(64);
  const bytes = Buffer.from(secret);
  block.set(bytes.length > 64 ? sha256(bytes) : bytes);
  const inner = [block.map(byte => byte ^ 0x36)];
  const mac = {
    update(value) {
      inner.push(typeof value === 'string' ? Buffer.from(value) : value);
      return mac;
    },
    digest(encoding) {
      const result = sha256(Buffer.concat([block.map(byte => byte ^ 0x5c), sha256(Buffer.concat(inner))]));
      return encoding ? result.toString(encoding) : result;
    }
  };
  return mac;
}

export const crypto = {
  createHmac(name, secret) {
    if (name !== 'sha256') throw new Error(`HMAC ${name} is not available`);
    return hmac(secret);
  },
  randomBytes: size => globalThis.crypto.getRandomValues(Buffer.alloc(size)),
  timingSafeEqual(a, b) {
    if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  },
  createHash(name) {
    if (name !== 'sha256') throw new Error(`Hash ${name} is not available`);
    const parts = [];
    const hash = {
      update(value) {
        parts.push(typeof value === 'string' ? Buffer.from(value) : value);
        return hash;
      },
      digest(encoding) {
        const result = sha256(Buffer.concat(parts));
        return encoding ? result.toString(encoding) : result;
      }
    };
    return hash;
  }
};

function normalize(value) {
  const parts = [];
  for (const part of value.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export const path = {
  join: (...parts) => normalize(parts.join('/')),
  resolve: (...parts) => normalize(parts.join('/')),
  dirname: value => normalize(`${value}/..`),
  basename: value => value.split('/').pop()
};

/** Files kept in memory for one run. `written` tells which ones the run has changed. */
export function createMemoryFs(initial) {
  const files = new Map(Object.entries(initial));
  const written = new Map();
  let version = 1;
  const missing = file => Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });
  const read = file => {
    if (!files.has(file)) throw missing(file);
    return files.get(file);
  };
  const write = (file, text) => {
    files.set(file, String(text));
    written.set(file, ++version);
  };
  const fs = {
    existsSync: file => files.has(file),
    readFileSync: read,
    statSync: file => ({ size: read(file).length, mtimeMs: written.get(file) || 1 }),
    writeFileSync: write,
    mkdirSync() {},
    readdirSync: directory => [...files.keys()].filter(file => path.dirname(file) === directory).map(path.basename),
    unlinkSync(file) {
      read(file);
      files.delete(file);
      written.delete(file);
    },
    renameSync(from, to) {
      write(to, read(from));
      fs.unlinkSync(from);
    }
  };
  fs.promises = { stat: async file => fs.statSync(file), readFile: async file => read(file) };
  return { fs, isWritten: file => written.has(file), read, writtenIn: directory => [...written.keys()].filter(file => path.dirname(file) === directory) };
}
