import { Mount, type View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Stream } from "effect";

const FireOnMount = Mount.makeStream("FireOnMount", {}, () => Stream.succeed(true));

export function MountTrigger<M>(
  h: Html.H<M>,
  options: { readonly onMount: NoInfer<M> },
): View.Content<M> {
  return h.span
    .attrs({ hidden: "" })
    .onMount(FireOnMount({}).pipe(Mount.map(() => options.onMount)));
}
