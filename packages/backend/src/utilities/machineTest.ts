import * as Shared from "@lineupgrade/machine-test";
import { Arbitrary, Effect, Result, Schema, SchemaAST } from "effect";
import { Array as EffectArray } from "effect";
import { Option as EffectOption } from "effect";
import { Record as EffectRecord } from "effect";
import { dual } from "effect/Function";

import { type DefinedMachine, plan, snapshotOf, type Tagged } from "#utilities/machine.ts";

function arrayValueIsArray<A>(value: A | ReadonlyArray<A>): value is ReadonlyArray<A> {
  return EffectArray.isArray(value);
}

export type TestSnapshot<State extends Tagged> = Shared.TestSnapshot<State>;
export type Invariant<State extends Tagged, Event extends Tagged> = Shared.Invariant<State, Event>;
export type Trace<State extends Tagged, Event extends Tagged> = Shared.Trace<State, Event>;
export type Exploration<State extends Tagged> = Shared.Exploration<State>;

export class MachineTestFailure extends Schema.TaggedError<
  MachineTestFailure,
  { readonly brand: unique symbol }
>()("MachineTestFailure", {
  detail: Schema.String,
}) {}

export function invariants<State extends Tagged, Event extends Tagged>(
  _machine: DefinedMachine<State, Event>,
): ReturnType<typeof Shared.invariants<State, Event>> {
  return Shared.invariants<State, Event>();
}

export const run: {
  <State extends Tagged, Event extends Tagged>(scenario: {
    readonly input: NoInfer<State>;
    readonly events: ReadonlyArray<NoInfer<Event>>;
  }): (
    machine: DefinedMachine<State, Event>,
  ) => Effect.Effect<Trace<State, Event>, Schema.SchemaError>;
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    scenario: { readonly input: NoInfer<State>; readonly events: ReadonlyArray<NoInfer<Event>> },
  ): Effect.Effect<Trace<State, Event>, Schema.SchemaError>;
} = dual(
  2,
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    scenario: { readonly input: NoInfer<State>; readonly events: ReadonlyArray<NoInfer<Event>> },
  ): Effect.Effect<Trace<State, Event>, Schema.SchemaError> =>
    Effect.try({
      try: () =>
        Shared.run(
          adapter(
            machine,
            () => "",
            () => [],
          ),
          scenario,
        ),
      catch: (cause) => {
        if (cause instanceof Schema.SchemaError) {
          return cause;
        }
        throw cause;
      },
    }),
);

export const verify: {
  <State extends Tagged, Event extends Tagged>(
    trace: Trace<NoInfer<State>, NoInfer<Event>>,
  ): (machine: DefinedMachine<State, Event>) => Effect.Effect<void, MachineTestFailure>;
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    trace: Trace<NoInfer<State>, NoInfer<Event>>,
  ): Effect.Effect<void, MachineTestFailure>;
} = dual(
  2,
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    trace: Trace<NoInfer<State>, NoInfer<Event>>,
  ): Effect.Effect<void, MachineTestFailure> =>
    failureEffect(() =>
      Shared.verify(
        adapter(
          machine,
          () => "",
          () => [],
        ),
        trace,
      ),
    ),
);

export const checkInvariants: {
  <State extends Tagged, Event extends Tagged>(
    trace: Trace<NoInfer<State>, NoInfer<Event>>,
    invariants: ReadonlyArray<Invariant<NoInfer<State>, NoInfer<Event>>>,
  ): (machine: DefinedMachine<State, Event>) => Effect.Effect<void, MachineTestFailure>;
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    trace: Trace<NoInfer<State>, NoInfer<Event>>,
    invariants: ReadonlyArray<Invariant<NoInfer<State>, NoInfer<Event>>>,
  ): Effect.Effect<void, MachineTestFailure>;
} = dual(
  3,
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    trace: Trace<NoInfer<State>, NoInfer<Event>>,
    invariants: ReadonlyArray<Invariant<NoInfer<State>, NoInfer<Event>>>,
  ): Effect.Effect<void, MachineTestFailure> =>
    failureEffect(() =>
      Shared.checkInvariants(
        adapter(
          machine,
          () => "",
          () => [],
        ),
        trace,
        invariants,
      ),
    ),
);

export interface EventsOfOptions {
  readonly fields?: Readonly<Record<string, ReadonlyArray<unknown>>>;
  readonly cases?: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<unknown>>>>>;
  readonly maxPerCase?: number;
}

export const eventsOf: {
  (
    options?: EventsOfOptions,
  ): <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
  ) => ReadonlyArray<Event>;
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    options?: EventsOfOptions,
  ): ReadonlyArray<Event>;
} = dual(
  (args) => isDefinedMachine(args[0]),
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    options: EventsOfOptions = {},
  ): ReadonlyArray<Event> => {
    const maxPerCase = options.maxPerCase ?? 128;
    const results: Array<Event> = [];
    for (const [tag, rawCaseSchema] of EffectRecord.toEntries(machine.definition.events.cases)) {
      if (!Schema.isSchema(rawCaseSchema)) {
        continue;
      }
      const ast = rawCaseSchema.ast;
      if (ast._tag !== "Objects") {
        continue;
      }
      let sampledCase: Record<string, unknown> | undefined;
      const sampleCase = (): Record<string, unknown> => {
        if (sampledCase === undefined) {
          const samples = Effect.runSync(
            Arbitrary.sampleEffect(Arbitrary.schema(rawCaseSchema), { seed: 1, count: 1 }),
          );
          const first = samples[0];
          sampledCase =
            first !== null && typeof first === "object" && !Array.isArray(first)
              ? Object.fromEntries(Object.entries(first))
              : { _tag: tag };
        }
        return sampledCase;
      };

      const caseOverrides = options.cases?.[tag];
      const entries: Array<readonly [string, ReadonlyArray<unknown>]> = [];
      for (const signature of ast.propertySignatures) {
        if (typeof signature.name !== "string") {
          continue;
        }
        const name = signature.name;
        if (name === "_tag") {
          entries.push(["_tag", [tag]]);
          continue;
        }
        const explicit = caseOverrides?.[name] ?? options.fields?.[name];
        if (explicit !== undefined) {
          entries.push([name, explicit]);
          continue;
        }
        const finite = finiteAstValues(signature.type, 16);
        if (finite !== undefined && finite.length > 0) {
          entries.push([name, finite]);
          continue;
        }
        entries.push([name, [sampleCase()[name]]]);
      }

      let combinations: Array<Record<string, unknown>> = [{}];
      for (const [name, values] of entries) {
        const next: Array<Record<string, unknown>> = [];
        for (const prefix of combinations) {
          for (const value of values) {
            const built = value === undefined ? { ...prefix } : { ...prefix, [name]: value };
            next.push(built);
            if (next.length >= maxPerCase) {
              break;
            }
          }
          if (next.length >= maxPerCase) {
            break;
          }
        }
        combinations = next;
      }
      const isEvent = Schema.is(machine.definition.events);
      for (const item of combinations) {
        if (isEvent(item)) {
          results.push(item);
        }
      }
    }
    return results;
  },
);

function isDefinedMachine(value: unknown): value is DefinedMachine<Tagged, Tagged> {
  return (
    value !== null && typeof value === "object" && "definition" in value && "transitionsOf" in value
  );
}

function finiteAstValues(ast: SchemaAST.AST, limit: number): ReadonlyArray<unknown> | undefined {
  if (ast._tag === "Literal") {
    return [ast.literal];
  }
  if (ast._tag === "Boolean") {
    return [false, true];
  }
  if (ast._tag === "Undefined") {
    return [undefined];
  }
  if (ast._tag === "Null") {
    return [null];
  }
  if (ast._tag === "Union") {
    const values: Array<unknown> = [];
    for (const member of ast.types) {
      const memberValues = finiteAstValues(member, limit);
      if (memberValues === undefined) {
        return undefined;
      }
      for (const value of memberValues) {
        if (!values.includes(value)) {
          values.push(value);
        }
        if (values.length > limit) {
          return undefined;
        }
      }
    }
    return values;
  }
  return undefined;
}

export const explore: {
  <State extends Tagged, Event extends Tagged>(options: {
    readonly input: NoInfer<State>;
    readonly events: (context: {
      readonly snapshot: TestSnapshot<NoInfer<State>>;
    }) => ReadonlyArray<NoInfer<Event>>;
    readonly stateKey: (context: { readonly snapshot: TestSnapshot<NoInfer<State>> }) => string;
    readonly invariants?: ReadonlyArray<Invariant<NoInfer<State>, NoInfer<Event>>>;
  }): (
    machine: DefinedMachine<State, Event>,
  ) => Effect.Effect<Exploration<State>, MachineTestFailure | Schema.SchemaError>;
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    options: {
      readonly input: NoInfer<State>;
      readonly events: (context: {
        readonly snapshot: TestSnapshot<NoInfer<State>>;
      }) => ReadonlyArray<NoInfer<Event>>;
      readonly stateKey: (context: { readonly snapshot: TestSnapshot<NoInfer<State>> }) => string;
      readonly invariants?: ReadonlyArray<Invariant<NoInfer<State>, NoInfer<Event>>>;
    },
  ): Effect.Effect<Exploration<State>, MachineTestFailure | Schema.SchemaError>;
} = dual(
  2,
  <State extends Tagged, Event extends Tagged>(
    machine: DefinedMachine<State, Event>,
    options: {
      readonly input: NoInfer<State>;
      readonly events: (context: {
        readonly snapshot: TestSnapshot<NoInfer<State>>;
      }) => ReadonlyArray<NoInfer<Event>>;
      readonly stateKey: (context: { readonly snapshot: TestSnapshot<NoInfer<State>> }) => string;
      readonly invariants?: ReadonlyArray<Invariant<NoInfer<State>, NoInfer<Event>>>;
    },
  ): Effect.Effect<Exploration<State>, MachineTestFailure | Schema.SchemaError> =>
    failureEffect(
      () =>
        Shared.explore(
          adapter(
            machine,
            (state) =>
              options.stateKey({ snapshot: { state: { path: state._tag, value: state } } }),
            (state) => options.events({ snapshot: { state: { path: state._tag, value: state } } }),
          ),
          options,
        ),
      true,
    ),
);

export const scenarios: {
  <State extends Tagged, Event extends Tagged, Input>(options: {
    readonly inputArbitrary: Arbitrary.Arbitrary<Input>;
    readonly eventsArbitrary: Arbitrary.Arbitrary<ReadonlyArray<NoInfer<Event>>>;
  }): (_machine: DefinedMachine<State, Event>) => {
    readonly arbitrary: Arbitrary.Arbitrary<{
      readonly input: Input;
      readonly events: ReadonlyArray<Event>;
    }>;
  };
  <State extends Tagged, Event extends Tagged, Input>(
    _machine: DefinedMachine<State, Event>,
    options: {
      readonly inputArbitrary: Arbitrary.Arbitrary<Input>;
      readonly eventsArbitrary: Arbitrary.Arbitrary<ReadonlyArray<NoInfer<Event>>>;
    },
  ): {
    readonly arbitrary: Arbitrary.Arbitrary<{
      readonly input: Input;
      readonly events: ReadonlyArray<Event>;
    }>;
  };
} = dual(
  2,
  <State extends Tagged, Event extends Tagged, Input>(
    _machine: DefinedMachine<State, Event>,
    options: {
      readonly inputArbitrary: Arbitrary.Arbitrary<Input>;
      readonly eventsArbitrary: Arbitrary.Arbitrary<ReadonlyArray<NoInfer<Event>>>;
    },
  ): {
    readonly arbitrary: Arbitrary.Arbitrary<{
      readonly input: Input;
      readonly events: ReadonlyArray<Event>;
    }>;
  } => ({
    arbitrary: Arbitrary.all([options.inputArbitrary, options.eventsArbitrary]).pipe(
      Arbitrary.map(([input, events]) => ({ input, events })),
    ),
  }),
);

function adapter<State extends Tagged, Event extends Tagged>(
  machine: DefinedMachine<State, Event>,
  stateKey: (state: State) => string,
  events: (state: State) => ReadonlyArray<Event>,
): Shared.MachineAdapter<State, Event> {
  const declarations = EffectArray.flatMap(EffectRecord.keys(machine.definition.states), (from) => {
    const flatMapped1 = EffectArray.flatMap(
      EffectRecord.toEntries(machine.transitionsOf(from)),
      ([event, specification]) => {
        const flatMapped1 = EffectArray.map(listOf(specification), (_candidate, index) => ({
          id: `${from}.${event}.${index}`,
          from,
          event,
        }));
        return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
      },
    );
    return arrayValueIsArray(flatMapped1) ? flatMapped1 : [flatMapped1];
  });
  const candidate = (
    state: State,
    event: Event,
  ): { readonly id: string; readonly target: string } | undefined => {
    const candidates = listOf(machine.transitionsOf(state._tag)[event._tag]);
    const index = EffectOption.getOrElse(
      EffectArray.findFirstIndex(
        candidates,
        (entry) => entry.guard === undefined || entry.guard({ state, event }),
      ),
      () => -1,
    );
    const entry = candidates[index];
    return entry === undefined
      ? undefined
      : { id: `${state._tag}.${event._tag}.${index}`, target: entry.target };
  };
  return {
    statePath: (state) => state._tag,
    stateKey,
    events,
    eventName: (event) => event._tag,
    isFinal: (state) => {
      const entry = machine.definition.root[state._tag];
      if (entry === undefined) {
        throw new Error(`The machine has no state named ${state._tag}`);
      }
      return "final" in entry;
    },
    declarations,
    transitionId: (state, event) => candidate(state, event)?.id,
    expectedTarget: (state, event) => candidate(state, event)?.target,
    transition: (state, event) => {
      const result = Effect.runSync(
        Effect.result(
          Effect.flatMap(snapshotOf(machine, state), (snapshot) => plan(machine, snapshot, event)),
        ),
      );
      if (Result.isSuccess(result)) {
        return result.success;
      }
      if (result.failure._tag === "TransitionRejected") {
        return undefined;
      }
      throw result.failure;
    },
  };
}

function failureEffect<A>(run: () => A): Effect.Effect<A, MachineTestFailure>;
function failureEffect<A>(
  run: () => A,
  schema: true,
): Effect.Effect<A, MachineTestFailure | Schema.SchemaError>;
function failureEffect<A>(
  run: () => A,
  schema?: true,
): Effect.Effect<A, MachineTestFailure | Schema.SchemaError> {
  return Effect.try({
    try: run,
    catch: (cause) => {
      if (cause instanceof Shared.MachineTestFailure) {
        return MachineTestFailure.make({ detail: cause.detail });
      }
      if (schema === true && cause instanceof Schema.SchemaError) {
        return cause;
      }
      throw cause;
    },
  });
}

function listOf<Value>(value: Value | ReadonlyArray<Value> | undefined): ReadonlyArray<Value> {
  if (value === undefined) {
    return [];
  }
  return isList(value) ? value : [value];
}

function isList<Value>(value: Value | ReadonlyArray<Value>): value is ReadonlyArray<Value> {
  return EffectArray.isArray(value);
}
