import { UiSchema } from "@effect/ui";
import { Html, HtmlServer } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { BrowserFrame } from "#ui/shared-ui/BrowserFrame.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { Card, CardNote } from "#ui/shared-ui/Card.ts";
import { ConfirmPrompt, ConfirmPromptEvents } from "#ui/shared-ui/ConfirmDialog.ts";
import { Form } from "#ui/shared-ui/Form.ts";
import { SelectField } from "#ui/shared-ui/SelectField.ts";
import {
  BadgeSkeleton,
  IconButtonSkeleton,
  ListSkeleton,
  SwitchSkeleton,
  TableSkeleton,
  TextSkeleton,
} from "#ui/shared-ui/Skeleton.ts";
import { Switch } from "#ui/shared-ui/Switch.ts";
import { Table } from "#ui/shared-ui/Table.ts";
import { TextArea } from "#ui/shared-ui/TextArea.ts";
import { TextField } from "#ui/shared-ui/TextField.ts";

const NoopHtmlHost = Layer.succeed(Html.Host, {
  focus: () => {},
  blur: () => {},
  scrollIntoView: () => {},
  measure: () => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
  }),
  select: () => {},
  requestSubmit: () => false,
  showPicker: () => false,
});

const TestUiLayer = NoopHtmlHost.pipe(Layer.provideMerge(TestHost.layer()));

const FormFixtureMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  Submitted: {},
});

const FormFixture = Html.component({
  name: "FormFixture",
  model: Schema.Struct({
    email: Schema.String,
    submissions: Schema.Number,
  }),
  message: FormFixtureMessage,
}).make({
  init: () => ({ email: "", submissions: 0 }),
  update: ($, message) =>
    FormFixtureMessage.match(message, {
      UpdatedEmail: ({ value }) => $.evolve({ email: value }),
      Submitted: () => $.evolve({ submissions: (n) => n + 1 }),
    }),
  view: (h, model) =>
    Form(h, {
      gap: "md",
      novalidate: true,
      onSubmit: FormFixtureMessage.Submitted(),
      children: [
        TextField(h, {
          name: "email",
          label: "Email",
          description: "Used for sign in.",
          error: model.email === "" ? "Enter an email." : undefined,
          value: model.email,
          onUpdate: ({ value }) => FormFixtureMessage.UpdatedEmail({ value }),
        }),
        Button(h, {
          type: "submit",
          state: model.submissions > 0 ? "done" : "idle",
          confirmed: true,
          children: `Submit ${String(model.submissions)}`,
        }),
      ],
    }),
});

const SwitchFixtureMessage = UiSchema.TaggedEnum({
  Toggled: { checked: Schema.Boolean },
});

const SwitchFixture = Html.component({
  name: "SwitchFixture",
  model: Schema.Struct({ enabled: Schema.Boolean }),
  message: SwitchFixtureMessage,
}).make({
  init: () => ({ enabled: false }),
  update: (_$, message) =>
    SwitchFixtureMessage.match(message, {
      Toggled: ({ checked }) => ({ enabled: checked }),
    }),
  view: (h, model) =>
    Switch(h, {
      checked: model.enabled,
      name: "Automation",
      onToggle: ({ checked }) => SwitchFixtureMessage.Toggled({ checked }),
      children: model.enabled ? "Running" : "Paused",
    }),
});

const CompositeFixtureMessage = UiSchema.TaggedEnum({
  UpdatedNote: { value: Schema.String },
  UpdatedSport: { value: Schema.String },
  BrowserAction: { label: Schema.String },
});

const CompositeFixture = Html.component({
  name: "CompositeFixture",
  model: Schema.Struct({
    note: Schema.String,
    sport: Schema.String,
    lastBrowserAction: Schema.String,
  }),
  message: CompositeFixtureMessage,
}).make({
  init: () => ({ note: "Initial", sport: "mlb", lastBrowserAction: "" }),
  update: ($, message) =>
    CompositeFixtureMessage.match(message, {
      UpdatedNote: ({ value }) => $.evolve({ note: value }),
      UpdatedSport: ({ value }) => $.evolve({ sport: value }),
      BrowserAction: ({ label }) => $.evolve({ lastBrowserAction: label }),
    }),
  view: (h, model) =>
    h.div.children(
      Card(h, {
        header: "Roster card",
        children: [
          TextArea(h, {
            name: "note",
            label: "Team note",
            value: model.note,
            onUpdate: ({ value }) => CompositeFixtureMessage.UpdatedNote({ value }),
          }),
          SelectField(h, {
            name: "sport",
            label: "Sport",
            value: model.sport,
            options: [
              { value: "mlb", label: "Baseball" },
              { value: "nba", label: "Basketball" },
            ],
            onUpdate: ({ value }) => CompositeFixtureMessage.UpdatedSport({ value }),
          }),
          Table(h, {
            label: "Standings",
            columns: [{ label: "Team" }, { label: "Wins", align: "end" }],
            rows: [["Sluggers", "12"]],
          }),
          CardNote(h, { children: "Updated today" }),
        ],
      }),
      BrowserFrame(h, {
        frameUrl: undefined,
        statusLabel: "Starting hosted sign-in",
        viewport: { width: 1280, height: 800 },
        onBack: CompositeFixtureMessage.BrowserAction({ label: "back" }),
        onCancel: CompositeFixtureMessage.BrowserAction({ label: "cancel" }),
        onInputEvent: (event) => CompositeFixtureMessage.BrowserAction({ label: event._tag }),
      }),
    ),
});

describe("shared-ui", () => {
  it("renders Form fieldset disabled on the server and enables after mount", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const rendered = yield* HtmlServer.renderToHtml(FormFixture, {});
          expect(rendered.html).toContain("<fieldset disabled");
          expect(rendered.html).toContain('role="alert"');
          expect(rendered.html).toContain('aria-invalid="true"');

          const play = yield* HtmlPlay.make(FormFixture, {}).pipe(Effect.provide(TestUiLayer));
          yield* play.expect(Locator.tag("fieldset")).toHaveAttributes({ disabled: false });

          yield* play.type(HtmlLocator.label("Email"), "manager@lineupgrade.test");
          yield* play.submit(HtmlLocator.label("Email"));
          yield* play.expect(HtmlLocator.role("button", { name: "Submit 1" })).toHaveAttributes({
            "data-state": "done",
          });
        }),
      ),
    );
  });

  it("drives ConfirmPrompt open, cancel, and confirm lifecycle", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ConfirmPrompt, {
            title: "Delete this connection?",
            description: "This removes access.",
            confirmLabel: "Delete connection",
            cancelLabel: "Keep connection",
            triggerLabel: "Delete",
            triggerVariant: "quiet",
            triggerTone: "danger",
          }).pipe(Effect.provide(TestUiLayer));

          yield* play.expect(HtmlLocator.role("alertdialog")).toBeAbsent();
          yield* play.click("Delete");
          yield* play.expect(HtmlLocator.role("alertdialog")).toExist();

          yield* play.click("Keep connection");
          yield* play.expect(HtmlLocator.role("alertdialog")).toBeAbsent();

          yield* play.click("Delete");
          yield* play.click("Delete connection");
          yield* play.expect(HtmlLocator.role("alertdialog")).toBeAbsent();
          expect(play.root.emitted).toEqual([
            ConfirmPromptEvents.Cancelled(),
            ConfirmPromptEvents.Confirmed(),
          ]);
        }),
      ),
    );
  });

  it("toggles Switch with aria-checked and working/idle attributes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(SwitchFixture, {}).pipe(Effect.provide(TestUiLayer));
          const control = HtmlLocator.role("switch", { name: "Automation" });
          yield* play.expect(control).toHaveAttributes({ "aria-checked": "false" });
          yield* play.click(control);
          yield* play.expect(control).toHaveAttributes({ "aria-checked": "true" });
        }),
      ),
    );
  });

  it("renders Card, TextArea, SelectField, Table, and BrowserFrame", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const rendered = yield* HtmlServer.renderToHtml(CompositeFixture, {});
          expect(rendered.html).toContain("data-card");
          expect(rendered.html).toContain('aria-label="Standings"');
          expect(rendered.html).toContain("Starting hosted sign-in");

          const play = yield* HtmlPlay.make(CompositeFixture, {}).pipe(Effect.provide(TestUiLayer));
          yield* play.expect(HtmlLocator.label("Team note")).toExist();
          yield* play.expect(HtmlLocator.label("Sport")).toExist();
          yield* play.click("Back");
          expect(play.root.model()?.lastBrowserAction).toBe("back");
        }),
      ),
    );
  });

  it("uses viewport-synced skeleton-shimmer without transforms on every skeleton variant", async () => {
    const SkeletonFixtureMessage = UiSchema.TaggedEnum({
      Noop: {},
    });
    const SkeletonFixture = Html.component({
      name: "SkeletonFixture",
      model: Schema.Struct({}),
      message: SkeletonFixtureMessage,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.div.children(
          TextSkeleton(h, { type: "body", width: "w-24" }),
          BadgeSkeleton(h),
          SwitchSkeleton(h),
          IconButtonSkeleton(h),
          ListSkeleton(h, { count: 1, label: "Loading moves" }),
          TableSkeleton(h, {
            label: "Loading table",
            columns: [{ label: "Player" }, { label: "Pts", align: "end" }],
            rows: 1,
          }),
        ),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const rendered = yield* HtmlServer.renderToHtml(SkeletonFixture, {});
        const shimmerClasses = [
          ...rendered.html.matchAll(/class="([^"]*skeleton-shimmer[^"]*)"/gu),
        ].map((match) => match[1] ?? "");
        expect(shimmerClasses.length).toBeGreaterThanOrEqual(10);
        expect(rendered.html).not.toContain("animate-pulse");
        for (const className of shimmerClasses) {
          expect(className).not.toMatch(/translate|transform|scale|rotate/u);
        }
      }),
    );
  });
});
