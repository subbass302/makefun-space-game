// Nebula Drift entry hand-in (Node 22, standard library only): copies game/
// and screenshots/ from beside this file to /output and writes
// /output/dossier.json with buildDossier from the vendored make.fun library.
//
// Nebula Drift is a space-exploration game: pilot a survey probe through
// five uncharted sectors, chart planets and anomalies, scoop star cores for
// fuel, dodge asteroids and gravity wells, and reach the home beacon. The
// route board prices each candidate leg (fuel, payout, chart time, corridor
// risk) and the player pins the route they mean to fly.
//
// Play locally with `node serve.ts`, then open the local address it prints.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });

// The scorer's own caps: only text_max_bytes shapes the bytes; the others refuse an entry the
// scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files in game/ or
// 48 MiB of game files in all, or a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
try {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, caps),
  );
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path with the cap it is over, and exit 1.
  console.error(refusalReport(out, 'game', caps, err));
  process.exitCode = 1;
}

// ---- dossier refusals: this block is the same in every make.fun game and app kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line each, where buildDossier itself stops at the
 * first: a cap (`dossier cap:`) with the path over it and what was measured, a count or bytes, or another rule a file
 * breaks (`dossier:`). `root` is the directory the kit hands in, game or app. It reads only directory listings and
 * each screenshot's first 8 bytes.
 */
function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const cap = (k: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined => (caps as unknown as Record<string, number | undefined>)[`${root}_${k}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  // The tree, walked as buildDossier walks it: every file, directory and link is an entry, and the files' sizes are summed.
  const treeDir = join(dir, root);
  const maxEntries = cap('max_files') ?? Infinity;
  const maxBytes = cap('max_bytes') ?? Infinity;
  const maxPath = cap('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  let entries = 0;
  let bytes = 0;
  const walk = (path: string, shown: string, prefix: string): void => {
    for (const entry of listing(path, shown)) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      entries++;
      if (Buffer.byteLength(rel) > maxPath) found.push(`dossier cap: ${root}/${rel} path is ${n(Buffer.byteLength(rel))} bytes (max ${n(maxPath)})`);
      const full = join(path, entry.name);
      if (entry.isDirectory()) walk(full, `${shown}/${entry.name}`, rel);
      else {
        try {
          bytes += lstatSync(full).size;
        } catch {
          found.push(`dossier: ${shown}/${entry.name} cannot be read`);
        }
      }
    }
  };
  if (!isDirectory(treeDir)) found.push(`dossier: ${root}/ is missing or is not a directory`);
  else walk(treeDir, root, '');
  if (entries > maxEntries) found.push(`dossier cap: ${root}/ has ${n(entries)} entries (max ${n(maxEntries)})`);
  if (bytes > maxBytes) found.push(`dossier cap: ${root}/ files total ${n(bytes)} bytes (max ${n(maxBytes)})`);

  // index.html, which buildDossier requires in the tree.
  const indexPath = join(treeDir, 'index.html');
  try {
    const size = lstatSync(indexPath).size;
    if (size > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: ${root}/index.html is ${n(size)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
  } catch {
    found.push(`dossier: ${root}/index.html is missing`);
  }

  // The screenshots, whose count and sizes buildDossier caps, and whose first bytes must sniff as an image it takes.
  const shotsDir = join(dir, 'screenshots');
  const shotCap = caps.screenshots;
  const maxImages = shotCap?.max ?? DOSSIER_MAX_IMAGES;
  const maxImageBytes = shotCap?.max_bytes ?? Infinity;
  const shots = listing(shotsDir, 'screenshots').filter((e) => e.isFile());
  if (shots.length > maxImages) found.push(`dossier cap: ${n(shots.length)} screenshots (max ${n(maxImages)})`);
  for (const shot of shots) {
    const full = join(shotsDir, shot.name);
    try {
      const size = lstatSync(full).size;
      if (size > maxImageBytes) found.push(`dossier cap: screenshots/${shot.name} is ${n(size)} bytes (max ${n(maxImageBytes)})`);
    } catch {
      found.push(`dossier: screenshots/${shot.name} cannot be read`);
      continue;
    }
    if (!sniffsAsImage(full)) found.push(`dossier: screenshots/${shot.name} does not start with PNG, JPEG, GIF or WebP bytes`);
  }

  // The dossier itself, whose size buildDossier caps; measured here only when the text cap alone puts it over.
  if (caps.text_max_bytes !== undefined && caps.text_max_bytes > DOSSIER_MAX_BYTES) {
    found.push(`dossier cap: text_max_bytes ${n(caps.text_max_bytes)} puts dossier.json over its ${n(DOSSIER_MAX_BYTES)}-byte cap`);
  }
  return found;
}

/** Whether the file's first 8 bytes start a PNG, JPEG, GIF or WebP image, as buildDossier sniffs them. */
function sniffsAsImage(path: string): boolean {
  const head = Buffer.alloc(8);
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return false;
  }
  try {
    const read = readSync(fd, head, 0, 8, 0);
    if (read < 3) return false;
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true; // JPEG
    if (head.subarray(0, 4).toString('latin1') === '\x89PNG') return true; // PNG
    if (head.subarray(0, 4).toString('latin1') === 'GIF8') return true; // GIF
    if (read >= 8 && head.subarray(0, 4).toString('latin1') === 'RIFF') return true; // WebP (RIFF container)
    return false;
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }
}

/** The refusal lines for `dir` under `caps`, or buildDossier's own refusal when the scan above found none. */
function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: InstanceType<typeof DossierError>): string {
  const lines = dossierRefusals(dir, root, caps);
  if (lines.length === 0) return `dossier: ${err.message}`;
  return lines.join('\n');
}
