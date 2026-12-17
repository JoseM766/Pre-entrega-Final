import fs from "node:fs";
import path from "node:path";
import { expect } from "chai";
import { parse as parseYaml } from "yaml";

// Higiene del repositorio: lo que se entrega (Docker, .gitignore, variables de entorno) está completo y es coherente.
const ROOT = process.cwd();
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const lines = (file) => read(file).split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

describe("Repositorio", () => {
  describe("Dockerfile", () => {
    const dockerfile = read("Dockerfile");

    it("es multi-stage: una etapa de dependencias y una imagen final", () => {
      expect(dockerfile.match(/^FROM /gm)).to.have.lengthOf(2);
      expect(dockerfile).to.match(/^FROM node:\S+ AS deps$/m).and.match(/^FROM node:\S+ AS runtime$/m);
      expect(dockerfile).to.include("COPY --from=deps /app/node_modules ./node_modules");
    });

    it("instala solo dependencias de producción, expone el puerto, corre sin root y define el health check", () => {
      expect(dockerfile).to.include("npm ci --omit=dev");
      expect(dockerfile).to.match(/^EXPOSE 8080$/m);
      expect(dockerfile).to.match(/^USER node$/m);
      expect(dockerfile).to.match(/^HEALTHCHECK /m).and.include("/api/health");
      expect(dockerfile).to.match(/^CMD \["node", "src\/server\.js"\]$/m);
    });

    it("copia solo lo necesario (nunca el proyecto entero, ni archivos .env)", () => {
      expect(dockerfile).to.not.match(/^COPY \. /m);
      expect(dockerfile).to.not.match(/COPY .*\.env/);
      expect(dockerfile).to.match(/^COPY src \.\/src$/m);
    });
  });

  describe(".dockerignore", () => {
    it("deja afuera node_modules, .env, .git, logs, uploads, coverage y temporales", () => {
      expect(lines(".dockerignore")).to.include.members(["node_modules", ".env", ".env.*", ".git", "logs", "uploads", "coverage", "tmp", "*.tmp", "tests"]);
    });
  });

  describe("docker-compose.yml", () => {
    const compose = parseYaml(read("docker-compose.yml"));

    it("incluye la API y una instancia de MongoDB", () => {
      expect(Object.keys(compose.services)).to.have.members(["api", "mongo"]);
      expect(compose.services.mongo.image).to.match(/^mongo:/);
      expect(compose.services.api.build).to.equal(".");
    });

    it("MongoDB tiene healthcheck y la API no inicia hasta que la base está lista", () => {
      expect(compose.services.mongo.healthcheck.test).to.be.an("array").that.includes("mongosh");
      expect(compose.services.mongo.healthcheck.retries).to.be.at.least(3);
      expect(compose.services.api.depends_on.mongo).to.deep.equal({ condition: "service_healthy" });
    });

    it("la API recibe sus variables de entorno, usa la base del compose y publica el puerto 8080", () => {
      const { environment, ports } = compose.services.api;
      expect(environment).to.include.keys("NODE_ENV", "PORT", "MONGODB_URI", "JWT_SECRET");
      expect(environment.NODE_ENV).to.equal("production");
      expect(environment.MONGODB_URI).to.equal("mongodb://mongo:27017/shipnow");
      expect(ports).to.include("8080:8080");
    });

    it("la base, los archivos subidos y los logs viven en volúmenes", () => {
      expect(Object.keys(compose.volumes)).to.have.members(["mongo_data", "uploads_data", "logs_data"]);
      expect(compose.services.api.volumes).to.include.members(["uploads_data:/app/uploads", "logs_data:/app/logs"]);
    });
  });

  describe(".gitignore y carpetas de datos", () => {
    it("ignora node_modules, los .env reales, logs, uploads y coverage", () => {
      expect(lines(".gitignore")).to.include.members(["node_modules/", ".env", ".env.test", ".env.production", "logs/*", "uploads/*", "coverage/"]);
    });

    it("logs/ y uploads/ quedan en el repo vacíos (solo .gitkeep)", () => {
      expect(lines(".gitignore")).to.include.members(["!logs/.gitkeep", "!uploads/.gitkeep"]);
      expect(fs.existsSync(path.join(ROOT, "logs", ".gitkeep"))).to.equal(true);
      expect(fs.existsSync(path.join(ROOT, "uploads", ".gitkeep"))).to.equal(true);
    });
  });

  describe("variables de entorno", () => {
    // Todas las variables que lee la configuración
    const usedVariables = [...new Set([...read("src/config/env.config.js").matchAll(/process\.env\.([A-Z_]+)/g)].map((match) => match[1]))];

    it("la configuración lee las variables esperadas", () => {
      expect(usedVariables).to.include.members(["NODE_ENV", "PORT", "MONGODB_URI", "JWT_SECRET", "JWT_EXPIRES_IN", "LOG_LEVEL", "SWAGGER_ENABLED", "API_BASE_URL"]);
    });

    for (const file of [".env.example", ".env.production.example"]) {
      it(`${file} documenta TODAS las variables`, () => {
        const declared = lines(file).map((line) => line.split("=")[0]);
        expect(declared).to.include.members(usedVariables);
      });

      it(`${file} no contiene credenciales reales`, () => {
        const values = Object.fromEntries(lines(file).map((line) => [line.split("=")[0], line.slice(line.indexOf("=") + 1)]));
        expect(values.JWT_SECRET, "JWT_SECRET").to.equal("");
        // la URI es de ejemplo (usuario/contraseña de relleno) o local, nunca una real
        expect(values.MONGODB_URI).to.satisfy((uri) => !uri.includes("@") || uri.includes("USUARIO:PASSWORD"));
      });
    }

    it(".env.test.example usa una base de datos de test", () => {
      expect(read(".env.test.example")).to.match(/MONGODB_URI=\S*test\S*/);
    });
  });

  describe("package.json", () => {
    const pkg = JSON.parse(read("package.json"));

    it("define los scripts para ejecutar, desarrollar, cargar datos y testear", () => {
      expect(pkg.scripts).to.include.keys("start", "dev", "seed", "test");
      expect(pkg.scripts.start).to.equal("node src/server.js");
    });

    it("las herramientas de testing son dependencias de desarrollo (no entran a la imagen)", () => {
      expect(Object.keys(pkg.devDependencies)).to.include.members(["mocha", "chai", "supertest"]);
      expect(Object.keys(pkg.dependencies)).to.not.include.members(["mocha", "chai", "supertest"]);
    });
  });
});
