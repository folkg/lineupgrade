import { leagueDisplayName, sportDisplayName } from "#contracts/connections/teamVocabulary.ts";
import type {
  TransactionMoveDayView,
  TransactionMovePlayerView,
  TransactionMoveView,
  TransactionPlanGroupView,
} from "#contracts/connections/transactionContract.ts";
import type { AppQueryError } from "#ui/queries/schema.ts";
import { formatCalendarDate, formatDateTime } from "#ui/shared-ui/formatTime.ts";

function playerNames(players: ReadonlyArray<TransactionMovePlayerView>): string | undefined {
  const names = players.map((player) => player.name ?? "this player");
  if (names.length === 0) {
    return undefined;
  }
  return names.join(", ");
}

export function moveSummary(move: TransactionMoveView): string {
  if (move.kind === "slot_move") {
    return move.slotMove === undefined
      ? "Slot move"
      : `Move ${move.slotMove.playerName ?? "this player"} to ${move.slotMove.toSlot}`;
  }
  if (move.kind === "activate" || move.kind === "stash") {
    const player = move.placement?.playerName ?? move.intent?.player?.name ?? "this player";
    const drops = playerNames(move.drops);
    const label = `${move.kind === "activate" ? "Activate" : "Stash"} ${player}`;
    return drops === undefined ? label : `${label} and drop ${drops}`;
  }
  const adds = playerNames(move.adds);
  const drops = playerNames(move.drops);
  if (move.kind === "trade") {
    const outgoing = [
      ...(drops === undefined ? [] : [drops]),
      ...move.picks
        .filter((pick) => pick.sourceName !== "the other team")
        .map((pick) => `a round ${String(pick.round)} pick`),
    ];
    const incoming = [
      ...(adds === undefined ? [] : [adds]),
      ...move.picks
        .filter((pick) => pick.sourceName === "the other team")
        .map((pick) => `a round ${String(pick.round)} pick`),
    ];
    if (outgoing.length > 0 && incoming.length > 0) {
      return `Send ${outgoing.join(", ")} for ${incoming.join(", ")}`;
    }
  }
  const verb = move.kind === "waiver_claim" ? "Claim" : "Add";
  if (adds !== undefined) {
    const reserve =
      move.intent?.to === "reserve" && move.placement !== undefined
        ? ` to ${move.placement.toSlot}`
        : "";
    const bid =
      move.kind === "waiver_claim" && move.bid !== undefined ? ` for ${String(move.bid)} FAAB` : "";
    const base = `${verb} ${adds}${reserve}${bid}`;
    return drops === undefined ? base : `${base} and drop ${drops}`;
  }
  if (drops !== undefined) {
    return `Drop ${drops}`;
  }
  return "This move";
}

export function moveCount(count: number): string {
  return `${String(count)} ${count === 1 ? "move" : "moves"}`;
}

export function transactionCount(count: number): string {
  return `${String(count)} ${count === 1 ? "transaction" : "transactions"}`;
}

function formatHourLabel(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  const period = normalized < 12 ? "a.m." : "p.m.";
  const display = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${String(display)}:00 ${period}`;
}

export function formatRunWindow(startHour: number): string {
  const start = ((startHour % 24) + 24) % 24;
  const end = (start + 1) % 24;
  const startPeriod = start < 12 ? "a.m." : "p.m.";
  const endPeriod = end < 12 ? "a.m." : "p.m.";
  const startDisplay = start % 12 === 0 ? 12 : start % 12;
  const endDisplay = end % 12 === 0 ? 12 : end % 12;
  if (startPeriod === endPeriod) {
    return `${String(startDisplay)}:00–${String(endDisplay)}:00 ${endPeriod}`;
  }
  return `${formatHourLabel(start)}–${formatHourLabel(end)}`;
}

export function openTransactionCount(count: number): string {
  return `${String(count)} open ${count === 1 ? "transaction" : "transactions"}`;
}

export function compareTransactionDays(
  left: { readonly today: boolean; readonly day?: string | undefined },
  right: { readonly today: boolean; readonly day?: string | undefined },
): number {
  if (left.today !== right.today) {
    return left.today ? -1 : 1;
  }
  if (left.day !== undefined && right.day !== undefined) {
    return left.day.localeCompare(right.day);
  }
  if (left.day !== undefined) {
    return -1;
  }
  if (right.day !== undefined) {
    return 1;
  }
  return 0;
}

export function readableReason(reason: string): string {
  return reason.replace(/^\s*\d{1,2}[A-Z]\s*[:.)\-–—]\s*/u, "").trim();
}

export type GroupCard = {
  readonly key: string;
  readonly lead: TransactionMoveView;
  readonly moves: ReadonlyArray<TransactionMoveView>;
  readonly fixes: ReadonlyArray<TransactionMoveView>;
  readonly today: boolean;
  readonly group?: TransactionPlanGroupView | undefined;
};

export type DayTeamCards = {
  readonly team: TransactionMoveDayView["teams"][number]["team"];
  readonly cards: ReadonlyArray<GroupCard>;
};

export function dayTeamCards(
  day: TransactionMoveDayView | undefined,
  groups: ReadonlyArray<TransactionPlanGroupView>,
): ReadonlyArray<DayTeamCards> {
  if (day === undefined) {
    return [];
  }
  const byGroup = new Map(groups.map((group) => [group.group, group] as const));
  return day.teams.map((teamDay) => {
    const fixesByFunded = new Map<string, Array<TransactionMoveView>>();
    const leads = new Map<string, Array<TransactionMoveView>>();
    for (const move of teamDay.moves) {
      const group = move.group === undefined ? undefined : byGroup.get(move.group);
      if (group?.fixesFor !== undefined) {
        const held = fixesByFunded.get(group.fixesFor) ?? [];
        held.push(move);
        fixesByFunded.set(group.fixesFor, held);
        continue;
      }
      const key = move.group ?? move.move;
      const held = leads.get(key) ?? [];
      held.push(move);
      leads.set(key, held);
    }
    const cards: Array<GroupCard> = [];
    for (const [key, members] of leads) {
      const group = byGroup.get(key);
      const groupOrder =
        group === undefined
          ? undefined
          : new Map(group.moves.map((moveId, index) => [moveId, index] as const));
      const ordered = [...members].sort((left, right) => {
        if (groupOrder !== undefined) {
          const leftOrder = groupOrder.get(left.move);
          const rightOrder = groupOrder.get(right.move);
          if (leftOrder !== undefined && rightOrder !== undefined && leftOrder !== rightOrder) {
            return leftOrder - rightOrder;
          }
        }
        return left.position - right.position;
      });
      const lead = ordered[0];
      if (lead === undefined) {
        continue;
      }
      cards.push({
        key,
        lead,
        moves: ordered,
        fixes: ordered.flatMap((move) => fixesByFunded.get(move.move) ?? []),
        today: day.today,
        ...(group === undefined ? {} : { group }),
      });
    }
    cards.sort(
      (left, right) =>
        left.lead.position - right.lead.position ||
        left.lead.team.name.localeCompare(right.lead.team.name),
    );
    return { team: teamDay.team, cards };
  });
}

export function cardMembers(card: GroupCard): ReadonlyArray<TransactionMoveView> {
  return [...card.moves, ...card.fixes].filter((move) => move.decision !== "discarded");
}

export function cardIsOpenToday(card: GroupCard): boolean {
  if (!card.today) {
    return false;
  }
  return cardMembers(card).some(
    (move) =>
      move.status === "open_undecided" ||
      move.status === "open_saved" ||
      move.status === "open_now" ||
      move.status === "open_confirmed",
  );
}

export function cardIsScheduled(card: GroupCard): boolean {
  const members = cardMembers(card);
  return (
    !members.some((move) => move.status === "open_undecided") &&
    members.some((move) => move.status === "open_saved" || move.status === "open_confirmed")
  );
}

export function cardNeedsScheduleConfirmation(card: GroupCard): boolean {
  const members = cardMembers(card);
  return (
    !members.some((move) => move.status === "open_undecided") &&
    members.some((move) => move.status === "open_saved")
  );
}

export function cardIsBlockedByValidation(card: GroupCard): boolean {
  return cardMembers(card).some(
    (move) => move.validation.status === "stale" || move.validation.status === "illegal",
  );
}

export function cardRetryDate(
  card: GroupCard,
  extraMessages: ReadonlyArray<string | undefined> = [],
): string | undefined {
  for (const detail of [...cardAttentionDetails(card), ...extraMessages]) {
    if (detail === undefined) {
      continue;
    }
    const match = /\bTry again on (\d{4}-\d{2}-\d{2})\b/u.exec(detail);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return undefined;
}

export function cardSuggestedScheduleDate(
  card: GroupCard,
  fallback: string,
  extraMessages: ReadonlyArray<string | undefined> = [],
): string {
  return cardRetryDate(card, extraMessages) ?? fallback;
}

export function cardAttentionDetails(card: GroupCard): ReadonlyArray<string> {
  const details: Array<string> = [];
  const seen = new Set<string>();
  const add = (value: string | undefined): void => {
    const trimmed = value?.trim();
    if (trimmed === undefined || trimmed.length === 0 || seen.has(trimmed)) {
      return;
    }
    seen.add(trimmed);
    details.push(trimmed);
  };

  if (
    card.group !== undefined &&
    (card.group.status === "failed" ||
      card.group.status === "blocked" ||
      card.group.status === "partly_done")
  ) {
    add(card.group.detail);
  }

  for (const move of cardMembers(card)) {
    const hasValidationReasons =
      (move.validation.status === "stale" || move.validation.status === "illegal") &&
      move.validation.reasons.length > 0;
    if (hasValidationReasons) {
      for (const reason of move.validation.reasons) {
        add(reason.detail);
      }
    } else if (!isSettledMoveStatus(move.status)) {
      add(move.resultDetail);
    }
  }

  return details;
}

export function cardStatusLabel(card: GroupCard): {
  readonly tone: "neutral" | "accent";
  readonly label: string;
} {
  const members = cardMembers(card);
  const statuses = members.map((move) => move.status);
  if (card.group?.status === "partly_done") {
    return { tone: "accent", label: "Partially ran" };
  }
  if (card.group?.status === "failed") {
    return { tone: "accent", label: "Group failed" };
  }
  if (card.group?.status === "blocked") {
    return { tone: "accent", label: "Blocked" };
  }
  if (statuses.every((status) => status === "claim_waiting")) {
    return { tone: "neutral", label: "With the league" };
  }
  if (statuses.every((status) => status === "offer_sent")) {
    return { tone: "neutral", label: "Offer sent" };
  }
  if (statuses.some((status) => status === "open_undecided")) {
    return cardIsBlockedByValidation(card)
      ? { tone: "accent", label: "Needs attention" }
      : { tone: "accent", label: "Needs your decision" };
  }
  if (statuses.every((status) => status === "open_saved" || status === "open_confirmed")) {
    if (cardIsBlockedByValidation(card)) {
      return { tone: "accent", label: "Needs attention" };
    }
    if (statuses.some((status) => status === "open_saved")) {
      return { tone: "accent", label: "Needs confirmation" };
    }
    return { tone: "neutral", label: "Scheduled" };
  }
  if (
    statuses.some(
      (status) =>
        status === "failed" ||
        status === "unknown" ||
        status === "fallback_unknown" ||
        status === "all_choices_failed",
    )
  ) {
    return { tone: "accent", label: "Needs attention" };
  }
  return { tone: "neutral", label: "Settled" };
}

export function cardNextActionLine(card: GroupCard): string | undefined {
  const members = cardMembers(card);
  const undecided = members.filter((move) => move.status === "open_undecided").length;
  if (undecided > 0) {
    if (cardIsBlockedByValidation(card)) {
      return undefined;
    }
    return members.length > 1
      ? `${moveCount(undecided)} run together in order once you decide.`
      : `${moveCount(undecided)} needs your decision before it can run.`;
  }
  if (cardIsScheduled(card)) {
    const runDay = card.lead.runDay;
    const sendsAt = card.lead.sendsAt;
    const effectiveDate = card.lead.effectiveDate;
    const needsConfirmation = cardNeedsScheduleConfirmation(card);
    const schedulePart = needsConfirmation
      ? sendsAt !== undefined
        ? runDay !== undefined
          ? `Proposed for ${formatCalendarDate(runDay)} · confirm to run ${formatDateTime(sendsAt)}`
          : `Confirm to run ${formatDateTime(sendsAt)}`
        : runDay !== undefined
          ? `Proposed for ${formatCalendarDate(runDay)} · confirm to run automatically`
          : "Confirm to run automatically"
      : sendsAt !== undefined
        ? runDay !== undefined
          ? `Scheduled for ${formatCalendarDate(runDay)} · runs ${formatDateTime(sendsAt)}`
          : `Runs ${formatDateTime(sendsAt)}`
        : runDay !== undefined
          ? `Scheduled for ${formatCalendarDate(runDay)} · runs at first lineup check`
          : "Scheduled to run automatically";
    const effectPart =
      effectiveDate !== undefined && (runDay === undefined || effectiveDate > runDay)
        ? ` · takes effect ${formatCalendarDate(effectiveDate)}`
        : "";
    const line = `${schedulePart}${effectPart}`;
    return line.endsWith(".") ? line : `${line}.`;
  }
  if (cardAttentionDetails(card).length > 0) {
    return undefined;
  }
  if (card.group?.detail !== undefined) {
    return card.group.detail;
  }
  return undefined;
}

export function moveOutcomeLabel(move: TransactionMoveView): string {
  switch (move.status) {
    case "ran_immediately":
      return "Ran immediately";
    case "ran_on_schedule":
      return "Ran on schedule";
    case "skipped":
      return "Skipped";
    case "claim_won":
      return "Claim won";
    case "claim_lost":
      return "Claim lost";
    case "claim_lost_fallback_ran":
      return "Fallback ran";
    case "claim_lost_retrying":
      return "Retrying fallback";
    case "claim_waiting":
      return "With the league";
    case "offer_sent":
      return "Offer sent";
    case "failed":
      return "Failed";
    case "unknown":
    case "fallback_unknown":
      return "Outcome unclear";
    case "all_choices_failed":
      return "All choices failed";
    case "discarded":
      return "Discarded";
    case "open_saved":
      return "Saved for later";
    case "open_undecided":
      return "Needs your decision";
    case "open_now":
      return "Running now";
    case "open_confirmed":
      return "Confirmed";
  }
}

export type TransactionOutcomeIconName =
  | "check"
  | "clock-check"
  | "badge-check"
  | "circle-slash"
  | "iteration-ccw"
  | "rotate-cw"
  | "hourglass"
  | "send-horizontal"
  | "x"
  | "skip-forward"
  | "circle-question"
  | "ban";

export function moveOutcome(move: TransactionMoveView): {
  readonly icon: TransactionOutcomeIconName;
  readonly tone: "action" | "danger" | "muted";
  readonly label: string;
} {
  switch (move.status) {
    case "ran_immediately":
      return { icon: "check", tone: "action", label: "Ran immediately" };
    case "ran_on_schedule":
      return { icon: "clock-check", tone: "action", label: "Ran on schedule" };
    case "claim_won":
      return { icon: "badge-check", tone: "action", label: "Claim won" };
    case "claim_lost":
      return { icon: "circle-slash", tone: "muted", label: "Claim lost" };
    case "claim_lost_fallback_ran":
      return { icon: "iteration-ccw", tone: "action", label: "Claim lost, fallback ran" };
    case "claim_lost_retrying":
      return { icon: "rotate-cw", tone: "muted", label: "Claim lost, retrying" };
    case "claim_waiting":
      return { icon: "hourglass", tone: "muted", label: "With the league" };
    case "offer_sent":
      return { icon: "send-horizontal", tone: "muted", label: "Offer sent" };
    case "failed":
      return { icon: "x", tone: "danger", label: "Failed" };
    case "all_choices_failed":
      return { icon: "x", tone: "danger", label: "All choices failed" };
    case "skipped":
      return { icon: "skip-forward", tone: "muted", label: "Skipped" };
    case "unknown":
    case "fallback_unknown":
      return { icon: "circle-question", tone: "muted", label: "Unknown outcome" };
    case "discarded":
      return { icon: "ban", tone: "muted", label: "Discarded" };
    case "open_confirmed":
    case "open_now":
    case "open_saved":
    case "open_undecided":
      return { icon: "circle-slash", tone: "muted", label: moveOutcomeLabel(move) };
  }
}

export function earlierTeamLine(move: TransactionMoveView): string {
  return `${move.team.name} · ${leagueDisplayName(move.team.league)} · ${sportDisplayName(move.team.sport)}`;
}

type EarlierEntry = {
  readonly key: string;
  readonly lead: TransactionMoveView;
  readonly moves: ReadonlyArray<TransactionMoveView>;
};

export function earlierEntries(
  moves: ReadonlyArray<TransactionMoveView>,
): ReadonlyArray<EarlierEntry> {
  const byKey = new Map<string, Array<TransactionMoveView>>();
  const order: Array<string> = [];
  for (const move of moves) {
    const key =
      move.group?.startsWith("roster-fixes:") === true
        ? move.group.slice("roster-fixes:".length)
        : (move.group ?? move.move);
    const existing = byKey.get(key);
    if (existing !== undefined) {
      existing.push(move);
    } else {
      byKey.set(key, [move]);
      order.push(key);
    }
  }
  const entries: Array<EarlierEntry> = [];
  for (const key of order) {
    const groupMoves = byKey.get(key);
    if (groupMoves === undefined || groupMoves.length === 0) {
      continue;
    }
    const ordered = [...groupMoves].sort((left, right) => left.position - right.position);
    const lead = ordered[0];
    if (lead === undefined) {
      continue;
    }
    entries.push({ key, lead, moves: ordered });
  }
  return entries;
}

function isPrimaryPairMove(move: TransactionMoveView): boolean {
  if (move.drops.length > 0) {
    return false;
  }
  if (move.kind === "free_agent_add" || move.kind === "waiver_claim") {
    return move.adds.length > 0;
  }
  return move.kind === "activate";
}

function combinedPairSummary(
  first: TransactionMoveView,
  second: TransactionMoveView,
): string | undefined {
  if (first.status !== second.status) {
    return undefined;
  }
  const primary = isPrimaryPairMove(first) ? first : isPrimaryPairMove(second) ? second : undefined;
  const companion = primary === first ? second : primary === second ? first : undefined;
  if (primary === undefined || companion === undefined) {
    return undefined;
  }
  if (companion.kind === "drop" && companion.drops.length > 0 && companion.adds.length === 0) {
    return moveSummary({ ...primary, drops: companion.drops });
  }
  if (companion.kind === "stash" && companion.drops.length === 0) {
    const stashed = companion.placement?.playerName ?? companion.intent?.player?.name;
    if (stashed !== undefined) {
      return `${moveSummary(primary)} and stash ${stashed}`;
    }
  }
  return undefined;
}

export function moveGroupSummaries(
  moves: ReadonlyArray<TransactionMoveView>,
): ReadonlyArray<string> {
  if (moves.length === 1) {
    const only = moves[0];
    return only === undefined ? [] : [moveSummary(only)];
  }
  if (moves.length === 2) {
    const [first, second] = moves;
    if (first !== undefined && second !== undefined) {
      const combined = combinedPairSummary(first, second);
      if (combined !== undefined) {
        return [combined];
      }
    }
  }
  return moves.map((move, index) => `${String(index + 1)}. ${moveSummary(move)}`);
}

export function earlierEntrySummaries(entry: EarlierEntry): ReadonlyArray<string> {
  return moveGroupSummaries(entry.moves);
}

export function earlierEntryOutcome(entry: EarlierEntry): ReturnType<typeof moveOutcome> {
  for (const move of entry.moves) {
    const outcome = moveOutcome(move);
    if (outcome.tone === "danger") {
      return outcome;
    }
  }
  return moveOutcome(entry.lead);
}

export function isSettledMoveStatus(status: TransactionMoveView["status"]): boolean {
  return (
    status === "ran_immediately" ||
    status === "ran_on_schedule" ||
    status === "claim_won" ||
    status === "claim_lost_fallback_ran"
  );
}

export function originalClaimLine(move: TransactionMoveView): string | undefined {
  if (move.status !== "claim_lost_fallback_ran") {
    return undefined;
  }
  const claimed = move.adds[0]?.name;
  return claimed === undefined ? undefined : `The claim for ${claimed} did not run.`;
}

export function submittedLine(move: TransactionMoveView): string | undefined {
  const confirmation = move.confirmation;
  if (confirmation === undefined) {
    return undefined;
  }
  const confirmedAt = formatDateTime(confirmation.at);
  if (move.status === "ran_on_schedule" && move.runAt !== undefined) {
    return `Scheduled on ${confirmedAt} to run ${formatDateTime(move.runAt)}.`;
  }
  return `You submitted this on ${confirmedAt}.`;
}

export function timingLine(move: TransactionMoveView): string | undefined {
  if (
    !isSettledMoveStatus(move.status) ||
    move.effectiveDate === undefined ||
    (move.runDay !== undefined && move.effectiveDate < move.runDay)
  ) {
    return undefined;
  }
  return `Took effect ${formatCalendarDate(move.effectiveDate)}.`;
}

export function resultDetailLine(move: TransactionMoveView): string | undefined {
  if (isSettledMoveStatus(move.status)) {
    return undefined;
  }
  return move.resultDetail;
}

export function resultTimeLine(move: TransactionMoveView): string | undefined {
  if (isSettledMoveStatus(move.status) || move.resultAt === undefined) {
    return undefined;
  }
  return `${moveOutcome(move).label} · ${formatDateTime(move.resultAt)}.`;
}

export function nextCalendarDay(today: string | undefined): string {
  const base =
    today !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(today)
      ? new Date(`${today}T12:00:00Z`)
      : new Date();
  base.setUTCDate(base.getUTCDate() + 1);
  return base.toISOString().slice(0, 10);
}

export function describeTransactionQueryError(error: AppQueryError): {
  readonly kind: "authentication" | "unconfirmed";
  readonly message: string;
} {
  if (error._tag === "AuthenticationRequired") {
    return {
      kind: "authentication",
      message: "Your session ended before your moves could be updated. Sign in again to continue.",
    };
  }
  return {
    kind: "unconfirmed",
    message: "We could not confirm that move update. Refresh and check the latest status.",
  };
}
