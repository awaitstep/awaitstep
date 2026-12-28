/** JSON text of a field read as JSON when the code was generated. */
export const JSON_TEXT = '$jsonText'
/** An expression in quotes in a saved object. */
export const JSON_VALUE = '$jsonValue'
/** An expression with no quotes around it in JSON text. */
export const JSON_TOKEN = '$jsonToken'

/** No template may declare these: the module that holds it does. */
export const JSON_HELPER_NAMES: readonly string[] = [JSON_TEXT, JSON_VALUE, JSON_TOKEN]

const HELPERS: readonly (readonly [name: string, source: string])[] = [
  [
    JSON_TEXT,
    `/** A JSON setting as text, with each value escaped in its own place. */
function ${JSON_TEXT}(value: any): string {
  return JSON.stringify(value);
}`,
  ],
  [
    JSON_VALUE,
    `/** A value inside a JSON setting: a list or object goes in as text, a missing one as null. */
function ${JSON_VALUE}(value: any): any {
  // A date is the text it is written as in JSON.
  const plain = typeof value?.toJSON === "function" ? value.toJSON() : value;
  if (plain === undefined || plain === null) return null;
  return typeof plain === "object" ? JSON.stringify(plain) : plain;
}`,
  ],
  [
    JSON_TOKEN,
    `/** A value written without quotes in a JSON setting: "10", "true" and "null" are read as JSON. */
function ${JSON_TOKEN}(value: any): any {
  if (value === undefined) return null;
  const isToken = typeof value === "string" && /^\\s*(?:-?(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|true|false|null)\\s*$/.test(value);
  return isToken ? JSON.parse(value) : value;
}`,
  ],
]

/** The helpers `code` calls, ready to stand at a module's top level or in a function. */
export function jsonHelpersFor(code: string): string {
  return HELPERS.filter(([name]) => code.includes(`${name}(`))
    .map(([, source]) => source)
    .join('\n\n')
}
