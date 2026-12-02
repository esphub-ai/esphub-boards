import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkBoardSocs,
  loadBoards,
  loadCatalog,
  loadSocs,
  validateBoardRecord,
  validateHardware,
  validateSchemaFiles,
  validateSocProfile,
  validateWebp,
} from "../scripts/catalog.mjs";

const validBoard = {
  name: "ESP32-S3-Touch-LCD-7C-Box",
  model: "Waveshare ESP32-S3-Touch-LCD-7C-Box",
  product_url: "https://www.waveshare.com/esp32-s3-touch-lcd-7c-box.htm",
  bootloader: "esp32s3-32mb-opi",
  spec: {
    soc: "esp32s3",
    flash_mb: 32,
    flash_bus: "octal",
    psram: "octal",
    console: "usb-serial-jtag",
  },
};

function minimalWebp() {
  const payload = Buffer.alloc(12);
  const buf = Buffer.alloc(20);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8L", 12, "ascii");
  payload.copy(buf, 16, 0, 4);
  return buf;
}

test("repository boards catalog passes full validation", async () => {
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const { socs, boards } = await loadCatalog(rootDir);
  assert.ok(boards.length >= 176);
  assert.ok(socs.some((soc) => soc.id === "esp32s3"));
  assert.equal(
    boards.every((b) => b.psram !== null || b.psram_mb === 0),
    true,
    "boards without PSRAM have a known size of 0",
  );
  const mosaico = boards.find((b) => b.id === "espressif/esp-mosaico");
  assert.equal(mosaico?.console, "uart");
  assert.equal("preview" in mosaico, false);
  assert.equal(
    boards.every((b) => b.has_photo),
    true,
  );
});

test("validateBoardRecord enforces required bootloader and spec consistency", () => {
  const ok = validateBoardRecord("waveshare/esp32-s3-touch-lcd-7c-box", validBoard);
  assert.equal(ok.vendor, "waveshare");
  assert.equal(ok.flash_bus, "octal");
  assert.equal(ok.display_order, null);

  // Null or missing bootloader is rejected
  assert.throws(() => validateBoardRecord("waveshare/test", { ...validBoard, bootloader: null }));
  assert.throws(() => validateBoardRecord("waveshare/test", { ...validBoard, bootloader: "" }));

  // Unexpected fields (including id and removed preview in board.json) are rejected
  assert.throws(() => validateBoardRecord("waveshare/test", { ...validBoard, id: "waveshare/test" }));
  assert.throws(() => validateBoardRecord("waveshare/test", { ...validBoard, preview: true }));

  // Bootloader / spec mismatches are rejected
  assert.throws(() =>
    validateBoardRecord("waveshare/test", { ...validBoard, bootloader: "esp32s3-16mb-opi" }),
  );
  assert.throws(() =>
    validateBoardRecord("waveshare/test", {
      ...validBoard,
      spec: { ...validBoard.spec, flash_bus: "quad" },
    }),
  );
  assert.throws(() =>
    validateBoardRecord("waveshare/test", {
      ...validBoard,
      bootloader: "esp32s3-32mb-uart",
      spec: { ...validBoard.spec, flash_bus: "quad", console: "usb-serial-jtag" },
    }),
  );
  assert.throws(() =>
    validateBoardRecord("m5stack/core2", {
      ...validBoard,
      bootloader: "esp32-16mb",
      spec: { soc: "esp32", flash_mb: 16, flash_bus: "quad", psram: "quad", console: "usb-serial-jtag" },
    }),
  );
  assert.throws(() =>
    validateBoardRecord("m5stack/core2", {
      ...validBoard,
      bootloader: "esp32-16mb-uart",
      spec: { soc: "esp32", flash_mb: 16, flash_bus: "quad", psram: "quad", console: "uart" },
    }),
  );

  // 4 MiB flash boards are allowed; < 4 MiB is rejected
  const ok4mb = validateBoardRecord("doit/esp32-devkit-v1", {
    ...validBoard,
    bootloader: "esp32-4mb",
    spec: { soc: "esp32", flash_mb: 4, flash_bus: "quad", psram: null, console: "uart" },
  });
  assert.equal(ok4mb.flash_mb, 4);
  assert.throws(() =>
    validateBoardRecord("acme/tiny", {
      ...validBoard,
      bootloader: "esp32-2mb",
      spec: { soc: "esp32", flash_mb: 2, flash_bus: "quad", psram: null, console: "uart" },
    }),
  );

  // Non-HTTPS product_url is rejected
  assert.throws(() =>
    validateBoardRecord("waveshare/test", { ...validBoard, product_url: "http://example.com" }),
  );
});

test("ESP32-S2 records bind native USB CDC and UART to the right profiles", () => {
  const board = {
    ...validBoard,
    bootloader: "esp32s2-4mb",
    spec: { soc: "esp32s2", flash_mb: 4, flash_bus: "quad", psram: "quad", console: "usb-cdc" },
  };
  assert.equal(validateBoardRecord("waveshare/test", board).console, "usb-cdc");
  const uart = { ...board, spec: { ...board.spec, console: "uart" } };
  assert.throws(() => validateBoardRecord("waveshare/test", uart), /conflicts with spec.console/);
  assert.equal(
    validateBoardRecord("waveshare/test", { ...uart, bootloader: "esp32s2-4mb-uart" }).console,
    "uart",
  );
  assert.throws(
    () => validateBoardRecord("waveshare/test", { ...board, spec: { ...board.spec, console: "usb-serial-jtag" } }),
    /spec.console/,
  );
});

test("validateWebp and loadBoards reject invalid photos or unexpected files", async () => {
  validateWebp(minimalWebp());
  assert.throws(() => validateWebp(Buffer.from("not a webp")));

  const dir = await mkdtemp(join(tmpdir(), "esphub-boards-test-"));
  try {
    const boardDir = join(dir, "acme", "devkit");
    await mkdir(boardDir, { recursive: true });
    await writeFile(join(boardDir, "board.json"), JSON.stringify(validBoard));
    const [withoutPhoto] = await loadBoards(dir);
    assert.equal(withoutPhoto.has_photo, false);

    await writeFile(join(boardDir, "photo.webp"), minimalWebp());
    const [board] = await loadBoards(dir);
    assert.equal(board.id, "acme/devkit");
    assert.equal(board.has_photo, true);

    await writeFile(join(boardDir, "extra.txt"), "nope");
    await assert.rejects(() => loadBoards(dir), /Unexpected file/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const s3Profile = {
  name: "ESP32-S3",
  cpu: { arch: "xtensa", cores: 2, mhz: 240 },
  wifi: { gen: "4", bands: ["2.4"], phy: ["b", "g", "n"] },
  bt: { modes: ["le"], le: "5" },
  ieee802154: [],
};

test("validateSocProfile accepts the query vocabulary and nothing else", () => {
  assert.deepEqual(validateSocProfile("esp32s3", s3Profile), {
    id: "esp32s3",
    name: "ESP32-S3",
    profile: {
      cpu: s3Profile.cpu,
      wifi: s3Profile.wifi,
      bt: s3Profile.bt,
      ieee802154: [],
    },
  });
  const noRadio = {
    ...s3Profile,
    wifi: null,
    bt: { modes: [], le: null },
  };
  assert.equal(validateSocProfile("esp32p4", noRadio).profile.wifi, null);

  const bad = (patch, pattern) =>
    assert.throws(() => validateSocProfile("esp32s3", { ...s3Profile, ...patch }), pattern);
  bad({ wifi: { ...s3Profile.wifi, gen: "8" } }, /wifi.gen must be one of/);
  bad({ wifi: { ...s3Profile.wifi, bands: ["2.4", "2.4"] } }, /duplicates/);
  bad({ wifi: { ...s3Profile.wifi, bands: [] } }, /use "wifi": null/);
  bad({ wifi: undefined }, /wifi must be a JSON object/);
  bad({ bt: { modes: ["le"], le: null } }, /bt.le must be one of/);
  bad({ bt: { modes: [], le: "5" } }, /bt.le must be null/);
  bad({ ieee802154: ["matter"] }, /ieee802154\[\] must be one of/);
  bad({ lora: true }, /unexpected field "lora"/);
  assert.throws(() => validateSocProfile("ESP32", s3Profile), /Invalid SoC ID/);
});

test("spec.psram_mb is derived for boards without PSRAM and checked otherwise", () => {
  const withSpec = (spec) =>
    validateBoardRecord("waveshare/test", { ...validBoard, spec: { ...validBoard.spec, ...spec } });
  assert.equal(withSpec({}).psram_mb, null, "PSRAM present, size not annotated");
  assert.equal(withSpec({ psram_mb: 8 }).psram_mb, 8);
  assert.throws(() => withSpec({ psram_mb: 0 }), /conflicts with spec.psram/);
  assert.throws(() => withSpec({ psram_mb: 2.5 }), /non-negative integer/);
  const none = validateBoardRecord("doit/esp32-devkit-v1", {
    ...validBoard,
    bootloader: "esp32-4mb",
    spec: { soc: "esp32", flash_mb: 4, flash_bus: "quad", psram: null, console: "uart" },
  });
  assert.equal(none.psram_mb, 0);
});

test("validateHardware keeps unknown apart from absent and checks every value", () => {
  assert.deepEqual(validateBoardRecord("waveshare/test", validBoard).hardware, {});
  const hardware = {
    form_factor: "wearable",
    coprocessors: [{ soc: "esp32c6", via: "esp-hosted" }],
    radios: [{ type: "lora", chip: "sx1262", band: ["868", "915"] }, { type: "gnss" }],
    displays: [{ tech: "amoled", touch: true, size: 2.06, shape: "rect", color: "color" }],
    cameras: [],
    audio: { mics: 1, speaker: true },
    power: { battery_mah: 1100 },
  };
  assert.deepEqual(
    validateBoardRecord("waveshare/test", { ...validBoard, hardware }).hardware,
    hardware,
  );

  const bad = (patch, pattern) =>
    assert.throws(() => validateHardware("acme/x", { ...hardware, ...patch }), pattern);
  bad({ form_factor: "box" }, /form_factor must be one of/);
  bad({ displays: [{ touch: true }] }, /displays\[0\].tech must be one of/);
  bad({ displays: [{ tech: "lcd", size: "2in" }] }, /size must be a number/);
  bad({ radios: [{ type: "lora", band: [868] }] }, /band\[\] must be one of/);
  bad({ radios: [{ type: "lora", band: ["868", "868"] }] }, /duplicates/);
  bad({ radios: [{ type: "lora", chip: "sx-1262" }] }, /chip must be one of/);
  bad({ radios: [{ type: "ir", chip: "irm56384" }] }, /unexpected field "chip"/);
  bad({ radios: [{ type: "nfc", band: ["868"] }] }, /unexpected field "band"/);
  bad({ cameras: [{ sensor: "OV5640" }] }, /sensor must be one of/);
  bad({ audio: { mics: 1, speaker: "yes" } }, /speaker must be true or false/);
  bad({ coprocessors: [{ soc: "c6" }] }, /SoC ID/);
  bad({ wifi: { gen: "6" } }, /unexpected field "wifi"/);
  assert.throws(() => validateHardware("acme/x", []), /must be a JSON object/);
});

test("schema/board.schema.json and schema/soc.schema.json pass schema self-check", async () => {
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const { boardSchema, socSchema, vocabulary } = await validateSchemaFiles(rootDir);
  assert.equal(boardSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(socSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.ok(vocabulary.cameraSensor.includes("ov5640"));
  assert.ok(vocabulary.loraBand.includes("915"));
  assert.ok(vocabulary.radioChipsByType.lora.includes("sx1262"));
  assert.equal(vocabulary.radioChipsByType.ir, null);
});

test("every host and co-processor SoC needs a profile", async () => {
  const socs = [validateSocProfile("esp32s3", s3Profile)];
  const board = validateBoardRecord("waveshare/test", validBoard);
  checkBoardSocs([board], socs);
  const p4 = { ...board, soc: "esp32p4" };
  assert.throws(() => checkBoardSocs([p4], socs), /no SoC profile socs\/esp32p4.json/);
  const hosted = { ...board, hardware: { coprocessors: [{ soc: "esp32c6" }] } };
  assert.throws(() => checkBoardSocs([hosted], socs), /socs\/esp32c6.json/);

  const dir = await mkdtemp(join(tmpdir(), "esphub-socs-test-"));
  try {
    await writeFile(join(dir, "esp32s3.json"), JSON.stringify(s3Profile));
    assert.deepEqual((await loadSocs(dir)).map((soc) => soc.id), ["esp32s3"]);
    await writeFile(join(dir, "notes.md"), "nope");
    await assert.rejects(() => loadSocs(dir), /Unexpected entry in socs/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
