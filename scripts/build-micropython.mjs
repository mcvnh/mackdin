/**
 * Makes src/board/micropython.mjs and micropython.wasm: MicroPython's WebAssembly port, built from source,
 * with two changes. A small patch (scripts/micropython/) lets it free memory while a program is paused, and
 * Binaryen's "asyncify" pass lets a program pause in the middle of any call (src/board/pyRuntime.js).
 *
 * It needs MicroPython's source and Emscripten, which are too big to be dependencies. Once:
 *
 *   git clone --depth 1 --branch v1.29.0 https://github.com/micropython/micropython.git
 *   git -C micropython submodule update --init --depth 1 lib/micropython-lib
 *   git clone --depth 1 https://github.com/emscripten-core/emsdk.git
 *   emsdk/emsdk install 7.0.5 && emsdk/emsdk activate 7.0.5
 *
 * and then, with both paths:
 *
 *   node scripts/build-micropython.mjs <micropython> <emsdk>
 *
 * Commit the result: tests/board-python.test.ts checks that the files belong together.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformWithEsbuild } from "vite";

const [mp, emsdk] = process.argv.slice(2).map((p) => resolve(p));
if (!emsdk) throw new Error("Usage: node scripts/build-micropython.mjs <micropython> <emsdk>");
const HERE = fileURLToPath(new URL("micropython/", import.meta.url));
const OUT = fileURLToPath(new URL("../src/board/", import.meta.url));
const BUILD = `${mp}/ports/webassembly/build-mackdin`;
// not Emscripten's own clang: the system's builds mpy-cross
const path = `${emsdk}/upstream/emscripten:${process.env.PATH}`;
const run = (cmd, args, cwd = mp) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, PATH: path, EM_CONFIG: `${emsdk}/.emscripten` } });
const text = (cmd, args) => execFileSync(cmd, args, { cwd: mp, encoding: "utf8", env: { ...process.env, PATH: path, EM_CONFIG: `${emsdk}/.emscripten` } }).trim();

run("git", ["checkout", "-q", "ports/webassembly/main.c"]);
run("git", ["apply", `${HERE}collect-while-paused.patch`]);
run("make", ["-s", "-j4", "-C", "mpy-cross"]);
run("make", ["-s", "-j4", "-C", "ports/webassembly", `VARIANT_DIR=${HERE}variant`, "BUILD=build-mackdin"]);
run(`${emsdk}/upstream/bin/wasm-opt`, [
  `${BUILD}/micropython.wasm`,
  "-O2",
  // only what every browser takes: with --all-features they refuse the file
  ...["bulk-memory", "sign-ext", "mutable-globals", "nontrapping-float-to-int", "multivalue", "reference-types"].map((f) => `--enable-${f}`),
  "--asyncify",
  // the imports a pause can happen under: calls of a JavaScript function, and MicroPython's own way of catching errors
  "--pass-arg=asyncify-imports@env.invoke_*,env.call0,env.call1,env.call2,env.calln,env.call0_kwarg,env.calln_kwarg",
  "-o",
  `${OUT}micropython.wasm`,
]);
const { code } = await transformWithEsbuild(readFileSync(`${BUILD}/micropython.mjs`, "utf8"), "micropython.mjs", { minify: true, sourcemap: false, target: "es2022" });
writeFileSync(`${OUT}micropython.mjs`, `/* MicroPython (MIT), https://github.com/micropython/micropython. Made by scripts/build-micropython.mjs */\n${code}`);

const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const about = {
  micropython: text("git", ["log", "-1", "--format=%H"]),
  emscripten: /\d+\.\d+\.\d+/.exec(text("emcc", ["--version"]))[0],
  patch: sha(`${HERE}collect-while-paused.patch`),
  variant: sha(`${HERE}variant/mpconfigvariant.mk`),
  mjs: sha(`${OUT}micropython.mjs`),
  wasm: sha(`${OUT}micropython.wasm`),
};
writeFileSync(`${OUT}micropython.json`, `${JSON.stringify(about, null, 2)}\n`);
console.log(["mjs", "wasm"].map((e) => `micropython.${e}: ${(readFileSync(`${OUT}micropython.${e}`).length / 1024).toFixed(0)} KB`).join("\n"));
