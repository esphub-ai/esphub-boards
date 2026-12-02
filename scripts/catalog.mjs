import { readFileSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export const segmentPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const boardIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const socPattern = /^esp32[a-z0-9]*$/;
export const bootloaderPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const schemaDir = new URL("../schema/", import.meta.url);

function parseSchemaFile(url, label) {
  const raw = JSON.parse(readFileSync(url, "utf8"));
  return checkSchemaDocument(raw, label);
}

function checkEnumDef(defs, name, label, pattern = null) {
  const def = defs?.[name];
  if (!def || !Array.isArray(def.enum) || !def.enum.length) {
    throw new Error(`${label}: $defs.${name}.enum must be a non-empty array`);
  }
  for (const value of def.enum) {
    if (typeof value !== "string" || !value.length) {
      throw new Error(`${label}: $defs.${name}.enum entries must be non-empty strings`);
    }
    if (pattern && !pattern.test(value)) {
      throw new Error(`${label}: $defs.${name}.enum value "${value}" has invalid format`);
    }
  }
  if (new Set(def.enum).size !== def.enum.length) {
    throw new Error(`${label}: $defs.${name}.enum has duplicates`);
  }
  return def.enum;
}

function checkSchemaDocument(raw, label) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${label}: schema must be a JSON object`);
  }
  if (raw.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    throw new Error(`${label}: $schema must be JSON Schema Draft 2020-12`);
  }
  if (!raw.properties || typeof raw.properties !== "object") {
    throw new Error(`${label}: missing top-level properties`);
  }
  if (!raw.$defs || typeof raw.$defs !== "object") {
    throw new Error(`${label}: missing $defs`);
  }
  return raw;
}

function buildVocabulary(boardSchema, socSchema) {
  const bDefs = boardSchema.$defs;
  const sDefs = socSchema.$defs;
  const radioType = checkEnumDef(bDefs, "radioType", "board.schema.json", segmentPattern);
  const radioChipsByType = {};
  const radioAllowedKeys = {};
  for (const type of radioType) {
    const variant = bDefs[`${type}Radio`];
    if (!variant || variant.properties?.type?.const !== type) {
      throw new Error(`board.schema.json: $defs.${type}Radio must define type.const = "${type}"`);
    }
    radioAllowedKeys[type] = Object.keys(variant.properties);
    const chipDefName = `${type}Chip`;
    if (variant.properties.chip) {
      radioChipsByType[type] = checkEnumDef(bDefs, chipDefName, "board.schema.json", segmentPattern);
    } else {
      radioChipsByType[type] = null;
    }
  }
  return {
    arch: checkEnumDef(sDefs, "arch", "soc.schema.json"),
    wifiGen: checkEnumDef(sDefs, "wifiGen", "soc.schema.json"),
    wifiBand: checkEnumDef(sDefs, "wifiBand", "soc.schema.json"),
    wifiPhy: checkEnumDef(sDefs, "wifiPhy", "soc.schema.json"),
    btMode: checkEnumDef(sDefs, "btMode", "soc.schema.json"),
    bleVersion: checkEnumDef(sDefs, "bleVersion", "soc.schema.json"),
    ieee802154: checkEnumDef(sDefs, "ieee802154", "soc.schema.json"),
    flashBus: checkEnumDef(bDefs, "flashBus", "board.schema.json"),
    psramBus: checkEnumDef(bDefs, "psramBus", "board.schema.json"),
    consoleType: checkEnumDef(bDefs, "consoleType", "board.schema.json"),
    formFactor: checkEnumDef(bDefs, "formFactor", "board.schema.json", segmentPattern),
    coprocessorLink: checkEnumDef(bDefs, "coprocessorLink", "board.schema.json", segmentPattern),
    radioType,
    radioChipsByType,
    radioAllowedKeys,
    loraBand: checkEnumDef(bDefs, "loraBand", "board.schema.json", /^\d+(\.\d+)?$/),
    displayTech: checkEnumDef(bDefs, "displayTech", "board.schema.json", segmentPattern),
    displayShape: checkEnumDef(bDefs, "displayShape", "board.schema.json", segmentPattern),
    displayColor: checkEnumDef(bDefs, "displayColor", "board.schema.json", segmentPattern),
    cameraSensor: checkEnumDef(bDefs, "cameraSensor", "board.schema.json", segmentPattern),
  };
}

export const boardSchema = parseSchemaFile(
  new URL("board.schema.json", schemaDir),
  "schema/board.schema.json",
);
export const socSchema = parseSchemaFile(
  new URL("soc.schema.json", schemaDir),
  "schema/soc.schema.json",
);

// Canonical vocabulary read directly from schema/board.schema.json and
// schema/soc.schema.json so CI validation and JSON Schema cannot drift.
export const vocabulary = buildVocabulary(boardSchema, socSchema);

const allowedBoardKeys = new Set(Object.keys(boardSchema.properties));
const allowedSpecKeys = new Set(Object.keys(boardSchema.properties.spec.properties));
const allowedHardwareKeys = Object.keys(boardSchema.properties.hardware.properties);
const allowedSocKeys = Object.keys(socSchema.properties);
const allowedDirEntries = new Set(["board.json", "photo.webp"]);
const socFilePattern = /^(esp32[a-z0-9]*)\.json$/;
const uartDefaultSocs = new Set(["esp32", "esp32s31"]);

export async function validateSchemaFiles(rootDir) {
  const dir = join(rootDir, "schema");
  const boardRaw = JSON.parse(await readFile(join(dir, "board.schema.json"), "utf8"));
  const socRaw = JSON.parse(await readFile(join(dir, "soc.schema.json"), "utf8"));
  const checkedBoard = checkSchemaDocument(boardRaw, "schema/board.schema.json");
  const checkedSoc = checkSchemaDocument(socRaw, "schema/soc.schema.json");
  const vocab = buildVocabulary(checkedBoard, checkedSoc);
  return { boardSchema: checkedBoard, socSchema: checkedSoc, vocabulary: vocab };
}

export function validateWebp(bytes, label = "photo.webp") {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 20 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString("ascii", 8, 12) !== "WEBP" ||
    !["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16))
  ) {
    throw new Error(`Invalid WebP image: ${label}`);
  }
}

export function validateBoardRecord(id, raw) {
  if (!boardIdPattern.test(id)) {
    throw new Error(`Invalid board ID: ${id}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Board ${id}: board.json must be a JSON object`);
  }
  for (const key of Object.keys(raw)) {
    if (!allowedBoardKeys.has(key)) {
      throw new Error(`Board ${id}: unexpected field "${key}"`);
    }
  }

  const { name, model, bootloader, spec } = raw;
  if (typeof name !== "string" || !name.trim()) {
    throw new Error(`Board ${id}: name must be a non-empty string`);
  }
  if (typeof model !== "string" || !model.trim()) {
    throw new Error(`Board ${id}: model must be a non-empty string`);
  }
  if (typeof bootloader !== "string" || !bootloaderPattern.test(bootloader)) {
    throw new Error(`Board ${id}: bootloader must be a non-empty slug`);
  }

  let product_url = null;
  if (raw.product_url !== undefined && raw.product_url !== null) {
    if (typeof raw.product_url !== "string" || !raw.product_url.startsWith("https://")) {
      throw new Error(`Board ${id}: product_url must start with https://`);
    }
    let parsed;
    try {
      parsed = new URL(raw.product_url);
    } catch {
      throw new Error(`Board ${id}: product_url is not a valid URL`);
    }
    if (parsed.protocol !== "https:") {
      throw new Error(`Board ${id}: product_url must use https://`);
    }
    product_url = raw.product_url;
  }

  let display_order = null;
  if (raw.display_order !== undefined && raw.display_order !== null) {
    if (!Number.isSafeInteger(raw.display_order)) {
      throw new Error(`Board ${id}: display_order must be an integer or null`);
    }
    display_order = raw.display_order;
  }

  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new Error(`Board ${id}: spec must be a JSON object`);
  }
  for (const key of Object.keys(spec)) {
    if (!allowedSpecKeys.has(key)) {
      throw new Error(`Board ${id}: unexpected spec field "${key}"`);
    }
  }

  const { soc, flash_mb, flash_bus, psram, console: consoleType } = spec;
  const psram_mb = validatePsramSize(id, psram, spec.psram_mb);
  if (typeof soc !== "string" || !socPattern.test(soc)) {
    throw new Error(`Board ${id}: invalid spec.soc "${soc}"`);
  }
  if (!Number.isSafeInteger(flash_mb) || flash_mb < 4) {
    throw new Error(`Board ${id}: spec.flash_mb must be an integer >= 4`);
  }
  if (flash_bus !== "quad" && flash_bus !== "octal") {
    throw new Error(`Board ${id}: spec.flash_bus must be "quad" or "octal"`);
  }
  if (psram !== null && psram !== "quad" && psram !== "octal") {
    throw new Error(`Board ${id}: spec.psram must be "quad", "octal", or null`);
  }
  const nativeConsole = soc === "esp32s2" ? "usb-cdc" : "usb-serial-jtag";
  if (consoleType !== nativeConsole && consoleType !== "uart") {
    throw new Error(`Board ${id}: spec.console must be "${nativeConsole}" or "uart"`);
  }

  const expectedPrefix = `${soc}-${flash_mb}mb`;
  if (bootloader !== expectedPrefix && !bootloader.startsWith(expectedPrefix + "-")) {
    throw new Error(
      `Board ${id}: bootloader "${bootloader}" does not match spec prefix "${expectedPrefix}"`,
    );
  }
  const suffixTags = bootloader
    .slice(expectedPrefix.length)
    .split("-")
    .filter(Boolean);
  const hasOpi = suffixTags.includes("opi");
  if (hasOpi !== (flash_bus === "octal")) {
    throw new Error(
      `Board ${id}: bootloader "${bootloader}" conflicts with spec.flash_bus "${flash_bus}"`,
    );
  }
  const hasUartTag = suffixTags.includes("uart");
  if (uartDefaultSocs.has(soc)) {
    if (consoleType !== "uart") {
      throw new Error(`Board ${id}: ${soc} requires spec.console "uart"`);
    }
    if (hasUartTag) {
      throw new Error(`Board ${id}: ${soc} bootloader "${bootloader}" must not include redundant "-uart"`);
    }
  } else if (hasUartTag !== (consoleType === "uart")) {
    throw new Error(
      `Board ${id}: bootloader "${bootloader}" conflicts with spec.console "${consoleType}"`,
    );
  }

  const vendor = id.split("/")[0];
  return {
    id,
    vendor,
    name: name.trim(),
    model: model.trim(),
    soc,
    flash_mb,
    flash_bus,
    psram,
    psram_mb,
    console: consoleType,
    hardware: validateHardware(id, raw.hardware),
    bootloader,
    product_url,
    display_order,
  };
}

// psram: null already means "no PSRAM", so its size is known to be 0. A board
// with PSRAM has an unknown size (null) until spec.psram_mb is annotated.
function validatePsramSize(id, psram, size) {
  if (size === undefined || size === null) return psram === null ? 0 : null;
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new Error(`Board ${id}: spec.psram_mb must be a non-negative integer`);
  }
  if ((psram === null) !== (size === 0)) {
    throw new Error(
      `Board ${id}: spec.psram_mb ${size} conflicts with spec.psram ${JSON.stringify(psram)}`,
    );
  }
  return size;
}

const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function checkObject(label, value, allowed) {
  if (!isObject(value)) throw new Error(`${label} must be a JSON object`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${label}: unexpected field "${key}"`);
  }
}

function checkEnum(label, value, values) {
  if (!values.includes(value)) {
    throw new Error(`${label} must be one of ${values.join(", ")}; got ${JSON.stringify(value)}`);
  }
}

function checkSet(label, value, values) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  for (const item of value) checkEnum(`${label}[]`, item, values);
  if (new Set(value).size !== value.length) throw new Error(`${label} has duplicates`);
}

function checkNumber(label, value, { integer = false, min = 0 } = {}) {
  const ok = integer ? Number.isSafeInteger(value) : Number.isFinite(value);
  if (typeof value !== "number" || !ok || value < min) {
    throw new Error(`${label} must be ${integer ? "an integer" : "a number"} >= ${min}`);
  }
}

function checkList(label, value, check) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  value.forEach((item, index) => check(`${label}[${index}]`, item));
}

// Board-level hardware. Every key is optional: an absent key means "not
// annotated yet" and stays unknown to queries, while [] / false / 0 mean
// "known to be absent". Inside list items only the identifying field is
// required.
export function validateHardware(id, raw) {
  if (raw === undefined) return {};
  const label = `Board ${id}: hardware`;
  checkObject(label, raw, allowedHardwareKeys);
  if (raw.form_factor !== undefined)
    checkEnum(`${label}.form_factor`, raw.form_factor, vocabulary.formFactor);
  if (raw.coprocessors !== undefined)
    checkList(`${label}.coprocessors`, raw.coprocessors, (at, item) => {
      checkObject(at, item, ["soc", "via"]);
      if (typeof item.soc !== "string" || !socPattern.test(item.soc))
        throw new Error(`${at}.soc must be a SoC ID such as "esp32c6"`);
      if (item.via !== undefined) checkEnum(`${at}.via`, item.via, vocabulary.coprocessorLink);
    });
  if (raw.radios !== undefined)
    checkList(`${label}.radios`, raw.radios, (at, item) => {
      if (!isObject(item)) throw new Error(`${at} must be a JSON object`);
      checkEnum(`${at}.type`, item.type, vocabulary.radioType);
      checkObject(at, item, vocabulary.radioAllowedKeys[item.type]);
      if (item.chip !== undefined) {
        checkEnum(`${at}.chip`, item.chip, vocabulary.radioChipsByType[item.type]);
      }
      if (item.band !== undefined) {
        checkSet(`${at}.band`, item.band, vocabulary.loraBand);
      }
    });
  if (raw.displays !== undefined)
    checkList(`${label}.displays`, raw.displays, (at, item) => {
      checkObject(at, item, ["tech", "touch", "size", "shape", "color"]);
      checkEnum(`${at}.tech`, item.tech, vocabulary.displayTech);
      if (item.touch !== undefined && typeof item.touch !== "boolean")
        throw new Error(`${at}.touch must be true or false`);
      if (item.size !== undefined) checkNumber(`${at}.size`, item.size, { min: 0.1 });
      if (item.shape !== undefined) checkEnum(`${at}.shape`, item.shape, vocabulary.displayShape);
      if (item.color !== undefined) checkEnum(`${at}.color`, item.color, vocabulary.displayColor);
    });
  if (raw.cameras !== undefined)
    checkList(`${label}.cameras`, raw.cameras, (at, item) => {
      checkObject(at, item, ["sensor", "mp"]);
      checkEnum(`${at}.sensor`, item.sensor, vocabulary.cameraSensor);
      if (item.mp !== undefined) checkNumber(`${at}.mp`, item.mp, { min: 0.01 });
    });
  if (raw.audio !== undefined) {
    checkObject(`${label}.audio`, raw.audio, ["mics", "speaker"]);
    if (raw.audio.mics !== undefined)
      checkNumber(`${label}.audio.mics`, raw.audio.mics, { integer: true });
    if (raw.audio.speaker !== undefined && typeof raw.audio.speaker !== "boolean")
      throw new Error(`${label}.audio.speaker must be true or false`);
  }
  if (raw.power !== undefined) {
    checkObject(`${label}.power`, raw.power, ["battery_mah"]);
    if (raw.power.battery_mah !== undefined)
      checkNumber(`${label}.power.battery_mah`, raw.power.battery_mah, { integer: true });
  }
  return raw;
}

// One SoC capability profile from socs/<id>.json. The API combines it with
// any board co-processors to answer Wi-Fi, Bluetooth and 802.15.4 queries.
export function validateSocProfile(id, raw) {
  if (!socPattern.test(id)) throw new Error(`Invalid SoC ID: ${id}`);
  const label = `SoC ${id}`;
  checkObject(label, raw, allowedSocKeys);
  if (typeof raw.name !== "string" || !raw.name.trim())
    throw new Error(`${label}: name must be a non-empty string`);
  checkObject(`${label}.cpu`, raw.cpu, ["arch", "cores", "mhz"]);
  checkEnum(`${label}.cpu.arch`, raw.cpu.arch, vocabulary.arch);
  checkNumber(`${label}.cpu.cores`, raw.cpu.cores, { integer: true, min: 1 });
  checkNumber(`${label}.cpu.mhz`, raw.cpu.mhz, { integer: true, min: 1 });
  if (raw.wifi !== null) {
    checkObject(`${label}.wifi`, raw.wifi, ["gen", "bands", "phy"]);
    checkEnum(`${label}.wifi.gen`, raw.wifi.gen, vocabulary.wifiGen);
    checkSet(`${label}.wifi.bands`, raw.wifi.bands, vocabulary.wifiBand);
    checkSet(`${label}.wifi.phy`, raw.wifi.phy, vocabulary.wifiPhy);
    if (!raw.wifi.bands.length || !raw.wifi.phy.length)
      throw new Error(`${label}.wifi needs bands and phy; use "wifi": null for no Wi-Fi`);
  }
  checkObject(`${label}.bt`, raw.bt, ["modes", "le"]);
  checkSet(`${label}.bt.modes`, raw.bt.modes, vocabulary.btMode);
  if (raw.bt.modes.includes("le")) checkEnum(`${label}.bt.le`, raw.bt.le, vocabulary.bleVersion);
  else if (raw.bt.le !== null) throw new Error(`${label}.bt.le must be null without "le" mode`);
  checkSet(`${label}.ieee802154`, raw.ieee802154, vocabulary.ieee802154);
  const { name, ...profile } = raw;
  return { id, name: name.trim(), profile };
}

export async function loadSocs(socsDir) {
  const entries = (await readdir(socsDir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const socs = [];
  for (const entry of entries) {
    const match = socFilePattern.exec(entry.name);
    if (!entry.isFile() || !match) throw new Error(`Unexpected entry in socs/: ${entry.name}`);
    let raw;
    try {
      raw = JSON.parse(await readFile(join(socsDir, entry.name), "utf8"));
    } catch (error) {
      throw new Error(`Invalid JSON in socs/${entry.name}: ${error.message}`);
    }
    socs.push(validateSocProfile(match[1], raw));
  }
  if (!socs.length) throw new Error("SoC catalog is empty");
  return socs;
}

// Every SoC a board uses, as host or co-processor, needs a profile so its
// radio capabilities are known.
export function checkBoardSocs(boards, socs) {
  const known = new Set(socs.map((soc) => soc.id));
  for (const board of boards) {
    for (const soc of [board.soc, ...(board.hardware.coprocessors ?? []).map((c) => c.soc)]) {
      if (!known.has(soc)) throw new Error(`Board ${board.id}: no SoC profile socs/${soc}.json`);
    }
  }
}

export async function loadCatalog(rootDir) {
  await validateSchemaFiles(rootDir);
  const socs = await loadSocs(join(rootDir, "socs"));
  const boards = await loadBoards(join(rootDir, "boards"));
  checkBoardSocs(boards, socs);
  return { socs, boards };
}

export async function loadBoards(boardsDir) {
  const vendors = (await readdir(boardsDir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const boards = [];

  for (const vendorEntry of vendors) {
    if (!vendorEntry.isDirectory() || !segmentPattern.test(vendorEntry.name)) {
      throw new Error(`Unexpected entry in boards/: ${vendorEntry.name}`);
    }
    const vendorDir = join(boardsDir, vendorEntry.name);
    const projects = (await readdir(vendorDir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    if (!projects.length) {
      throw new Error(`Empty vendor directory: ${vendorEntry.name}`);
    }
    for (const projectEntry of projects) {
      if (!projectEntry.isDirectory() || !segmentPattern.test(projectEntry.name)) {
        throw new Error(
          `Unexpected entry in boards/${vendorEntry.name}/: ${projectEntry.name}`,
        );
      }
      const id = `${vendorEntry.name}/${projectEntry.name}`;
      const boardDir = join(vendorDir, projectEntry.name);
      const files = await readdir(boardDir, { withFileTypes: true });
      let hasBoardJson = false;
      let photoPath = null;

      for (const fileEntry of files) {
        if (!allowedDirEntries.has(fileEntry.name)) {
          throw new Error(`Unexpected file in boards/${id}/: ${fileEntry.name}`);
        }
        const fullPath = join(boardDir, fileEntry.name);
        if (!(await lstat(fullPath)).isFile()) {
          throw new Error(`Expected regular file: boards/${id}/${fileEntry.name}`);
        }
        if (fileEntry.name === "board.json") hasBoardJson = true;
        if (fileEntry.name === "photo.webp") photoPath = fullPath;
      }

      if (!hasBoardJson) {
        throw new Error(`Missing board.json in boards/${id}/`);
      }

      let raw;
      try {
        raw = JSON.parse(await readFile(join(boardDir, "board.json"), "utf8"));
      } catch (error) {
        throw new Error(`Invalid JSON in boards/${id}/board.json: ${error.message}`);
      }
      const record = validateBoardRecord(id, raw);

      if (photoPath) {
        const bytes = await readFile(photoPath);
        validateWebp(bytes, `boards/${id}/photo.webp`);
      }

      boards.push({
        ...record,
        has_photo: Boolean(photoPath),
        photo_path: photoPath,
      });
    }
  }

  if (!boards.length) {
    throw new Error("Board catalog is empty");
  }
  return boards;
}
