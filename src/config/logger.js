import path from "node:path";
import winston from "winston";
import { config } from "./index.js";
import { LOG_LEVELS, LOG_LEVEL_PRIORITY, LOG_COLORS, NODE_ENVIRONMENTS } from "../constants/index.js";

// Logger centralizado: el resto del proyecto solo hace  import { logger } from "../config/logger.js"
// Niveles (de más a menos severo): fatal, error, warning, info, http, debug.

winston.addColors(LOG_COLORS);

// Línea:  2026-08-01 10:12:03 [info]    mensaje   (+ stack en una línea nueva si lo hay)
const baseFormat = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.errors({ stack: true }),
  winston.format((info) => {
    info.level = `[${info.level}]`.padEnd(10);
    return info;
  })()
);

const printLine = winston.format.printf(({ timestamp, level, message, stack }) => {
  return `${timestamp} ${level}${message}${stack ? `\n${stack}` : ""}`;
});

// La consola solo existe en desarrollo, por eso siempre lleva colores.
const consoleFormat = winston.format.combine(baseFormat, winston.format.colorize(), printLine);

const fileFormat = winston.format.combine(baseFormat, printLine);

// --- Destinos de los logs, según el entorno ---
//   development: consola (con colores) + archivos
//   production:  solo archivos (la consola queda libre; los logs viven en logs/ y se montan como volumen en Docker)
//   test:        ninguno (el logger está en silencio)
//
// Archivos (carpeta logs/, fuera del repo):
//   error.log     solo error y fatal
//   combined.log  toda la actividad desde el nivel configurado (LOG_LEVEL) hacia arriba
// Rotación por tamaño: cuando un archivo llega al máximo se archiva (error1.log, combined1.log...) y se
// conservan unos pocos, así los logs nunca crecen sin control.
const logsDir = path.join(process.cwd(), config.logs.dir);
const ROTATION = { maxsize: 10 * 1024 * 1024, maxFiles: 5, tailable: true };

const fileTransports = config.isTest
  ? []
  : [
      new winston.transports.File({ filename: "error.log", dirname: logsDir, level: LOG_LEVELS.ERROR, format: fileFormat, ...ROTATION }),
      new winston.transports.File({ filename: "combined.log", dirname: logsDir, format: fileFormat, ...ROTATION }),
    ];

const consoleTransports =
  config.nodeEnv === NODE_ENVIRONMENTS.DEVELOPMENT ? [new winston.transports.Console({ format: consoleFormat })] : [];

export const logger = winston.createLogger({
  levels: LOG_LEVEL_PRIORITY,
  level: config.logs.level,
  silent: config.isTest, // durante los tests no se escribe en ningún lado
  transports: [...consoleTransports, ...fileTransports],
});

// Para scripts de línea de comandos (como el seed): su salida tiene que verse siempre, incluso en producción
// (donde el logger normal no usa la consola). En desarrollo la consola ya está activa y no se duplica.
export const enableConsoleOutput = () => {
  if (config.isTest || logger.transports.some((transport) => transport instanceof winston.transports.Console)) return;
  logger.add(new winston.transports.Console({ format: winston.format.combine(baseFormat, printLine) }));
};

// Cierra los archivos de logs y espera a que terminen de escribirse.
// Hay que usarlo antes de cortar el proceso (process.exit): si no, el último log (justo el fatal)
// podría perderse sin llegar al archivo.
const closeTransport = (transport) =>
  new Promise((resolve) => {
    // Si algo se traba, no dejamos el proceso colgado más de 2 segundos.
    const fallback = setTimeout(resolve, 2000);
    const done = () => {
      clearTimeout(fallback);
      resolve();
    };

    // El archivo real es "_dest": se espera a que termine de volcar todo lo pendiente.
    const destination = transport._dest;
    if (destination) destination.once("finish", done);
    transport.close(destination ? undefined : done);
  });

export const closeLogger = () => Promise.all(fileTransports.map(closeTransport));
