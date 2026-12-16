// Compare a catalog export from validate-migration-chain.py with the checked-in types.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const schema = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const filename = path.join(root, "src/integrations/supabase/types.ts");
const source = ts.createSourceFile(
  filename,
  fs.readFileSync(filename, "utf8"),
  ts.ScriptTarget.Latest,
  true,
);
const get = (type, name) =>
  type.members.find((member) => member.name?.getText(source) === name)?.type;
const database = source.statements.find(
  (statement) => ts.isTypeAliasDeclaration(statement) && statement.name.text === "Database",
);
const publicType = get(database.type, "public");
const tables = get(publicType, "Tables");
const functions = get(publicType, "Functions");
const errors = [];
const sqlTypes = {
  text: "string",
  uuid: "string",
  "timestamp with time zone": "string",
  integer: "number",
  smallint: "number",
  numeric: "number",
  "double precision": "number",
  boolean: "boolean",
  jsonb: "Json",
  "uuid[]": "string[]",
};
const members = (type) =>
  Object.fromEntries(type.members.map((member) => [member.name.getText(source), member]));
const tableMembers = members(tables);
const actualTables = new Set(schema.columns.map((column) => column.table_name));
for (const name of actualTables) {
  const table = tableMembers[name];
  if (!table) {
    errors.push(`Missing table ${name}`);
    continue;
  }
  const row = members(get(table.type, "Row"));
  const insert = members(get(table.type, "Insert"));
  const columns = schema.columns.filter((column) => column.table_name === name);
  for (const column of columns) {
    const field = row[column.column_name];
    if (!field) {
      errors.push(`Missing ${name}.${column.column_name}`);
      continue;
    }
    const nullable = column.is_nullable === "YES";
    const type = field.type.getText(source);
    if (nullable !== type.split(" | ").includes("null"))
      errors.push(`Nullability mismatch ${name}.${column.column_name}`);
    const expected = sqlTypes[column.data_type];
    if (expected && !type.split(" | ").includes(expected))
      errors.push(`Type mismatch ${name}.${column.column_name}: ${type}`);
    const optional = nullable || column.column_default !== null;
    if (!insert[column.column_name] || !!insert[column.column_name].questionToken !== optional)
      errors.push(`Insert required/default mismatch ${name}.${column.column_name}`);
  }
  for (const field of Object.keys(row))
    if (!columns.some((column) => column.column_name === field))
      errors.push(`Extra column ${name}.${field}`);
}
for (const name of Object.keys(tableMembers))
  if (!actualTables.has(name)) errors.push(`Extra table ${name}`);
const functionMembers = members(functions);
if (Object.keys(functionMembers).length !== functions.members.length)
  errors.push("Duplicate function declarations");
for (const fn of schema.functions.filter((fn) => fn.result !== "trigger")) {
  const member = functionMembers[fn.proname];
  if (!member) {
    errors.push(`Missing RPC ${fn.proname}`);
    continue;
  }
  const alternatives = ts.isUnionTypeNode(member.type) ? member.type.types : [member.type];
  const inputNames = (fn.proargnames || []).slice(0, fn.pronargs);
  const inputTypes = fn.input_types ? fn.input_types.split(", ") : [];
  const matching = alternatives.find((alternative) => {
    const args = get(alternative, "Args");
    return (
      args.members.length === inputNames.length &&
      args.members.every((arg) => inputNames.includes(arg.name.getText(source)))
    );
  });
  if (!matching) {
    errors.push(`Missing overload ${fn.proname}(${inputNames.join(",")})`);
    continue;
  }
  const expectedReturn = fn.result === "void" ? "undefined" : sqlTypes[fn.result];
  if (expectedReturn && get(matching, "Returns").getText(source) !== expectedReturn) {
    errors.push(`RPC return type mismatch ${fn.proname}`);
  }
  const args = members(get(matching, "Args"));
  inputNames.forEach((name, index) => {
    const expected = sqlTypes[inputTypes[index]];
    if (expected && !args[name].type.getText(source).split(" | ").includes(expected))
      errors.push(`RPC argument type mismatch ${fn.proname}.${name}`);
    if (!!args[name].questionToken !== index >= fn.pronargs - fn.pronargdefaults)
      errors.push(`RPC default mismatch ${fn.proname}.${name}`);
  });
}
const program = ts.createProgram([filename], {
  noEmit: true,
  strict: true,
  skipLibCheck: true,
  types: [],
  target: ts.ScriptTarget.ES2022,
});
for (const diagnostic of ts
  .getPreEmitDiagnostics(program)
  .filter((d) => d.file?.fileName === filename))
  errors.push(ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    `MATCH: ${actualTables.size} tables, ${schema.columns.length} columns, all non-trigger RPC signatures/defaults; generated types compile.`,
  );
