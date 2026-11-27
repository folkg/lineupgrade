import { Component, Mount, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import type { HostedBrowserKey } from "#contracts/connections/hostedBrowserProtocol.ts";
import { defaultProviderName } from "#contracts/connections/providerLabels.ts";
import { Button } from "#ui/shared-ui/Button.ts";
import { Text } from "#ui/shared-ui/Text.ts";

export type BrowserFrameEvent =
  | { readonly _tag: "Pointer"; readonly x: number; readonly y: number }
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Key"; readonly key: HostedBrowserKey }
  | { readonly _tag: "Scroll"; readonly deltaY: number };

const AttachBrowserSurface = Mount.makeStream(
  "AttachBrowserSurface",
  { args: { acceptsInput: Schema.Boolean } },
  (node: HTMLInputElement, initial, changes) =>
    Stream.callback<BrowserFrameEvent>(
      Effect.fnUntraced(function* (queue) {
        let acceptsInput = initial.acceptsInput;
        let composing = false;

        const forwardTypedText = (): void => {
          if (!acceptsInput) {
            return;
          }
          const text = node.value;
          if (text === "") {
            return;
          }
          node.value = "";
          Queue.offerUnsafe(queue, { _tag: "Text", text });
        };

        const onPointerDown = (event: PointerEvent): void => {
          if (!acceptsInput) {
            return;
          }
          const bounds = node.getBoundingClientRect();
          if (bounds.width === 0 || bounds.height === 0) {
            return;
          }
          const x = Math.min(Math.max((event.clientX - bounds.left) / bounds.width, 0), 1);
          const y = Math.min(Math.max((event.clientY - bounds.top) / bounds.height, 0), 1);
          Queue.offerUnsafe(queue, { _tag: "Pointer", x, y });
        };

        const onKeyDown = (event: KeyboardEvent): void => {
          if (!acceptsInput || composing || event.isComposing) {
            return;
          }
          if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
          }
          const key = hostedKey(event.key);
          if (key === undefined) {
            return;
          }
          event.preventDefault();
          Queue.offerUnsafe(queue, { _tag: "Key", key });
        };

        const onBeforeInput = (event: InputEvent): void => {
          if (!acceptsInput || composing || event.isComposing) {
            return;
          }
          switch (event.inputType) {
            case "insertText":
              if (event.data !== null && event.data !== "") {
                event.preventDefault();
                Queue.offerUnsafe(queue, { _tag: "Text", text: event.data });
              }
              return;
            case "insertLineBreak":
            case "insertParagraph":
              event.preventDefault();
              Queue.offerUnsafe(queue, { _tag: "Key", key: "Enter" });
              return;
            case "deleteContentBackward":
              event.preventDefault();
              Queue.offerUnsafe(queue, { _tag: "Key", key: "Backspace" });
              return;
            case "deleteContentForward":
              event.preventDefault();
              Queue.offerUnsafe(queue, { _tag: "Key", key: "Delete" });
              return;
            default:
              return;
          }
        };

        const onInput = (): void => {
          if (!acceptsInput || composing) {
            return;
          }
          forwardTypedText();
        };

        const onCompositionStart = (): void => {
          if (!acceptsInput) {
            return;
          }
          composing = true;
        };

        const onCompositionEnd = (): void => {
          composing = false;
          forwardTypedText();
        };

        const onPaste = (event: ClipboardEvent): void => {
          if (!acceptsInput) {
            return;
          }
          event.preventDefault();
          const text = event.clipboardData?.getData("text/plain") ?? "";
          if (text !== "") {
            Queue.offerUnsafe(queue, { _tag: "Text", text });
          }
        };

        const onWheel = (event: WheelEvent): void => {
          if (!acceptsInput) {
            return;
          }
          event.preventDefault();
          Queue.offerUnsafe(queue, {
            _tag: "Scroll",
            deltaY: Math.max(Math.min(event.deltaY, 2_000), -2_000),
          });
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            if (typeof node.addEventListener !== "function") {
              return;
            }
            if (typeof node.focus === "function") {
              node.focus({ preventScroll: true });
            }
            node.addEventListener("pointerdown", onPointerDown);
            node.addEventListener("keydown", onKeyDown);
            node.addEventListener("beforeinput", onBeforeInput);
            node.addEventListener("input", onInput);
            node.addEventListener("compositionstart", onCompositionStart);
            node.addEventListener("compositionend", onCompositionEnd);
            node.addEventListener("paste", onPaste);
            node.addEventListener("wheel", onWheel, { passive: false });
          }),
          () =>
            Effect.sync(() => {
              if (typeof node.removeEventListener !== "function") {
                return;
              }
              node.removeEventListener("pointerdown", onPointerDown);
              node.removeEventListener("keydown", onKeyDown);
              node.removeEventListener("beforeinput", onBeforeInput);
              node.removeEventListener("input", onInput);
              node.removeEventListener("compositionstart", onCompositionStart);
              node.removeEventListener("compositionend", onCompositionEnd);
              node.removeEventListener("paste", onPaste);
              node.removeEventListener("wheel", onWheel);
            }),
        );

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            acceptsInput = next.acceptsInput;
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

function hostedKey(key: string): HostedBrowserKey | undefined {
  switch (key) {
    case "Enter":
    case "Tab":
    case "Backspace":
    case "Delete":
    case "Escape":
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight":
    case "Home":
    case "End":
    case "PageUp":
    case "PageDown":
      return key;
    default:
      return undefined;
  }
}

export function BrowserFrame<M, CNotice extends View.Input<M, unknown> = undefined>(
  h: Html.H<M>,
  options: {
    readonly frameUrl: string | undefined;
    readonly notice?: CNotice | undefined;
    readonly statusLabel: string;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly onBack: NoInfer<M>;
    readonly onCancel: NoInfer<M>;
    readonly onInputEvent: (event: BrowserFrameEvent) => NoInfer<M> | undefined;
  },
): View.Content<M, View.Requirements<CNotice>> {
  const provider = defaultProviderName();
  const acceptsInput = options.frameUrl !== undefined;

  return h.div
    .class("overflow-hidden border border-rule-strong bg-paper focus-within:shadow-focus")
    .children(
      h.div.class("flex items-center gap-3 border-b border-rule px-3 py-2").children(
        Text(h, {
          type: "meta",
          tone: "muted",
          children: "Private to this session. Closes when you finish or cancel.",
        }),
        h.span.class("ml-auto flex shrink-0 items-center gap-2").children(
          Button(h, {
            variant: "quiet",
            onPress: options.onBack,
            children: "Back",
          }),
          Button(h, {
            variant: "quiet",
            onPress: options.onCancel,
            children: "Cancel",
          }),
        ),
      ),
      options.notice !== undefined &&
        h.div
          .attrs({
            "aria-live": "polite",
            role: "status",
          })
          .class("border-b border-rule bg-paper px-3.5 py-3")
          .children(options.notice),
      h.div
        .class("relative w-full overflow-hidden bg-canvas")
        .style({ aspectRatio: `${options.viewport.width} / ${options.viewport.height}` })
        .children(
          options.frameUrl !== undefined
            ? h.img
                .attrs({
                  alt: `${provider} sign-in page`,
                  draggable: "false",
                  src: options.frameUrl,
                })
                .class(
                  "pointer-events-none absolute inset-0 h-full w-full select-none object-contain",
                )
            : h.span.class("pointer-events-none absolute inset-0 grid place-items-center").children(
                Text(h, {
                  live: "polite",
                  role: "status",
                  type: "meta",
                  tone: "muted",
                  children: options.statusLabel,
                }),
              ),
          h.input
            .attrs({
              type: "text",
              "aria-label": `${provider} sign-in browser`,
              autocomplete: "off",
              autocapitalize: "none",
              autocorrect: "off",
              readonly: acceptsInput ? undefined : "",
              spellcheck: "false",
            })
            .class(
              "absolute inset-0 h-full w-full cursor-text touch-auto appearance-none border-0 bg-transparent p-0 text-body text-transparent caret-transparent outline-none",
            )
            .onMount(
              AttachBrowserSurface({ acceptsInput }).pipe(
                Mount.map((event) => options.onInputEvent(event) ?? Component.noop),
              ),
            ),
        ),
    );
}
