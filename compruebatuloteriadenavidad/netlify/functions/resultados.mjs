import { json, error, leerJSON, obtener, guardar } from './lib/comun.mjs';
import { mejorFuente, elPaisNumero } from './lib/fuentes.mjs';
import { estadoSimulacion } from './lib/simulacion.mjs';
import { SORTEO, sanear, resultadosVacios, premiosCantados, normalizar, TOTAL_PEDREA } from '../../public/js/motor.js';

const INICIO = Date.parse(SORTEO.inicioISO);
const ETIQUETAS = { primero: 'primero', segundo: 'segundo', tercero: 'tercero' };

function estadoDerivado(r, estadoFuente) {
  if (estadoFuente === 'oficial') return 'oficial';
  const completos = premiosCantados(r) === 13 && r.pedrea.length >= TOTAL_PEDREA;
  if (completos) return 'provisional';
  return premiosCantados(r) || r.pedrea.length ? 'en-directo' : (Date.now() >= INICIO ? 'en-directo' : 'pendiente');
}

// Registra la hora a la que aparece cada premio mayor (para el "minuto a minuto")
async function actualizarHistorial(r) {
  const h = await obtener('cache/historial', []);
  const ya = new Set(h.map((x) => `${x.tipo}:${x.numero}`));
  const hora = new Date().toISOString();
  const nuevos = [];
  const mirar = (tipo, numero) => { if (numero && !ya.has(`${tipo}:${numero}`)) nuevos.push({ tipo, numero, hora }); };
  Object.keys(ETIQUETAS).forEach((t) => mirar(t, r[t]));
  r.cuartos.forEach((n) => mirar('cuarto', n));
  r.quintos.forEach((n) => mirar('quinto', n));
  if (nuevos.length) { const todo = [...nuevos, ...h].slice(0, 40); await guardar('cache/historial', todo); return todo; }
  return h;
}

async function calcularRespuesta() {
  const ajustes = await obtener('config/ajustes', { modo: 'auto' });
  const base = { modo: ajustes.modo, inicio: SORTEO.inicioISO, actualizado: new Date().toISOString() };

  if (ajustes.modo === 'simulacion' && ajustes.simulacion) {
    const s = estadoSimulacion(ajustes.simulacion);
    return {
      ...base, fuente: 'Simulación de prueba', resultados: s.resultados, historial: s.historial,
      estado: s.terminado ? 'provisional' : 'en-directo', pedreaCompleta: true,
      aviso: 'Esto es una simulación con números inventados. No son los resultados reales.',
    };
  }

  if (ajustes.modo === 'manual') {
    const r = sanear(ajustes.manual?.resultados || {});
    return {
      ...base, fuente: 'Introducido por la organización', resultados: r,
      historial: ajustes.manual?.historial || [], estado: ajustes.manual?.estado || estadoDerivado(r),
      pedreaCompleta: r.pedrea.length >= TOTAL_PEDREA, actualizado: ajustes.manual?.actualizado || base.actualizado,
    };
  }

  // Modo automático
  if (Date.now() < INICIO - 5 * 60000) {
    return { ...base, fuente: null, resultados: resultadosVacios(), historial: [], estado: 'pendiente', pedreaCompleta: false };
  }
  const f = await mejorFuente();
  if (!f.resultados) {
    return {
      ...base, fuente: null, resultados: resultadosVacios(), historial: await obtener('cache/historial', []),
      estado: 'sin-datos', pedreaCompleta: false, fallos: f.fallos,
      aviso: 'Las fuentes de resultados aún no responden. Seguimos intentándolo cada pocos segundos.',
    };
  }
  if (f.importes) await guardar('cache/importes', { at: Date.now(), importes: f.importes });
  return {
    ...base, fuente: f.fuente, resultados: f.resultados, historial: await actualizarHistorial(f.resultados),
    estado: estadoDerivado(f.resultados, f.estado), pedreaCompleta: f.resultados.pedrea.length >= TOTAL_PEDREA || !!f.importes,
  };
}

export default async (req) => {
  const url = new URL(req.url);

  // Importes según la fuente para números concretos (pedrea cuando solo hay resumen)
  if (url.pathname.endsWith('/numeros') && req.method === 'POST') {
    const { numeros = [] } = await leerJSON(req);
    const lista = [...new Set(numeros.map(normalizar).filter(Boolean))].slice(0, 60);
    const ajustes = await obtener('config/ajustes', { modo: 'auto' });
    if (ajustes.modo !== 'auto' || Date.now() < INICIO) return json({ importes: {} });
    const cache = await obtener('cache/importes');
    const importes = {};
    if (cache && Date.now() - cache.at < 120000) {
      lista.forEach((n) => { importes[n] = cache.importes[n] || 0; });
      return json({ importes, fuente: 'lista' });
    }
    await Promise.all(lista.map(async (n) => {
      const c = await obtener(`cache/elpais/${n}`);
      if (c && Date.now() - c.at < 60000) { importes[n] = c.billete; return; }
      try { const b = await elPaisNumero(n); importes[n] = b; await guardar(`cache/elpais/${n}`, { at: Date.now(), billete: b }); } catch { /* sin dato */ }
    }));
    return json({ importes, fuente: 'elpais' });
  }

  if (req.method !== 'GET') return error('Método no permitido.', 405);

  // Caché compartida para no saturar las fuentes
  const ttl = Date.now() > INICIO + 6 * 3600000 ? 120000 : 10000;
  const cache = await obtener('cache/resultados');
  if (cache && Date.now() - cache.at < ttl && cache.modo === (await obtener('config/ajustes', { modo: 'auto' })).modo) {
    return json(cache.data);
  }
  const data = await calcularRespuesta();
  await guardar('cache/resultados', { at: Date.now(), modo: data.modo, data });
  return json(data);
};

export const config = { path: ['/api/resultados', '/api/resultados/numeros'] };
