# Asistencia InfoUNSA en Windows

Copia independiente del módulo Asistencia de `plataforma-infounsa`, revisión `develop` `58778f51`. Incluye la API NestJS, el kiosco Electron y el esquema MySQL. El arranque crea una base, un perfil de Electron y credenciales propios para trabajar con datos ficticios.

## 1. Preparar Windows

| Requisito | Qué instalar |
|---|---|
| **Git para Windows** | Permite clonar y actualizar el repositorio. [Git para Windows](https://gitforwindows.org/) |
| **Node.js 22 x64 con npm** | Usa Node.js 22.12.0 o posterior dentro de la rama 22. La ejecución de referencia usó Node.js 22.16.0 y npm 10.9.2. [Releases de Node.js](https://nodejs.org/en/about/previous-releases) |
| **MySQL Community Server x64** | Instala el servidor o extrae el ZIP que contiene `mysqld.exe`, `mysql.exe` y `mysqladmin.exe`. Se probó con MySQL 9.3.0 y el esquema documenta compatibilidad con 8.4 LTS. [Descargas de MySQL](https://dev.mysql.com/downloads/mysql/) · [Archivo de versiones](https://downloads.mysql.com/archives/community/) |
| **Visual C++ Redistributable x64** | Instálalo si la distribución de MySQL lo requiere y tu equipo aún no lo tiene. [MySQL para Windows](https://dev.mysql.com/doc/refman/8.4/en/windows-installation.html) · [Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) |

Usa PowerShell de 64 bits o la terminal integrada de VS Code. Abre una terminal nueva después de instalar Git y Node.js y comprueba que están en `PATH`.

```powershell
git --version
node --version
npm.cmd --version
```

El lanzador busca MySQL en `C:\Program Files\MySQL`. Si lo instalaste en otra ubicación, define `MYSQL_HOME` en la misma terminal donde ejecutarás Asistencia. Debe apuntar a la carpeta que contiene `bin`.

```powershell
$env:MYSQL_HOME = 'C:\mysql\mysql-9.3.0-winx64'
& (Join-Path $env:MYSQL_HOME 'bin\mysqld.exe') --version
```

## 2. Clonar e instalar Asistencia

Sustituye `URL_DEL_REPOSITORIO` por la URL que aparece en **Code → HTTPS** en GitHub. Ejecuta desde la carpeta donde quieras guardar el proyecto.

```powershell
git clone 'URL_DEL_REPOSITORIO' Asistencia-InfoUNSA
Set-Location -LiteralPath .\Asistencia-InfoUNSA
node .\instalar.cjs
```

En VS Code, abre la carpeta que contiene `instalar.cjs`, `iniciar.cjs` y `pruebas.cjs`. Ejecuta desde allí todos los comandos de este README.

La primera instalación requiere internet. El instalador utiliza los archivos de bloqueo de npm, genera el cliente de Prisma y prepara Electron con SQLCipher. Puedes ejecutar de nuevo el mismo comando después de actualizar el repositorio si cambian las dependencias.

## 3. Arrancar y entrar al sistema

```powershell
node .\iniciar.cjs
```

El lanzador compila la API y el cliente, inicia su propia instancia de MySQL en un puerto local disponible y abre el kiosco. En el primer arranque crea el esquema, los datos de demostración y la cuenta `admin_local`. Mantén la terminal abierta durante el uso.

- **Kiosco.** Ingresa el DNI ficticio **70000001**.
- **Panel administrativo.** Pulsa **Panel Administrador** o **Ctrl+Alt+A**. Entra como **`admin_local`** con la contraseña generada que muestra la terminal.
- **API.** Con el kiosco abierto, puedes consultar el estado desde otra terminal con `Invoke-RestMethod 'http://127.0.0.1:43000/health'`. La respuesta esperada indica `status = ok` y `database = connected`.

Cierra el kiosco o pulsa **Ctrl+C** en la terminal para detener el sistema. Las marcaciones, el perfil de Electron y las credenciales de tu copia se conservan en `.local`.

Para verificar el arranque sin abrir el kiosco, ejecuta `node .\iniciar.cjs --verificar`. Comprueba la compilación, la conexión MySQL, el inicio de sesión y SQLCipher.

## 4. Instalar y ejecutar las pruebas

Para preparar las tres guías, instala **Java 17** y **Python 3.11 a 3.13** y asegúrate de que `java -version` y `python --version` funcionen desde PowerShell. La instalación básica ya incluye Jest para G07. [JDK 17](https://adoptium.net/temurin/releases/?version=17) · [Python para Windows](https://www.python.org/downloads/windows/)

```powershell
node .\instalar.cjs --pruebas
```

Esta modalidad también incluye la instalación básica. Prepara Playwright en `qa/g09`, instala `psutil` en un entorno Python de la copia y descarga Apache JMeter 5.6.3 con verificación SHA-512. El entorno Python y JMeter quedan bajo `.local/qa-tools`. Si ya tienes JMeter 5.6.3, puedes definir `JMETER_HOME` con la carpeta que contiene `bin/ApacheJMeter.jar`. [Descargas y verificación de Apache JMeter](https://jmeter.apache.org/download_jmeter.cgi)

Cierra el kiosco y ejecuta una línea según la prueba que quieras correr. G08 y G09 arrancan sus propias instancias aisladas.

| Prueba | Comando desde la raíz |
|---|---|
| **G07** · Jest, cobertura y defecto controlado | `node .\pruebas.cjs g07` |
| **G08** · Carga, estrés, pico y estabilidad para el entregable. Dura unos 40 minutos | `node .\pruebas.cjs g08` |
| **G08** · Validación rápida. Genera 30 segundos de carga más el tiempo de arranque | `node .\pruebas.cjs g08 --smoke` |
| **G09** · Los 10 casos de Playwright en Electron | `node .\pruebas.cjs g09` |
| **G09** · Solo sincronización y descarga de Excel | `node .\pruebas.cjs g09 PW-07 PW-09` |

Cada ejecución imprime una carpeta nueva en `api/coverage/`. Ejecuta G08 y G09 por separado para conservar las condiciones de medición.

- **G07.** Abre `cobertura/index.html` para revisar la cobertura y `defecto/resumen.json` para las tres fases del defecto controlado. [Alcance y trazabilidad de G07](docs/g07.md)
- **G08.** En la carpeta de cada escenario están `plan.jmx`, `muestras.jtl`, `recursos.csv` y `html/index.html`. Para el entregable usa la corrida completa.
- **G09.** Revisa `resultados.json`, las capturas y el XLSX generado por `PW-09`. Las ventanas de Electron se abren y cierran durante la automatización. [Perfiles y casos de G08 y G09](docs/g08-g09.md)

## 5. Resolver problemas comunes

| Mensaje o situación | Qué revisar |
|---|---|
| `node`, `java` o `python` no se reconoce | Instala la herramienta, habilita su entrada en `PATH` y abre una terminal nueva. |
| `Se requiere MySQL Server` | Verifica que MySQL Server esté instalado y que `MYSQL_HOME` apunte a la carpeta que contiene `bin`. |
| `Faltan dependencias o el cliente Prisma` | Ejecuta `node .\instalar.cjs` desde la raíz y revisa la salida de `npm ci`. |
| `Cannot find module 'playwright'` o JMeter ausente | Ejecuta `node .\instalar.cjs --pruebas`. Para usar JMeter instalado aparte, define `JMETER_HOME` en la misma terminal. |
| Puerto `43000` ocupado | Consulta los procesos con `Get-NetTCPConnection -LocalPort 43000 -State Listen`. Si otra instancia de Asistencia usa el puerto, ciérrala antes de arrancar la app o G09. G08 elige un puerto local libre. |
| MySQL o la API no responden | Revisa `.local/mysql.log` y `.local/api.log`. Para G08 y G09, revisa los registros de la instancia correspondiente bajo `.local/qa/`. |

## Archivos para compartir en GitHub

Usa `Asistencia-InfoUNSA` como raíz del repositorio. Incluye el código, los esquemas y migraciones, `instalar.cjs`, `iniciar.cjs`, `pruebas.cjs`, `qa/`, la documentación y los tres `package-lock.json` de `api`, `desktop` y `qa/g09`.

`.gitignore` excluye `.local/` y `.qa/`, los archivos `.env`, las dependencias, las compilaciones, el cliente generado de Prisma y los reportes de cobertura. Comparte las evidencias académicas como anexos del informe.

Antes de publicar, revisa también los nombres e identificadores de demostración heredados del módulo original. Si corresponden a personas reales, sustitúyelos por datos ficticios. [Kiosco](desktop/main.js) · [Datos de respaldo del cliente](desktop/src/hooks/useAttendanceData.ts) · [SQL de inicialización](database/init/001_create_attendance_schema.sql)
