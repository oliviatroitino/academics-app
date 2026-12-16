[English](README.md) | **Español**

# Academics

Una app para Mac, Windows, iPhone y Android que reúne tus entregas, asignaturas,
novedades y archivos de Blackboard en un solo sitio, con recordatorios antes
de cada fecha límite.

Las entregas salen directamente de tu calendario de Blackboard al iniciar
sesión, cada una con su asignatura, profesores y temas. No hay nada que
configurar aparte de iniciar sesión. Funciona con el Blackboard de tu
universidad. Disponible en español e inglés.

## Instalación

1. **Descarga** desde la página de [**Releases**](../../releases) del
   repositorio, en la versión más reciente (X.Y.Z es el número de versión):
   - Windows: **`Academics_X.Y.Z_x64-setup.exe`**
   - Mac (Apple Silicon o Intel): **`Academics_X.Y.Z_universal.dmg`**
   - Android: **`Academics_X.Y.Z_android.apk`** (abre la página de Releases
     en el teléfono)

Luego sigue los pasos de tu dispositivo.

### Windows

1. **Instala.** Abre el archivo descargado. Windows SmartScreen dirá que ha
   "protegido tu PC", porque la app no está firmada con un certificado de
   pago: pulsa **Más información** y luego **Ejecutar de todas formas**, y
   sigue el instalador.
2. **Abre Academics** desde el menú Inicio.

Para actualizar, descarga y ejecuta el instalador de la versión nueva de la
misma forma; se conservan tus ajustes y el inicio de sesión guardado. Para
desinstalar: **Configuración → Aplicaciones → Aplicaciones instaladas →
Academics → Desinstalar**.

### Mac

1. **Instala.** Abre el `.dmg` descargado y arrastra **Academics** a
   **Aplicaciones**.
2. **Ábrela la primera vez.** La app no está notarizada por Apple (hace falta
   una cuenta de desarrollador de pago), así que macOS bloquea el primer
   arranque:
   - Abre **Academics** desde Aplicaciones. macOS dice que no puede
     verificarla: pulsa **Hecho** (o **OK**).
   - Abre **Ajustes del Sistema → Privacidad y seguridad**, baja hasta el
     mensaje sobre Academics y pulsa **Abrir igualmente**; confirma con la
     contraseña del Mac.
   - En macOS 14 o anterior, en su lugar haz clic derecho en la app →
     **Abrir** → **Abrir**.

   Después se abre con normalidad. La primera vez que use tu inicio de sesión
   guardado, macOS pide la contraseña de tu Mac para leer el Llavero: elige
   **Permitir siempre**.

Para actualizar, descarga el `.dmg` nuevo, cierra Academics y vuelve a
arrastrarla a Aplicaciones (sustituir); puede que haya que repetir el paso
del primer arranque. Se conservan los ajustes y el inicio de sesión guardado.
Para desinstalar, arrastra Academics de Aplicaciones a la Papelera.

### iPhone

Todavía no hay descarga para iPhone: Apple solo lo permite con una cuenta de
desarrollador de pago. Para instalarla en tu propio iPhone con un Apple ID
gratuito, consulta
[Compilar e instalar en un iPhone](#compilar-e-instalar-en-un-iphone).

### Android

Necesita Android 11 o posterior.

1. **Instala.** Abre el `.apk` descargado. Android pide permiso para instalar
   apps desde el navegador (o Archivos): activa **Permitir de esta fuente**,
   vuelve atrás y toca **Instalar**. Google Play Protect puede decir que no
   conoce la app: toca **Más detalles → Instalar de todas formas**.
2. **Abre Academics** e inicia sesión. La primera vez que prepara los
   recordatorios pide permitir **Alarmas y recordatorios**, para que lleguen
   a su hora: actívalo.

Las descargas van a **Descargas/Academics** (app Archivos). Para actualizar,
instala el `.apk` nuevo de la misma forma; se conservan los ajustes y el
inicio de sesión guardado. Para desinstalar: mantén pulsada la app →
**Desinstalar**.

## Primer uso

1. **Idioma:** elige **English** o **Español** arriba a la derecha.
2. **Inicia sesión:** escribe el nombre de tu universidad tal como aparece en
   su dirección de Blackboard (`<nombre>.blackboard.com`; **Mi universidad
   usa otra dirección** para cualquier otra), tu usuario y contraseña de la
   universidad, deja marcado **Recordar en este ordenador** y pulsa
   **Iniciar sesión**. Se abre una ventana de Blackboard y la app rellena por
   ti la página de acceso de tu universidad (la primera vez en una página de
   acceso nueva, pregunta antes de rellenarla). La ventana se cierra sola
   cuando has entrado y, a partir de entonces, la app inicia sesión sola.

Los inicios de sesión guardados aparecen como **Cuentas guardadas** en la
pantalla de acceso, para cambiar de una cuenta a otra (Ajustes → Cuenta →
**Otras cuentas**).

Tus entregas y asignaturas aparecen enseguida. Al cerrar la ventana, la app
sigue funcionando en la bandeja del sistema (Windows: abajo a la derecha,
quizá detrás de la flecha **^**; Mac: la barra de menús), así que los
recordatorios siguen llegando. Pulsa el icono de la bandeja para **Abrir**,
**Añadir rápido…**, **Sincronizar**, **Abrir al iniciar sesión** y **Salir**.

Si el acceso de tu universidad no funciona en la app (por ejemplo, si solo
admite llaves de acceso), **¿No puedes iniciar sesión? Usa solo el enlace de
tu calendario**, en la pantalla de acceso, sigue mostrando tus entregas y
recordatorios con el enlace del calendario de Blackboard. Las novedades, los
nombres de las asignaturas, las descargas y la sincronización necesitan
iniciar sesión.

## Qué hace

- **Inicio de sesión en Blackboard** en una ventana que abre la app. La app
  solo se abre con la sesión iniciada; **Cerrar sesión** está arriba a la
  derecha. Con **Recordar** marcado, tu usuario y contraseña se guardan en el
  Administrador de credenciales de Windows, en el Llavero o en el Keystore de
  Android (nunca en el archivo de ajustes) y solo se rellenan en Blackboard y en las páginas de
  acceso que hayas aceptado. **Olvidar**, en la pantalla de acceso, los borra.
- **Próximas entregas**, agrupadas en Atrasadas (últimos 7 días), Hoy,
  Mañana, Próximos 7 días y Más adelante. **Hecho** pasa una entrega a la
  sección plegada "Entregas pasadas", donde **Deshacer** la recupera.
- **Tus propias entregas y exámenes**, para lo que no está en Blackboard:
  **+ Añadir** en "Próximas entregas" (o **Añadir rápido…** en el menú de la
  bandeja). Elige una asignatura, o Ninguna para dejarlo en gris; los exámenes
  llevan etiqueta. Funcionan como las entregas de Blackboard (Hecho,
  recordatorios, calendario) y el lápiz los edita o elimina. Solo se guardan en tu
  ordenador.
- Selector **Lista / Semana / Mes** en "Próximas entregas": las vistas de mes
  y semana muestran las entregas con el color de su asignatura; pulsa un día
  para ver sus entregas y marcarlas como hechas.
- **Asignaturas** de Blackboard, cada una con su color y sus profesores.
  Solo se muestran las asignaturas de este curso; el resto está en "Ver
  asignaturas pasadas". El menú **⋯** de cada asignatura la mueve de un grupo
  a otro si la separación automática se equivoca.
- **Una página para cada asignatura** (púlsala): sus entregas, profesores y
  **Temas**. Marca los temas según los estudias (la asignatura muestra el
  porcentaje), pulsa un título para ver su descripción y usa el icono de
  descarga para guardar los archivos de un tema (o **Descargar todos los
  archivos** para toda la asignatura) en
  `<carpeta de descargas>/<asignatura>/<tema>`. **Mostrar en Finder / en el
  Explorador** (o **Abrir en Archivos** en los teléfonos) abre esa carpeta, y el
  clip añade tus propios archivos (apuntes, ejercicios) a un tema, que se
  sincronizan con tus otros dispositivos. Los archivos de Blackboard que aún
  no están en este dispositivo aparecen atenuados: pulsa uno para
  descargarlo. Los
  archivos que suben los profesores después de tu última descarga aparecen
  como "2 nuevos" en el tema y con un punto en la asignatura, con un aviso
  (se desactiva en Ajustes → Avisos).
- **Novedades** de los últimos 14 días: anuncios (pulsa para leerlos) y notas
  nuevas o cambiadas, con un aviso para cada una. Marca **Añadido** para ver
  también el contenido nuevo que suben los profesores; pulsa un archivo para
  guardarlo en tu carpeta de descargas (`Descargas/Academics` salvo que la
  cambies en Ajustes) y abrirlo. Lo nuevo lleva un punto hasta que lo abres o
  pulsas **Marcar todo como leído**.
- **Busca en Blackboard** al abrir la app y cada 30 minutos (Ajustes →
  Sincronización: cada 15, 30 o 60 minutos, solo al abrirla, o solo con
  **Sincronizar** junto a "Próximas entregas"; en el iPhone, al abrirla).
- **Recordatorios**: por defecto, un aviso el día antes de cada entrega
  (a las 18:00, o justo 24 horas antes) y otro el mismo día (a las 7:30), sin
  repetirse; si quieres, uno antes para los exámenes. Se cambian en Ajustes →
  Avisos. Las entregas marcadas como hechas no avisan.
- **Ajustes** (arriba a la derecha): vista por defecto, orden de las
  tarjetas, carpeta de descargas, recordatorios, sincronización, cuentas y
  **Acerca de**, con la política de privacidad (también en
  [PRIVACY.md](PRIVACY.md)).
- **Bandeja / barra de menús**: al cerrar la ventana la app sigue
  funcionando, así que la sincronización y los recordatorios continúan.
- Selector **English / Español** arriba a la derecha.
- **Sincronización entre tus dispositivos**: las marcas de Hecho, tus
  entregas y exámenes propios, los nombres, colores y Mostrar/Ocultar de las
  asignaturas, los profesores corregidos, lo leído en Novedades, la vista con
  la que se abre "Próximas entregas" y los recordatorios son iguales en todos
  los dispositivos donde inicies sesión (Mac, Windows, iPhone, Android). Ajustes →
  Sincronización muestra cuándo se sincronizó por última vez. Consulta
  [Sincronización entre dispositivos](#sincronización-entre-dispositivos).

## Sincronización entre dispositivos

No hay nada que configurar: basta con iniciar sesión con tu usuario y
contraseña en cada dispositivo. Se sincroniza tras cada cambio, al volver a
la app y cada 30 segundos mientras está abierta.

Cómo se mantiene privada:

- Los datos sincronizados se **cifran en tu dispositivo** antes de enviarse,
  con una clave que sale de tu contraseña de Blackboard y tu identificador de
  usuario (Argon2id, lento a propósito; XChaCha20-Poly1305). El servidor solo
  guarda datos ilegibles.
- El servidor es una pequeña base de datos de Supabase
  (`supabase/schema.sql`). Nunca recibe tu contraseña, tu nombre o tu
  identificador de Blackboard, ni tus entregas; solo un identificador y un
  token codificados, y los datos cifrados. El identificador sale de la misma
  clave, así que sin tu contraseña nadie puede encontrar tu copia.
- La clave derivada (nunca la contraseña) se guarda en el Llavero en el
  iPhone, en el Administrador de credenciales en Windows y en el Keystore en
  Android; en el Mac, solo
  en memoria, y se vuelve a crear con tu inicio de sesión guardado.
  **Cerrar sesión** la borra.
- **Ajustes → Sincronización → Borrar los datos sincronizados** borra tu
  copia del servidor y desactiva la sincronización en ese dispositivo. Tus
  otros dispositivos vuelven a subir la suya si siguen con la sincronización
  activa.
- **Contrapartida:** si esa base de datos se filtrara, alguien podría intentar
  adivinar tu contraseña sin conexión. La clave lenta hace que cada intento
  sea costoso, así que una contraseña fuerte está a salvo; una débil, no.

Si **cambias tu contraseña de Blackboard**, inicia sesión una vez en un
dispositivo que aún tenga la sincronización activa: pasa tus datos a la
contraseña nueva. Si iniciaste sesión escribiendo en la propia
página de Blackboard (no en los campos de usuario y contraseña de la app), la
sincronización sigue desactivada hasta que los uses.

No se sincroniza (cada dispositivo tiene lo suyo): el idioma, la web de la
universidad, cada cuánto buscar en Blackboard, las tarjetas plegadas y los
archivos descargados de Blackboard (cada dispositivo muestra los que le
faltan; pulsa uno para descargarlo).

Los archivos que añades a un tema también se sincronizan: cada uno se cifra
en tu dispositivo con su propia clave (guardada solo en tus datos
sincronizados, también cifrados), hasta 10 MB por archivo y 100 MB en total.
Tus otros dispositivos los muestran y descargan uno cuando lo pulsas; borrar
uno lo borra en todos.

## De dónde salen las entregas

Tras iniciar sesión, la app lee los elementos de tu calendario desde la API
REST de Blackboard (`/learn/api/public/v1/calendars/items`), con las cookies
de la ventana de acceso, desde hace 60 días hasta dentro de 240. Cada entrega
es una tarea del libro de calificaciones y dice a qué asignatura pertenece,
así que no hace falta asociarlas. Tu lista de asignaturas, los profesores y
los temas salen de la misma API. La ventana de Blackboard no tiene acceso a
las funciones internas de la app.

Un enlace del calendario antiguo (el `.ics`) solo es una reserva mientras no
tienes la sesión iniciada. Ese calendario no dice la asignatura, pero el `UID`
de cada evento contiene el identificador de la tarea
(`…GradableItem-_1524007_1`), que la app compara con las tareas de cada
asignatura. Los identificadores son los mismos en ambos casos, así que las
marcas de Hecho se conservan.

Una asignatura cuenta como de este curso cuando su código de Blackboard
empieza por el año académico actual (p. ej. `2026-27_…`, de septiembre a
agosto) o, si el código no lleva año, cuando tiene alguna
entrega desde septiembre.

---

Las secciones siguientes son para quien trabaje en la propia app.

## Entorno de desarrollo (macOS)

Necesitas tres cosas instaladas. Si ya las tienes, pasa al siguiente paso.

1. **Xcode Command Line Tools** (necesarias para compilar código nativo en macOS):

   ```sh
   xcode-select --install
   ```

2. **Rust**, con [rustup](https://rustup.rs):

   ```sh
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

   Después, reinicia la terminal para que `cargo` esté en tu `PATH`.

3. **Node.js** (v18 o posterior), con [nvm](https://github.com/nvm-sh/nvm) o
   desde [nodejs.org](https://nodejs.org).

Luego, desde la carpeta del proyecto:

```sh
npm install
npm run tauri dev
```

La primera compilación tarda unos minutos mientras se compilan las
dependencias de Tauri; las siguientes tardan segundos. Los cambios en `src/`
recargan la ventana al instante; los cambios en `src-tauri/` recompilan y
reinician la app.

Cierra la app Academics instalada antes de ejecutar la versión de desarrollo:
solo puede haber una copia abierta, así que al lanzarla solo se mostraría la
instalada.

Las versiones de desarrollo muestran en la terminal las direcciones de las
páginas de la ventana de acceso y los tipos de campos de formulario (nunca su
contenido), para diagnosticar el inicio de sesión automático.

## Compilar e instalar la app (Mac)

```sh
npm run tauri build -- --bundles app
cp -R src-tauri/target/release/bundle/macos/Academics.app /Applications/
```

Al actualizar, sustituye la copia de Aplicaciones (ciérrala antes). Activa
**Abrir al iniciar sesión** desde el icono de la barra de menús de la app
instalada, no desde la versión de desarrollo: esta solo funciona mientras
`npm run tauri dev` está en marcha.

## Compilar e instalar en un iPhone

Hace falta un Mac con Xcode y el iPhone conectado con cable.

1. Xcode → Ajustes → Cuentas: añade tu Apple ID (gratuito).
2. En el iPhone: Ajustes → Privacidad y seguridad → activa el **Modo de
   desarrollador**.
3. Abre una vez `src-tauri/gen/apple/academics-app.xcodeproj` y, en
   **Signing & Capabilities**, elige tu **(Personal Team)**. Su identificador
   aparece en los ajustes de compilación del proyecto como `DEVELOPMENT_TEAM`.
4. Compila e instala (`<TEAM>` es ese identificador; `xcrun devicectl list
   devices` muestra el del iPhone):

   ```sh
   APPLE_DEVELOPMENT_TEAM=<TEAM> npm run tauri ios build -- --debug --export-method debugging --target aarch64
   unzip -o src-tauri/gen/apple/build/arm64/Academics.ipa -d /tmp/academics-ipa
   xcrun devicectl device install app --device <ID-DEL-IPHONE> /tmp/academics-ipa/Payload/Academics.app
   ```

5. En el iPhone: Ajustes → General → VPN y gestión de dispositivos → confía
   en tu Apple ID y abre Academics.

Con un Apple ID gratuito la app deja de abrirse a los 7 días: repite el
paso 4 (se conservan los ajustes). Es una compilación de depuración porque
Xcode 16.3 oculta las funciones de arranque en Swift de los plugins en las
compilaciones de publicación. En el iPhone, las descargas van a Archivos ›
En mi iPhone › Academics, y los recordatorios llegan a las horas de Ajustes →
Avisos, aunque la app esté cerrada.

## Compilar e instalar en Android

Necesita Android Studio (por el SDK, el NDK y Java) y los destinos de Rust
(`rustup target add aarch64-linux-android`). Define `JAVA_HOME`,
`ANDROID_HOME` y `NDK_HOME` y, con un teléfono o emulador conectado:

```sh
npm run tauri android build -- --debug --target aarch64 --apk
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

Los `.apk` de las versiones se firman con la clave del proyecto en GitHub
(abajo).

## Instaladores y publicaciones

Los instaladores de Windows, Mac y Android los compila GitHub Actions
(`.github/workflows/build.yml`), así que no hace falta un PC con Windows:

- **Al publicar una versión:** subir una etiqueta como `v0.7.0` los compila y
  los adjunta a un único **borrador** de GitHub Release. Los borradores solo los ven
  quienes pueden editar el repositorio: pulsa **Publish release** en la
  página de Releases para que cualquiera pueda descargarla.
- **En cualquier momento:** pestaña **Actions** del repositorio → **Build
  installers** → **Run workflow**. Los instaladores aparecen como descargas
  en esa ejecución.

Windows tiene un `.exe` de instalación (recomendado) y un `.msi`; Mac tiene
un `.dmg` con una sola app para Apple Silicon e Intel; Android tiene un
`.apk`, firmado con una clave de publicación guardada en los secretos del
repositorio (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`; sin ellos no se genera el
`.apk`). Todas las versiones deben usar la misma clave, o los teléfonos
rechazan la actualización. La app de Mac lleva
firma ad hoc (`signingIdentity: "-"` en `tauri.conf.json`), sin notarizar.

Los minutos de GitHub Actions son gratis en los repositorios públicos. Una
versión tarda unos 15 minutos, más si no hay ningún Mac libre (vuelve a
lanzar un trabajo de Mac cancelado con **Re-run failed jobs**).

## Versiones y ramas

- `main` siempre compila y funciona. El trabajo nuevo se hace en ramas
  `feature/…`, `fix/…` o `docs/…` y se integra mediante una pull request.
- Los mensajes de commit empiezan por `feat:`, `fix:`, `docs:` o `chore:`.
- Las versiones siguen `MAJOR.MINOR.PATCH` y se etiquetan como `vX.Y.Z` en
  `main`. El número de versión está en siete archivos, siempre iguales:
  `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`,
  `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`,
  `src-tauri/gen/apple/project.yml` y
  `src-tauri/gen/apple/academics-app_iOS/Info.plist`.
- Este README tiene una copia en inglés, [README.md](README.md): actualiza
  los dos a la vez.

## Estructura del proyecto

```
src/                  Interfaz (TypeScript, sin framework)
  main.ts             Pantalla de acceso, sincronización, entregas, asignaturas, avisos
  i18n.ts             Todo el texto visible, en inglés y español
  ics-parser.ts       Lector de .ics hecho a mano para el enlace antiguo (reserva)
  styles.css
index.html

src-tauri/            Parte en Rust
  src/lib.rs          Archivo de ajustes, entregas, ventana de acceso,
                      inicio de sesión guardado, API REST, descargas,
                      archivos de los temas, bandeja, abrir al iniciar
  src/sync.rs         Cifrado y llamadas al servidor de sincronización
  Cargo.toml
  tauri.conf.json     Configuración de la app (nombre, ventana, identificador)
  capabilities/       Qué puede hacer la ventana principal
  icons/              Icono de la app en todos los tamaños y el de la barra de menús
  gen/apple/          El proyecto de iPhone (Xcode)
  gen/android/        El proyecto de Android (Gradle)

supabase/schema.sql   La tabla y las funciones del servidor de sincronización
.github/workflows/    Instaladores de Windows, Mac y Android en GitHub Actions
PLAN.md               Hoja de ruta y progreso
PRIVACY.md            Política de privacidad (también en Acerca de, en la app)
README.md             Este README en inglés
```
