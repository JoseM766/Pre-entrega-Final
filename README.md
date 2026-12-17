# ShipNow API

API REST backend de **ShipNow**, una plataforma de gestión de envíos: usuarios con distintos roles, catálogo de productos, pedidos, entregas con repartidores, seguimiento (tracking) y carga de documentos y comprobantes.

Es un proyecto de backend profesional: arquitectura por capas, manejo de errores centralizado, logging, documentación Swagger, tests funcionales, carga de archivos, preparado para producción y dockerizado.

## Tecnologías

| Área | Herramientas |
|---|---|
| Servidor | Node.js 22, Express 4 |
| Base de datos | MongoDB, Mongoose 9 |
| Autenticación | Passport (`local` y `jwt`), JWT en cookie `httpOnly`, bcrypt |
| Archivos | Multer |
| Logging | Winston |
| Documentación | Swagger / OpenAPI 3 (`swagger-jsdoc`, `swagger-ui-express`) |
| Testing | Mocha, Chai, Supertest |
| Datos de prueba | `@faker-js/faker` |
| Contenedores | Docker (multi-stage) y Docker Compose |

## Arquitectura

Todas las rutas siguen el flujo **Router → Controller → Service → Repository → Model**:

```
Request → Router → Controller → Service → Repository → Model (Mongoose) → MongoDB
                       ↑             ↑
                      DTO       errores del dominio  ──►  middleware global de errores
```

| Capa | Carpeta | Responsabilidad |
|---|---|---|
| Router | `src/routes` | Solo conecta la ruta con el método del controller (y sus middlewares de acceso) |
| Controller | `src/controllers` | Único punto de entrada HTTP: lee `req`, llama al service y responde. **Nunca** importa Mongoose |
| Service | `src/services` | Lógica de negocio y validaciones. Lanza errores del dominio |
| Repository | `src/repositories` | **Único lugar que conoce Mongoose.** Solo busca y guarda datos |
| Model | `src/models` | Solo esquemas (e índices) |
| DTO | `src/dto` | Define qué campos viajan en cada respuesta (nunca la contraseña) |

Otras piezas: `src/config` (entorno, base de datos, logger, Multer, Passport), `src/constants` (roles, estados, prioridades y tipos de documento: sin strings sueltos), `src/errors` (errores del dominio), `src/middlewares`, `src/mocks` (generadores de datos simulados), `src/utils`, `src/docs` (Swagger), `tests/`.

```
src/
├── app.js · server.js            # la app Express está separada del arranque (los tests la importan sin abrir un puerto)
├── config/                       # env.config, db.config, logger, multer.config, passport.config
├── constants/index.js            # USER_ROLES, ORDER_STATUS, DELIVERY_STATUS, DELIVERY_PRIORITY, DOCUMENT_TYPES...
├── controllers/ · services/ · repositories/ · models/ · dto/ · routes/
├── errors/                       # diccionario de errores + errores personalizados del dominio
├── middlewares/                  # auth, authorize, passport, upload, logger (http) y error (global)
├── mocks/                        # generadores de usuarios, pedidos y entregas simulados
├── docs/                         # Swagger: configuración + un .yaml por módulo
└── utils/                        # hash, jwt, validators, paginación, archivos, seed
tests/                            # un archivo por módulo + helpers y hooks de limpieza
```

## Variables de entorno

Hay un modelo por entorno (los archivos reales `.env`, `.env.test` y `.env.production` **no se suben al repo**):

| Entorno | Modelo (se sube) | Archivo real (no se sube) |
|---|---|---|
| Desarrollo | `.env.example` | `.env` |
| Testing | `.env.test.example` | `.env.test` |
| Producción / Docker | `.env.production.example` | `.env.production` |

| Variable | Obligatoria | Descripción |
|---|---|---|
| `NODE_ENV` | Sí | `development`, `production` o `test` |
| `PORT` | Sí | Puerto de la API |
| `MONGODB_URI` | Sí | URI de MongoDB (`mongodb://` o `mongodb+srv://`) |
| `JWT_SECRET` | Sí | Secreto del JWT (en producción, mínimo 16 caracteres) |
| `JWT_EXPIRES_IN` | No | Expiración del JWT (por defecto `1h`) |
| `LOG_LEVEL` | No | `debug`, `http`, `info`, `warning`, `error` o `fatal`. Por defecto: `debug` en desarrollo y `info` en producción |
| `SWAGGER_ENABLED` | No | `true` (por defecto) o `false` |
| `API_BASE_URL` | No | URL pública de la API que se muestra en Swagger (por defecto `http://localhost:PORT`) |

Las variables se leen **solo** en `src/config/env.config.js` y se validan al iniciar: si falta una obligatoria o alguna tiene un valor inválido, la app **no arranca** y muestra un mensaje claro:

```
[fatal] Faltan variables de entorno obligatorias: MONGODB_URI. Revisá tu archivo .env (podés copiar .env.example).
```

## Instalación y ejecución local

Requisitos: Node.js 20.19 o superior y una base MongoDB (local o Atlas).

```bash
npm install
cp .env.example .env     # completar MONGODB_URI y JWT_SECRET
npm run seed             # crea usuarios y productos de prueba
npm run dev              # desarrollo, con reinicio automático (o "npm start")
```

La API queda en `http://localhost:8080`.

**Usuarios de prueba** (creados por `npm run seed`):

| Rol | Email | Contraseña |
|---|---|---|
| admin | `admin@shipnow.com` | `admin1234` |
| user (cliente) | `user@shipnow.com` | `user1234` |
| driver (repartidor) | `driver@shipnow.com` | `driver1234` |

## Tests

Los tests corren contra una **base de datos de testing separada** (el nombre debe contener `test`; los tests la vacían). Si no coincide, la suite se detiene sin borrar nada.

```bash
cp .env.test.example .env.test     # MONGODB_URI con una base de test, por ejemplo .../shipnow_test
npm test
```

Se ejecutan con Mocha, Chai y Supertest. Cubren usuarios, productos, pedidos, entregas, el **flujo completo de un envío** (crear, asignar, actualizar estado, comprobante y seguimiento), mocks, logger, health check, Swagger, carga de archivos, errores, el comportamiento en producción (en procesos aparte) y la coherencia del repositorio (Docker, `.gitignore`, variables). Cada test verifica el status HTTP, la estructura del body y el formato de error. Los datos se crean dentro del entorno de test y se limpian antes de cada test: no dependen del orden ni de datos previos.

## Swagger

Documentación interactiva en **`http://localhost:8080/api/docs`**. Incluye todos los endpoints (agrupados por tag), schemas reutilizables (`User`, `Order`, `Delivery`, `FileMetadata`, `ErrorResponse`...), los bodies `multipart/form-data` de la carga de archivos y todos los errores posibles. Un test comprueba que la documentación coincide con las rutas reales.

Para probar los endpoints protegidos, ejecutá primero `POST /api/sessions/login` desde Swagger: la sesión queda en una cookie y se envía sola.

## Endpoints principales

| Tag | Método y ruta | Acceso | Descripción |
|---|---|---|---|
| Sessions | `POST /api/sessions/register` · `login` · `logout` | Público | Registro (siempre rol `user`), login y logout |
| Sessions | `GET /api/sessions/current` | Autenticado | Usuario de la sesión |
| Users | `GET /api/users` · `GET /api/users/:id` | admin | Listado paginado (filtro `role`) y detalle |
| Users | `GET` / `POST /api/users/:id/documents` | El propio usuario o admin | Ver / subir documentos (archivo en el campo `document`) |
| Products | `GET /api/products` · `GET /api/products/:id` | Público | Listado paginado (filtros, orden) y detalle |
| Products | `POST` · `PUT /:id` · `DELETE /:id` en `/api/products` | admin | Alta, edición y baja |
| Orders | `POST /api/orders` | user, admin | Crea un pedido (total calculado, estado `created`) |
| Orders | `GET /api/orders` · `GET /api/orders/:id` | user, admin | Pedidos propios (el admin ve todos) |
| Orders | `GET /api/orders/:id/tracking` | user, admin | **Seguimiento**: estado, entrega y línea de tiempo |
| Orders | `POST /api/orders/:id/proof` | driver asignado, admin | Sube el comprobante de entrega (campo `proof`) |
| Deliveries | `POST /api/deliveries` | admin | Asigna un pedido a un repartidor |
| Deliveries | `GET /api/deliveries` · `GET /api/deliveries/:id` | admin, driver | Entregas (el repartidor ve solo las suyas) |
| Deliveries | `PATCH /api/deliveries/:id/status` | admin, driver | Avanza el estado: `assigned → picked_up → in_transit → delivered` |
| Mocks | `GET /api/mocks/users` · `orders` · `deliveries` | Solo fuera de producción | Datos simulados (no se guardan) |
| Mocks | `POST /api/mocks/seed` · `generateData` | Solo fuera de producción | Inserta datos de prueba relacionados en MongoDB |
| Logger | `GET /api/loggerTest` | Solo fuera de producción | Genera un log de cada nivel (herramienta de validación) |
| Health | `GET /api/health` | Público | Estado de la API |

El **estado de un pedido** lo gobierna su entrega: al asignarlo pasa a `assigned` y cada avance de la entrega se refleja en el pedido, quedando registrado con su fecha en el seguimiento.

## Manejo de errores

Todos los errores salen del **middleware global** con la misma estructura (los services lanzan errores del dominio; ningún controller arma respuestas de error):

```json
{ "status": "error", "error": "ORDER_NOT_FOUND", "message": "El pedido no existe" }
```

`error` es un código estable del diccionario de errores (`src/errors`): por ejemplo `USER_NOT_FOUND`, `INVALID_DELIVERY_STATUS`, `FILE_REQUIRED`, `INVALID_FILE_TYPE`, `FILE_TOO_LARGE`, `INVALID_MOCK_AMOUNT`, `UNAUTHORIZED`, `FORBIDDEN`. Fuera de producción se agrega `details` para depurar; en producción nunca se muestra información interna.

## Carga de archivos (Multer)

- Documentos de usuario (`/api/users/:id/documents`, campo `document`, `type` opcional: `user_document` o `driver_license`) y comprobantes de entrega (`/api/orders/:id/proof`, campo `proof`).
- Se aceptan **PDF, JPG y PNG** de hasta **5 MB**, un archivo por petición. Los nombres los genera el servidor.
- En la base se guardan **solo metadatos** (nombre original y generado, ruta, tipo MIME, tamaño, tipo de documento y fecha). Si la carga falla, el archivo se borra (no quedan archivos huérfanos).

## Logging (Winston)

Un logger centralizado (`src/config/logger.js`) con los niveles `debug`, `http`, `info`, `warning`, `error` y `fatal`. Registra el arranque, la conexión a MongoDB, cada petición (nivel `http`), los errores (4xx como `warning`, 5xx como `error`) y los eventos importantes (pedidos, entregas, cargas de archivos, mocks).

| Entorno | Consola | `logs/error.log` | `logs/combined.log` |
|---|---|---|---|
| `development` | Sí, con colores | `error` y `fatal` | Todo, desde `debug` |
| `production` | **No** | `error` y `fatal` | Desde `info` (o `LOG_LEVEL`) |
| `test` | No (silencio) | — | — |

Los archivos rotan por tamaño (10 MB, se conservan 5). La carpeta `logs/` **no se sube al repo** (solo `logs/.gitkeep`).

> En producción no hay salida por consola: los logs se leen en `logs/` (en Docker, en el volumen `logs_data`). Si el proceso muere al arrancar (por ejemplo, sin base de datos), el motivo igual se imprime en stderr para verlo con `docker logs`.

## Performance y producción

- **Listados controlados:** usuarios, pedidos, entregas y productos usan paginación (`page`, `limit`, máximo 50) y filtros. El orden de productos solo admite campos permitidos. Hay índices que respaldan los filtros.
- **Límites:** body JSON de hasta 100 kb (`413`), archivos de hasta 5 MB, mocks de hasta 100 por pedido, respuestas comprimidas con gzip.
- **Sin bloqueos:** no hay operaciones sincrónicas de archivos durante las peticiones; bcrypt es asíncrono.
- **Apagado ordenado:** ante `SIGTERM`/`SIGINT` se terminan las peticiones en curso y se cierra la base.
- **Health check:** `GET /api/health` devuelve `status`, entorno, `uptime`, `timestamp` y estado de la base (`200`, o `503` si no hay conexión). No expone información sensible.

**Criterio sobre los endpoints internos en producción:**

| Endpoint | En producción | Motivo |
|---|---|---|
| `/api/mocks/*` | No disponible (`404`) | Inserta datos de prueba |
| `/api/loggerTest` | No disponible (`404`) | Genera logs de error a propósito |
| `/api/docs` (Swagger) | Disponible; se apaga con `SWAGGER_ENABLED=false` | No contiene secretos y sirve para probar el contenedor |
| `/api/health` | Disponible | Lo usan Docker y los balanceadores |

## Docker

La imagen (`Dockerfile`) es **multi-stage**: una etapa instala solo las dependencias de producción y la etapa final copia únicamente `node_modules` y `src/`. Corre con un usuario sin privilegios, define un `HEALTHCHECK` y expone el puerto **8080**. El `.dockerignore` deja afuera `node_modules`, `.env*`, `.git`, `logs`, `uploads`, `tests`, `coverage` y temporales.

### Con Docker Compose (recomendado)

Levanta la API **y** una base MongoDB. No hace falta crear ningún archivo antes. La API no arranca hasta que MongoDB pasa su healthcheck.

```bash
docker-compose up --build        # o: docker compose up --build
```

- API: `http://localhost:8080` · health: `/api/health` · Swagger: `/api/docs`.
- Usuarios de prueba: `docker-compose exec api npm run seed`.
- Detener: `docker-compose down` (agregá `-v` para borrar también los volúmenes).
- Variables opcionales (se leen del entorno o de un `.env` junto al compose): `JWT_SECRET`, `JWT_EXPIRES_IN`, `LOG_LEVEL`, `SWAGGER_ENABLED`. Si no se define `JWT_SECRET`, se usa un valor de **demostración**: en un entorno real definí el tuyo.

### Solo la imagen

```bash
docker build -t shipnow-api .
cp .env.production.example .env.production     # completar MONGODB_URI y JWT_SECRET
docker run -d --name shipnow-api --env-file .env.production -p 8080:8080 \
  -v shipnow_uploads:/app/uploads -v shipnow_logs:/app/logs shipnow-api
```

Dentro del contenedor `localhost` es el propio contenedor: usá una base en la nube (Atlas) o `host.docker.internal`. Para otro puerto, cambiá `PORT` y el mapeo `-p`.

## Logs y uploads: aclaraciones

- `logs/` y `uploads/` **no se suben al repo**: en el repositorio solo existe el archivo `.gitkeep` de cada carpeta, así quedan saneadas (sin archivos de pruebas locales).
- Los tests guardan sus archivos en `uploads/test/`, que se limpia solos antes de cada test y al terminar.
- El sistema de archivos de un contenedor es descartable: por eso `uploads/` y `logs/` se montan como **volúmenes**. Es una solución para una sola instancia: con varias réplicas, los archivos deberían ir a un almacenamiento compartido (por ejemplo, un bucket S3).
- Los archivos subidos **no se sirven públicamente**: solo se guarda la referencia en la base.

## Archivos que no deben subirse al repo

`node_modules/`, `.env`, `.env.test`, `.env.production`, el contenido de `logs/` y `uploads/`, `coverage/` y archivos temporales. Todos están en `.gitignore`.

## Datos de prueba (mocks)

Fuera de producción, `/api/mocks` genera usuarios, repartidores, pedidos y entregas simulados, consistentes con los modelos y las constantes del proyecto, y puede insertarlos relacionados en la base (`POST /api/mocks/generateData` con `{ "users": 5, "drivers": 3, "orders": 20, "deliveries": 8 }`). Validan cantidades (0 a 100) y responden con el formato de error estándar.

## Dependencias

`npm audit` queda con 3 avisos de severidad moderada, dentro de las dependencias internas de `swagger-jsdoc` (`glob` y `minimatch`), que solo leen los archivos `.yaml` propios al arrancar y no reciben datos de usuarios.
