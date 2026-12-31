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

La vista previa del vuelo en 3D (`view3d.js`, el mismo archivo en la web y en la app) enseña también los edificios y los árboles de
alrededor en Puerto Rico. Salen del LiDAR del USGS volado entre diciembre de 2023 y marzo de 2025, que es gratis y del dominio
público: `lidar-source.js` lee solo el pedazo que hace falta, directo de donde lo publica el USGS, y `surroundings.js` (sin DOM) saca
las casas, con sus paredes y la altura de su techo, y las copas. El vuelo se ve enseguida y los edificios llegan unos segundos después,
de 5 a 10 MB la primera vez. Se dibujan hasta 400 m a cada lado del centro de la misión (250 m en un teléfono) y se apagan con el botón de los
edificios. **No salen postes ni cables**, ni lo que se construyó después del vuelo del LiDAR: no sirve para decidir si se puede pasar cerca de algo.
Las casas llevan la foto de satélite en el techo y un color liso en las paredes, y una marquesina abierta sale cerrada. Una ruta que
sigue el terreno se dibuja a la altura a la que vuela el dron, que usa el relieve de siempre y no el del LiDAR.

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
aprueba ni descarta solo, y sin alinear las fotos la página no dice dónde «debería» verse un blanco que no encontró.

Para eso está el paso «Blancos que faltan», que alinea las fotos en el navegador, con la tarjeta gráfica y casi todos los núcleos
del procesador (`gcp-align.js` reparte el trabajo entre hilos). Busca los detalles de cada foto (`align-features.js`), mide a qué
altura está lo que se ve, compara cada foto con sus vecinas y ajusta todas a la vez (`align.js`). Las inclinadas se comparan como
si miraran hacia abajo. Buscar y comparar los detalles lo hace la tarjeta (`align-gpu.js`), abierta una sola vez para todos los
hilos (`align-card.js`); sin WebGPU, o si falla, sigue el procesador. El ajuste final se reparte entre hilos. Con eso sabe a un
par de píxeles dónde cae cada blanco: lo busca en las fotos donde no se leyó, pasa a revisión las lecturas que quedan en otro
sitio y dice dónde hay uno que no se ve claro. El lente del Mini 4 Pro ya está medido (`LENSES`), porque en un vuelo que solo mira
hacia abajo el foco no se puede medir. La nube ligera de puntos se ve en 3D y se descarga en PLY.

Alineado solo con el GPS del dron, un modelo sale inclinado hasta 2 cm por metro, porque la altura del GPS se corre durante el
vuelo. `level.js` lo pone a nivel con los ángulos que midió el gimbal: usa las fotos que miran hacia abajo cuando el gimbal ya se
asentó después de cada vuelta, y descuenta el error fijo de la cámara. Contra blancos medidos con RTK quedan unos 2 mm por metro.

También ubica las que no traen GPS, como los cuadros PNG sacados de un video en órbita (`align-locate.js`). Cada una se endereza como
si mirara hacia abajo, se compara con los puntos de las fotos ya alineadas y de ahí sale de dónde se tomó; después se ajustan todas
juntas, cada clase de cámara con su propio lente. Si dañan lo que ya estaba bien, se dejan fuera. En la vista 3D cada cámara es una
pirámide que se abre hacia donde miraba, y «Cámaras» baja la lista en un CSV: posición, altura sobre el despegue y los tres
ángulos (pitch -90 es hacia abajo). Hacen falta por lo menos cinco fotos con GPS del mismo sitio.
En esas fotos el blanco sale muy chiquito para leerlo solo, así que la página marca el sitio posible de cada uno, con su recorte,
y no cuenta como lectura hasta que se confirma a mano. No propone los que quedan tapados por algo que esté en la nube de puntos;
las hojas de un árbol a veces se le escapan.

Las páginas de blancos, sombra y splat comparten «Tus vuelos» (`flights.js`): se elige una vez la carpeta donde están todos y cada carpeta
de adentro sale como un vuelo, con su portada, cuántas fotos trae y su fecha. Al abrir uno se ven sus fotos en miniatura
(`photo-grid.js`), y se desmarcan las que no se quieran usar, una a una, varias seguidas con Mayúsculas o una carpeta entera. Las
miniaturas son las copias que ya trae cada foto del dron adentro (`photo-preview.js`), así que salen sin abrir la foto entera. Ignorar no
toca los archivos: las carpetas se abren solo para leer, y nada se copia, se mueve ni cambia de nombre.

El navegador recuerda, en IndexedDB y sin subir nada, la carpeta, el último vuelo y lo de cada uno (`flight-library.js`): las fotos
ignoradas, las carpetas que se añadieron o se quitaron y, en la página de blancos, las coordenadas, el CSV de donde salieron, la altura,
los números y el tipo de blanco (`gcp-setup.js`). Si en la carpeta del vuelo hay un CSV que parece de blancos, y es el único, lo pone solo.
Las fotos que se escogen sueltas se buscan por su nombre en la carpeta de los vuelos. Al volver, Chrome pregunta si la página puede leer la
carpeta otra vez; con «Permitir en cada visita» no lo pregunta más. Un navegador que no deja recordar carpetas (Firefox o Safari) sigue
escogiéndolas cada vez.

`mini4pro/hyperlapse.html` arma un video acelerado con las fotos de una órbita o de unos waypoints de hyperlapse: las
ordena, quita el temblor y los saltos de luz, y da un MP4 en 1080p o 4K. El video lo hace el propio navegador
(WebCodecs) y lo escribe mp4-muxer (`mini4pro/vendor/`, licencia MIT). Las fotos no salen del navegador.

`mini4pro/modelo.html` abre un modelo 3D del vuelo (el GLB con textura que exporta Metashape), marca los techos de la
propiedad y sigue el sol de todo el año: dice cuánto sol directo pierde el techo, qué árbol, casa o poste se lo quita y hasta
dónde debe llegar el modelo. Da un GLB con cada objeto en su propia malla, para Solar Designer, y un plano en PNG. El modelo
no sale del navegador: la cuenta (`shade.js`, `bvh.js`) corre en la tarjeta gráfica con WebGPU (`bvh-gpu.js`) y, si no hay, en
el procesador con menos puntos. Los triángulos los reduce meshoptimizer (`mini4pro/vendor/`, licencia MIT). Solo cuenta lo que
sale en el modelo: las nubes, los cables y lo que quede fuera no están.

El modelo se ve con sus fotos, por su forma o por alturas, con una curva cada tanto. «Sol y sombra» (`sun-panel.js`, y las cuentas en
`sun-clock.js`, sin DOM) pone el sol a la hora y el mes que se quiera con la sombra que hace sobre el modelo, corre el día solo y pinta
las horas de sol directo que recibe cada parte del techo. La hora es la del reloj del sitio si el modelo se hizo con las fotos o si la
latitud es la de Puerto Rico; si no, la solar. Con un modelo hecho en la página, «Fotos de un punto» (`point-panel.js`, `point-photos.js`)
enseña las fotos originales que mejor ven lo que se toque, sin las que lo tienen tapado, y abre cualquiera entera.

Con «Sacar los contornos» mide los techos marcados (`roof-outline.js` y `roof-lines.js`, sin DOM): el borde exterior, cada área plana hasta el pie del
pretil por dentro, con su pendiente y su altura, y lo que ocupan los tanques y las consolas. Mira el modelo desde arriba en celdas de
2 cm, pega a cada superficie lo que sigue su plano, y pone los lados rectos y a escuadra solo donde lo medido lo permite. Lo que tapa
una mata lo mira por debajo y, si no se ve, lo dice. Da un DXF en metros con las medidas de cada lado.

De ahí salen tres vistas del techo (`roof-relief.js`, sin DOM). «Contornos» enseña lo que mide cada lado. «Relieve» pinta cada área de
lo más bajo a lo más alto, con curvas de nivel desde cada centímetro. «Agua» llena el techo hasta donde el agua encuentra salida y
dice de cada charco lo hondo, los metros cuadrados y los litros. Un charco sale como dudoso si desaparece con el modelo inclinado 2 mm
por metro. Lo que tapa una mata se supone parejo. Con un modelo hecho en la página, las alturas salen de la superficie antes de aligerarla:
los triángulos grandes de la malla final suben o bajan un techo plano hasta medio centímetro. Hecho dos veces, cada vez con la mitad de
las fotos, el mismo techo se repite a unos 3 mm: los charcos caen en el mismo sitio, pero los litros son aproximados.

Los desagües que ya existen se marcan tocando el techo. Si un área con pretil no tiene ninguno, la página supone uno donde deje menos
agua, y otro en cada sitio que siga con más de 3 cm, pero solo al pie de un pretil o bordillo de hasta 60 cm que dé afuera, por donde se
puede sacar un tubo, y lo enseña como posible. En medio del techo o hacia otro techo no supone ninguno; si un área no tiene por dónde, pide marcar el
que tenga. El agua entra a la altura del piso, no a la de la curva que hace la malla al pie del pretil. Un bordillo de 2 cm o más junto a
la orilla se deja como se midió, porque aguanta el agua. En un techo casi llano los litros dependen de lo nivelado que esté el modelo: con
2.5 mm por metro de diferencia, el mismo techo pasó de 350 a 75 litros. Los blancos lo nivelan mejor.

«Plano en PDF» (`roof-plan.js`, `pdf.js`) da dos hojas a escala, en carta o tabloide, en metros o en pies y pulgadas: los contornos con
sus medidas sobre la ortofoto, y el relieve con el agua. El DXF lleva lo mismo en capas: `BORDE_EXTERIOR`, `AREA_PLANA`, `EQUIPOS`,
`CURVAS_DE_NIVEL`, `AGUA`, `DESAGUES` y `DESAGUES_POSIBLES`. «Bajar ortofoto» y «Bajar alturas (DEM)» dan el modelo visto desde arriba en GeoTIFF
(`geotiff.js`). Hecho con las fotos del dron trae su sitio en el mapa, pero con el error del GPS: en tres trabajos quedó corrido entre
0.6 y 3 m. «Medir» da distancias, áreas y volúmenes entre los puntos que se tocan (`roof-measure.js`); cerca de una esquina del
contorno, el punto cae en ella. Si esa distancia se midió en el sitio, se escribe ahí mismo (12.45, 40.5 ft, 40' 6") y el modelo
entero queda de ese tamaño (`model-size.js`), también lo que se haga después con las mismas fotos.

«Retocar la malla» (`retouch.js`, `mesh-tools.js` y `mesh-tools-worker.js`, en su propio hilo) cuenta triángulos, huecos y pedazos
sueltos, y con cualquier GLB cierra huecos, suaviza sin mover ningún punto más de lo que se le diga, quita pedazos sueltos y reduce
triángulos o textura. «Quitar sombras» (`unshade.js`, `unshade-gpu.js`, necesita WebGPU) busca dónde estaba el sol con las sombras que hay
en la textura y las aclara, para que la ortofoto y el plano salgan parejos. Cada retoque se puede deshacer.

Si no hay modelo, la página lo hace con las fotos del vuelo (`photos-model.js`), sin subirlas: se escogen fotos o carpetas, las
que hagan falta (`photo-folders.js`), y se quita la que no sea de la casa antes de empezar. Si hay capturas de un video dándole la
vuelta a la casa, en JPG o PNG, también las usa: no traen GPS, pero son las que ven las paredes y los árboles de lado. Las alinea
como en «Blancos» y sigue en otro hilo (`dense-worker.js`) con la tarjeta gráfica. Compara cada foto con ocho vecinas (`dense.js`)
y busca a qué distancia está cada píxel. Junto a los escalones lo vuelve a buscar con un cuadro de la mitad, para que un pretil bajo no
salga como una rampa. Si hay más de 180 fotos y se escogió un área, usa las 140 que mejor la ven, más grandes, en vez de todas reducidas.
Se queda con lo que confirman varias fotos y lo junta en celdas de 2 a 8 cm
(`dense-gpu.js`). De ahí saca la malla (`dense-mesh.js`, `dense-surface.js`): lo que ninguna foto vio, como las paredes en un
vuelo que solo mira hacia abajo, lo cierra con lo que tiene al lado, menos debajo de las copas de los árboles y de las
marquesinas, donde alguna foto vio que hay aire. El techo que tapa una hoja sale cerrado y a la altura del que se ve a su lado.
Las cuentas sobre la cuadrícula vista desde arriba (`grid.js`) usan una función de WebAssembly escrita ahí mismo, y al recorrer lo medido se
saltan las filas que son todas aire o que nadie vio. Lo fino, como antenas, postes y hojas, se borra al juntar todas las fotos, porque muchas ven lo que queda detrás; por eso se cuenta
aparte cuántas lo ven y se vuelve a poner lo que confirman por lo menos seis (`dense-thin.js`). Los postes salen algo más gruesos de
lo que son, y los cables sueltos no salen. Los tubos de una verja y las hojas de una palma se engordan menos de una celda antes de
emparejar lo medido, para que no se rompan. Después le quita los pedacitos sueltos, menos los tramos largos y derechos, y la
aspereza sin redondear las orillas (`dense-smooth.js`, y en la tarjeta `smooth-gpu.js`). Los techos vuelven a la altura que se midió,
que al alisar se corre, y quedan en triángulos de unos 20 cm (`dense-roof.js`). Al final escoge la mejor foto para cada
parte, descarta la que ahí ve otra cosa que las demás, empareja los tonos entre una foto y otra con el brillo de las fotos, no el
del video (`paint-gpu.js`, `dense-paint.js`), y escribe un GLB de unos 600,000 triángulos con una textura de hasta 8192 × 16384.

Con «Escoger el área primero» solo se alinean las fotos y se ve la nube de puntos en 3D (`cloud-pick.js`). Encima se escoge qué
parte se hace: todo, una caja que empieza alrededor de la casa y se ajusta arrastrándola, o un contorno esquina por esquina
(`cloud-area.js`, sin DOM). «Solo la casa, con más detalle» abre lo mismo cuando el modelo ya está hecho. Esa parte sale hasta con
1,500,000 triángulos y las fotos a todo su detalle, sin alinearlas de nuevo. El modelo se baja completo o aligerado a unos 600,000
o 300,000 triángulos; si para llegar ahí hubiera que mover algo más de 6 cm, se queda con unos pocos más. La escala es la del GPS
del dron: en tres trabajos falló entre 0 y 0.8 % (en área, el doble), que es mucho más que lo que falla la superficie. Una medida
larga tomada en el sitio la deja en 0.1 a 0.2 %. Pide WebGPU: Chrome o Edge en una computadora.

`mini4pro/splat.html` muestra la propiedad como un splat: millones de gotas de color en vez de una malla. Los carros, los cables, las
matas y los postes se ven casi como en las fotos, pero la superficie no sirve para medir: para techos y sombra está el modelo. Se hace
con las mismas fotos y capturas, que alinea `photos-model.js`, o llega ya alineado desde el modelo con «Verlo en splat».
`splat-worker.js` endereza las fotos en la tarjeta gráfica, entrena las gotas y las dibuja mientras aprenden; `splat-job.js` decide a
qué tamaño entra cada foto. La primera cuarta parte aprende con las fotos a la mitad, que tarda menos. Compara también el dibujo de la
foto y no solo el color, pone las gotas nuevas donde más se equivoca y deshace lo que avanzó el dron mientras tomaba
cada foto (`slidesOf`, en `dense.js`). Hace solo la casa, que encuentra ella misma, o el
área que se escogió en la página del modelo («Hacerla en splat», o «Verlo en splat» de un modelo que se hizo de una parte); todo el vuelo
es la otra opción. De cada foto entra solo el pedazo donde se ve el área, a más tamaño, y de ese pedazo no cuentan los píxeles que no
miran a través de lo que hay en ella (`columnsOf`): así las gotas no se gastan en la calle ni en las casas de al lado. Al final se quita
lo que quedó alrededor. Un techo liso se aprende con gotas grandes y casi transparentes que se levantan medio metro y de lado se ven como
niebla: `splat-flat.js` busca los llanos en la nube de la alineación y las aplasta contra ellos cinco veces mientras aprende, con menos
margen en la última parte y al final. Junto a un equipo o en una pared solo llegan hasta donde la nube tiene puntos, y las hojas no se
tocan. También abre un `.ply` hecho en otro programa (`splat-ply.js`) y guarda el suyo en ese formato, que abre cualquier visor. El
entrenador es Splat.js (`mini4pro/vendor/splatjs/`, licencia MIT). Con fotos que solo miran hacia abajo las paredes salen borrosas: hace
falta la vuelta en video.

Pruebas: `node --test mini4pro/test/planner.test.mjs mini4pro/test/sync.test.mjs mini4pro/test/ppk.test.mjs`
(o `node --test mini4pro/test/*.mjs` para todas; con `BLANCOS_TODO=1` prueba los 161 blancos en los 12 giros, unos dos minutos)
