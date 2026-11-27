import crypto from 'node:crypto';
import {
  json, error, leerJSON, obtener, guardar, borrar, store, usuarioDesdePeticion, esAdmin, hashPassword,
} from './lib/comun.mjs';
import { nuevaSimulacion } from './lib/simulacion.mjs';
import { sanear } from '../../public/js/motor.js';

async function limpiarCache({ historial = false } = {}) {
  await borrar('cache/resultados');
  await borrar('cache/importes');
  if (historial) await borrar('cache/historial');
}

export default async (req) => {
  const u = await usuarioDesdePeticion(req);
  if (!u) return error('Tu sesión ha caducado. Vuelve a entrar.', 401);
  if (!(await esAdmin(u))) return error('Esta zona es solo para la administración.', 403);

  const ruta = new URL(req.url).pathname.replace(/^\/api\/admin\/?/, '');
  const ajustes = await obtener('config/ajustes', { modo: 'auto' });

  if (ruta === 'estado' && req.method === 'GET') {
    const { blobs } = await store().list({ prefix: 'usuarios/' });
    const usuarios = [];
    let totalNumeros = 0, totalJugado = 0;
    for (const b of blobs) {
      const x = await obtener(b.key);
      if (!x) continue;
      const d = await obtener(`decimos/${x.id}`, []);
      totalNumeros += d.length;
      const jugado = d.reduce((s, y) => s + (y.jugado || 0), 0);
      totalJugado += jugado;
      usuarios.push({ id: x.id, nombre: x.nombre, email: x.email, creado: x.creado, numeros: d.length, jugado });
    }
    usuarios.sort((a, b) => (a.creado < b.creado ? 1 : -1));
    const { simulacion, ...resto } = ajustes;
    return json({
      ajustes: { ...resto, simulacion: simulacion ? { inicio: simulacion.inicio, duracionMs: simulacion.duracionMs } : null },
      usuarios, totalNumeros, totalJugado,
      entorno: { adminEmails: !!process.env.ADMIN_EMAILS, authSecret: !!process.env.AUTH_SECRET, selae: process.env.SELAE_ID_SORTEO || null },
    });
  }

  if (ruta === 'modo' && req.method === 'PUT') {
    const { modo } = await leerJSON(req);
    if (!['auto', 'manual', 'simulacion'].includes(modo)) return error('Modo no válido.');
    if (modo === 'simulacion' && !ajustes.simulacion) return error('Primero crea una simulación.');
    await guardar('config/ajustes', { ...ajustes, modo });
    await limpiarCache({ historial: true });
    return json({ ok: true, modo });
  }

  if (ruta === 'manual' && req.method === 'PUT') {
    const { resultados = {}, estado = 'en-directo' } = await leerJSON(req);
    const r = sanear(resultados);
    const anterior = ajustes.manual?.resultados || {};
    const historial = [...(ajustes.manual?.historial || [])];
    const hora = new Date().toISOString();
    const marca = (tipo, n, lista) => { if (n && !lista.includes(n)) historial.unshift({ tipo, numero: n, hora }); };
    ['primero', 'segundo', 'tercero'].forEach((t) => marca(t, r[t], [anterior[t]].filter(Boolean)));
    r.cuartos.forEach((n) => marca('cuarto', n, anterior.cuartos || []));
    r.quintos.forEach((n) => marca('quinto', n, anterior.quintos || []));
    const estadoOk = ['en-directo', 'provisional', 'oficial'].includes(estado) ? estado : 'en-directo';
    await guardar('config/ajustes', { ...ajustes, modo: 'manual', manual: { resultados: r, estado: estadoOk, historial: historial.slice(0, 40), actualizado: hora } });
    await limpiarCache();
    return json({ ok: true, resultados: r });
  }

  if (ruta === 'simulacion' && req.method === 'POST') {
    const { duracion = 20, incluir = [] } = await leerJSON(req);
    const sim = nuevaSimulacion(Math.min(240, Math.max(1, Number(duracion) || 20)), Array.isArray(incluir) ? incluir : []);
    await guardar('config/ajustes', { ...ajustes, modo: 'simulacion', simulacion: sim });
    await limpiarCache({ historial: true });
    return json({ ok: true, inicio: sim.inicio, duracionMs: sim.duracionMs });
  }

  if (ruta === 'reiniciar-password' && req.method === 'POST') {
    const { id } = await leerJSON(req);
    const idx = await obtener(`usuarios-id/${id}`);
    if (!idx) return error('No existe ese usuario.', 404);
    const x = await obtener(`usuarios/${idx.clave}`);
    const temporal = crypto.randomBytes(5).toString('hex');
    x.password = hashPassword(temporal);
    x.versionSesion = (x.versionSesion || 1) + 1;
    await guardar(`usuarios/${idx.clave}`, x);
    return json({ ok: true, temporal });
  }

  if (ruta === 'refrescar' && req.method === 'POST') {
    await limpiarCache();
    return json({ ok: true });
  }

  return error('Ruta no encontrada.', 404);
};

export const config = { path: '/api/admin/*' };
