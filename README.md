# EspHub Boards

Canonical hardware board catalog, SoC capability profiles and board photos for [EspHub](https://esphub.ai). EspHub's board query language (`boards_search`, `GET /boards?q=` and the boards page filters) reads this data.

Each board lives in its own directory under `boards/<vendor>/<slug>/`:

```text
boards/<vendor>/<slug>/
├── board.json    # Hardware specification and bootloader binding
└── photo.webp    # Optional product photo (WebP)
```

## Schema and controlled vocabulary

- [`schema/board.schema.json`](schema/board.schema.json) and [`schema/soc.schema.json`](schema/soc.schema.json) are the canonical JSON Schema (Draft 2020-12) definitions for `boards/<vendor>/<slug>/board.json` and `socs/<soc>.json`.
- `scripts/catalog.mjs` reads its allowed fields and enum values (including `radios[].chip` per radio type, `radios[].band`, and `cameras[].sensor`) directly from these schema files, and CI verifies both schemas on every pull request and push.
- When a new board introduces a genuinely new radio chip, LoRa band or camera sensor, add its canonical lowercase slug to `schema/board.schema.json` in the same PR so synonyms cannot creep in.

## `board.json` schema

The board ID (`<vendor>/<slug>`) and `vendor` are derived from the directory path.

```json
{
  "name": "ESP32-S3-Touch-LCD-7C-Box",
  "model": "Waveshare ESP32-S3-Touch-LCD-7C-Box",
  "product_url": "https://www.waveshare.com/esp32-s3-touch-lcd-7c-box.htm",
  "bootloader": "esp32s3-32mb-opi",
  "spec": {
    "soc": "esp32s3",
    "flash_mb": 32,
    "flash_bus": "octal",
    "psram": "octal",
    "console": "usb-serial-jtag"
  }
}
```

- `bootloader` is required and must match `spec` (`${soc}-${flash_mb}mb`, `-opi` for octal flash, `-uart` for UART console on chips whose default console is USB-Serial-JTAG).
- ESP32-S2 native USB boards use `console: "usb-cdc"`. ESP32-S2 boards with an external USB-to-UART bridge use the `-uart` bootloader variant.
- Optional fields: `product_url` (`https://` URL), `display_order` (integer or `null`), `spec.psram_mb` and `hardware` (below).

### PSRAM size

`spec.psram` names the PSRAM bus; `null` means the board has none, so its size is known to be 0 and `psram_mb` may be omitted. For a board with PSRAM, set `spec.psram_mb` (for example `8` for an N16R8 module). Until then its size is unknown and the boards page keeps the PSRAM size filter hidden.

### `hardware`

Board-level hardware the SoC profile cannot tell. Every key is optional. An absent key means "not annotated yet" and stays unknown to queries; `[]`, `false` or `0` mean "known to be absent". A filter appears on the boards page only once every board is annotated for it, so annotate one key across the whole catalog at a time.

```json
"hardware": {
  "form_factor": "wearable",
  "coprocessors": [{ "soc": "esp32c6", "via": "esp-hosted" }],
  "radios": [{ "type": "lora", "chip": "sx1262", "band": ["868", "915"] }, { "type": "gnss" }],
  "displays": [{ "tech": "amoled", "touch": true, "size": 2.06, "shape": "rect", "color": "color" }],
  "cameras": [],
  "audio": { "mics": 1, "speaker": true },
  "power": { "battery_mah": 1100 }
}
```

| Key | Values |
|---|---|
| `form_factor` | `module`, `devkit`, `enclosed`, `wearable` |
| `coprocessors[]` | `soc` (needs a profile in `socs/`), optional `via`: `esp-hosted`, `sdio`, `spi`, `uart` |
| `radios[]` | `type`: `lora`, `cellular`, `gnss`, `nfc`, `ir`; optional `chip` slug and `band` (MHz strings) |
| `displays[]` | `tech`: `lcd`, `amoled`, `oled`, `epaper`, `rlcd`, `led-matrix`; optional `touch`, `size` (inches), `shape` (`rect`, `round`, `bar`), `color` (`mono`, `gray`, `color`) |
| `cameras[]` | `sensor` slug such as `ov5640`; optional `mp` |
| `audio` | `mics` (count), `speaker` (boolean) |
| `power` | `battery_mah` (0 for none) |

Declare co-processors for every board whose SoC has no radio (ESP32-P4). Without them its Wi-Fi and Bluetooth stay unknown.

## SoC profiles

`socs/<soc>.json` describes what a SoC can do. Every SoC used by a board, as host or co-processor, needs a profile.

```json
{
  "name": "ESP32-C5",
  "cpu": { "arch": "riscv", "cores": 1, "mhz": 240 },
  "wifi": { "gen": "6", "bands": ["2.4", "5"], "phy": ["a", "b", "g", "n", "ac", "ax"] },
  "bt": { "modes": ["le"], "le": "5" },
  "ieee802154": ["thread", "zigbee"]
}
```

- `cpu.arch`: `xtensa` or `riscv`.
- `wifi`: `null` for no Wi-Fi; `gen` is `4`, `5`, `6`, `6e` or `7`; `bands` from `2.4`, `5`, `6`; `phy` from `a`, `b`, `g`, `n`, `ac`, `ax`, `be`.
- `bt.modes` from `le`, `classic`, `le-audio`; `bt.le` is the BLE version (`4.2`, `5`, `5.3`, `5.4`) and `null` without `le`.
- `ieee802154` from `thread`, `zigbee`.

These values mirror EspHub's query vocabulary (`shared/board-filter/schema.js` in esphub). Extend both together.

## Validation and sync

- Pull requests run `npm run validate` and `npm test`. The database tests in `tests/sync.test.js` run when `TEST_DATABASE_URL` points to a database migrated by esphub.
- Merges to `main` (when `BOARDS_SYNC_ENABLED=true`) run `npm run sync`:
  1. Incrementally uploads changed `photo.webp` files to `boards/<id>.webp` in the `esphub-firmware` R2 bucket (using MD5 ETag checks and read-back verification).
  2. In one Postgres transaction, upserts `socs/` into `esphub.socs`, then upserts all boards (including `psram_mb` and `hardware`) into `esphub.boards` and marks removed boards `retired = true`. Rows are never physically deleted.
