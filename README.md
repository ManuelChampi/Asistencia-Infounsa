# Asistencia InfoUNSA en Windows

Copia independiente del módulo Asistencia de `plataforma-infounsa`, revisión `develop` `58778f51`. Incluye la API NestJS, el kiosco Electron y el esquema MySQL. El arranque crea una base, un perfil de Electron y credenciales propios para trabajar con datos ficticios.

## 1. Instalar los requisitos en Windows

| Requisito | Instalación |
|---|---|
| **Windows de 64 bits y PowerShell** | Ejecuta los comandos en PowerShell. Puedes usar la terminal integrada de VS Code. |
| **Git para Windows** | Instálalo para clonar el repositorio. [Descarga oficial](https://gitforwindows.org/) |
| **Node.js 22 LTS x64 con npm** | Usa la rama 22, desde 22.12.0. El arranque se verificó con **Node.js 22.16.0** y **npm 10.9.2**. [Descarga oficial](https://nodejs.org/en/download) |
| **MySQL Community Server x64** | Instala el servidor con `mysqld.exe`, `mysql.exe` y `mysqladmin.exe`. El arranque local se verificó con **MySQL 9.3.0** y el SQL de inicialización también documenta compatibilidad con **MySQL 8.4 LTS**. [Descarga oficial](https://dev.mysql.com/downloads/mysql/) · [Archivo de versiones](https://downloads.mysql.com/archives/community/) |
| **Microsoft Visual C++ Redistributable x64** | Instálalo si Windows aún carece del runtime que requiere MySQL. [Requisito de MySQL para Windows](https://dev.mysql.com/doc/refman/8.4/en/windows-installation.html) · [Descarga de Microsoft](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) |

Abre una terminal nueva después de instalar Git y Node.js. Comprueba que Windows los reconoce:

```powershell
git --version
node --version
npm.cmd --version
```

El lanzador busca MySQL en `C:\Program Files\MySQL`. Si lo instalaste o extrajiste en otra ubicación, define `MYSQL_HOME` en la misma terminal donde vas a arrancar el sistema. Usa la carpeta que contiene `bin`:

```powershell
$env:MYSQL_HOME = 'C:\mysql\mysql-9.3.0-winx64'
& (Join-Path $env:MYSQL_HOME 'bin\mysqld.exe') --version
```

## 2. Clonar el repositorio

Reemplaza `URL_DEL_REPOSITORIO` por la URL de GitHub y ejecuta desde la carpeta donde quieras guardar tu copia.

```powershell
git clone 'URL_DEL_REPOSITORIO' Asistencia-InfoUNSA
Set-Location -LiteralPath .\Asistencia-InfoUNSA
```

La raíz del proyecto contiene `iniciar.cjs` y las carpetas `api`, `desktop` y `database`. Si trabajas con VS Code, abre esa raíz.

## 3. Instalar las dependencias del proyecto

Ejecuta el bloque desde la raíz. La primera instalación descarga paquetes de npm y el ejecutable de Electron. También prepara el cliente de Prisma y el módulo nativo SQLCipher.

```powershell
$asistencia = (Get-Location).Path
$dbAnterior = $env:DATABASE_URL
try {
    $env:DATABASE_URL = 'mysql://local:local@127.0.0.1:3306/asistencia_local'
    foreach ($parte in @('api','desktop')) {
        Set-Location -LiteralPath (Join-Path $asistencia $parte)
        npm.cmd ci --include=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "Falló npm ci en $parte" }
    }
    node .\node_modules\electron\install.js
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo instalar el ejecutable de Electron.' }
} finally {
    $env:DATABASE_URL = $dbAnterior
    Set-Location -LiteralPath $asistencia
}
```

La URL ficticia se usa durante la generación del cliente de Prisma. Al arrancar, el lanzador inicia su propia instancia de MySQL en un puerto local disponible, inicializa el esquema y crea la cuenta de demostración.

## 4. Arrancar y entrar al sistema

```powershell
node .\iniciar.cjs
```

El comando compila la API y el cliente, verifica la conexión con MySQL y abre el kiosco. Mantén la terminal abierta durante el uso.

- **Kiosco.** Ingresa el DNI ficticio **70000001**.
- **Panel administrativo.** Presiona **Ctrl+Alt+A** e inicia sesión como **`admin_local`** con la contraseña generada que aparece en tu terminal.
- **API.** Con el kiosco abierto, puedes consultar el estado desde otra terminal con `Invoke-RestMethod 'http://127.0.0.1:43000/health'`. La respuesta esperada indica `status = ok` y `database = connected`.

Cierra el kiosco o presiona **Ctrl+C** en la terminal para detener el sistema. Las marcaciones, el perfil de Electron y las credenciales de esa copia se conservan bajo `.local`.

## Diagnóstico de arranque

Con el kiosco cerrado, ejecuta `node .\iniciar.cjs --verificar` para comprobar la compilación, la conexión a MySQL, el inicio de sesión y la carga de SQLCipher sin abrir la ventana.

| Mensaje | Qué revisar |
|---|---|
| `Se requiere MySQL Server` | Comprueba que la ruta de `MYSQL_HOME` contiene `bin\mysqld.exe`. |
| `Faltan dependencias o el cliente Prisma` | Completa todo el paso 3, incluida la descarga del ejecutable de Electron. |
| `El puerto 43000 está ocupado` | Identifica el proceso que usa el puerto con `Get-NetTCPConnection -LocalPort 43000 -State Listen`. Si es otra instancia de Asistencia, ciérrala antes de continuar. |
| MySQL o la API no responden | Revisa `.local/mysql.log` y `.local/api.log`. |

## Archivos para compartir en GitHub

Usa el contenido de `Asistencia-InfoUNSA` como raíz del repositorio de GitHub. Versiona el código fuente, `iniciar.cjs`, los esquemas y migraciones, ambos `package-lock.json`, el README y `.gitignore`. El archivo `.gitignore` excluye las dependencias, las compilaciones, el cliente Prisma generado y la carpeta `.local`, que contiene las credenciales y los datos de cada equipo.

Antes de publicar, revisa también los nombres e identificadores de demostración heredados del módulo original. Si corresponden a personas reales, sustitúyelos por datos ficticios. [Kiosco](desktop/main.js) · [Datos de respaldo del cliente](desktop/src/hooks/useAttendanceData.ts) · [SQL de inicialización](database/init/001_create_attendance_schema.sql)
