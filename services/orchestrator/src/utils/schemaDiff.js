/**
 * Recursive JSON Schema extraction and Schema Drift diffing for Phase 2 TraceReplay.
 */

export function extractSchemaFromValue(value, depth = 0) {
  if (depth > 8) return "any";
  if (value === null) return "null";
  if (Array.isArray(value)) {
    if (value.length === 0) return ["any"];
    return [extractSchemaFromValue(value[0], depth + 1)];
  }
  const t = typeof value;
  if (t !== "object") return t;

  const schema = {};
  for (const [key, val] of Object.entries(value)) {
    schema[key] = extractSchemaFromValue(val, depth + 1);
  }
  return schema;
}

function describeType(schemaNode) {
  if (Array.isArray(schemaNode)) return "array";
  if (schemaNode !== null && typeof schemaNode === "object") return "object";
  return String(schemaNode);
}

export function diffSchemas(expectedSchema, actualSchema, prefix = "") {
  const drifts = [];

  if (Array.isArray(expectedSchema) && Array.isArray(actualSchema)) {
    if (expectedSchema[0] !== "any" && actualSchema[0] !== "any" && actualSchema[0] !== undefined) {
      return diffSchemas(expectedSchema[0], actualSchema[0], `${prefix}[]`);
    }
    return drifts;
  }

  if (
    expectedSchema === null ||
    actualSchema === null ||
    typeof expectedSchema !== "object" ||
    typeof actualSchema !== "object" ||
    Array.isArray(expectedSchema) !== Array.isArray(actualSchema)
  ) {
    const expType = describeType(expectedSchema);
    const actType = describeType(actualSchema);
    if (expType !== actType && expType !== "any" && actType !== "any") {
      drifts.push({
        type: "TYPE_CHANGED",
        field: prefix || "(root)",
        detail: `Type changed on '${prefix || "root"}': ${expType} -> ${actType}`,
      });
    }
    return drifts;
  }

  const expectedKeys = Object.keys(expectedSchema);
  const actualKeys = Object.keys(actualSchema);

  for (const key of expectedKeys) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!(key in actualSchema)) {
      const normalized = key.replace(/_/g, "").toLowerCase();
      const renamedMatch = actualKeys.find(
        (ak) => ak.replace(/_/g, "").toLowerCase() === normalized && !(ak in expectedSchema)
      );
      if (renamedMatch) {
        drifts.push({
          type: "FIELD_RENAMED",
          field: path,
          detail: `Field renamed: ${path} -> ${prefix ? `${prefix}.${renamedMatch}` : renamedMatch}`,
        });
      } else {
        drifts.push({
          type: "FIELD_REMOVED",
          field: path,
          detail: `Missing required field: ${path}`,
        });
      }
      continue;
    }

    drifts.push(...diffSchemas(expectedSchema[key], actualSchema[key], path));
  }

  return drifts;
}
