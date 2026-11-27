import { json, error, leerJSON, obtener, guardar, usuarioDesdePeticion, id } from './lib/comun.mjs';
import { normalizar } from '../../public/js/motor.js';

const MAX = 200;

function validar(d) {
  const numero = normalizar(d.numero);
  if (!numero || String(d.numero).replace(/\D/g, '').length !== 5) return { error: 'El número debe tener 5 cifras (del 00000 al 99999).' };
  const tipo = d.tipo === 'participacion' ? 'participacion' : 'decimo';
  const limpio = {
    numero,
    tipo,
    etiqueta: String(d.etiqueta || '').trim().slice(0, 40),
    nota: String(d.nota || '').trim().slice(0, 140),
  };
  if (tipo === 'decimo') {
    const c = d.cantidad === undefined || d.cantidad === '' ? 1 : Math.round(Number(d.cantidad));
    if (!(c >= 1 && c <= 100)) return { error: 'Indica cuántos décimos tienes de ese número (1 a 100).' };
    limpio.cantidad = c;
    limpio.jugado = c * 20;
    limpio.pagado = c * 20;
  } else {
    const jugado = Number(String(d.jugado).replace(',', '.'));
    const pagado = Number(String(d.pagado ?? d.jugado).replace(',', '.'));
    if (!(jugado > 0 && jugado <= 2000)) return { error: 'Indica los euros que juegas en la participación (aparece impreso en ella).' };
    if (!(pagado >= jugado && pagado <= 2000)) return { error: 'Lo pagado no puede ser menor que lo que juegas.' };
    limpio.jugado = Math.round(jugado * 100) / 100;
    limpio.pagado = Math.round(pagado * 100) / 100;
  }
  return { valor: limpio };
}

export default async (req) => {
  const u = await usuarioDesdePeticion(req);
  if (!u) return error('Tu sesión ha caducado. Vuelve a entrar.', 401);
  const clave = `decimos/${u.id}`;
  const lista = await obtener(clave, []);
  const partes = new URL(req.url).pathname.split('/').filter(Boolean); // api, decimos, [id]
  const did = partes[2];

  if (req.method === 'GET') return json({ decimos: lista });

  if (req.method === 'POST' && !did) {
    const cuerpo = await leerJSON(req);
    const entrada = Array.isArray(cuerpo.lote) ? cuerpo.lote : [cuerpo];
    if (lista.length + entrada.length > MAX) return error(`Puedes guardar hasta ${MAX} números.`);
    const nuevos = [];
    for (const d of entrada) {
      const v = validar(d);
      if (v.error) return error(entrada.length > 1 ? `${d.numero ?? '¿?'}: ${v.error}` : v.error);
      nuevos.push({ id: id(), ...v.valor, creado: new Date().toISOString() });
    }
    const todos = [...lista, ...nuevos];
    await guardar(clave, todos);
    return json({ decimos: todos }, 201);
  }

  if (req.method === 'PUT' && did) {
    const i = lista.findIndex((d) => d.id === did);
    if (i < 0) return error('Ese número ya no está en tu lista.', 404);
    const v = validar({ ...lista[i], ...(await leerJSON(req)) });
    if (v.error) return error(v.error);
    lista[i] = { ...lista[i], ...v.valor };
    await guardar(clave, lista);
    return json({ decimos: lista });
  }

  if (req.method === 'DELETE' && did) {
    const resto = lista.filter((d) => d.id !== did);
    await guardar(clave, resto);
    return json({ decimos: resto });
  }

  return error('Ruta no encontrada.', 404);
};

export const config = { path: ['/api/decimos', '/api/decimos/*'] };
