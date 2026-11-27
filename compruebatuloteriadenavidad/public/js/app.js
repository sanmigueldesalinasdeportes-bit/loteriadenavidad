import {
  SORTEO, PREMIOS, TOTAL_PEDREA, normalizar, calcular, reparto, premiosCantados, euros, resultadosVacios,
} from './motor.js';

// ============ Estado ============
const S = {
  token: localStorage.getItem('ctl_token') || null,
  usuario: null,
  decimos: [],
  res: null,              // respuesta de /api/resultados
  pedreaSet: new Set(),
  importesFuente: {},     // {numero: euros por billete} según la fuente
  ultimaConsultaNumeros: 0,
  temporizador: null,
  vista: null,
};
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const main = $('#principal');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtHora = (iso) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
const fmtFecha = (iso) => new Date(iso).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Madrid' });
const NOMBRE_TIPO = { primero: 'El Gordo', segundo: 'Segundo premio', tercero: 'Tercer premio', cuarto: 'Cuarto premio', quinto: 'Quinto premio' };
const BILLETE_TIPO = { primero: 4000000, segundo: 1250000, tercero: 500000, cuarto: 200000, quinto: 60000 };

// ============ API ============
async function api(ruta, { method = 'GET', body } = {}) {
  const r = await fetch(ruta, {
    method,
    headers: { 'content-type': 'application/json', ...(S.token ? { authorization: `Bearer ${S.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let datos = {};
  try { datos = await r.json(); } catch { /* sin cuerpo */ }
  if (r.status === 401 && S.token && !ruta.includes('/auth/entrar')) { cerrarSesion(false); }
  if (!r.ok) throw new Error(datos.error || 'No se ha podido conectar. Revisa tu conexión y vuelve a intentarlo.');
  return datos;
}

function guardarToken(t) { S.token = t; localStorage.setItem('ctl_token', t); }
function cerrarSesion(avisar = true) {
  S.token = null; S.usuario = null; S.decimos = [];
  localStorage.removeItem('ctl_token');
  pintarSesion();
  if (avisar) { aviso('Has cerrado la sesión.'); location.hash = '#/'; }
}

// ============ Avisos y confeti ============
function aviso(texto, tipo = '') {
  const el = document.createElement('div');
  el.className = `aviso ${tipo ? `aviso--${tipo}` : ''}`;
  el.textContent = texto;
  $('#avisos').append(el);
  setTimeout(() => el.remove(), tipo === 'premio' ? 9000 : 4500);
}

function confeti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = $('#confeti'); const ctx = c.getContext('2d');
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  const colores = ['#D9A63E', '#F1D58E', '#E8C892', '#7D1A2A', '#FFFFFF'];
  const p = Array.from({ length: 160 }, () => ({
    x: Math.random() * c.width, y: -Math.random() * c.height * .4, r: (4 + Math.random() * 6) * devicePixelRatio,
    vy: (2 + Math.random() * 3) * devicePixelRatio, vx: (Math.random() - .5) * 2 * devicePixelRatio,
    giro: Math.random() * 6, color: colores[Math.floor(Math.random() * colores.length)],
  }));
  let t = 0;
  (function paso() {
    ctx.clearRect(0, 0, c.width, c.height);
    p.forEach((q) => {
      q.y += q.vy; q.x += q.vx + Math.sin((t + q.giro) / 12); q.giro += .1;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.giro); ctx.fillStyle = q.color;
      ctx.fillRect(-q.r / 2, -q.r / 4, q.r, q.r / 2); ctx.restore();
    });
    if (++t < 220) requestAnimationFrame(paso); else ctx.clearRect(0, 0, c.width, c.height);
  })();
}

// ============ Resultados en directo ============
const R = () => S.res?.resultados || resultadosVacios();
const estado = () => S.res?.estado || 'pendiente';

function premioDe(numero) {
  const c = calcular(numero, R(), S.pedreaSet);
  const f = S.importesFuente[numero];
  if (f && f > c.billete) {
    c.lineas.push({ clave: 'otros', nombre: 'Pedrea u otros premios (según la lista)', billete: f - c.billete });
    c.billete = f; c.decimo = f / 10;
  }
  return c;
}

function intervalo() {
  const e = estado();
  const ahora = Date.now();
  const inicio = Date.parse(SORTEO.inicioISO);
  if (e === 'en-directo' || e === 'sin-datos') return 12000;
  if (e === 'pendiente') return inicio - ahora < 15 * 60000 ? 20000 : 300000;
  if (e === 'provisional') return 60000;
  return 600000;
}

async function cargarResultados() {
  clearTimeout(S.temporizador);
  try {
    const nuevo = await fetch('/api/resultados', { cache: 'no-store' }).then((r) => r.json());
    S.res = nuevo;
    S.pedreaSet = new Set(nuevo.resultados?.pedrea || []);
    if (nuevo.modo === 'auto' && nuevo.estado !== 'pendiente' && !nuevo.pedreaCompleta) await consultarNumeros();
    else if (nuevo.modo !== 'auto') S.importesFuente = {};
    pintarEstadoBarra();
    comprobarNuevosPremios();
    S.vista?.actualizar?.();
  } catch {
    pintarEstadoBarra(true);
  }
  S.temporizador = setTimeout(cargarResultados, intervalo());
}

// Si la fuente solo da los premios mayores, pregunta por la pedrea de tus números
async function consultarNumeros() {
  if (!S.decimos.length || Date.now() - S.ultimaConsultaNumeros < 45000) return;
  S.ultimaConsultaNumeros = Date.now();
  try {
    const { importes } = await api('/api/resultados/numeros', { method: 'POST', body: { numeros: S.decimos.map((d) => d.numero) } });
    S.importesFuente = { ...S.importesFuente, ...importes };
  } catch { /* se reintenta en la siguiente vuelta */ }
}

function pintarEstadoBarra(fallo = false) {
  const barra = $('#estado-barra');
  const r = S.res;
  if (!r) { barra.innerHTML = ''; return; }
  const sim = r.modo === 'simulacion';
  barra.className = `estado-barra ${sim ? 'estado-barra--simulacion' : ''}`;
  const cantados = premiosCantados(r.resultados);
  let texto = '';
  if (r.estado === 'pendiente') texto = `El sorteo empieza el martes 22 de diciembre a las 9:00. ${S.usuario ? 'Tus números ya están listos.' : ''}`;
  else if (r.estado === 'en-directo') texto = `<span class="punto-vivo" aria-hidden="true"></span><strong>Sorteo en directo.</strong> ${cantados} de 13 premios mayores y ${r.resultados.pedrea.length.toLocaleString('es-ES')} de ${TOTAL_PEDREA.toLocaleString('es-ES')} números de la pedrea.`;
  else if (r.estado === 'sin-datos') texto = '<span class="punto-vivo" aria-hidden="true"></span>Esperando los primeros resultados.';
  else if (r.estado === 'provisional') texto = '<strong>Sorteo terminado.</strong> Lista provisional: puede haber correcciones hasta la oficial.';
  else if (r.estado === 'oficial') texto = '<strong>Lista oficial publicada.</strong>';
  if (sim) texto = `<strong>Modo simulación:</strong> números inventados para probar la web. ${texto}`;
  if (fallo) texto += ' No se ha podido actualizar; reintentando.';
  const act = r.estado !== 'pendiente' ? `<span class="peque">Actualizado a las ${fmtHora(r.actualizado)}${r.fuente ? `. Fuente: ${esc(r.fuente)}` : ''}</span>` : '';
  barra.innerHTML = `<div class="estado-barra__fila"><span>${texto}</span>${act}</div>`;
}

function comprobarNuevosPremios() {
  if (!S.usuario || estado() === 'pendiente') return;
  const clave = `ctl_avisados_${S.usuario.id}_${S.res.modo}`;
  const vistos = new Set(JSON.parse(localStorage.getItem(clave) || '[]'));
  const nuevos = [];
  S.decimos.forEach((d) => {
    const p = premioDe(d.numero);
    const marca = `${d.id}:${p.billete}`;
    if (p.billete > 0 && !vistos.has(marca)) {
      vistos.add(marca);
      const toca = reparto(p.decimo, d.jugado);
      const txt = `¡Premio! El ${d.numero} tiene ${euros(p.decimo)} al décimo. A ti te tocan ${euros(toca.bruto)}.`;
      nuevos.push({ txt, bruto: toca.bruto });
      if (localStorage.getItem('ctl_notificar') === '1' && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification('¡Te ha tocado!', { body: txt, icon: '/favicon.svg', tag: marca }); } catch { /* navegador sin soporte */ }
      }
    }
  });
  if (!nuevos.length) return;
  if (nuevos.length <= 2) nuevos.forEach((n) => aviso(n.txt, 'premio'));
  else aviso(`¡Premio! ${nuevos.length} de tus números tienen premio: ${euros(nuevos.reduce((a, n) => a + n.bruto, 0), 2)} para ti.`, 'premio');
  confeti();
  localStorage.setItem(clave, JSON.stringify([...vistos]));
}

// ============ Piezas comunes ============
function bola(numero, { clase = '', titulo = '' } = {}) {
  if (!numero) return `<span class="bola bola--vacia ${clase}" role="img" aria-label="${esc(titulo || 'Premio aún sin cantar')}">?</span>`;
  return `<span class="bola ${clase}" role="img" aria-label="${esc(titulo ? `${titulo}: ${numero}` : numero)}">${numero}</span>`;
}

function cuentaAtras() {
  const falta = Math.max(0, Date.parse(SORTEO.inicioISO) - Date.now());
  const d = Math.floor(falta / 864e5), h = Math.floor((falta % 864e5) / 36e5), m = Math.floor((falta % 36e5) / 6e4), s = Math.floor((falta % 6e4) / 1e3);
  return `<div class="cuenta-atras" aria-label="Faltan ${d} días, ${h} horas y ${m} minutos">
    <div><strong>${d}</strong><span>días</span></div><div><strong>${String(h).padStart(2, '0')}</strong><span>horas</span></div>
    <div><strong>${String(m).padStart(2, '0')}</strong><span>minutos</span></div><div><strong>${String(s).padStart(2, '0')}</strong><span>segundos</span></div></div>`;
}

function totales() {
  let jugado = 0, pagado = 0, bruto = 0, neto = 0, premiados = 0;
  S.decimos.forEach((d) => {
    const p = premioDe(d.numero);
    jugado += d.jugado; pagado += d.pagado;
    if (p.billete > 0) { const t = reparto(p.decimo, d.jugado); bruto += t.bruto; neto += t.neto; premiados++; }
  });
  return { jugado, pagado, bruto, neto, premiados, balance: neto - pagado };
}

// ============ Vistas ============
const vistas = {};

vistas.inicio = () => {
  const e = estado();
  const r = R();
  const misNumeros = S.decimos.map((d) => d.numero).slice(0, 7);
  const cantados = (S.res?.historial || []).slice(0, 6).map((h) => h.numero);
  let bolas, nota;
  if (S.usuario && misNumeros.length) { bolas = misNumeros; nota = `Tus números${S.decimos.length > 7 ? ` (y ${S.decimos.length - 7} más)` : ''}.`; }
  else if (cantados.length) { bolas = cantados; nota = 'Últimos premios mayores cantados.'; }
  else { bolas = [null, null, null, null, null]; nota = 'Aquí aparecerán tus números, ensartados como en el Teatro Real.'; }

  const t = S.usuario ? totales() : null;
  let titular, texto;
  if (e === 'pendiente') {
    titular = '¿Te ha tocado? Lo sabrás en cuanto lo canten.';
    texto = 'Apunta tus décimos y participaciones una vez. El 22 de diciembre, cada número que salga en el bombo se compara con los tuyos al momento y te decimos cuánto te toca.';
  } else if (t && t.premiados) {
    titular = `Llevas ${euros(t.bruto)} en premios.`;
    texto = `${t.premiados} de tus ${S.decimos.length} números tienen premio. ${estado() === 'en-directo' ? 'El sorteo sigue: puede subir.' : ''}`;
  } else {
    titular = e === 'en-directo' ? 'El bombo está girando.' : 'El sorteo ha terminado.';
    texto = e === 'en-directo'
      ? `Van ${premiosCantados(r)} de 13 premios mayores. Tus números se comprueban solos cada pocos segundos.`
      : 'Consulta tus números o cualquier décimo que tengas a mano.';
  }

  main.innerHTML = `
  <section class="heroe">
    <div class="heroe__fila">
      <div>
        <h1>${esc(titular)}</h1>
        <p>${esc(texto)}</p>
        ${e === 'pendiente' ? `<div id="cuenta">${cuentaAtras()}</div>` : ''}
        <div class="heroe__acciones">
          ${S.usuario
            ? `<a class="boton boton--oro" href="#/mis-decimos">${S.decimos.length ? 'Ver mis décimos' : 'Apuntar mi primer décimo'}</a>`
            : '<a class="boton boton--oro" href="#/registro">Crear mi cuenta gratis</a><a class="boton boton--claro" href="#/entrar">Ya tengo cuenta</a>'}
          <a class="boton boton--claro" href="#/directo">Seguir el sorteo</a>
        </div>
      </div>
      <div>
        <div class="alambre"><div class="alambre__hilo">${bolas.map((n) => bola(n)).join('')}</div></div>
        <p class="heroe__alambre-nota">${esc(nota)}</p>
      </div>
    </div>
  </section>
  <section class="seccion"><div class="contenedor dos-col">
    <div>
      <h2>Comprueba un décimo sin registrarte</h2>
      <p class="entradilla">Escribe las cinco cifras y te decimos si tiene premio y cuánto.</p>
      <form id="rapido" class="fila-flex" autocomplete="off">
        <label class="visualmente-oculto" for="rapido-n">Número del décimo</label>
        <input id="rapido-n" class="input-numero" inputmode="numeric" maxlength="5" placeholder="00000" style="max-width:220px">
        <button class="boton">Comprobar</button>
      </form>
      <div id="rapido-res" class="pila" style="margin-top:1rem"></div>
    </div>
    <div>
      <h2>Qué puedes hacer aquí</h2>
      <ul class="pila" style="padding-left:1.1rem;margin:0">
        <li><strong>Guardar todos tus números</strong>, sean décimos o participaciones de la peña, el trabajo o el bar.</li>
        <li><strong>Ver el sorteo en directo</strong> con cada premio mayor según sale.</li>
        <li><strong>Saber lo que cobras de verdad</strong>: lo que te toca por lo que juegas y lo que retiene Hacienda.</li>
        <li><strong>Recibir un aviso</strong> en el navegador en cuanto uno de tus números tenga premio.</li>
      </ul>
    </div>
  </div></section>`;

  $('#rapido').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const n = $('#rapido-n').value.replace(/\D/g, '');
    $('#rapido-res').innerHTML = n.length === 5 ? tarjetaResultado(n, 20) : '<p class="error-form">Escribe las cinco cifras del número, por ejemplo 04512.</p>';
  });
  soloCifras($('#rapido-n'));

  let reloj;
  if (e === 'pendiente') reloj = setInterval(() => { const c = $('#cuenta'); if (c) c.innerHTML = cuentaAtras(); else clearInterval(reloj); }, 1000);
  return { actualizar: () => { if (!$('#rapido-n')?.value) render(); }, salir: () => clearInterval(reloj) };
};

function tarjetaResultado(numero, jugado) {
  const e = estado();
  const p = premioDe(numero);
  if (e === 'pendiente') {
    return `<div class="resultado-grande"><div class="num">${numero}</div><p style="margin:.6rem 0 0">El sorteo aún no ha empezado. Vuelve el 22 de diciembre desde las 9:00${S.usuario ? '' : ', o crea una cuenta y lo comprobamos por ti'}.</p></div>`;
  }
  if (!p.billete) {
    return `<div class="resultado-grande"><div class="num">${numero}</div><p style="margin:.6rem 0 0"><strong>${e === 'en-directo' ? 'Sin premio por ahora.' : 'Sin premio.'}</strong> ${e === 'en-directo' ? 'Aún quedan números por cantar; esta comprobación se actualiza sola.' : ''}</p></div>`;
  }
  const t = reparto(p.decimo, jugado);
  return `<div class="resultado-grande resultado-grande--si">
    <div class="num">${numero}</div>
    <div class="resultado-grande__cifra">${euros(p.decimo)} al décimo</div>
    <ul class="desglose">${p.lineas.map((l) => `<li><span>${esc(l.nombre)}</span><span>${euros(l.billete / 10)}</span></li>`).join('')}</ul>
    ${jugado !== 20 ? `<p style="margin:.7rem 0 0">Por tus ${euros(jugado, 2)} jugados te corresponden <strong>${euros(t.bruto, 2)}</strong>.</p>` : ''}
    ${t.retencion ? `<p style="margin:.4rem 0 0">Hacienda retiene ${euros(t.retencion, 2)}. Cobras <strong>${euros(t.neto, 2)}</strong>.</p>` : '<p style="margin:.4rem 0 0">Este premio está libre de impuestos.</p>'}
  </div>`;
}

function soloCifras(input) {
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 5); });
}

const trozos = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// ---------- En directo ----------
vistas.directo = () => {
  main.innerHTML = `<section class="seccion"><div class="contenedor">
    <h1 style="font-size:var(--t-xl)">El sorteo, número a número</h1>
    <p class="entradilla">Los premios mayores aparecen ensartados en su alambre en cuanto se cantan. La página se actualiza sola.</p>
    <div id="directo"></div></div></section>`;
  const pintar = () => {
    const r = R();
    const e = estado();
    const hist = S.res?.historial || [];
    const fila = (clase, titulo, billete, numeros, tipo) => `
      <div class="tablero__fila ${clase}">
        <div class="tablero__premio"><h3>${titulo}</h3><p>${euros(billete / 10)} al décimo</p></div>
        <div class="alambre">${trozos(numeros, 4).map((t) => `<div class="alambre__hilo">${t.map((n) => bola(n, { titulo, clase: hist[0]?.numero === n && hist[0]?.tipo === tipo ? 'bola--entra' : '' })).join('')}</div>`).join('')}</div>
      </div>`;
    const relleno = (lista, total) => [...lista, ...Array(total - lista.length).fill(null)];
    const pct = Math.round((r.pedrea.length / TOTAL_PEDREA) * 100);
    $('#directo').innerHTML = `
      ${S.res?.aviso ? `<div class="caja caja--aviso" style="margin-bottom:1rem">${esc(S.res.aviso)}</div>` : ''}
      ${e === 'pendiente' ? `<div class="caja" style="margin-bottom:1.5rem"><h3>Empieza el martes 22 de diciembre a las 9:00</h3>${cuentaAtras().replace(/color:[^;]+;/g, '')}<p class="texto-gris" style="margin-top:.8rem">El sorteo dura unas cuatro horas. Los niños de San Ildefonso cantan 1.807 premios.</p></div>` : ''}
      <div class="directo-rejilla">
        <div class="tablero">
          ${fila('tablero__fila--gordo', 'El Gordo', 4000000, [r.primero], 'primero')}
          ${fila('', 'Segundo premio', 1250000, [r.segundo], 'segundo')}
          ${fila('', 'Tercer premio', 500000, [r.tercero], 'tercero')}
          ${fila('', 'Cuartos premios', 200000, relleno(r.cuartos, 2), 'cuarto')}
          ${fila('tablero__fila--quintos', 'Quintos premios', 60000, relleno(r.quintos, 8), 'quinto')}
        </div>
        <div>
          <div class="caja">
            <h3>Pedrea</h3>
            <p class="texto-gris" style="margin-bottom:.6rem">${r.pedrea.length.toLocaleString('es-ES')} de ${TOTAL_PEDREA.toLocaleString('es-ES')} números de 100 € al décimo.</p>
            <div class="medidor" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Pedrea cantada"><div style="width:${pct}%"></div></div>
          </div>
          <div class="caja">
            <h3>Minuto a minuto</h3>
            ${hist.length ? `<ol class="minuto">${hist.map((h) => `<li><time datetime="${h.hora}">${fmtHora(h.hora)}</time><span class="num">${h.numero}</span><span class="minuto__premio">${NOMBRE_TIPO[h.tipo]}<br>${euros(BILLETE_TIPO[h.tipo] / 10)}</span></li>`).join('')}</ol>`
              : '<p class="texto-gris" style="margin:0">Aún no ha salido ningún premio mayor.</p>'}
          </div>
          ${S.usuario ? misPremiadosCaja() : '<div class="caja"><h3>¿Tienes décimos?</h3><p class="texto-gris">Crea una cuenta, apunta tus números y aquí verás cuáles van premiados.</p><a class="boton" href="#/registro">Crear mi cuenta</a></div>'}
        </div>
      </div>
      ${r.primero ? `<h2 style="margin-top:2rem">Premios que reparten los números grandes</h2>${tablaDerivados(r)}` : ''}`;
  };
  pintar();
  let reloj = setInterval(() => { if (estado() === 'pendiente') pintar(); }, 1000);
  return { actualizar: pintar, salir: () => clearInterval(reloj) };
};

function misPremiadosCaja() {
  const lista = S.decimos.map((d) => ({ d, p: premioDe(d.numero) })).filter((x) => x.p.billete > 0);
  const t = totales();
  return `<div class="caja"><h3>Tus números</h3>
    ${lista.length ? `<ol class="minuto minuto--mios">${lista.map(({ d, p }) => `<li><span class="num">${d.numero}</span><span class="minuto__premio">${euros(reparto(p.decimo, d.jugado).bruto)}</span></li>`).join('')}</ol>
      <p style="margin:.8rem 0 0">Total: <strong>${euros(t.bruto, 2)}</strong></p>`
    : `<p class="texto-gris" style="margin:0">${S.decimos.length ? `Ninguno de tus ${S.decimos.length} números tiene premio ${estado() === 'en-directo' ? 'todavía' : ''}.` : 'Aún no has apuntado ningún número.'}</p>`}
    <a class="enlace-boton" href="#/mis-decimos" style="display:inline-block;margin-top:.6rem">Ir a mis décimos</a></div>`;
}

function tablaDerivados(r) {
  const filas = [];
  const prev = (n) => String((Number(n) + 99999) % 100000).padStart(5, '0');
  const sig = (n) => String((Number(n) + 1) % 100000).padStart(5, '0');
  if (r.primero) {
    filas.push(['Aproximaciones al Gordo', `${prev(r.primero)} y ${sig(r.primero)}`, 2000]);
    filas.push(['Centena del Gordo', `del ${r.primero.slice(0, 3)}00 al ${r.primero.slice(0, 3)}99`, 100]);
    filas.push(['Dos últimas cifras del Gordo', `terminados en ${r.primero.slice(3)}`, 100]);
    filas.push(['Reintegro', `terminados en ${r.primero[4]}`, 20]);
  }
  if (r.segundo) {
    filas.push(['Aproximaciones al segundo', `${prev(r.segundo)} y ${sig(r.segundo)}`, 1250]);
    filas.push(['Centena del segundo', `del ${r.segundo.slice(0, 3)}00 al ${r.segundo.slice(0, 3)}99`, 100]);
    filas.push(['Dos últimas cifras del segundo', `terminados en ${r.segundo.slice(3)}`, 100]);
  }
  if (r.tercero) {
    filas.push(['Aproximaciones al tercero', `${prev(r.tercero)} y ${sig(r.tercero)}`, 960]);
    filas.push(['Centena del tercero', `del ${r.tercero.slice(0, 3)}00 al ${r.tercero.slice(0, 3)}99`, 100]);
    filas.push(['Dos últimas cifras del tercero', `terminados en ${r.tercero.slice(3)}`, 100]);
  }
  r.cuartos.forEach((c) => filas.push(['Centena del cuarto', `del ${c.slice(0, 3)}00 al ${c.slice(0, 3)}99`, 100]));
  return `<div class="tabla-scroll"><table class="tabla"><thead><tr><th>Premio</th><th>Números</th><th class="cifra">Al décimo</th></tr></thead>
    <tbody>${filas.map((f) => `<tr><td>${f[0]}</td><td class="num">${f[1]}</td><td class="cifra">${euros(f[2])}</td></tr>`).join('')}</tbody></table></div>
    <p class="peque texto-gris" style="margin-top:.6rem">Estos premios se suman entre sí: un número puede cobrar la centena, la terminación y el reintegro a la vez.</p>`;
}

// ---------- Mis décimos ----------
vistas['mis-decimos'] = () => {
  if (!S.usuario) { location.hash = '#/entrar?volver=mis-decimos'; return null; }
  let filtro = 'todos';
  let orden = 'reciente';
  main.innerHTML = `<section class="seccion"><div class="contenedor">
    <h1 style="font-size:var(--t-xl)">Mis décimos</h1>
    <div id="resumen"></div>

    <div class="caja" style="margin-top:1.5rem">
      <h2 style="font-size:var(--t-l);font-family:var(--f-texto)">Apuntar un número</h2>
      <form id="alta" class="panel-alta" autocomplete="off" novalidate>
        <label class="campo"><span>Número</span><input id="alta-num" name="numero" class="input-numero" inputmode="numeric" maxlength="5" placeholder="00000" required></label>
        <div class="pila">
          <div class="segmentado" role="radiogroup" aria-label="Tipo">
            <label><input type="radio" name="tipo" value="decimo" checked><span>Décimo</span></label>
            <label><input type="radio" name="tipo" value="participacion"><span>Participación</span></label>
          </div>
          <div class="panel-alta__extra">
            <label class="campo" data-solo="decimo"><span>Décimos de este número</span><input name="cantidad" type="number" min="1" max="100" value="1" inputmode="numeric"></label>
            <label class="campo oculto" data-solo="participacion"><span>Juegas (€)</span><input name="jugado" type="text" inputmode="decimal" placeholder="4"><small>Lo que pone «juega» en la papeleta</small></label>
            <label class="campo oculto" data-solo="participacion"><span>Pagaste (€)</span><input name="pagado" type="text" inputmode="decimal" placeholder="5"><small>Incluye el donativo, si lo hay</small></label>
            <label class="campo"><span>Etiqueta</span><input name="etiqueta" maxlength="40" placeholder="Trabajo, familia, peña…" list="etiquetas"><datalist id="etiquetas"></datalist></label>
            <button class="boton">Guardar número</button>
          </div>
          <p class="error-form" id="alta-error" role="alert"></p>
        </div>
      </form>
      <details style="border:0;padding:0">
        <summary class="peque">Pegar varios números a la vez</summary>
        <form id="lote" class="pila" style="margin-top:.8rem">
          <label class="campo"><span>Un número por línea. Si tienes varios décimos del mismo, añade la cantidad detrás.</span>
          <textarea name="lote" placeholder="04512&#10;77103 2&#10;35890"></textarea></label>
          <div class="fila-flex"><button class="boton boton--linea">Guardar todos como décimos</button><p class="error-form" id="lote-error" role="alert"></p></div>
        </form>
      </details>
    </div>

    <div class="barra-lista">
      <h2>Tus números</h2>
      <div class="barra-lista__acciones">
        <div class="segmentado" role="radiogroup" aria-label="Mostrar">
          <label><input type="radio" name="filtro" value="todos" checked><span>Todos</span></label>
          <label><input type="radio" name="filtro" value="premiados"><span>Premiados</span></label>
        </div>
        <label class="visualmente-oculto" for="orden">Ordenar</label>
        <select id="orden" style="width:auto"><option value="reciente">Más recientes</option><option value="numero">Por número</option><option value="premio">Por premio</option><option value="etiqueta">Por etiqueta</option></select>
        <button class="boton boton--linea boton--peque" id="notificar" type="button"></button>
        <button class="boton boton--linea boton--peque" id="exportar" type="button">Descargar CSV</button>
      </div>
    </div>
    <div id="lista"></div>
  </div></section>`;

  const form = $('#alta');
  soloCifras($('#alta-num'));
  const tipoActual = () => form.tipo.value;
  $$('input[name=tipo]', form).forEach((r) => r.addEventListener('change', () => {
    $$('[data-solo]', form).forEach((el) => el.classList.toggle('oculto', el.dataset.solo !== tipoActual()));
  }));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = $('#alta-error'); err.textContent = '';
    const datos = {
      numero: form.numero.value, tipo: tipoActual(), cantidad: form.cantidad.value,
      jugado: form.jugado.value, pagado: form.pagado.value || form.jugado.value, etiqueta: form.etiqueta.value,
    };
    if (datos.numero.length !== 5) { err.textContent = 'Escribe las cinco cifras del número, incluidos los ceros de la izquierda.'; form.numero.focus(); return; }
    const repetido = S.decimos.find((d) => d.numero === datos.numero && d.tipo === datos.tipo && d.etiqueta === datos.etiqueta.trim());
    if (repetido && !confirm(`Ya tienes el ${datos.numero} apuntado con esa etiqueta. ¿Guardarlo otra vez?`)) return;
    try {
      const r = await api('/api/decimos', { method: 'POST', body: datos });
      S.decimos = r.decimos;
      aviso(`Número ${datos.numero} guardado.`, 'ok');
      form.numero.value = ''; form.jugado.value = ''; form.pagado.value = ''; form.cantidad.value = 1;
      form.numero.focus();
      pintar();
    } catch (e) { err.textContent = e.message; }
  });

  $('#lote').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = $('#lote-error'); err.textContent = '';
    const lineas = ev.target.lote.value.split(/\n|;/).map((l) => l.trim()).filter(Boolean);
    const lote = lineas.map((l) => { const [n, c] = l.split(/[\s,x×]+/); return { numero: n, tipo: 'decimo', cantidad: c || 1 }; });
    if (!lote.length) { err.textContent = 'Pega al menos un número.'; return; }
    try {
      const r = await api('/api/decimos', { method: 'POST', body: { lote } });
      S.decimos = r.decimos; ev.target.lote.value = '';
      aviso(`${lote.length} números guardados.`, 'ok'); pintar();
    } catch (e) { err.textContent = e.message; }
  });

  $$('input[name=filtro]').forEach((r) => r.addEventListener('change', () => { filtro = r.value; pintar(); }));
  $('#orden').addEventListener('change', (ev) => { orden = ev.target.value; pintar(); });
  $('#exportar').addEventListener('click', exportarCSV);
  const btnNot = $('#notificar');
  const pintarNot = () => { btnNot.textContent = localStorage.getItem('ctl_notificar') === '1' ? 'Avisos activados' : 'Avisarme si me toca'; };
  pintarNot();
  btnNot.addEventListener('click', async () => {
    if (localStorage.getItem('ctl_notificar') === '1') { localStorage.removeItem('ctl_notificar'); pintarNot(); return; }
    if (!('Notification' in window)) { aviso('Este navegador no permite avisos. Deja esta página abierta y verás el premio aquí.'); return; }
    const p = await Notification.requestPermission();
    if (p === 'granted') { localStorage.setItem('ctl_notificar', '1'); aviso('Te avisaremos mientras tengas la web abierta en este navegador.', 'ok'); }
    else aviso('Has bloqueado los avisos. Puedes permitirlos en los ajustes del navegador.');
    pintarNot();
  });

  $('#lista').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-accion]');
    if (!b) return;
    const d = S.decimos.find((x) => x.id === b.dataset.id);
    if (!d) return;
    if (b.dataset.accion === 'borrar') {
      if (!confirm(`¿Quitar el ${d.numero} de tu lista?`)) return;
      try { S.decimos = (await api(`/api/decimos/${d.id}`, { method: 'DELETE' })).decimos; aviso(`Número ${d.numero} quitado.`); pintar(); } catch (e) { aviso(e.message, 'error'); }
    }
    if (b.dataset.accion === 'editar') editarDecimo(d, pintar);
  });

  function pintar() {
    const t = totales();
    $('#resumen').innerHTML = `<dl class="resumen ${t.premiados ? 'resumen--ganador' : ''}" style="margin:0">
      <div><dt>Has jugado</dt><dd>${euros(t.jugado, 2)}</dd></div>
      <div><dt>Premios</dt><dd class="${t.bruto ? 'positivo' : ''}">${euros(t.bruto, 2)}</dd></div>
      <div><dt>Cobras tras Hacienda</dt><dd class="${t.neto ? 'positivo' : ''}">${euros(t.neto, 2)}</dd></div>
      <div><dt>Balance (cobras − pagaste)</dt><dd class="${t.balance > 0 ? 'positivo' : ''}">${t.balance > 0 ? '+' : ''}${euros(t.balance, 2)}</dd></div>
    </dl>`;
    $('#etiquetas').innerHTML = [...new Set(S.decimos.map((d) => d.etiqueta).filter(Boolean))].map((e) => `<option value="${esc(e)}">`).join('');

    let lista = S.decimos.map((d) => ({ d, p: premioDe(d.numero) }));
    if (filtro === 'premiados') lista = lista.filter((x) => x.p.billete > 0);
    const ord = {
      reciente: (a, b) => (a.d.creado < b.d.creado ? 1 : -1),
      numero: (a, b) => a.d.numero.localeCompare(b.d.numero),
      premio: (a, b) => b.p.billete - a.p.billete,
      etiqueta: (a, b) => (a.d.etiqueta || '~').localeCompare(b.d.etiqueta || '~', 'es'),
    }[orden];
    lista.sort(ord);
    if (!S.decimos.length) {
      $('#lista').innerHTML = '<div class="vacio"><h3>Aún no hay números</h3><p>Escribe arriba el número de tu primer décimo o participación. Lo comprobaremos solos el día del sorteo.</p></div>';
      return;
    }
    if (!lista.length) { $('#lista').innerHTML = `<div class="vacio"><p>${estado() === 'pendiente' ? 'Cuando empiece el sorteo, aquí verás tus números premiados.' : 'Ninguno de tus números tiene premio por ahora.'}</p></div>`; return; }
    $('#lista').innerHTML = `<div class="decimos">${lista.map(({ d, p }) => tarjetaDecimo(d, p)).join('')}</div>`;
  }
  pintar();
  return { actualizar: pintar };
};

function tarjetaDecimo(d, p) {
  const e = estado();
  const toca = reparto(p.decimo, d.jugado);
  const premiado = p.billete > 0;
  const gordo = p.lineas.some((l) => l.clave === 'primero');
  const detalle = d.tipo === 'decimo'
    ? `${d.cantidad} ${d.cantidad === 1 ? 'décimo' : 'décimos'}. ${euros(d.jugado)}`
    : `Participación. Juegas ${euros(d.jugado, 2)}${d.pagado > d.jugado ? `, pagaste ${euros(d.pagado, 2)}` : ''}`;
  let estadoTxt;
  if (premiado) {
    estadoTxt = `<strong>${euros(toca.bruto, 2)}</strong> para ti${toca.retencion ? ` (${euros(toca.neto, 2)} tras Hacienda)` : ''}
      <ul class="desglose">${p.lineas.map((l) => `<li><span>${esc(l.nombre)}</span><span>${euros(l.billete / 10)}/déc.</span></li>`).join('')}</ul>`;
  } else if (e === 'pendiente') estadoTxt = 'Esperando al sorteo del 22 de diciembre.';
  else if (e === 'en-directo' || e === 'sin-datos') estadoTxt = 'Sin premio por ahora. Se sigue cantando.';
  else estadoTxt = 'Sin premio.';
  return `<article class="decimo ${premiado ? 'decimo--premiado' : ''} ${gordo ? 'decimo--gordo' : ''}">
    <div class="decimo__talon">${d.tipo === 'decimo' ? 'Navidad 2026' : 'Participación'}</div>
    <div class="decimo__cuerpo">
      <div class="decimo__cabeza"><span class="decimo__numero">${d.numero}</span>${d.etiqueta ? `<span class="decimo__etiqueta" title="${esc(d.etiqueta)}">${esc(d.etiqueta)}</span>` : ''}</div>
      <p class="decimo__datos">${detalle}</p>
      <div class="decimo__estado">${estadoTxt}</div>
      <div class="decimo__acciones">
        <button class="boton boton--linea boton--peque" data-accion="editar" data-id="${d.id}" type="button">Editar</button>
        <button class="boton boton--peligro boton--peque" data-accion="borrar" data-id="${d.id}" type="button" aria-label="Quitar el ${d.numero}">Quitar</button>
      </div>
    </div></article>`;
}

function editarDecimo(d, alTerminar) {
  const dlg = document.createElement('dialog');
  dlg.style.cssText = 'border:1px solid var(--linea);border-radius:12px;padding:1.5rem;max-width:420px;width:92vw';
  dlg.innerHTML = `<form method="dialog" class="pila" id="ed">
    <h3>Editar el ${d.numero}</h3>
    <label class="campo"><span>Número</span><input name="numero" class="input-numero" inputmode="numeric" maxlength="5" value="${d.numero}"></label>
    ${d.tipo === 'decimo'
      ? `<label class="campo"><span>Décimos de este número</span><input name="cantidad" type="number" min="1" max="100" value="${d.cantidad}"></label>`
      : `<label class="campo"><span>Juegas (€)</span><input name="jugado" inputmode="decimal" value="${d.jugado}"></label>
         <label class="campo"><span>Pagaste (€)</span><input name="pagado" inputmode="decimal" value="${d.pagado}"></label>`}
    <label class="campo"><span>Etiqueta</span><input name="etiqueta" maxlength="40" value="${esc(d.etiqueta)}"></label>
    <label class="campo"><span>Nota</span><input name="nota" maxlength="140" value="${esc(d.nota)}" placeholder="Quién lo tiene, dónde se compró…"></label>
    <p class="error-form" role="alert"></p>
    <div class="fila-flex"><button class="boton" value="ok">Guardar cambios</button><button class="boton boton--linea" value="cancelar" formnovalidate>Cancelar</button></div>
  </form>`;
  document.body.append(dlg);
  soloCifras(dlg.querySelector('[name=numero]'));
  dlg.showModal();
  const f = dlg.querySelector('form');
  f.addEventListener('submit', async (ev) => {
    if (ev.submitter?.value !== 'ok') return;
    ev.preventDefault();
    const datos = Object.fromEntries(new FormData(f));
    try {
      S.decimos = (await api(`/api/decimos/${d.id}`, { method: 'PUT', body: datos })).decimos;
      aviso('Cambios guardados.', 'ok'); dlg.close(); alTerminar();
    } catch (e) { f.querySelector('.error-form').textContent = e.message; }
  });
  dlg.addEventListener('close', () => dlg.remove());
}

function exportarCSV() {
  const filas = [['Número', 'Tipo', 'Décimos', 'Juegas (€)', 'Pagado (€)', 'Etiqueta', 'Nota', 'Premio al décimo (€)', 'Te corresponde (€)', 'Neto (€)']];
  S.decimos.forEach((d) => {
    const p = premioDe(d.numero); const t = reparto(p.decimo, d.jugado);
    filas.push([d.numero, d.tipo === 'decimo' ? 'Décimo' : 'Participación', d.cantidad || '', d.jugado, d.pagado, d.etiqueta, d.nota, p.decimo, t.bruto, t.neto]);
  });
  const csv = '﻿' + filas.map((f) => f.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'mis-decimos-navidad-2026.csv'; a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Comprobar un número ----------
vistas.comprobar = () => {
  main.innerHTML = `<section class="seccion"><div class="contenedor">
    <h1 style="font-size:var(--t-xl)">Comprobar un número</h1>
    <p class="entradilla">Para un décimo que tienes a mano o una participación. No hace falta cuenta.</p>
    <div class="comprobador">
      <form id="comp" autocomplete="off" class="caja">
        <label class="campo"><span>Número</span><input id="comp-n" class="input-numero" inputmode="numeric" maxlength="5" placeholder="00000" autofocus></label>
        <label class="campo"><span>Euros que juegas</span><input id="comp-j" inputmode="decimal" value="20"><small>20 € para un décimo entero. En una participación, el importe que pone «juega».</small></label>
        <div class="fila-flex"><button class="boton">Comprobar</button>${S.usuario ? '<button class="boton boton--linea" type="button" id="comp-guardar">Guardar en mis décimos</button>' : ''}</div>
        <p class="error-form" id="comp-err" role="alert"></p>
      </form>
      <div id="comp-res" aria-live="polite"></div>
    </div></div></section>`;
  const n = $('#comp-n'); soloCifras(n);
  const pintar = () => {
    const v = n.value; const j = Number(String($('#comp-j').value).replace(',', '.')) || 20;
    $('#comp-res').innerHTML = v.length === 5 ? tarjetaResultado(v, j) : '';
  };
  $('#comp').addEventListener('submit', (ev) => {
    ev.preventDefault();
    $('#comp-err').textContent = n.value.length === 5 ? '' : 'Escribe las cinco cifras del número, incluidos los ceros de la izquierda.';
    pintar();
  });
  $('#comp-guardar')?.addEventListener('click', async () => {
    if (n.value.length !== 5) { $('#comp-err').textContent = 'Escribe primero las cinco cifras.'; return; }
    const j = Number(String($('#comp-j').value).replace(',', '.')) || 20;
    const body = j % 20 === 0 ? { numero: n.value, tipo: 'decimo', cantidad: j / 20 } : { numero: n.value, tipo: 'participacion', jugado: j, pagado: j };
    try { S.decimos = (await api('/api/decimos', { method: 'POST', body })).decimos; aviso(`Número ${n.value} guardado.`, 'ok'); } catch (e) { $('#comp-err').textContent = e.message; }
  });
  return { actualizar: pintar };
};

// ---------- Premios y cobro ----------
vistas.premios = () => {
  const filas = [
    ['El Gordo', '1', 4000000], ['Segundo premio', '1', 1250000], ['Tercer premio', '1', 500000],
    ['Cuarto premio', '2', 200000], ['Quinto premio', '8', 60000], ['Pedrea', '1.794', 1000],
    ['Aproximaciones al Gordo (anterior y posterior)', '2', 20000], ['Aproximaciones al segundo', '2', 12500], ['Aproximaciones al tercero', '2', 9600],
    ['Centenas del 1.º, 2.º, 3.º y de los dos 4.º', '99 por premio', 1000],
    ['Dos últimas cifras del 1.º, 2.º y 3.º', '999 por premio', 1000], ['Reintegro (última cifra del Gordo)', '9.999', 200],
  ];
  main.innerHTML = `<section class="seccion"><div class="contenedor">
    <h1 style="font-size:var(--t-xl)">Premios y cómo cobrarlos</h1>
    <p class="entradilla">Cada décimo cuesta 20 € y cobra la décima parte del premio del billete. Los premios se suman: un número puede llevarse centena, terminación y reintegro a la vez.</p>
    <div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Premio</th><th>Números</th><th class="cifra">Al décimo</th><th class="cifra">A la serie (10 décimos)</th></tr></thead>
      <tbody>${filas.map((f) => `<tr><td>${f[0]}</td><td>${f[1]}</td><td class="cifra">${euros(f[2] / 10)}</td><td class="cifra">${euros(f[2])}</td></tr>`).join('')}</tbody>
    </table></div>
  </div></section>
  <section class="seccion"><div class="contenedor dos-col">
    <div>
      <h2>Lo que se queda Hacienda</h2>
      <p>Los primeros <strong>40.000 € de cada décimo</strong> están exentos. Del resto, se retiene un <strong>20 %</strong> en el momento del cobro, así que no tienes que pagarlo después.</p>
      <p>En una participación, la exención es proporcional a lo que juegas: si juegas 5 € (la cuarta parte de un décimo), tienes 10.000 € exentos.</p>
      <div class="tabla-scroll"><table class="tabla"><thead><tr><th>Premio al décimo</th><th class="cifra">Retención</th><th class="cifra">Cobras</th></tr></thead><tbody>
      ${[400000, 125000, 50000, 20000, 6000].map((x) => { const t = reparto(x, 20); return `<tr><td>${euros(x)}</td><td class="cifra">${euros(t.retencion)}</td><td class="cifra">${euros(t.neto)}</td></tr>`; }).join('')}
      </tbody></table></div>
    </div>
    <div>
      <h2>Dónde y cuándo cobrar</h2>
      <p><strong>Hasta 2.000 € al décimo:</strong> en cualquier administración de lotería, con el décimo físico.</p>
      <p><strong>Más de 2.000 €:</strong> en las entidades bancarias colaboradoras de Loterías y Apuestas del Estado. Lleva el décimo y tu DNI.</p>
      <p><strong>Décimos comprados en la web oficial:</strong> los premios se ingresan en tu cuenta de jugador; para los de más de 2.000 € te piden una cuenta bancaria.</p>
      <p><strong>Participaciones:</strong> se cobran donde indica la papeleta (la asociación, el bar o la entidad que la emitió).</p>
      <p><strong>Plazo:</strong> tres meses desde el día siguiente al sorteo. Pasado ese tiempo, el premio caduca.</p>
    </div>
  </div></section>
  <section class="seccion"><div class="contenedor">
    <h2>Preguntas frecuentes</h2>
    <details><summary>¿Estos resultados son oficiales?</summary><p>No. La web toma los resultados de fuentes públicas que se actualizan durante el sorteo. La única lista válida para cobrar es la oficial de Loterías y Apuestas del Estado, que se publica al terminar. Comprueba siempre allí antes de cobrar o tirar un décimo.</p></details>
    <details><summary>¿Por qué un número cambia de premio durante el sorteo?</summary><p>Porque los premios derivados (aproximaciones, centenas, terminaciones y reintegro) solo se conocen cuando sale el premio mayor del que dependen. Hasta que no se canta el Gordo, nadie sabe qué números tienen reintegro.</p></details>
    <details><summary>¿Cómo apunto una participación?</summary><p>Elige «Participación» y escribe lo que juegas (aparece en la papeleta, por ejemplo «juega 4 €») y lo que pagaste (por ejemplo 5 €, si incluye un donativo). Calculamos el premio sobre lo que juegas y el balance sobre lo que pagaste.</p></details>
    <details><summary>¿Necesito tener la web abierta?</summary><p>Para recibir el aviso en el navegador, sí: mantén la pestaña abierta durante el sorteo. Si entras más tarde, tus números ya estarán comprobados.</p></details>
    <details><summary>¿Qué hago si me toca un premio grande?</summary><p>Firma el décimo por detrás, hazle una foto por las dos caras, guárdalo en un lugar seguro y acude a una entidad bancaria colaboradora. Si es un décimo compartido, conviene ir juntos al banco para que el premio se reparta entre todos y cada uno tribute por su parte.</p></details>
    <details><summary>¿Qué datos guardáis?</summary><p>Tu nombre, tu correo y los números que apuntas. La contraseña se guarda cifrada. Puedes descargar tus números o borrar la cuenta desde «Mi cuenta».</p></details>
  </div></section>`;
  return {};
};

// ---------- Acceso ----------
function vistaAcceso(modo) {
  if (S.usuario) { location.hash = '#/mis-decimos'; return null; }
  const volver = new URLSearchParams(location.hash.split('?')[1] || '').get('volver') || 'mis-decimos';
  const registro = modo === 'registro';
  main.innerHTML = `<div class="contenedor"><div class="acceso">
    <h1 style="font-size:var(--t-xl)">${registro ? 'Crea tu cuenta' : 'Entra en tu cuenta'}</h1>
    <p class="entradilla">${registro ? 'Gratis. Solo para guardar tus números y comprobarlos por ti.' : 'Tus números te están esperando.'}</p>
    <form id="acc" novalidate>
      ${registro ? '<label class="campo"><span>Nombre</span><input name="nombre" autocomplete="name" required></label>' : ''}
      <label class="campo"><span>Correo electrónico</span><input name="email" type="email" autocomplete="email" required></label>
      <label class="campo"><span>Contraseña</span><input name="password" type="password" autocomplete="${registro ? 'new-password' : 'current-password'}" required minlength="8">${registro ? '<small>Mínimo 8 caracteres.</small>' : ''}</label>
      ${registro ? '<label class="fila-flex peque" style="flex-wrap:nowrap;align-items:flex-start"><input type="checkbox" name="mayor" style="width:auto;min-height:0;margin-top:.2rem"> <span>Soy mayor de 18 años y acepto que se guarden mis números para comprobarlos.</span></label>' : ''}
      <p class="error-form" id="acc-err" role="alert"></p>
      <button class="boton">${registro ? 'Crear mi cuenta' : 'Entrar'}</button>
    </form>
    <p class="acceso__cambio">${registro ? '¿Ya tienes cuenta? <a href="#/entrar">Entra</a>' : '¿Aún no tienes cuenta? <a href="#/registro">Créala en un minuto</a>'}</p>
    ${registro ? '' : '<p class="acceso__cambio">¿Has olvidado la contraseña? Pide a la administración de la web que te la restablezca.</p>'}
  </div></div>`;
  $('#acc').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target; const err = $('#acc-err'); err.textContent = '';
    if (registro && !f.mayor.checked) { err.textContent = 'Marca la casilla para confirmar que eres mayor de edad.'; return; }
    const b = f.querySelector('button'); b.disabled = true;
    try {
      const body = { email: f.email.value, password: f.password.value, ...(registro ? { nombre: f.nombre.value } : {}) };
      const r = await api(`/api/auth/${registro ? 'registro' : 'entrar'}`, { method: 'POST', body });
      guardarToken(r.token); S.usuario = r.usuario;
      await cargarDecimos();
      pintarSesion();
      aviso(registro ? `Bienvenido, ${r.usuario.nombre}. Apunta tu primer número.` : `Hola de nuevo, ${r.usuario.nombre}.`, 'ok');
      location.hash = `#/${volver}`;
    } catch (e) { err.textContent = e.message; b.disabled = false; }
  });
  return {};
}
vistas.entrar = () => vistaAcceso('entrar');
vistas.registro = () => vistaAcceso('registro');

// ---------- Mi cuenta ----------
vistas.cuenta = () => {
  if (!S.usuario) { location.hash = '#/entrar?volver=cuenta'; return null; }
  main.innerHTML = `<section class="seccion"><div class="contenedor" style="max-width:760px">
    <h1 style="font-size:var(--t-xl)">Mi cuenta</h1>
    <div class="caja"><h3>Tus datos</h3>
      <form id="perfil" class="pila"><label class="campo"><span>Nombre</span><input name="nombre" value="${esc(S.usuario.nombre)}"></label>
      <p class="texto-gris" style="margin:0">Correo: ${esc(S.usuario.email)}</p>
      <div><button class="boton">Guardar nombre</button></div><p class="error-form" role="alert"></p></form></div>
    <div class="caja"><h3>Cambiar la contraseña</h3>
      <form id="pass" class="pila">
        <label class="campo"><span>Contraseña actual</span><input name="actual" type="password" autocomplete="current-password"></label>
        <label class="campo"><span>Nueva contraseña</span><input name="nueva" type="password" autocomplete="new-password" minlength="8"><small>Al cambiarla se cierran tus sesiones en otros dispositivos.</small></label>
        <div><button class="boton">Cambiar contraseña</button></div><p class="error-form" role="alert"></p></form></div>
    <div class="caja"><h3>Tus números</h3><p class="texto-gris">Tienes ${S.decimos.length} números guardados.</p><button class="boton boton--linea" id="csv">Descargar CSV</button></div>
    <div class="caja"><h3>Borrar la cuenta</h3><p class="texto-gris">Se borran tu cuenta y todos tus números. No se puede deshacer.</p><button class="boton boton--peligro" id="borrar">Borrar mi cuenta</button></div>
  </div></section>`;
  $('#perfil').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const e = ev.target.querySelector('.error-form'); e.textContent = '';
    try { S.usuario = (await api('/api/auth/perfil', { method: 'PUT', body: { nombre: ev.target.nombre.value } })).usuario; pintarSesion(); aviso('Nombre guardado.', 'ok'); } catch (x) { e.textContent = x.message; }
  });
  $('#pass').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = ev.target; const e = f.querySelector('.error-form'); e.textContent = '';
    try { const r = await api('/api/auth/password', { method: 'PUT', body: { actual: f.actual.value, nueva: f.nueva.value } }); guardarToken(r.token); f.reset(); aviso('Contraseña cambiada.', 'ok'); } catch (x) { e.textContent = x.message; }
  });
  $('#csv').addEventListener('click', exportarCSV);
  $('#borrar').addEventListener('click', async () => {
    if (!confirm('¿Seguro que quieres borrar tu cuenta y todos tus números?')) return;
    try { await api('/api/auth/cuenta', { method: 'DELETE' }); cerrarSesion(false); aviso('Cuenta borrada.'); location.hash = '#/'; } catch (x) { aviso(x.message, 'error'); }
  });
  return {};
};

// ---------- Administración ----------
vistas.admin = () => {
  if (!S.usuario?.admin) { location.hash = '#/'; return null; }
  main.innerHTML = '<section class="seccion"><div class="contenedor"><h1 style="font-size:var(--t-xl)">Administración</h1><div id="adm" class="carga">Cargando…</div></div></section>';
  const cargar = async () => {
    let d;
    try { d = await api('/api/admin/estado'); } catch (e) { $('#adm').textContent = e.message; return; }
    const r = d.ajustes.manual?.resultados || resultadosVacios();
    const modo = d.ajustes.modo;
    const inp = (name, val, label) => `<label class="campo"><span>${label}</span><input name="${name}" class="input-numero" style="font-size:1.4rem" inputmode="numeric" maxlength="5" value="${val || ''}"></label>`;
    $('#adm').className = 'pila';
    $('#adm').innerHTML = `
      <div class="caja"><h3>De dónde salen los resultados</h3>
        <form id="modo" class="pila">
          <label class="opcion"><input type="radio" name="modo" value="auto" style="width:auto;min-height:0" ${modo === 'auto' ? 'checked' : ''}> <span><strong>Automático.</strong> Se consultan las fuentes públicas cada pocos segundos desde las 9:00 del 22 de diciembre. Es el modo para el día del sorteo.</span></label>
          <label class="opcion"><input type="radio" name="modo" value="manual" style="width:auto;min-height:0" ${modo === 'manual' ? 'checked' : ''}> <span><strong>Manual.</strong> Los premios que escribas abajo. Úsalo si las fuentes fallan el día del sorteo.</span></label>
          <label class="opcion"><input type="radio" name="modo" value="simulacion" style="width:auto;min-height:0" ${modo === 'simulacion' ? 'checked' : ''} ${d.ajustes.simulacion ? '' : 'disabled'}> <span><strong>Simulación.</strong> Un sorteo inventado para probar la web antes del día 22.</span></label>
          <div><button class="boton">Guardar modo</button></div>
        </form>
        <p class="peque texto-gris" style="margin:.8rem 0 0">Fuente oficial SELAE: ${d.entorno.selae ? `activada (id ${esc(d.entorno.selae)})` : 'sin configurar (variable SELAE_ID_SORTEO)'}. Administradores: ${d.entorno.adminEmails ? 'por ADMIN_EMAILS' : 'el primer usuario registrado'}.</p>
      </div>

      <div class="caja"><h3>Probar con una simulación</h3>
        <p class="texto-gris">Crea un sorteo inventado que se va cantando poco a poco, como el de verdad. Todos los usuarios verán el aviso de simulación.</p>
        <form id="sim" class="fila-flex">
          <label class="campo" style="max-width:200px"><span>Duración (minutos)</span><input name="duracion" type="number" min="1" max="240" value="15"></label>
          <label class="fila-flex peque" style="align-self:center"><input type="checkbox" name="incluir" style="width:auto;min-height:0" checked> Que salgan premiados algunos de mis números</label>
          <button class="boton boton--oro" style="align-self:end">Empezar simulación</button>
        </form>
        ${d.ajustes.simulacion ? `<p class="peque texto-gris" style="margin:.6rem 0 0">Última simulación: empezó ${fmtFecha(new Date(d.ajustes.simulacion.inicio).toISOString())}, dura ${Math.round(d.ajustes.simulacion.duracionMs / 60000)} min.</p>` : ''}
      </div>

      <div class="caja"><h3>Resultados a mano</h3>
        <form id="manual" class="pila" autocomplete="off">
          <div class="panel-alta__extra">${inp('primero', r.primero, 'El Gordo')}${inp('segundo', r.segundo, 'Segundo')}${inp('tercero', r.tercero, 'Tercero')}${inp('c1', r.cuartos[0], 'Cuarto')}${inp('c2', r.cuartos[1], 'Cuarto')}</div>
          <div class="panel-alta__extra">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => inp(`q${i}`, r.quintos[i], 'Quinto')).join('')}</div>
          <label class="campo"><span>Pedrea (${r.pedrea.length} de ${TOTAL_PEDREA})</span><textarea name="pedrea" placeholder="Pega los números separados por espacios, comas o saltos de línea">${r.pedrea.join(' ')}</textarea></label>
          <label class="campo" style="max-width:260px"><span>Estado</span><select name="estado">
            ${['en-directo', 'provisional', 'oficial'].map((e) => `<option value="${e}" ${d.ajustes.manual?.estado === e ? 'selected' : ''}>${{ 'en-directo': 'En directo', provisional: 'Terminado, lista provisional', oficial: 'Lista oficial' }[e]}</option>`).join('')}
          </select></label>
          <div class="fila-flex"><button class="boton">Publicar resultados</button><span class="peque texto-gris">Al publicar, el modo pasa a «Manual».</span></div>
          <p class="error-form" role="alert"></p>
        </form>
      </div>

      <div class="caja"><h3>Usuarios (${d.usuarios.length})</h3>
        <p class="texto-gris">${d.totalNumeros} números guardados; ${euros(d.totalJugado, 2)} jugados en total.</p>
        <div class="tabla-scroll"><table class="tabla"><thead><tr><th>Nombre</th><th>Correo</th><th>Alta</th><th class="cifra">Números</th><th></th></tr></thead><tbody>
        ${d.usuarios.map((u) => `<tr><td>${esc(u.nombre)}</td><td>${esc(u.email)}</td><td>${fmtFecha(u.creado)}</td><td class="cifra">${u.numeros}</td><td><button class="boton boton--linea boton--peque" data-reset="${u.id}" data-nombre="${esc(u.nombre)}">Nueva contraseña</button></td></tr>`).join('')}
        </tbody></table></div>
      </div>`;

    $$('#manual .input-numero').forEach(soloCifras);
    $('#modo').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try { await api('/api/admin/modo', { method: 'PUT', body: { modo: ev.target.modo.value } }); aviso('Modo guardado.', 'ok'); await cargarResultados(); cargar(); } catch (e) { aviso(e.message, 'error'); }
    });
    $('#sim').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const incluir = ev.target.incluir.checked ? S.decimos.map((x) => x.numero).sort(() => Math.random() - .5).slice(0, 4) : [];
      try { await api('/api/admin/simulacion', { method: 'POST', body: { duracion: ev.target.duracion.value, incluir } }); aviso('Simulación en marcha.', 'ok'); await cargarResultados(); location.hash = '#/directo'; } catch (e) { aviso(e.message, 'error'); }
    });
    $('#manual').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target; const v = (n) => f[n].value || null;
      const resultados = {
        primero: v('primero'), segundo: v('segundo'), tercero: v('tercero'),
        cuartos: [v('c1'), v('c2')].filter(Boolean), quintos: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => v(`q${i}`)).filter(Boolean),
        pedrea: f.pedrea.value.split(/[^\d]+/).filter((x) => x.length > 0 && x.length <= 5),
      };
      const todos = [resultados.primero, resultados.segundo, resultados.tercero, ...resultados.cuartos, ...resultados.quintos].filter(Boolean);
      if (todos.some((x) => x.length !== 5)) { f.querySelector('.error-form').textContent = 'Cada premio debe tener 5 cifras.'; return; }
      if (new Set(todos).size !== todos.length) { f.querySelector('.error-form').textContent = 'Hay un número repetido entre los premios mayores.'; return; }
      try { await api('/api/admin/manual', { method: 'PUT', body: { resultados, estado: f.estado.value } }); aviso('Resultados publicados.', 'ok'); await cargarResultados(); cargar(); } catch (e) { f.querySelector('.error-form').textContent = e.message; }
    });
    $('#adm').addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-reset]'); if (!b) return;
      if (!confirm(`¿Crear una contraseña nueva para ${b.dataset.nombre}?`)) return;
      try { const r = await api('/api/admin/reiniciar-password', { method: 'POST', body: { id: b.dataset.reset } }); prompt('Contraseña temporal. Pásasela y que la cambie en «Mi cuenta»:', r.temporal); } catch (e) { aviso(e.message, 'error'); }
    });
  };
  cargar();
  return {};
};

// ============ Navegación ============
function pintarSesion() {
  const el = $('#nav-sesion');
  el.innerHTML = S.usuario
    ? `${S.usuario.admin ? '<a href="#/admin" data-ruta="admin">Admin</a>' : ''}<a href="#/cuenta" data-ruta="cuenta">Mi cuenta</a><button class="boton boton--claro boton--peque" id="salir" type="button">Salir</button>`
    : '<a href="#/entrar" data-ruta="entrar">Entrar</a><a class="boton boton--oro boton--peque" href="#/registro">Crear cuenta</a>';
  $('#salir')?.addEventListener('click', () => cerrarSesion());
  marcarRuta();
}

function marcarRuta() {
  const ruta = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'inicio';
  $$('.nav a[data-ruta]').forEach((a) => (a.dataset.ruta === ruta ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
}

function render() {
  S.vista?.salir?.();
  const ruta = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'inicio';
  const vista = vistas[ruta] || vistas.inicio;
  S.vista = vista() || null;
  marcarRuta();
  $('#nav').classList.remove('abierto');
  $('.menu-boton').setAttribute('aria-expanded', 'false');
}

async function cargarDecimos() {
  if (!S.token) return;
  try { S.decimos = (await api('/api/decimos')).decimos; } catch { S.decimos = []; }
}

async function iniciar() {
  $('.menu-boton').addEventListener('click', (ev) => {
    const abierto = $('#nav').classList.toggle('abierto');
    ev.currentTarget.setAttribute('aria-expanded', String(abierto));
  });
  window.addEventListener('hashchange', () => { render(); main.focus({ preventScroll: true }); scrollTo(0, 0); });
  if (S.token) {
    try { S.usuario = (await api('/api/auth/yo')).usuario; await cargarDecimos(); } catch { /* token caducado */ }
  }
  pintarSesion();
  await cargarResultados();
  render();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cargarResultados(); });
}

main.innerHTML = '<div class="contenedor carga">Cargando…</div>';
iniciar();
