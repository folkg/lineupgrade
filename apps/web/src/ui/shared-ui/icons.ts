import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import googleG from "#ui/shared-ui/brand/google-g.svg";
import { cx } from "#ui/shared-ui/cx.ts";

const iconSize = { sm: 15, md: 17, lg: 20 } as const;

export type IconProps = {
  readonly class?: string | undefined;
  readonly size: keyof typeof iconSize;
  readonly spin?: boolean | undefined;
};

type IconFn = <M>(h: Html.H<M>, options: IconProps) => View.Content<M>;

function icon(
  children: <M>(h: Html.H<M>) => ReadonlyArray<View.Content<M>>,
  lineJoin: "round" | "none" = "round",
): IconFn {
  return <M>(h: Html.H<M>, options: IconProps): View.Content<M> => {
    const size = String(iconSize[options.size]);
    return h.svg
      .attrs({
        "aria-hidden": "true",
        fill: "none",
        height: size,
        stroke: "currentColor",
        "stroke-linecap": "round",
        ...(lineJoin === "round" ? { "stroke-linejoin": "round" } : {}),
        "stroke-width": "2",
        viewBox: "0 0 24 24",
        width: size,
      })
      .class(cx(options.class, options.spin === true && "animate-spin motion-reduce:animate-none"))
      .children(children(h));
  };
}

export const ArrowLeftIcon: IconFn = icon((h) => [h.path.attr("d", "m12 19l-7-7l7-7m7 7H5")]);

export const ArrowUpRightIcon: IconFn = icon((h) => [h.path.attr("d", "M7 7h10v10M7 17L17 7")]);

export const BadgeCheckIcon: IconFn = icon((h) => [
  h.path.attr(
    "d",
    "M3.85 8.62a4 4 0 0 1 4.78-4.77a4 4 0 0 1 6.74 0a4 4 0 0 1 4.78 4.78a4 4 0 0 1 0 6.74a4 4 0 0 1-4.77 4.78a4 4 0 0 1-6.75 0a4 4 0 0 1-4.78-4.77a4 4 0 0 1 0-6.76",
  ),
  h.path.attr("d", "m16 9l-5.5 5.5L8 12"),
]);

export const BanIcon: IconFn = icon((h) => [
  h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
  h.path.attr("d", "M4.929 4.929L19.07 19.071"),
]);

export const CheckIcon: IconFn = icon((h) => [h.path.attr("d", "M20 6L9 17l-5-5")]);

export const ChevronDownIcon: IconFn = icon((h) => [h.path.attr("d", "m6 9l6 6l6-6")]);

export const ChevronRightIcon: IconFn = icon((h) => [h.path.attr("d", "m9 18l6-6l-6-6")]);

export const ChevronUpIcon: IconFn = icon((h) => [h.path.attr("d", "m18 15l-6-6l-6 6")]);

export const CircleQuestionMarkIcon: IconFn = icon((h) => [
  h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
  h.path.attr("d", "M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5m0 4h.01"),
]);

export const CircleSlashIcon: IconFn = icon((h) => [
  h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
  h.path.attr("d", "m9 15l6-6"),
]);

export const ClockCheckIcon: IconFn = icon((h) => [
  h.path.attr("d", "M21.95 13a10 10 0 1 0-8.685 8.92"),
  h.path.attr("d", "M12 6v6l4 2m0 5l2 2l4-4"),
]);

export const HourglassIcon: IconFn = icon((h) => [
  h.path.attr(
    "d",
    "M5 22h14M5 2h14m-2 20v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2",
  ),
]);

export const IterationCcwIcon: IconFn = icon((h) => [
  h.path.attr("d", "m16 14l4 4l-4 4"),
  h.path.attr("d", "M20 10a8 8 0 1 0-8 8h8"),
]);

export const PauseIcon: IconFn = icon((h) => [h.path.attr("d", "M9 5v14M15 5v14")], "none");

export const PlayIcon: IconFn = icon((h) => [h.path.attr("d", "m7 4 12 8-12 8z")]);

export const RefreshIcon: IconFn = icon((h) => [
  h.path.attr("d", "M3 12a9 9 0 0 1 9-9a9.75 9.75 0 0 1 6.74 2.74L21 8"),
  h.path.attr("d", "M21 3v5h-5m5 4a9 9 0 0 1-9 9a9.75 9.75 0 0 1-6.74-2.74L3 16"),
  h.path.attr("d", "M8 16H3v5"),
]);

export const RotateCwIcon: IconFn = icon((h) => [
  h.path.attr("d", "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"),
  h.path.attr("d", "M21 3v5h-5"),
]);

export const SendHorizontalIcon: IconFn = icon((h) => [
  h.path.attr(
    "d",
    "M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904zM6 12h16",
  ),
]);

export const SkipForwardIcon: IconFn = icon((h) => [
  h.path.attr(
    "d",
    "M21 4v16M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z",
  ),
]);

export const XIcon: IconFn = icon((h) => [h.path.attr("d", "M18 6L6 18M6 6l12 12")]);

export function GoogleGIcon<M>(h: Html.H<M>): View.Content<M> {
  return h.img.attrs({
    alt: "",
    height: "20",
    src: googleG,
    width: "20",
  });
}
