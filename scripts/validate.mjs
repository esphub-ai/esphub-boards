import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { loadCatalog } from "./catalog.mjs";

const defaultRootDir = fileURLToPath(new URL("..", import.meta.url));
const rootDir = process.argv[2] ? resolve(process.argv[2]) : defaultRootDir;

const { socs, boards } = await loadCatalog(rootDir);
const withPhotos = boards.filter((b) => b.has_photo).length;
const withPsramSize = boards.filter((b) => b.psram_mb !== null).length;
console.log(
  `Validated ${socs.length} SoC profiles and ${boards.length} boards ` +
    `(${withPhotos} with photos, ${withPsramSize} with known PSRAM size).`,
);
