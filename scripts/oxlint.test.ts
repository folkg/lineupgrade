import { EffectString } from "@lineupkeep/collections";
import { expect, it } from "vitest";

import { checkLint } from "./architectureFixture.ts";

const workflowTestDeclarations = `
  declare const exploreWorkflow: (workflow: number, options: unknown) => void;
  void exploreWorkflow;
  export declare const fc: { assert: (property: unknown) => void; property: (events: unknown, check: unknown) => unknown };
  export declare const MachineTest: { explore: (workflow: number, options: unknown) => void; scenarios: (workflow: number) => void; verify: (workflow: number, trace: unknown) => void; checkInvariants: (workflow: number, trace: unknown, invariants: unknown[]) => void };
  export const options = {};
  export const events: unknown[] = [];
  export const check = (): boolean => true;
`;

it.concurrent.each([
  ["exploration", "fc.assert(fc.property(events, check));"],
  ["property test", "exploreWorkflow(workflow, options);"],
])("names the missing workflow %s and its owner", async (missing, test) => {
  const result = await checkLint({
    "scripts/calendarWorkflow.ts": "export const workflow = 1;",
    "scripts/calendarWorkflow.test.ts": `import { workflow } from "./calendarWorkflow.ts"; export { workflow }; ${workflowTestDeclarations} ${test}`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(`add ${missing}`);
  expect(result.output).toContain("repository(workflow-tests)");
  expect(result.output).toContain("calendarWorkflow.test.ts");
});

it.concurrent("rejects workflow markers hidden in strings and comments", async () => {
  const result = await checkLint({
    "scripts/calendarWorkflow.ts": "export const workflow = 1;",
    "scripts/calendarWorkflow.test.ts":
      'import { workflow } from "./calendarWorkflow.ts"; export const label = "exploreWorkflow fc.assert fc.property"; export { workflow }; /* MachineTest.explore(); MachineTest.scenarios(); */',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(workflow-tests)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain("add exploration");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain("add property test");
});

it.concurrent.each([
  "exploreWorkflow(workflow, options); fc.assert(fc.property(events, check));",
  "MachineTest.explore(workflow, options); MachineTest.scenarios(workflow);",
])("accepts the workflow toolchain: %s", async (test) => {
  const result = await checkLint({
    "scripts/calendarWorkflow.ts": "export const workflow = 1;",
    "scripts/calendarWorkflow.test.ts": `import { workflow } from "./calendarWorkflow.ts"; export { workflow }; ${workflowTestDeclarations} ${test}`,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  ["verify", "MachineTest.checkInvariants(1, {}, []);"],
  ["checkInvariants", "MachineTest.verify(1, {});"],
])("requires backend workflow %s", async (missing, present) => {
  const result = await checkLint({
    "packages/backend/src/contexts/calendar/CalendarWorkflow.test.ts": `${workflowTestDeclarations} MachineTest.explore(1, options); MachineTest.scenarios(1); ${present}`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain(`add MachineTest.${missing}`);
  expect(result.output).toContain("repository(workflow-tests)");
});

it.concurrent("accepts complete backend workflow coverage", async () => {
  const result = await checkLint({
    "packages/backend/src/contexts/calendar/CalendarWorkflow.test.ts": `${workflowTestDeclarations} MachineTest.explore(1, options); MachineTest.scenarios(1); MachineTest.verify(1, {}); MachineTest.checkInvariants(1, {}, []);`,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  ["exploration", "MachineTest.explore(1, options); fc.assert(fc.property(events, check));"],
  ["property test", "exploreWorkflow(1, options); MachineTest.scenarios(1);"],
])("requires browser workflow %s even with backend calls", async (missing, source) => {
  const result = await checkLint({
    "apps/web/src/browser/calendar/CalendarWorkflow.test.ts": `${workflowTestDeclarations} ${source}`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(`add ${missing}`);
  expect(result.output).toContain("repository(workflow-tests)");
});

it.concurrent("accepts browser workflow coverage", async () => {
  const result = await checkLint({
    "apps/web/src/browser/calendar/CalendarWorkflow.test.ts": `${workflowTestDeclarations} exploreWorkflow(1, options); fc.assert(fc.property(events, check));`,
  });

  expect(result.status, result.output).toBe(0);
});

const codecFixture = {
  "scripts/CalendarTables.ts": "export const CalendarRow = 1;",
};
const codecTestDeclarations = `
  import { it } from "vitest";
  import { CalendarRow } from "./CalendarTables.ts";
  export declare const Schema: {
    encodeEffect: (codec: unknown) => (value: unknown) => unknown;
    decodeEffect: (codec: unknown) => (value: unknown) => unknown;
  };
`;

it.concurrent.each([
  'it("round-trips a row", () => { Schema.decodeEffect(CalendarRow)(1); });',
  'it("round-trips a row", () => { Schema.encodeEffect(CalendarRow)(1); });',
  'it("round-trips a row", () => { Schema.decodeEffect(CalendarRow)("Schema.encodeEffect(CalendarRow)(1)"); });',
  'it("round-trips a row", () => { Schema.decodeEffect(CalendarRow)(1); /* Schema.encodeEffect(CalendarRow)(1); */ });',
])("requires owned machine row-codec round trips: %s", async (test) => {
  const result = await checkLint({
    ...codecFixture,
    "scripts/CalendarTables.test.ts": `${codecTestDeclarations} ${test}`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(codec-tests)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "CalendarTables.test.ts: add a round-trip test",
  );
});

it.concurrent("requires round trips for an aliased row-codec import", async () => {
  const result = await checkLint({
    ...codecFixture,
    "scripts/CalendarTables.test.ts":
      'import { CalendarRow as StoredRow } from "./CalendarTables.ts"; export { StoredRow };',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(codec-tests)");
});

it.concurrent("accepts owned machine row-codec round trips", async () => {
  const result = await checkLint({
    ...codecFixture,
    "scripts/CalendarTables.test.ts": `${codecTestDeclarations}
      it("round-trips a row", () => { Schema.encodeEffect(CalendarRow)(1); Schema.decodeEffect(CalendarRow)(1); });`,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  "export const label = 'import { CalendarRow } from \"./CalendarTables.ts\";';",
  '/* import { CalendarRow } from "./CalendarTables.ts"; */ export const value = 1;',
  'import type { CalendarRow } from "./CalendarTables.ts"; export type Value = CalendarRow;',
  'import { type CalendarRow } from "./CalendarTables.ts"; export type Value = CalendarRow;',
  'import { calendar } from "./CalendarTables.ts"; export { calendar };',
  'import { CalendarRow } from "./Calendar.ts"; export { CalendarRow };',
])("ignores non-codec imports and import markers in test text: %s", async (test) => {
  const result = await checkLint({
    "scripts/CalendarTables.ts": "export type CalendarRow = number; export const calendar = 1;",
    "scripts/Calendar.ts": "export const CalendarRow = 1;",
    "scripts/CalendarTables.test.ts": test,
  });

  expect(result.output).not.toContain("repository(codec-tests)");
  if (EffectString.startsWith(test, "/*")) {
    expect(result.status).toBeGreaterThan(0);
    expect(result.output).toContain("repository(no-comments)");
  } else {
    expect(result.status, result.output).toBe(0);
  }
});

it.concurrent("checks workflow test contents without an implementation file", async () => {
  const result = await checkLint({
    "scripts/calendarWorkflow.test.ts": `${workflowTestDeclarations} exploreWorkflow(1, options); fc.assert(fc.property(events, check));`,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("accepts ordinary tests and workflow controller modules without workflow coverage", async () => {
  const result = await checkLint({
    "scripts/ordinary.test.ts": "export const value = 1;",
    "scripts/useCalendarWorkflow.ts": "export const value = 1;",
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each(["/* oxlint-disable */", "// oxlint-disable-next-line repository/no-comments"])(
  "rejects a standalone disable directive: %s",
  async (source) => {
    const result = await checkLint({ "scripts/example.ts": `${source}\nexport const value = 1;` });

    expect(result.status).toBeGreaterThan(0);
    expect(result.output).toContain("repository(no-comments)");
    expect(result.output).toContain("scripts/example.ts:1:1");
  },
);

it.concurrent.each(["ts", "tsx", "js"])("rejects comments in %s sources", async (extension) => {
  const result = await checkLint({ [`scripts/example.${extension}`]: "// explanation\n" });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-comments)");
});

it.concurrent.each([
  "export const value = /* explanation */ 1;",

  '/// <reference types="node" />',
])("rejects authored comments: %s", async (source) => {
  const result = await checkLint({ "scripts/example.ts": source });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-comments)");
});

it.concurrent("rejects JSX comments", async () => {
  const result = await checkLint({
    "scripts/example.tsx": "export const View = () => <>{/* explanation */}</>;",
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-comments)");
});

it.concurrent.each([
  'export const values = ["https://example.com", `/* text */`, /\\/\\//];',
  "#!/usr/bin/env node\nexport const value = 1;",
])("accepts comment-like literals and interpreter directives: %s", async (source) => {
  const result = await checkLint({ "scripts/example.ts": source });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("ignores the generated route tree without exempting authored gen modules", async () => {
  const generated = await checkLint({
    "apps/web/src/routeTree.gen.ts": "// generated\nexport const value = 1;",
    "scripts/example.ts": "export const value = 1;",
  });
  const authored = await checkLint({
    "apps/web/src/example.gen.ts": "// authored\nexport const value = 1;",
  });

  expect(generated.status, generated.output).toBe(0);
  expect(authored.status).toBeGreaterThan(0);
  expect(authored.output).toContain("repository(no-comments)");
});

it.concurrent("reports policy diagnostics through Oxlint with a source location", async () => {
  const result = await checkLint({
    "scripts/example.ts": "export const value = 1;\n// explanation",
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-comments)");
  expect(result.output).toContain("names, types, schemas, tests, or rules");
  expect(result.output).toContain("external specification links in the owning skill or runbook");
  expect(result.output).toContain("scripts/example.ts:2:1");
});

it.concurrent("accepts the required Vite reference through Oxlint", async () => {
  const result = await checkLint({
    "apps/web/src/assets.d.ts": '/// <reference types="vite/client" />\n',
  });

  expect(result.status, result.output).toBe(0);
});

const packageImportCases = [
  'import { value } from "../shared/value.ts"; export { value };',
  'export { value } from "../shared/value.ts";',
  'export * from "../shared/value.ts";',
  'export type Value = import("../shared/value.ts").Value;',
  'export const load: () => Promise<typeof import("../shared/value.ts")> = () => import("../shared/value.ts");',
];

it.concurrent("rejects parent imports", async () => {
  const source = 'import { value } from "../shared/value.ts"; export { value };';
  const result = await checkLint({
    "packages/backend/src/config/example.ts": source,
    "packages/backend/src/shared/value.ts": "export const value = 1; export type Value = number;",
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(package-imports)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain("package.json imports");
});

it.concurrent.each(packageImportCases)(
  "autofixes parent imports through the owning package: %s",
  async (source) => {
    const result = await checkLint(
      {
        "packages/backend/src/config/example.ts": source,
        "packages/backend/src/shared/value.ts":
          "export const value = 1; export type Value = number;",
      },
      true,
    );

    expect(result.status, result.output).toBe(0);
    expect(result.sources["packages/backend/src/config/example.ts"]).toContain(
      '"#backend/shared/value.ts"',
    );
    expect(result.sources["packages/backend/src/config/example.ts"]).not.toContain("../");
  },
);

it.concurrent("autofixes extensionless imports and uses package exports across packages", async () => {
  const result = await checkLint(
    {
      "infra/local/example.ts":
        'export { value } from "../../tools/local-stack/value.ts"; export { stage } from "../stage";',
      "tools/local-stack/value.ts": "export const value = 1;",
      "infra/stage.ts": "export const stage = 1;",
    },
    true,
  );

  expect(result.status, result.output).toBe(0);
  expect(result.sources["infra/local/example.ts"]).toContain(
    '"@lineupkeep/tools/local-stack/value.ts"',
  );
  expect(result.sources["infra/local/example.ts"]).toContain('"#infra/stage.ts"');
});

it.concurrent("explains missing aliases without rewriting an unexported cross-package target", async () => {
  const source = 'export { value } from "../packages/backend/src/config/value.ts";';
  const result = await checkLint(
    {
      "scripts/example.ts": source,
      "packages/backend/src/config/value.ts": "export const value = 1;",
    },
    true,
  );

  expect(result.status).toBeGreaterThan(0);
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "add a matching package.json imports alias",
  );
  expect(result.sources["scripts/example.ts"]).toBe(source);
});

it.concurrent("keeps same-directory imports and package imports unchanged", async () => {
  const files = {
    "packages/backend/src/config/example.ts":
      'import { value } from "./value.ts"; export { value }; export type { UserId } from "@lineupkeep/backend/auth/User";',
    "packages/backend/src/config/value.ts": "export const value = 1;",
    "packages/backend/src/contexts/auth/User.ts": "export type UserId = string;",
  };

  const result = await checkLint(files, true);

  expect(result.status, result.output).toBe(0);
  expect(result.sources).toEqual(files);
});

it.concurrent.each([
  "expect(send).toHaveBeenCalled();",
  'expect(send).not.toHaveBeenCalledWith("payload");',
  'expect(send)["toHaveBeenCalledTimes"](2);',
  'expect(send)?.toHaveBeenCalledExactlyOnceWith("payload");',
  "void send.mock.calls;",
  'void send["mock"]["results"];',
  "void send.mock?.calls;",
  "const { calls } = send.mock; void calls;",
  'const { results: outcomes } = send["mock"]; void outcomes;',
  "const { toHaveBeenCalledWith: matched } = expect(send); void matched;",
])("rejects assertions on test implementation details: %s", async (source) => {
  const result = await checkLint({
    "scripts/example.test.ts": `import { expect, vi } from "vitest"; const send = vi.fn(); ${source}`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-test-internals)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "assert observable outcomes instead",
  );
});

it.concurrent.each([
  'vi.doMock("./dependency.ts");',
  "vi.hoisted(() => ({}));",
  'vi["mock"]("./dependency.ts");',
  "const mock = vi.mock; void mock;",
  'testing.mock("./dependency.ts");',
  'vitest.vi.doMock("./dependency.ts");',
  'const api = testing; api.doMock("./dependency.ts");',
  "const { mock: replace } = vi; void replace;",
])("rejects module mocking: %s", async (source) => {
  const result = await checkLint({
    "scripts/example.test.ts": `import { vi, vi as testing } from "vitest"; import * as vitest from "vitest"; ${source}`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-test-internals)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "inject the dependency or use MSW",
  );
});

it.concurrent.each(["e2e/scenarios/example.e2e.ts"])("rejects mock history in %s", async (path) => {
  const result = await checkLint({
    [path]:
      'import { expect } from "@playwright/test"; declare const send: unknown; expect(send).toHaveBeenCalled();',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-test-internals)");
});

it.concurrent("permits external transport handlers and unrelated shadowed methods", async () => {
  const result = await checkLint({
    "scripts/example.test.ts":
      'import { http, HttpResponse } from "msw/http"; export const handler = http.get("https://provider.example/status", () => HttpResponse.json({ ready: true })); const vi = { mock: (): string => "ready" }; export const status = vi.mock();',
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("permits injected test dependencies and assertions on returned outcomes", async () => {
  const result = await checkLint({
    "scripts/example.test.ts":
      'import { expect, vi } from "vitest"; const read = vi.fn(() => "ready"); expect(read()).toBe("ready"); const clock = { mock: (): string => "time" }; expect(clock.mock()).toBe("time");',
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  "export function count() { return 1; }",
  "export const count = () => 1;",
  "export class Counter { count() { return 1; } }",
])("requires a return contract on named functions: %s", async (source) => {
  const result = await checkLint({ "scripts/example.ts": source });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("typescript(explicit-function-return-type)");
  expect(result.output).toContain("Require explicit return types");
});

it.concurrent("permits explicit named contracts and inferred inline callbacks", async () => {
  const result = await checkLint({
    "scripts/example.ts":
      'import { Array as EffectArray } from "effect"; export function count(): number { return EffectArray.reduce(EffectArray.map([1, 2], (value) => value + 1), 0, (total, value) => total + value); } export const read: () => number = () => count();',
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  'import { inArray as matches } from "drizzle-orm"; export const predicate = matches;',
])("steers ID-list predicates to one-bind anyOf: %s", async (source) => {
  const result = await checkLint({
    "packages/backend/src/contexts/example/internal/ExampleRepository.ts": source,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("anyOf");
  expect(result.output).toContain("one bind parameter");
});

it.concurrent("permits one-bind predicates in owned repositories", async () => {
  const result = await checkLint({
    "packages/backend/src/contexts/example/internal/ExampleRepository.ts":
      'import { anyOf } from "#database/dbUtilities.ts"; export const predicate = anyOf;',
    "packages/backend/src/database/dbUtilities.ts": "export const anyOf = (): boolean => true;",
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  "items.push(...values);",
  'items["push"](...values);',
  "items.push(first, ...values);",
])("rejects unbounded push arguments: %s", async (source) => {
  const result = await checkLint({
    "scripts/example.ts": `export const append = (items: string[], values: string[], first: string): void => { ${source} };`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-spread-push)");
  expect(result.output).toContain("for-of loop");
});

it.concurrent("permits bounded append arguments and for-of appends", async () => {
  const result = await checkLint({
    "scripts/example.ts":
      "export const append = (items: string[], values: string[]): void => { items.push('first', 'second'); for (const value of values) { items.push(value); } };",
  });

  expect(result.status, result.output).toBe(0);
});
it.concurrent.each([
  "for (const input of inputs) yield* notes.update(owner, [input]);",
  "for (let i = 0; i < inputs.length; i++) yield* notes.update(owner, [inputs[i]]);",
  "while (inputs.length) yield* notes.update(owner, inputs);",
  "yield* Effect.forEach(inputs, (input) => notes.update(owner, [input]));",
  "yield* Effect.all(inputs.map((input) => notes.update(owner, [input])));",

  "const alias = notes; inputs.forEach((input) => alias.update(owner, [input]));",
  "const update = notes.update; inputs.map((input) => update(owner, [input]));",
  "const { update } = notes; inputs.map((input) => update(owner, [input]));",
  "const save = (input: string) => notes.update(owner, [input]); yield* Effect.forEach(inputs, save);",
  "for (const input of inputs) yield* Renamed.use((service) => service.update(owner, [input]));",
])("rejects per-item calls: %s", async (body) => {
  const result = await checkLint(fixture(body));

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-per-item-service-calls)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "gather arguments, then invoke the batch method once",
  );
});

it.concurrent.each([
  "yield* notes.update(owner, inputs);",
  "yield* Effect.flatMap(Effect.succeed(inputs), (commands) => notes.update(owner, commands));",
  "const commands = EffectArray.map(inputs, (input) => input); yield* notes.update(owner, commands);",
  "yield* Effect.forEach(inputs, (input) => Effect.succeed(input), { concurrency: 1 });",
  "EffectArray.map(inputs, (notes) => notes.toString());",
  "for (const input of inputs) { const notes = { update: () => input }; notes.update(); }",
])("permits batching and unrelated pure bindings: %s", async (body) => {
  const result = await checkLint(fixture(body));

  expect(result.status, result.output).toBe(0);
});

it.concurrent("rejects aliased repository calls without matching variable names", async () => {
  const files = {
    "packages/backend/src/contexts/notes/internal/NotesLive.ts":
      'import { NoteRepository as Store } from "./NoteRepository.ts"; import { Effect } from "effect"; export const run = Effect.gen(function* () { const storage = yield* Store; for (const id of []) yield* storage.getNotes("owner", [id]); });',
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-per-item-service-calls)");
});

it.concurrent("rejects state kept by a view", async () => {
  const files = {
    "apps/web/src/browser/notes/NoteEditor.tsx": `
      import { createSignal } from "solid-js";
      export function NoteEditor() {
        const [title] = createSignal("");
        return <>{title()}</>;
      }`,
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-state)");
  expect(result.output).toContain("controller and expose a model or intent");
});

it.concurrent("rejects browser APIs inside a workflow", async () => {
  const files = {
    "apps/web/src/browser/notes/noteEditorWorkflow.ts":
      "export const requestId = () => crypto.randomUUID();",
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-globals");
  expect(result.output).toContain("pass them as event data");
});

it.concurrent.each([
  ["a feature", "apps/web/src/browser/notes/NoteCard.tsx"],

  ["a route", "apps/web/src/routes/notes.tsx"],
])("rejects intrinsic elements in %s", async (_, path) => {
  const files = { [path]: "export const View = () => <section>Notes</section>;" };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-intrinsic-elements)");
  expect(result.output).toContain("browser/shared-ui or browser/brand-ui");
});

it.concurrent("rejects namespaced intrinsic elements outside the design system", async () => {
  const files = {
    "apps/web/src/browser/notes/Mark.tsx": "export const Mark = () => <svg:rect />;",
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("repository(no-intrinsic-elements)");
  expect(result.output).toContain("browser/shared-ui or browser/brand-ui");
});

it.concurrent("rejects rendering intrinsic elements through dynamic components outside the design system", async () => {
  const files = {
    "apps/web/src/browser/notes/NoteCard.tsx":
      'import { dynamic } from "@solidjs/web"; export const Tag = dynamic(() => "div");',
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent.each(["class", "className", "classList", "style"])(
  "rejects the %s prop on components outside the design system",
  async (prop) => {
    const files = {
      "apps/web/src/browser/notes/NoteCard.tsx": `import { Button } from "#browser/shared-ui/Button.tsx"; export const View = () => <Button ${prop}={undefined}>Save</Button>;`,
      "apps/web/src/browser/shared-ui/Button.tsx":
        "export const Button = (props: { readonly children: string }) => <button>{props.children}</button>;",
    };

    const result = await checkLint(files);

    expect(result.status).toBeGreaterThan(0);
    expect(result.output).toContain("repository(no-style-props)");
    expect(result.output).toContain("variant, tone, size, or gap");
  },
);

it.concurrent.each([
  ["shared-ui", "apps/web/src/browser/shared-ui/Panel.tsx"],
  ["brand-ui", "apps/web/src/browser/brand-ui/Panel.tsx"],
])("permits markup and layout classes in %s", async (_, path) => {
  const files = {
    [path]:
      'export const Panel = (): import("@solidjs/web").JSX.Element => <section class="grid min-h-[150px] gap-[clamp(24px,4vw,50px)] [writing-mode:vertical-rl] text-control bg-panel duration-quick md:grid-cols-[minmax(0,1fr)_auto]">Panel</section>;',
  };

  const result = await checkLint(files);

  expect(result.status, result.output).toBe(0);
});

it.concurrent("permits document elements in the root route and stub markup in tests", async () => {
  const files = {
    "apps/web/src/routes/__root.tsx":
      'export const Document = (): import("@solidjs/web").JSX.Element => <html lang="en"><head /><body /></html>;',
    "apps/web/src/browser/notes/NotesPage.browser.test.tsx":
      'export const Stub = (): import("@solidjs/web").JSX.Element => <p class="stub">Home page</p>;',
  };

  const result = await checkLint(files);

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  ["an arbitrary font size behind a variant", "max-sm:text-[3.3rem]"],
  ["an arbitrary colour", "bg-[#215cff]"],
  ["an arbitrary letter spacing", "tracking-[-0.02em]"],
  ["an arbitrary line height", "leading-[1.55]"],
  ["an arbitrary radius", "rounded-t-[6px]"],
  ["an arbitrary shadow", "shadow-[0_1px_2px_black]"],
  ["an arbitrary easing", "ease-[cubic-bezier(0.2,0,0,1)]"],
  ["a variable shorthand colour", "text-(--brand)"],
  ["an arbitrary typography property", "[font-size:2rem]"],
  ["a numeric duration", "duration-150"],
  ["an arbitrary delay", "hover:delay-[40ms]"],
])("rejects %s in design-system classes", async (_, utility) => {
  const files = {
    "apps/web/src/browser/shared-ui/Panel.tsx": `const panelClass = "grid gap-2 ${utility}"; export const Panel = (): import("@solidjs/web").JSX.Element => <section class={panelClass}>Panel</section>;`,
    "apps/web/src/browser/brand-ui/Badge.tsx": `export const Badge = () => <span class={\`grid \${"x"} ${utility}\`}>Badge</span>;`,
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(EffectString.match(result.output, /repository\(token-values\)/g)).toHaveLength(2);
  expect(result.output).toContain("add a token to brand-theme.css and design-system.css");
});

it.concurrent.each([
  "window.setTimeout",
  "globalThis.setInterval",
  'window["setTimeout"]',
  'globalThis["setTimeout"]',
  "self.setInterval",
])("rejects qualified browser timing through %s in an unlisted domain", async (timer) => {
  const result = await checkLint({
    "apps/web/src/browser/calendar/useCalendar.ts": `export const later = (): void => { ${timer}(() => {}, 10); };`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("Timers obscure request completion");
});

it.concurrent("permits timing helpers without dropping implicit-global protection", async () => {
  const accepted = await checkLint({
    "apps/web/src/browser/timing/delay.ts":
      "export const later = (): void => { window.setTimeout(() => {}, 10); };",
  });
  const rejected = await checkLint({
    "apps/web/src/browser/timing/delay.ts": "export const value = event;",
  });

  expect(accepted.status, accepted.output).toBe(0);
  expect(rejected.status).toBeGreaterThan(0);
  expect(rejected.output).toContain("Implicit global event");
});

it.concurrent.each(["Calendar.test.ts"])("rejects unbound instance methods in %s", async (file) => {
  const result = await checkLint({
    [`apps/web/src/browser/calendar/${file}`]:
      "class Calendar { value = 1; read(): number { return this.value; } } const calendar = new Calendar(); export const read = calendar.read;",
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("unbound-method");
});

it.concurrent.each([
  "class Calendar { value = 1; read(): number { return this.value; } } const calendar = new Calendar(); export const read = (): number => calendar.read();",
  "class Calendar { read(this: void): number { return 1; } } const calendar = new Calendar(); export const read = calendar.read;",
])("permits receiver-safe test callbacks: %s", async (source) => {
  const result = await checkLint({ "apps/web/src/browser/calendar/Calendar.test.ts": source });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("permits schema and type pairing in an unlisted domain", async () => {
  const result = await checkLint({
    "packages/backend/src/contexts/calendar/Appointment.ts":
      'import { Schema } from "effect"; export const Appointment = Schema.String; export type Appointment = typeof Appointment.Type;',
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("retains SQL restrictions in shared UI", async () => {
  const result = await checkLint({
    "apps/web/src/browser/shared-ui/helper.ts":
      'import { sql } from "drizzle-orm"; export const value = sql;',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent.each([
  "window.Date.now()",
  "globalThis.Math.random()",
  "globalThis.crypto.randomUUID()",
])("rejects qualified ambient workflow access through %s", async (expression) => {
  const result = await checkLint({
    "apps/web/src/browser/calendar/CalendarWorkflow.ts": `export const transition = () => ${expression};`,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("nondeterministic");
});

it.concurrent.each(["fetch", "globalThis.fetch"])(
  "rejects backend %s outside designated transports",
  async (expression) => {
    const source = `export const response = ${expression}("https://client.example/metadata.json");`;

    const rejected = await checkLint({
      "packages/backend/src/contexts/notes/internal/Foreign.ts": source,
    });
    const accepted = await checkLint({
      "packages/backend/src/runtime/public-internet/transport/node/PublicInternetTransport.test.ts":
        source,
    });

    expect(rejected.status).toBeGreaterThan(0);
    expect(rejected.output).toMatch(/no-restricted-(globals|properties)/u);
    expect(accepted.status, accepted.output).toBe(0);
  },
);

it.concurrent("applies Effect lifecycle diagnostics to the actual server entry", async () => {
  const result = await checkLint({
    "apps/web/src/server.ts": `
      import { Effect } from "effect";
      export const example = Effect.gen(function* () {
        return new AbortController();
      });
    `,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("abort-controller-in-effect");
});

it.concurrent("applies Effect lifecycle diagnostics inside compiler-erased RPC handlers", async () => {
  const result = await checkLint({
    "apps/web/src/server-functions/example.ts": `
      import { createServerFn } from "@tanstack/solid-start";
      import { Effect } from "effect";
      export const example = createServerFn().handler(() => Effect.runPromise(Effect.gen(function* () {
        const controller = new AbortController();
        yield* Effect.succeed(controller.signal);
        return "ready";
      })));
    `,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("abort-controller-in-effect");
});

it.concurrent("accepts Effect-owned RPC programs inside erased handlers", async () => {
  const result = await checkLint({
    "apps/web/src/server-functions/example.ts": `
      import { createServerFn } from "@tanstack/solid-start";
      import { Effect } from "effect";
      export const example = createServerFn().handler(() => Effect.runPromise(Effect.succeed("ready")));
    `,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("accepts Effect-owned cancellation in the server entry", async () => {
  const result = await checkLint({
    "apps/web/src/server.ts":
      'import { Effect } from "effect"; export const example = Effect.succeed("ready");',
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  "export const leaked = Schema.String;",
  'export const leaked = Effect.succeed("visible");',
  "const alias = Schema; export const leaked = alias.String;",
  "export function leaked() { return Schema.String; }",
  'export { Schema } from "effect";',
  'export * from "effect";',
  'import "effect";',
  'export const leaked = import("effect");',
  "const fake = { handler: (run: () => unknown) => run() }; export const leaked = fake.handler(() => Schema.String);",
  "export const leaked = createIsomorphicFn().client(() => Schema.String);",
])("rejects surviving server code: %s", async (source) => {
  const result = await checkLint({
    "apps/web/src/server-functions/inventory.ts": `
      import { createIsomorphicFn } from "@tanstack/solid-start";
      import { Schema, Effect } from "effect";
      ${source}
    `,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("erased-server-code");
  expect(result.output).toContain("compiler-erased validator/handler");
});

it.concurrent.each([
  "drizzle-orm",
  "alchemy",
  "@lineupkeep/backend/inventory/internal/InventoryRepository",
])("rejects persistence and construction in server functions through %s", async (source) => {
  const result = await checkLint({
    "apps/web/src/server-functions/inventory.ts": `
        import { createServerFn } from "@tanstack/solid-start";
        import * as implementation from "${source}";
        export const reserve = createServerFn().handler(() => implementation);
      `,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("invoke public backend services");
});

it.concurrent.each(["`notes.${request.url}`", '"Notes.Create"', '"notes.create.private"'])(
  "rejects unbounded operation names: %s",
  async (name) => {
    const result = await checkLint({
      "apps/web/src/server/inventory.ts": `
        import { runBackend } from "./backendEntry";
        import { Effect } from "effect";
        export const reserve = (request: Request): Effect.Effect<void> => runBackend(request, ${name}, Effect.void);
      `,
    });

    expect(result.status).toBeGreaterThan(0);
    expect(result.output).toContain("literal domain.action");
  },
);

it.concurrent("rejects a dynamic operation through an aliased runner import", async () => {
  const result = await checkLint({
    "apps/web/src/server/inventory.ts": `
      import { runBackend as execute } from "./backendEntry";
      import { Effect } from "effect";
      export const reserve = (request: Request): Effect.Effect<void> => execute(request, request.url, Effect.void);
    `,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("literal domain.action");
});

it.concurrent("accepts a qualified literal operation without registering its domain", async () => {
  const result = await checkLint({
    "apps/web/src/server/backendEntry.ts": `
      import type { Effect } from "effect";
      export function runBackend<A>(input: { request: Request; operation: string; program: Effect.Effect<A> }): Effect.Effect<A> {
        void input.request; void input.operation; return input.program;
      }
    `,
    "apps/web/src/server/inventory.ts": `
      import { runBackend } from "./backendEntry";
      import { Effect } from "effect";
      export const reserve = (request: Request): Effect.Effect<void> => runBackend({ request, operation: "inventory.reserve_batch", program: Effect.void });
    `,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each(['export const maxItems = process.env["MAX_ITEMS"];'])(
  "rejects executable shared limits: %s",
  async (source) => {
    const result = await checkLint({
      "packages/backend/src/contexts/inventory/InventoryLimits.ts": source,
    });

    expect(result.status).toBeGreaterThan(0);
    expect(result.output).toContain("export only literal primitive constants");
  },
);

it.concurrent.each([
  "packages/backend/src/contexts/notes/internal/NoteRepository.ts",
  "packages/backend/src/contexts/notes/internal/NotesDatabase.ts",

  "packages/backend/src/database/anotherBatch.ts",
])("rejects SQL expressions outside the single database utility module: %s", async (path) => {
  const result = await checkLint({ [path]: 'export { sql } from "drizzle-orm";' });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "structured, context-owned persistence",
  );
});

it.concurrent("permits parameterized SQL expressions only in the shared helper", async () => {
  const result = await checkLint({
    "packages/backend/src/database/dbUtilities.ts": 'export { sql } from "drizzle-orm";',
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent("rejects raw execution even inside the SQL-expression exception", async () => {
  const result = await checkLint({
    "packages/backend/src/database/dbUtilities.ts":
      'declare const database: { execute(query: string): void }; database.execute("select 1");',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-properties");
});

it.concurrent.each([
  'import { Layer as L } from "effect"; export const value = L.empty;',
  'import * as L from "effect/Layer"; export const value = L.empty;',
  'import { Effect as E } from "effect"; export const value = E.provide;',
  'import { provideService as supply } from "effect/Effect"; export const value = supply;',
  'import * as Fx from "effect"; export const value = Fx.Effect["provideService"];',
  'import { Effect } from "effect"; export const { provideContext: supply } = Effect;',
  'import { Effect } from "effect"; export const value = Effect.updateService;',
  'import { Effect } from "effect"; export const value = Effect.setContext;',
  'import { Effect } from "effect"; export const value = Effect.updateContext;',

  'import { UserId as Identity } from "@lineupkeep/backend/auth/User"; export const value = Identity;',
  'import { decodeUserId as identity } from "@lineupkeep/backend/auth/User"; export const value = identity;',
  'import { Schema } from "effect"; export const value = Schema.String.pipe(Schema.brand("UserId"));',
  'import { brand as identity } from "effect/Schema"; export const value = identity("UserId");',
])("rejects scenario service substitution or identity construction: %s", async (source) => {
  const result = await checkLint({
    "e2e/scenarios/services.ts": source,
  });

  expect(result.status).not.toBe(0);
  expect(result.output).toContain("repository(production-services)");
  expect(EffectString.replaceAll(result.output, /\s+/g, " ")).toContain(
    "call public backend services with the authenticated User",
  );
  expect(result.output).toContain("e2e/scenarios/services.ts");
});

it.concurrent("leaves scratch harnesses out of the lint, because they are uncommitted and never reach CI", async () => {
  const result = await checkLint({
    "e2e/scratch/task/helper.ts":
      'import { UserId as Identity } from "@lineupkeep/backend/auth/User"; export const value = Identity;',
  });

  expect(result.output).toContain("No files found to lint");
});

it.concurrent("allows scenario programs to decode arguments and call services with their authenticated User", async () => {
  const result = await checkLint({
    "packages/backend/src/contexts/auth/AuthSession.ts":
      "export type AuthSessionUser = { readonly id: string };",
    "packages/backend/src/contexts/notes/Notes.ts": `import { Context } from "effect";
      import type { Effect } from "effect";
      export class Notes extends Context.Service<Notes, { readonly list: (userId: string) => Effect.Effect<ReadonlyArray<string>> }>()("@lineupkeep/backend/contexts/notes/Notes") {}`,
    "e2e/scenarios/services.ts": `import { Effect, Schema } from "effect";
      import { Notes } from "@lineupkeep/backend/notes/Notes";
      import type { AuthSessionUser } from "@lineupkeep/backend/auth/AuthSession";
      export const read = (user: AuthSessionUser, input: unknown): Effect.Effect<{ readonly owner: string; readonly title: string; readonly count: number }, Schema.SchemaError, Notes> => Effect.gen(function* () {
        const args = yield* Schema.decodeUnknownEffect(Schema.Struct({ title: Schema.String }))(input);
        const notes = yield* Notes;
        const saved = yield* notes.list(user.id);
        return { owner: user.id, title: args.title, count: saved.length };
      });`,
  });

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  ["apps/web/src/shared/read.ts", "../server/notes/read"],

  ["apps/web/src/browser/shared-ui/read.tsx", "../../server/notes/read"],
])("rejects server re-exports through %s", async (path, remote) => {
  const files = {
    [path]: `export { read } from "${remote}";`,
    "apps/web/src/server/notes/read.ts": "export const read = 1;",
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent.each([
  ["effect", { "apps/web/src/shared/effect.ts": 'export { Effect } from "effect";' }],
  [
    "effect subpath",
    {
      "apps/web/src/browser/notes/NoteCard.tsx":
        'import { succeed } from "effect/Effect"; export const x = succeed(1);',
    },
  ],
  [
    "@effect/ui",
    {
      "apps/web/src/browser/ui.d.ts": 'declare module "@effect/ui" { export const tag: string; }',
      "apps/web/src/browser/notes/NoteCard.tsx":
        'import { tag } from "@effect/ui"; export const x = tag;',
    },
  ],
])("permits %s in universal and browser web modules", async (_label, files) => {
  const result = await checkLint(files);

  expect(result.status, result.output).toBe(0);
});

it.concurrent.each([
  [
    "@effect/platform-node",
    'import { NodeRuntime } from "@effect/platform-node"; export const x = NodeRuntime;',
  ],
  ["@effect/sql-pg", 'import { PgClient } from "@effect/sql-pg"; export const x = PgClient;'],
  [
    "#server alias",
    'import { runBackend } from "#server/backendEntry.ts"; export const x = runBackend;',
  ],
  [
    "@lineupkeep/backend runtime",
    'import { Notes } from "@lineupkeep/backend/notes/Notes"; export const x = Notes;',
  ],
])("rejects %s in universal or browser web modules", async (_label, source) => {
  const result = await checkLint({ "apps/web/src/browser/notes/NoteCard.tsx": source });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent("rejects notInArray in backend contexts", async () => {
  const result = await checkLint({
    "packages/backend/src/contexts/notes/internal/NoteRepository.ts":
      'import { notInArray } from "drizzle-orm"; export const q = notInArray;',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
  expect(result.output).toContain("anyOf");
});

it.concurrent("rejects #server runtime references outside erased handlers in server functions", async () => {
  const result = await checkLint({
    "apps/web/src/server-functions/notes.ts":
      'import { runBackend } from "#server/backendEntry.ts"; export const leaked = runBackend;',
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("erased-server-code");
});

it.concurrent.each([
  ["Math.random()", "export const pick = Math.random();"],
  ["performance.now()", "export const now = performance.now();"],
])("rejects %s in provider scoring even under contexts rules", async (_label, source) => {
  const result = await checkLint({
    "packages/backend/src/contexts/connections/internal/provider-scoring/LineupScore.ts": source,
  });

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-properties");
});

it.concurrent("rejects direct query-client access in web modules", async () => {
  const files = {
    "apps/web/src/browser/notes/NoteCard.tsx":
      'import { useQueryClient } from "@tanstack/solid-query"; export const NoteCard = useQueryClient;',
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent("rejects timers in browser modules", async () => {
  const files = {
    "apps/web/src/browser/notes/NoteCard.tsx":
      "export function later(run: () => void): void { setTimeout(run, 0); }",
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-globals");
  expect(result.output).toContain("wait on Query, router state, or onSettled");
});

it.concurrent("rejects raw execution through a repository database handle", async () => {
  const files = {
    "packages/backend/src/contexts/notes/internal/NoteRepository.ts":
      'declare const database: { execute(query: string): void }; database.execute("select 1");',
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-properties");
});

it.concurrent("rejects table constructors imported by a repository", async () => {
  const files = {
    "packages/backend/src/contexts/notes/internal/NoteRepository.ts":
      'export { pgTable } from "drizzle-orm/pg-core";',
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent.each([
  ["an aliased SQL tag", 'export { sql as query } from "drizzle-orm";'],
  ["a SQL constructor", 'export { SQL } from "drizzle-orm";'],
  [
    "a namespace import",
    'import * as orm from "drizzle-orm"; export const query = orm.sql`select 1`;',
  ],
  ["a SQL implementation subpath", 'export { sql } from "drizzle-orm/sql/sql";'],
])("rejects %s in a repository", async (_name, source) => {
  const files = { "packages/backend/src/contexts/notes/internal/NoteRepository.ts": source };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

it.concurrent.each([
  [
    "literal-bracket execution",
    'declare const database: { execute(query: string): void }; database["execute"]("select 1");',
  ],
  [
    "destructured execution",
    'declare const database: { execute(query: string): void }; const { execute } = database; execute("select 1");',
  ],
  [
    "client access",
    "declare const database: { $client: object }; export const client = database.$client;",
  ],
  ["session access", "declare const database: { _: object }; export const session = database._;"],
  [
    "SQL representation access",
    "declare const query: { getSQL(): object }; export const sql = query.getSQL();",
  ],
])("rejects %s in a repository", async (_name, source) => {
  const files = { "packages/backend/src/contexts/notes/internal/NoteRepository.ts": source };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-properties");
});

it.concurrent("rejects handwritten SQL construction in a repository", async () => {
  const files = {
    "packages/backend/src/contexts/notes/internal/NoteRepository.ts":
      'import { sql } from "drizzle-orm"; export const query = sql`select 1`;',
  };

  const result = await checkLint(files);

  expect(result.status).toBeGreaterThan(0);
  expect(result.output).toContain("no-restricted-imports");
});

function fixture(body: string): {
  "packages/backend/src/contexts/notes/Notes.ts": string;
  "apps/web/src/server/notes/fixture.ts": string;
} {
  return {
    "packages/backend/src/contexts/notes/Notes.ts":
      'import { Context } from "effect"; import type { Effect } from "effect"; export class Notes extends Context.Service<Notes, { readonly update: (owner: string, inputs: readonly string[]) => Effect.Effect<void> }>()("@lineupkeep/backend/contexts/notes/Notes") {}',
    "apps/web/src/server/notes/fixture.ts": `import { Notes as Renamed } from "@lineupkeep/backend/notes/Notes"; import { Array as EffectArray, Effect } from "effect"; declare const inputs: string[]; declare const owner: string; void EffectArray; export const run = Effect.gen(function* () { const notes = yield* Renamed; void owner; void notes; void inputs; ${body} });`,
  };
}
