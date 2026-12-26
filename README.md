# GitHub Pages de DaniiPR

Sitio publicado con GitHub Pages para la PWA **Estimador de Rieles Solares**.

## URL esperada

Cuando GitHub Pages esté activo (el repositorio debe llamarse `DaniiPR.github.io`), la app debe abrir en:

```text
https://daniipr.github.io/
```

## Archivos principales

- `index.html`: pantalla principal de la app.
- `styles.css`: estilos responsive para PC y Android.
- `app.js`: cálculos de rieles, cortes, splices, patas y persistencia local.
- `manifest.webmanifest`: configuración PWA para instalar en Android.
- `service-worker.js`: cache offline básico.
- `icon.svg`: icono de la app.

## Publicar cambios

```bash
git add .
git commit -m "Add solar rail estimator PWA"
git push origin main
```

En GitHub, revisa **Settings → Pages** y confirma que el source sea `Deploy from a branch`, rama `main`, carpeta `/root`.
## Planificador de misiones Mini 4 Pro

`mini4pro/` es el planificador web de misiones Map y Orbit para el DJI Mini 4 Pro, el compañero de PC de la
app Mini4Pro. Se abre en `https://daniipr.github.io/mini4pro/`. Las misiones se sincronizan con la rama
`misiones` del repositorio privado `DaniiPR/mini4pro-app` usando un token que queda solo en el navegador.

`mini4pro/ppk.html` junta el registro de fotos de la app (Registros de vuelo > Compartir > Fotos para PPK) con el
archivo `.pos` de un receptor GNSS (RTKLIB o Emlid Studio) y da la posición corregida de cada foto en CSV (Pix4D,
Metashape) o `geo.txt` (WebODM). Todo se calcula en el navegador.

`mini4pro/gcp.html` busca en las fotos del dron los blancos circulares codificados de 12 bits (los de Metashape), dice
cuál es cada uno y en qué píxel está, y da el `gcp_list.txt` de WebODM y un CSV. También imprime los blancos al tamaño
que pide la altura de vuelo. Las fotos no salen del navegador. Al escoger o arrastrar una carpeta entran también las de
sus subcarpetas, en JPG o PNG (los cuadros de un video); una foto copiada en dos carpetas entra una sola vez.

Cada lectura lleva una confianza: lo bien que se ve el blanco en la foto (`evidence` en `cct.js`) más lo que se sabe del
trabajo (`weighReadings` en `gcp-photos.js`): los números que se usan, la forma según el ángulo de la cámara, el tamaño de
los demás y el sitio. Con 90 % o más se usa, con menos de 15 % se descarta y lo del medio se pregunta. Los números que se
usan los escribe la persona en la página; sin escribirlos valen los 161. Cada sitio se juzga por su
cuenta (`judgeWork`): si las coordenadas o parte de las fotos son de otro trabajo, se avisa una vez y no se mezclan.
El sitio pesa poco: con el GPS y la brújula del dron, sin alinear las fotos, se equivoca por cientos de píxeles. Por eso no
aprueba ni descarta solo, y la página no dice dónde «debería» verse un blanco que no encontró.

`mini4pro/hyperlapse.html` arma un video acelerado con las fotos de una órbita o de unos waypoints de hyperlapse: las
ordena, quita el temblor y los saltos de luz, y da un MP4 en 1080p o 4K. El video lo hace el propio navegador
(WebCodecs) y lo escribe mp4-muxer (`mini4pro/vendor/`, licencia MIT). Las fotos no salen del navegador.

`mini4pro/modelo.html` abre un modelo 3D del vuelo (el GLB con textura que exporta Metashape), marca los techos de la
propiedad y sigue el sol de todo el año: dice cuánto sol directo pierde el techo, qué árbol, casa o poste se lo quita y hasta
dónde debe llegar el modelo. Da un GLB con cada objeto en su propia malla, para Solar Designer, y un plano en PNG. El modelo
no sale del navegador: la cuenta (`shade.js`, `bvh.js`) corre en la tarjeta gráfica con WebGPU (`bvh-gpu.js`) y, si no hay, en
el procesador con menos puntos. Los triángulos los reduce meshoptimizer (`mini4pro/vendor/`, licencia MIT). Solo cuenta lo que
sale en el modelo: las nubes, los cables y lo que quede fuera no están.

Pruebas: `node --test mini4pro/test/planner.test.mjs mini4pro/test/sync.test.mjs mini4pro/test/ppk.test.mjs`
(o `node --test mini4pro/test/*.mjs` para todas; con `BLANCOS_TODO=1` prueba los 161 blancos en los 12 giros, unos dos minutos)
