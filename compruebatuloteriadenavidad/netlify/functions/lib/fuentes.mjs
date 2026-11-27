// Fuentes externas de resultados. Todas son "mejor esfuerzo": si una falla,
// se prueba la siguiente; nada de esto sustituye a la lista oficial de SELAE.
import { SORTEO, sanear, desdeListaCompleta, normalizar, premiosCantados } from '../../../public/js/motor.js';

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; CompruebaTuLoteria/1.0)', accept: 'application/json,text/plain,*/*' };
const INICIO = Date.parse(SORTEO.inicioISO);

async function pedir(url, ms = 7000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { texto: await r.text(), modificado: r.headers.get('last-modified') };
  } finally { clearTimeout(t); }
}

function extraerObjeto(texto) {
  const i = texto.indexOf('{');
  const j = texto.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('Respuesta sin JSON');
  return JSON.parse(texto.slice(i, j + 1));
}

const ESTADOS = { 0: 'en-directo', 1: 'en-directo', 2: 'provisional', 3: 'provisional', 4: 'oficial' };

function viejo(r) { return r.primero && r.primero === SORTEO.gordoAnterior; }

// 1) Lista completa con formato El País ({numero: euros por billete, status})
export async function listaCompleta() {
  const url = process.env.FUENTE_LISTA_URL || 'https://api-loteria.pabloclementeperez.com/output/LoteriaNavidad.json';
  const { texto, modificado } = await pedir(url);
  if (modificado && Date.parse(modificado) < INICIO) throw new Error('Lista del año anterior');
  const datos = extraerObjeto(texto);
  const { status, ...numeros } = datos;
  const r = sanear(desdeListaCompleta(numeros));
  if (viejo(r)) throw new Error('Lista del año anterior');
  const importes = {};
  for (const [k, v] of Object.entries(numeros)) { const n = normalizar(k); if (n) importes[n] = Number(v); }
  return { fuente: 'Lista completa de premiados (formato El País)', resultados: r, estado: ESTADOS[status] || null, importes };
}

// 2) API histórica de El País: resumen con los 13 premios principales
export async function elPaisResumen() {
  const { texto } = await pedir('https://api.elpais.com/ws/LoteriaNavidadPremiados?n=resumen');
  const d = extraerObjeto(texto);
  if (d.timestamp && d.timestamp * 1000 < INICIO) throw new Error('Resumen del año anterior');
  const num = (k) => (d[k] === undefined || Number(d[k]) < 0 ? null : normalizar(d[k]));
  const r = sanear({
    primero: num('numero1'), segundo: num('numero2'), tercero: num('numero3'),
    cuartos: [num('numero4'), num('numero5')],
    quintos: [6, 7, 8, 9, 10, 11, 12, 13].map((i) => num(`numero${i}`)),
  });
  if (viejo(r)) throw new Error('Resumen del año anterior');
  return { fuente: 'API de El País', resultados: r, estado: ESTADOS[d.status] || null, pedreaIncompleta: true };
}

// 2b) El País número a número (sirve para detectar la pedrea de tus números)
export async function elPaisNumero(n) {
  const { texto } = await pedir(`https://api.elpais.com/ws/LoteriaNavidadPremiados?n=${Number(n)}`, 5000);
  const d = extraerObjeto(texto);
  if (d.error && Number(d.error) !== 0) throw new Error('El País devolvió error');
  if (d.timestamp && d.timestamp * 1000 < INICIO) throw new Error('Dato del año anterior');
  return Number(d.premio) * 10; // El País da el premio por décimo
}

// 3) Servicio de la web oficial (requiere SELAE_ID_SORTEO). Formato no documentado.
export async function selae() {
  const idSorteo = process.env.SELAE_ID_SORTEO;
  if (!idSorteo) throw new Error('Sin SELAE_ID_SORTEO');
  const { texto } = await pedir(`https://www.loteriasyapuestas.es/servicios/premioDecimoWeb?idsorteo=${encodeURIComponent(idSorteo)}`);
  const d = extraerObjeto(texto);
  const filas = [];
  const recorrer = (o) => {
    if (Array.isArray(o)) o.forEach(recorrer);
    else if (o && typeof o === 'object') {
      const num = o.decimo ?? o.numero;
      const premio = o.prize ?? o.premio ?? o.prizeEnCentimos;
      if (num !== undefined && premio !== undefined && Number.isFinite(Number(premio))) filas.push([normalizar(num), Number(premio)]);
      else Object.values(o).forEach(recorrer);
    }
  };
  recorrer(d);
  if (!filas.length) throw new Error('Formato SELAE desconocido');
  const max = Math.max(...filas.map((f) => f[1]));
  const min = Math.min(...filas.map((f) => f[1]).filter((x) => x > 0));
  let factor = 1; // a euros por billete
  if (max >= 4e8 || min >= 20000) factor = 1 / 100;
  else if (max >= 4e7 || min >= 2000) factor = 10 / 100;
  else if (max >= 4e6 || min >= 200) factor = 1;
  else factor = 10;
  const importes = {};
  for (const [n, p] of filas) if (n) importes[n] = Math.max(importes[n] || 0, p * factor);
  const r = sanear(desdeListaCompleta(importes));
  if (viejo(r)) throw new Error('Datos del año anterior');
  return { fuente: 'Loterías y Apuestas del Estado', resultados: r, estado: null, importes };
}

/** Prueba todas las fuentes y se queda con la más completa. */
export async function mejorFuente() {
  const intentos = await Promise.allSettled([selae(), listaCompleta(), elPaisResumen()]);
  const buenos = intentos.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  const fallos = intentos.filter((x) => x.status === 'rejected').map((x) => x.reason?.message);
  if (!buenos.length) return { fallos };
  const puntos = (f) => premiosCantados(f.resultados) * 2000 + f.resultados.pedrea.length + (f.importes ? 1 : 0);
  buenos.sort((a, b) => puntos(b) - puntos(a));
  const mejor = buenos[0];
  // Si la mejor no trae pedrea pero otra sí, se combinan
  if (!mejor.resultados.pedrea.length) {
    const conPedrea = buenos.find((b) => b.resultados.pedrea.length);
    if (conPedrea) { mejor.resultados.pedrea = conPedrea.resultados.pedrea; mejor.importes = conPedrea.importes; }
  }
  return { ...mejor, fallos };
}
