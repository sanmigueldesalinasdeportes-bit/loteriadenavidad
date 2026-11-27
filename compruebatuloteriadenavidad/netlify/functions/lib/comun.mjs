import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';

export const store = () => getStore({ name: 'loteria-navidad', consistency: 'strong' });

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

export const error = (mensaje, status = 400) => json({ error: mensaje }, status);

export async function leerJSON(req) {
  try { return await req.json(); } catch { return {}; }
}

export async function obtener(clave, defecto = null) {
  const v = await store().get(clave, { type: 'json' });
  return v ?? defecto;
}

export async function guardar(clave, valor) {
  await store().setJSON(clave, valor);
}

export async function borrar(clave) {
  await store().delete(clave);
}

// ---------- Contraseñas ----------
export function hashPassword(password) {
  const sal = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, sal, 64).toString('hex');
  return `${sal}:${hash}`;
}

export function comprobarPassword(password, guardado) {
  const [sal, hash] = String(guardado).split(':');
  if (!sal || !hash) return false;
  const calc = crypto.scryptSync(password, sal, 64);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === calc.length && crypto.timingSafeEqual(ref, calc);
}

// ---------- Tokens de sesión (HMAC, 30 días) ----------
async function secreto() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  let s = await obtener('config/secreto');
  if (!s) {
    s = { valor: crypto.randomBytes(32).toString('hex') };
    await guardar('config/secreto', s);
  }
  return s.valor;
}

const b64 = (s) => Buffer.from(s).toString('base64url');

export async function crearToken(usuario) {
  const cuerpo = b64(JSON.stringify({ id: usuario.id, v: usuario.versionSesion || 1, exp: Date.now() + 30 * 864e5 }));
  const firma = crypto.createHmac('sha256', await secreto()).update(cuerpo).digest('base64url');
  return `${cuerpo}.${firma}`;
}

export async function usuarioDesdePeticion(req) {
  const cab = req.headers.get('authorization') || '';
  const token = cab.startsWith('Bearer ') ? cab.slice(7) : '';
  const [cuerpo, firma] = token.split('.');
  if (!cuerpo || !firma) return null;
  const esperada = crypto.createHmac('sha256', await secreto()).update(cuerpo).digest('base64url');
  if (esperada.length !== firma.length || !crypto.timingSafeEqual(Buffer.from(esperada), Buffer.from(firma))) return null;
  let datos;
  try { datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString()); } catch { return null; }
  if (!datos.exp || datos.exp < Date.now()) return null;
  const idx = await obtener(`usuarios-id/${datos.id}`);
  if (!idx) return null;
  const u = await obtener(`usuarios/${idx.clave}`);
  if (!u || (u.versionSesion || 1) !== datos.v) return null;
  return u;
}

export const claveEmail = (email) => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 32);

export async function esAdmin(usuario) {
  if (!usuario) return false;
  const lista = (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (lista.length) return lista.includes(usuario.email);
  // Sin ADMIN_EMAILS configurado, el primer usuario registrado es el administrador
  const meta = await obtener('config/meta', {});
  return meta.primerUsuario === usuario.id;
}

export function publico(u, admin = false) {
  return { id: u.id, nombre: u.nombre, email: u.email, creado: u.creado, admin };
}

export const id = () => crypto.randomBytes(9).toString('base64url');
