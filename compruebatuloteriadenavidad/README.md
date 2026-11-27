# compruebatuloteriadenavidad

Web para apuntar tus décimos y participaciones y ver en directo, el **martes 22 de diciembre de 2026**, qué números tienes premiados y cuánto cobras.

## Qué incluye

- **Registro y acceso** con correo y contraseña (contraseñas cifradas con scrypt y sesiones firmadas, sin servicios externos).
- **Mis décimos**: décimos y participaciones (juegas / pagaste), etiquetas (trabajo, familia, peña…), notas, alta de varios números a la vez, filtros, orden y descarga en CSV.
- **En directo**: los 13 premios mayores ensartados en su alambre según salen, el contador de la pedrea, un minuto a minuto y tus números premiados. Se actualiza solo (cada 12 s durante el sorteo).
- **Avisos**: un aviso y confeti cuando a uno de tus números le toca algo, y una notificación del navegador si la activas.
- **Cálculo real**: premio al décimo, lo que te corresponde por lo que juegas y la retención de Hacienda (20 % por encima de 40.000 € por décimo, proporcional en participaciones).
- **Comprobar un número** sin registrarse.
- **Premios y cobro**: tabla de premios, impuestos, dónde y cuándo cobrar y preguntas frecuentes.
- **Mi cuenta**: cambiar el nombre y la contraseña, descargar los números y borrar la cuenta.
- **Administración**: modo de resultados (automático, manual o simulación), alta de resultados a mano, simulación de sorteo para probar, lista de usuarios y restablecer contraseñas.

## Publicar en Netlify

1. Sube esta carpeta a un repositorio nuevo de GitHub (por ejemplo `compruebatuloteriadenavidad`).
2. En Netlify: **Add new site → Import an existing project** y elige el repositorio. No hace falta tocar la configuración de build: viene en `netlify.toml`.
3. En **Site configuration → Environment variables** añade:
   - `ADMIN_EMAILS`: tu correo (o varios separados por comas). Si no lo pones, el primer usuario que se registre será el administrador.
   - `AUTH_SECRET` (recomendado): una cadena larga aleatoria. Si no lo pones, se genera una sola vez y se guarda.
4. Cambia el nombre del sitio a `compruebatuloteriadenavidad` en **Site configuration → Change site name**.
5. Regístrate en la web con el correo de `ADMIN_EMAILS` y entra en **Admin**.

Los datos (usuarios, números y ajustes) se guardan en **Netlify Blobs**, incluido en tu plan. No hay base de datos que configurar.

## Antes del 22 de diciembre: pruébalo

En **Admin → Probar con una simulación**, elige una duración (por ejemplo 10 minutos) y pulsa «Empezar simulación». Se inventa un sorteo completo que se va cantando poco a poco; si marcas la casilla, algunos de tus números saldrán premiados para que veas los avisos. Todos los usuarios ven un aviso de que es una simulación.

**Muy importante:** el día 21 vuelve a poner el modo en **Automático**.

## El día del sorteo: de dónde salen los resultados

En modo automático, desde las 9:00 la web prueba estas fuentes y se queda con la más completa:

1. **Loterías y Apuestas del Estado** (`premioDecimoWeb`), solo si defines `SELAE_ID_SORTEO` con el identificador del sorteo de Navidad 2026. SELAE no tiene API pública y a veces bloquea las consultas automáticas.
2. **Lista completa en formato El País** (`api-loteria.pabloclementeperez.com`), con todos los números premiados. Se puede cambiar con la variable `FUENTE_LISTA_URL`.
3. **API histórica de El País** (`LoteriaNavidadPremiados?n=resumen`), con los 13 premios mayores; la pedrea se consulta número a número para los números de cada usuario.

La web descarta los datos del año anterior (comprueba la fecha y que el Gordo no sea el de 2025) y guarda una caché de 10 segundos para no saturar las fuentes.

Si ninguna responde, cambia a **Manual** en Admin y escribe los premios según los cantan en la tele: aproximaciones, centenas, terminaciones y reintegros se calculan solos. La pedrea puedes pegarla cuando se publique la lista.

## Probar en tu ordenador (opcional)

```bash
mkdir -p node_modules/@netlify && cp -r dev/blobs-local node_modules/@netlify/blobs
node dev/servidor.mjs   # http://localhost:8888
```

`dev/servidor.mjs` sirve la web y las funciones con un almacén local en `dev/.datos`. Para usar el entorno oficial: `npm i -g netlify-cli && netlify dev`.

## Estructura

```
public/            Web (HTML, CSS y JavaScript sin dependencias)
  js/motor.js      Reglas de premios del Sorteo de Navidad (se usa también en el servidor)
netlify/functions/ auth, decimos, resultados y admin
dev/               Servidor y almacén de pruebas en local
```

Los resultados de la web son orientativos. La única lista válida para cobrar es la oficial de Loterías y Apuestas del Estado.
