import crypto from 'node:crypto';
import { TOTAL_PEDREA, resultadosVacios } from '../../../public/js/motor.js';

const azar = () => String(crypto.randomInt(0, 100000)).padStart(5, '0');

/** Genera un sorteo inventado y el orden en que se "cantan" los premios. */
export function nuevaSimulacion(duracionMin = 20, incluir = []) {
  const usados = new Set();
  const sacar = () => { let n; do n = azar(); while (usados.has(n)); usados.add(n); return n; };
  // Para probar, se pueden forzar números concretos (p. ej. los tuyos) como premios
  const forzados = incluir.filter((n) => /^\d{5}$/.test(n));
  forzados.forEach((n) => usados.add(n));
  const tomar = () => forzados.shift() || sacar();

  const orden = [];
  const premiosMayores = [
    ...Array(8).fill('quinto'), ...Array(2).fill('cuarto'), 'tercero', 'segundo', 'primero',
  ].sort(() => Math.random() - 0.5);
  const mayores = premiosMayores.map((tipo) => ({ tipo, numero: tomar() }));
  const pedrea = Array.from({ length: TOTAL_PEDREA }, () => ({ tipo: 'pedrea', numero: tomar() }));

  // Reparte los premios mayores a lo largo de la pedrea, como en el Teatro Real
  const huecos = mayores.map(() => Math.floor(Math.random() * TOTAL_PEDREA)).sort((a, b) => a - b);
  let k = 0;
  pedrea.forEach((p, i) => {
    while (k < huecos.length && huecos[k] === i) orden.push(mayores[k++]);
    orden.push(p);
  });
  while (k < mayores.length) orden.push(mayores[k++]);

  return { inicio: Date.now(), duracionMs: Math.max(1, duracionMin) * 60000, orden };
}

/** Lo que se ha cantado de la simulación hasta ahora. */
export function estadoSimulacion(sim, ahora = Date.now()) {
  const total = sim.orden.length;
  const frac = Math.min(1, Math.max(0, (ahora - sim.inicio) / sim.duracionMs));
  const visibles = Math.floor(total * frac);
  const r = resultadosVacios();
  const historial = [];
  for (let i = 0; i < visibles; i++) {
    const { tipo, numero } = sim.orden[i];
    const hora = new Date(sim.inicio + (sim.duracionMs * (i + 1)) / total).toISOString();
    if (tipo === 'pedrea') { r.pedrea.push(numero); continue; }
    if (tipo === 'cuarto') r.cuartos.push(numero);
    else if (tipo === 'quinto') r.quintos.push(numero);
    else r[tipo] = numero;
    historial.push({ tipo, numero, hora });
  }
  return { resultados: r, historial: historial.reverse(), terminado: frac >= 1 };
}
