// Motor de premios del Sorteo Extraordinario de Navidad.
// Se usa igual en el navegador y en las funciones de Netlify.
// Importes en euros POR BILLETE (10 décimos). Para el décimo, dividir entre 10.

export const SORTEO = {
  anio: 2026,
  fecha: '2026-12-22',
  // 09:00 hora peninsular (CET = UTC+1)
  inicioISO: '2026-12-22T08:00:00Z',
  finAproxISO: '2026-12-22T12:30:00Z',
  precioDecimo: 20,
  // Gordo del año anterior: si una fuente lo trae, sus datos son viejos
  gordoAnterior: '79432',
};

export const PREMIOS = {
  primero: { nombre: 'El Gordo', billete: 4000000 },
  segundo: { nombre: 'Segundo premio', billete: 1250000 },
  tercero: { nombre: 'Tercer premio', billete: 500000 },
  cuarto: { nombre: 'Cuarto premio', billete: 200000 },
  quinto: { nombre: 'Quinto premio', billete: 60000 },
  pedrea: { nombre: 'Pedrea', billete: 1000 },
  aprox1: { nombre: 'Aproximación al Gordo', billete: 20000 },
  aprox2: { nombre: 'Aproximación al segundo', billete: 12500 },
  aprox3: { nombre: 'Aproximación al tercero', billete: 9600 },
  centena1: { nombre: 'Centena del Gordo', billete: 1000 },
  centena2: { nombre: 'Centena del segundo', billete: 1000 },
  centena3: { nombre: 'Centena del tercero', billete: 1000 },
  centena4: { nombre: 'Centena del cuarto', billete: 1000 },
  final1: { nombre: 'Dos últimas cifras del Gordo', billete: 1000 },
  final2: { nombre: 'Dos últimas cifras del segundo', billete: 1000 },
  final3: { nombre: 'Dos últimas cifras del tercero', billete: 1000 },
  reintegro: { nombre: 'Reintegro', billete: 200 },
};

export const TOTAL_PEDREA = 1794;

export function normalizar(n) {
  if (n === null || n === undefined) return null;
  const s = String(n).replace(/\D/g, '');
  if (!s || s.length > 5) return null;
  return s.padStart(5, '0');
}

function vecino(n, d) {
  return String((Number(n) + d + 100000) % 100000).padStart(5, '0');
}

/** Resultados vacíos (sorteo sin empezar). */
export function resultadosVacios() {
  return { primero: null, segundo: null, tercero: null, cuartos: [], quintos: [], pedrea: [] };
}

/** Limpia y valida un objeto de resultados. */
export function sanear(r = {}) {
  const uno = (v) => normalizar(v);
  const lista = (a, max) => [...new Set((Array.isArray(a) ? a : []).map(uno).filter(Boolean))].slice(0, max);
  return {
    primero: uno(r.primero),
    segundo: uno(r.segundo),
    tercero: uno(r.tercero),
    cuartos: lista(r.cuartos, 2),
    quintos: lista(r.quintos, 8),
    pedrea: lista(r.pedrea, TOTAL_PEDREA),
  };
}

/**
 * Calcula los premios de un número.
 * @param {string} numero 5 cifras
 * @param {object} r resultados saneados
 * @param {Set<string>} [pedreaSet] opcional para acelerar
 * @returns {{lineas: {clave:string, nombre:string, billete:number}[], billete:number, decimo:number}}
 */
export function calcular(numero, r, pedreaSet) {
  const n = normalizar(numero);
  const lineas = [];
  if (!n || !r) return { lineas, billete: 0, decimo: 0 };
  const add = (clave) => lineas.push({ clave, nombre: PREMIOS[clave].nombre, billete: PREMIOS[clave].billete });

  const p1 = r.primero, p2 = r.segundo, p3 = r.tercero;
  const cuartos = r.cuartos || [], quintos = r.quintos || [];

  if (n === p1) add('primero');
  if (n === p2) add('segundo');
  if (n === p3) add('tercero');
  cuartos.forEach((c) => { if (n === c) add('cuarto'); });
  quintos.forEach((c) => { if (n === c) add('quinto'); });
  const enPedrea = pedreaSet ? pedreaSet.has(n) : (r.pedrea || []).includes(n);
  if (enPedrea) add('pedrea');

  // Aproximaciones (número anterior y posterior)
  if (p1 && (n === vecino(p1, -1) || n === vecino(p1, 1))) add('aprox1');
  if (p2 && (n === vecino(p2, -1) || n === vecino(p2, 1))) add('aprox2');
  if (p3 && (n === vecino(p3, -1) || n === vecino(p3, 1))) add('aprox3');

  // Centenas: los otros 99 números de la centena del premio
  const cen = (p) => p && n !== p && n.slice(0, 3) === p.slice(0, 3);
  if (cen(p1)) add('centena1');
  if (cen(p2)) add('centena2');
  if (cen(p3)) add('centena3');
  cuartos.forEach((c) => { if (cen(c)) add('centena4'); });

  // Dos últimas cifras: los otros 999 números terminados igual
  const fin = (p) => p && n !== p && n.slice(3) === p.slice(3);
  if (fin(p1)) add('final1');
  if (fin(p2)) add('final2');
  if (fin(p3)) add('final3');

  // Reintegro: última cifra del Gordo
  if (p1 && n !== p1 && n[4] === p1[4]) add('reintegro');

  const billete = lineas.reduce((s, l) => s + l.billete, 0);
  return { lineas, billete, decimo: billete / 10 };
}

/**
 * Importe que corresponde a lo jugado por el usuario.
 * jugado: euros jugados de ese número (décimos × 20, o lo que juegas en la participación)
 */
export function reparto(premioDecimo, jugado, precioDecimo = SORTEO.precioDecimo) {
  const fraccion = jugado / precioDecimo;
  const bruto = premioDecimo * fraccion;
  // Exentos los primeros 40.000 € por décimo (proporcional a la participación)
  const exento = 40000 * fraccion;
  const retencion = Math.max(0, bruto - exento) * 0.2;
  return { bruto: redondear(bruto), retencion: redondear(retencion), neto: redondear(bruto - retencion) };
}

function redondear(x) { return Math.round(x * 100) / 100; }

/** Cuenta cuántos premios principales se conocen (0–13). */
export function premiosCantados(r) {
  if (!r) return 0;
  return [r.primero, r.segundo, r.tercero].filter(Boolean).length + (r.cuartos || []).length + (r.quintos || []).length;
}

/**
 * A partir de una lista completa {numero: euros por billete}, deduce
 * los premios principales y la pedrea (por diferencia con lo derivado).
 */
export function desdeListaCompleta(lista) {
  const r = resultadosVacios();
  const entradas = Object.entries(lista)
    .map(([k, v]) => [normalizar(k), Number(v)])
    .filter(([k, v]) => k && Number.isFinite(v) && v > 0);

  // Un número premiado con un premio mayor puede sumar extras (reintegro, centenas…)
  // así que se busca el escalón más alto que cabe en su importe.
  for (const [k, v] of entradas) {
    if (v >= 4000000) r.primero = k;
    else if (v >= 1250000) r.segundo = k;
    else if (v >= 500000) r.tercero = k;
    else if (v >= 200000) r.cuartos.push(k);
    else if (v >= 60000) r.quintos.push(k);
  }
  r.cuartos = r.cuartos.slice(0, 2);
  r.quintos = r.quintos.slice(0, 8);

  // Pedrea: lo que queda tras restar lo que explican los premios principales
  for (const [k, v] of entradas) {
    const resto = v - calcular(k, r).billete;
    if (resto >= 1000 && resto < 60000) r.pedrea.push(k);
  }
  return r;
}

export function euros(x, dec = 0) {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: dec, maximumFractionDigits: 2, useGrouping: 'always',
  }).format(x || 0);
}
