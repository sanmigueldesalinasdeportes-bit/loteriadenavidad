// Simulación local de Netlify Blobs (solo para pruebas)
import fs from 'node:fs'; import path from 'node:path';
const DIR = path.resolve('dev/.datos');
export function getStore() {
  const f = (k) => path.join(DIR, encodeURIComponent(k));
  fs.mkdirSync(DIR, { recursive: true });
  return {
    async get(k) { try { return JSON.parse(fs.readFileSync(f(k), 'utf8')); } catch { return null; } },
    async setJSON(k, v) { fs.writeFileSync(f(k), JSON.stringify(v)); },
    async delete(k) { try { fs.unlinkSync(f(k)); } catch {} },
    async list({ prefix = '' } = {}) { return { blobs: fs.readdirSync(DIR).map(decodeURIComponent).filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  };
}
