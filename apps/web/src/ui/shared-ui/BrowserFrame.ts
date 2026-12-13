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

        const touchDragThresholdPx = 8;
        let activeTouch:
          | {
              readonly pointerId: number;
              readonly startX: number;
              readonly startY: number;
              lastY: number;
              dragging: boolean;
            }
          | undefined;

        const emitPointer = (clientX: number, clientY: number): void => {
          const bounds = node.getBoundingClientRect();
          if (bounds.width === 0 || bounds.height === 0) {
            return;
          }
          const x = Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1);
          const y = Math.min(Math.max((clientY - bounds.top) / bounds.height, 0), 1);
          Queue.offerUnsafe(queue, { _tag: "Pointer", x, y });
        };

        const onPointerDown = (event: PointerEvent): void => {
          if (!acceptsInput) {
            return;
          }
          if (event.pointerType === "touch") {
            activeTouch = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startY: event.clientY,
              lastY: event.clientY,
              dragging: false,
            };
            return;
          }
          emitPointer(event.clientX, event.clientY);
        };

        const onPointerMove = (event: PointerEvent): void => {
          if (
            !acceptsInput ||
            activeTouch === undefined ||
            activeTouch.pointerId !== event.pointerId
          ) {
            return;
          }
          const totalDy = Math.abs(event.clientY - activeTouch.startY);
          const totalDx = Math.abs(event.clientX - activeTouch.startX);
          if (!activeTouch.dragging && totalDy >= touchDragThresholdPx && totalDy >= totalDx) {
            activeTouch.dragging = true;
          }
          if (!activeTouch.dragging) {
            return;
          }
          const stepY = activeTouch.lastY - event.clientY;
          activeTouch.lastY = event.clientY;
          if (stepY !== 0) {
            event.preventDefault();
            Queue.offerUnsafe(queue, {
              _tag: "Scroll",
              deltaY: Math.max(Math.min(Math.round(stepY * 1.5), 2_000), -2_000),
            });
          }
        };

        const onPointerUp = (event: PointerEvent): void => {
          if (activeTouch === undefined || activeTouch.pointerId !== event.pointerId) {
            return;
          }
          const wasDragging = activeTouch.dragging;
          activeTouch = undefined;
          if (acceptsInput && !wasDragging) {
            emitPointer(event.clientX, event.clientY);
          }
        };

        const onPointerCancel = (event: PointerEvent): void => {
          if (activeTouch !== undefined && activeTouch.pointerId === event.pointerId) {
            activeTouch = undefined;
          }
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
            node.addEventListener("pointermove", onPointerMove, { passive: false });
            node.addEventListener("pointerup", onPointerUp);
            node.addEventListener("pointercancel", onPointerCancel);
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
              node.removeEventListener("pointermove", onPointerMove);
              node.removeEventListener("pointerup", onPointerUp);
              node.removeEventListener("pointercancel", onPointerCancel);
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
    readonly providerLabel?: string | undefined;
    readonly frameUrl: string | undefined;
    readonly notice?: CNotice | undefined;
    readonly statusLabel: string;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly showCodeEntry?: boolean | undefined;
    readonly codeValue?: string | undefined;
    readonly onToggleCodeEntry?: NoInfer<M> | undefined;
    readonly onCodeChange?: ((value: string) => NoInfer<M>) | undefined;
    readonly onCodeSubmit?: NoInfer<M> | undefined;
    readonly onBack: NoInfer<M>;
    readonly onCancel: NoInfer<M>;
    readonly onInputEvent: (event: BrowserFrameEvent) => NoInfer<M> | undefined;
  },
): View.Content<M, View.Requirements<CNotice>> {
  const provider = options.providerLabel ?? defaultProviderName();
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
          options.onToggleCodeEntry !== undefined &&
            Button(h, {
              variant: "quiet",
              onPress: options.onToggleCodeEntry,
              children: options.showCodeEntry === true ? "Hide code" : "Code",
            }),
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
      options.showCodeEntry === true &&
        options.onCodeChange !== undefined &&
        options.onCodeSubmit !== undefined &&
        h.form
          .class("flex items-center gap-2 border-b border-rule bg-paper px-3 py-2")
          .on("submit", options.onCodeSubmit)
          .children(
            h.input
              .attrs({
                type: "text",
                "aria-label": "Verification code",
                autocomplete: "one-time-code",
                inputmode: "numeric",
                placeholder: "Enter or paste verification code",
                value: options.codeValue ?? "",
              })
              .class(
                "min-w-0 flex-1 rounded border border-rule bg-canvas px-2.5 py-1.5 text-body text-ink outline-none focus:border-accent",
              )
              .on("input", (payload) => options.onCodeChange?.(payload.value)),
            Button(h, {
              type: "submit",
              variant: "secondary",
              disabled: (options.codeValue ?? "").trim() === "",
              children: "Send",
            }),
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
