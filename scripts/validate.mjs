// CI check: validates registry.json against schema/registry-v1.json (ajv,
// draft-07) and enforces the rules a schema can't express: unique ids, ids
// sorted by plain code-point order, `latest` is the last of `versions`.
//
// Usage: node scripts/validate.mjs [path/to/registry.json]

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";

const ROOT = new URL("..", import.meta.url);
const schemaPath = fileURLToPath(new URL("schema/registry-v1.json", ROOT));
const registryPath = process.argv[2] ?? fileURLToPath(new URL("registry.json", ROOT));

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
  const seen = new Set();
  plugins.forEach((p, i) => {
    if (seen.has(p.id)) errors.push(`duplicate id: ${p.id}`);
    seen.add(p.id);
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

const schema = await readJSON(schemaPath);
const reg = await readJSON(registryPath);

let errors = schemaErrors(schema, reg);
// The rule checks assume a well-formed list; skip them if the schema failed.
if (!errors.length) errors = ruleErrors(reg.plugins);
if (errors.length) fail(errors);

console.log(`registry.json OK: ${reg.plugins.length} plugins`);
