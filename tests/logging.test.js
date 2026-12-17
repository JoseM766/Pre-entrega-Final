import { expect } from "chai";
import { config } from "../src/config/index.js";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  productionEnv,
  makeTempDir,
  removeDir,
  probeApp,
  runServerUntilExit,
  startServer,
  getFreePort,
  waitForHealth,
  readLog,
  countLevels,
} from "./helpers/child-process.js";

// Archivos y consola del logger según el entorno. Cada caso corre en un proceso aparte
// (la configuración se lee una sola vez, al importar) y desde una carpeta temporal.

describe("Logging por entorno", function () {
  this.timeout(60000);

  let cwd;
  beforeEach(() => (cwd = makeTempDir()));
  afterEach(() => removeDir(cwd));

  describe("destinos del logger", () => {
    const transportsOf = (env) => probeApp(productionEnv(env), [], cwd).config.transports;

    it("producción: solo archivos (error.log y combined.log), sin consola", () => {
      const transports = transportsOf({});

      expect(transports.map((t) => t.type)).to.deep.equal(["File", "File"]);
      expect(transports.map((t) => t.file)).to.deep.equal(["error.log", "combined.log"]);
    });

    it("desarrollo: consola + los dos archivos", () => {
      const transports = transportsOf({ NODE_ENV: "development" });

      expect(transports.map((t) => t.type)).to.deep.equal(["Console", "File", "File"]);
      expect(transports.filter((t) => t.type === "File").map((t) => t.file)).to.deep.equal(["error.log", "combined.log"]);
    });

    it("testing: el logger está en silencio (ningún destino)", () => {
      expect(transportsOf({ NODE_ENV: "test" })).to.deep.equal([]);
    });

    it("error.log guarda solo error y fatal; combined.log usa el nivel configurado", () => {
      const files = transportsOf({}).filter((t) => t.type === "File");

      expect(files.find((t) => t.file === "error.log").level).to.equal("error");
      expect(files.find((t) => t.file === "combined.log").level).to.equal(null); // sin nivel propio: hereda el de LOG_LEVEL
    });

    it("los archivos rotan por tamaño y se conservan pocos (no crecen sin control)", () => {
      for (const file of transportsOf({}).filter((t) => t.type === "File")) {
        expect(file.maxsize, file.file).to.equal(10 * 1024 * 1024);
        expect(file.maxFiles, file.file).to.equal(5);
      }
    });
  });

  describe("contenido de los archivos", () => {
    it("producción: no escribe en la consola; combined.log tiene la actividad y error.log queda sin errores", async () => {
      const port = await getFreePort();
      const server = startServer(productionEnv({ PORT: String(port), MONGODB_URI: config.mongoUri }), cwd);

      try {
        await waitForHealth(port);
        await fetch(`http://127.0.0.1:${port}/api/nada`); // 404: un warning
        await new Promise((resolve) => setTimeout(resolve, 300)); // deja que se termine de escribir el archivo
        server.child.kill("SIGKILL");
        await server.exited;

        expect(server.output.text, "consola de producción").to.equal("");
        const combined = readLog(cwd, "combined.log");
        expect(combined).to.include("Conexión a MongoDB establecida").and.include("ROUTE_NOT_FOUND");
        expect(countLevels(combined)).to.include.keys("info", "warning");
        expect(readLog(cwd, "error.log")).to.equal("");
      } finally {
        server.child.kill("SIGKILL");
      }
    });

    it("desarrollo: muestra los logs en la consola; error.log solo tiene error y fatal; combined.log tiene todos los niveles", async function () {
      if (process.platform === "win32") this.skip(); // necesita SIGTERM para cerrar los archivos ordenadamente

      const port = await getFreePort();
      const server = startServer(productionEnv({ NODE_ENV: "development", PORT: String(port), MONGODB_URI: config.mongoUri }), cwd);

      try {
        await waitForHealth(port);
        await fetch(`http://127.0.0.1:${port}/api/loggerTest`); // genera un log de cada nivel
        server.child.kill("SIGTERM");
        await server.exited;

        // consola (en desarrollo)
        expect(server.output.text).to.include("Servidor ShipNow escuchando").and.include("Log de nivel fatal");

        // error.log: SOLO error y fatal
        const errorLevels = countLevels(readLog(cwd, "error.log"));
        expect(Object.keys(errorLevels).sort()).to.deep.equal(["error", "fatal"]);

        // combined.log: toda la actividad (en desarrollo, desde debug)
        const combinedLevels = countLevels(readLog(cwd, "combined.log"));
        expect(Object.keys(combinedLevels).sort()).to.deep.equal(["debug", "error", "fatal", "http", "info", "warning"]);
      } finally {
        server.child.kill("SIGKILL");
      }
    });

    it("el script seed muestra su salida en la consola aunque sea producción (por ejemplo, con docker compose exec)", () => {
      const seedFile = path.join(process.cwd(), "src", "utils", "seed.js");
      const run = spawnSync(process.execPath, [seedFile], {
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...productionEnv({ MONGODB_URI: config.mongoUri }) },
        cwd,
        encoding: "utf8",
        timeout: 30000,
      });

      expect(run.status, run.stderr).to.equal(0);
      expect(run.stdout).to.include("admin@shipnow.com").and.include("Seed finalizado");
    });

    it("producción con la base caída: el error fatal se ve en stderr (docker logs) y queda en error.log", () => {
      const run = runServerUntilExit(productionEnv({ MONGODB_URI: "mongodb://127.0.0.1:1/x?serverSelectionTimeoutMS=500" }), cwd);

      expect(run.status).to.equal(1);
      expect(run.stderr).to.include("[fatal]").and.include("No se pudo conectar a MongoDB");
      expect(readLog(cwd, "error.log")).to.include("[fatal]").and.include("No se pudo conectar a MongoDB");
    });
  });
});
