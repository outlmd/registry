// CI check: validates registry.json and staged.json against
// schema/registry-v1.json (ajv, draft-07) and enforces the rules a schema
// can't express: ids unique across BOTH files, ids sorted by plain code-point
// order, `latest` is the last of `versions`.
//
// registry.json is what the released app reads, so it gets one more guard:
// every capability must be in released-host.json, and `api` (when set) must be
// satisfied by released-host.json `api`. Anything newer waits in staged.json.
//
// Usage: node scripts/validate.mjs [registry.json] [staged.json]

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";

const ROOT = new URL("..", import.meta.url);
const schemaPath = fileURLToPath(new URL("schema/registry-v1.json", ROOT));
const hostPath = fileURLToPath(new URL("released-host.json", ROOT));
const registryPath = process.argv[2] ?? fileURLToPath(new URL("registry.json", ROOT));
const stagedPath = process.argv[3] ?? fileURLToPath(new URL("staged.json", ROOT));

function fail(messages) {
  for (const m of messages) console.error(`error: ${m}`);
  console.error(`${messages.length} problem(s) found`);
  process.exit(1);
}

async function readJSON(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    fail([`invalid JSON in ${file}: ${e.message}`]);
  }
}

function schemaErrors(schema, reg) {
  const validate = new Ajv({ allErrors: true }).compile(schema);
  if (validate(reg)) return [];
  return validate.errors.map((e) => `schema: ${e.instancePath || "/"} ${e.message}`);
}

function ruleErrors(plugins) {
  const errors = [];
  plugins.forEach((p, i) => {
    const prev = plugins[i - 1]?.id;
    if (i > 0 && prev >= p.id) {
      errors.push(
        `plugins[${i}].id "${p.id}" must sort after "${prev}" (plain code-point order)`,
      );
    }
    if (Array.isArray(p.versions) && p.versions.length && p.versions.at(-1) !== p.latest) {
      errors.push(
        `${p.id}: latest "${p.latest}" is not the last of versions (${p.versions.join(", ")})`,
      );
    }
  });
  return errors;
}

function hostShapeErrors(host) {
  const errors = [];
  if (typeof host.tag !== "string") errors.push("released-host.json: tag must be a string");
  if (typeof host.api !== "string" || !/^\d+\.\d+\.\d+$/.test(host.api)) {
    errors.push('released-host.json: api must be a plain "X.Y.Z" string');
  }
  const caps = host.capabilities;
  if (!Array.isArray(caps) || !caps.length || !caps.every((c) => typeof c === "string")) {
    errors.push("released-host.json: capabilities must be a non-empty array of strings");
  }
  return errors;
}

/** Parse "^1.1", "1.1" or "1.1.0" into [lower, upper) tuples, or null. */
function parseRange(range) {
  // A bare version is a caret range, the default operator of the Rust semver
  // crate the outl host uses to evaluate `api`.
  const m = /^(\^)?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(range).trim());
  if (!m) return null;
  const [major, minor, patch] = [m[2], m[3], m[4]].map((x) => (x === undefined ? undefined : Number(x)));
  const lower = [major, minor ?? 0, patch ?? 0];
  let upper;
  if (major > 0) upper = [major + 1, 0, 0];
  else if (minor === undefined) upper = [1, 0, 0];
  else if (minor > 0 || patch === undefined) upper = [0, minor + 1, 0];
  else upper = [0, 0, patch + 1];
  return { lower, upper };
}

function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** true/false, or null when the range is not one we can read. */
function satisfies(version, range) {
  const r = parseRange(range);
  if (!r) return null;
  const v = version.split(".").map(Number);
  return cmp(v, r.lower) >= 0 && cmp(v, r.upper) < 0;
}

function hostErrors(plugins, host) {
  const errors = [];
  for (const p of plugins) {
    for (const c of p.capabilities ?? []) {
      if (!host.capabilities.includes(c)) {
        errors.push(
          `registry.json: ${p.id}: capability "${c}" is not in released outl ${host.tag} (released-host.json); move the entry to staged.json until outl ships it`,
        );
      }
    }
    if (p.api === undefined) continue;
    const ok = satisfies(host.api, p.api);
    if (ok === null) {
      errors.push(
        `registry.json: ${p.id}: api "${p.api}" is not a range this validator can read (use ^MAJOR[.MINOR[.PATCH]] or MAJOR[.MINOR[.PATCH]])`,
      );
    } else if (!ok) {
      errors.push(
        `registry.json: ${p.id}: api "${p.api}" is not satisfied by released outl api ${host.api} (${host.tag}); move the entry to staged.json until outl ships it`,
      );
    }
  }
  return errors;
}

const schema = await readJSON(schemaPath);
const host = await readJSON(hostPath);
const files = [
  ["registry.json", await readJSON(registryPath)],
  ["staged.json", await readJSON(stagedPath)],
];

const errors = hostShapeErrors(host);
const hostOk = !errors.length;
let registryOk = false;
const owner = new Map();
for (const [label, reg] of files) {
  const found = schemaErrors(schema, reg).map((m) => `${label}: ${m}`);
  errors.push(...found);
  // The rule checks assume a well-formed list; skip them if the schema failed.
  if (found.length) continue;
  if (label === "registry.json") registryOk = true;
  errors.push(...ruleErrors(reg.plugins).map((m) => `${label}: ${m}`));
  for (const p of reg.plugins) {
    if (owner.has(p.id)) {
      const first = owner.get(p.id);
      errors.push(
        first === label
          ? `${label}: duplicate id ${p.id}`
          : `duplicate id ${p.id} in ${first} and ${label}`,
      );
    } else owner.set(p.id, label);
  }
}
// Skip the host guard when released-host.json or registry.json is malformed.
if (hostOk && registryOk) errors.push(...hostErrors(files[0][1].plugins, host));
if (errors.length) fail(errors);

console.log(
  `registry.json OK: ${files[0][1].plugins.length} plugins, staged.json OK: ${files[1][1].plugins.length} plugins (released host ${host.tag})`,
);
