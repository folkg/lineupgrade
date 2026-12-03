# MCP contract plan

Status: proposed surface and acceptance criteria. Names other than the agreed generic `set_lineup` are working names for final review, not an implementation registry.

## Interface principles

- Generic domain operations; resolve provider behavior from owned connection/team/league references.
- Minimal current-use-case fields, no diamond/cohort interface, Yahoo endpoint selectors, arbitrary URLs, query languages, raw payloads, or agent code execution.
- Backend services are batch-first. Tool schemas expose bounded collections where useful; no upstream N+1 work hidden behind a bulk tool.
- Progressive discovery: list compact resources, then select fields and bounded players/teams for detail.
- Explicit actual/projected meaning, period coverage, scoring context, freshness, missingness, and partial failure.
- App-user OAuth and provider linking are separate. Tools never return credentials or internal manager/account identity data.
- MCP transport remains stateless even though runs, linking, and authorization grants are durable.

## Proposed tool families

| Tool                  | Purpose and important limits                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_connections`    | Safe owned provider connection metadata/status only                                                                                                                                                                                                                                                                                                                                                                                               |
| `start_connection`    | Returns a Lineupgrade connection link that starts provider sign-in for a new or existing owned connection. The person opens it and signs in; the agent polls `list_connections` until ready. Credentials and cookies never cross MCP.                                                                                                                                                                                                             |
| `list_teams`          | Compact owned team discovery with season/sport/connection filters; stable paging                                                                                                                                                                                                                                                                                                                                                                  |
| `get_calendar`        | Valid current/historical periods and relevant fantasy-day/lock context, plus every professional team's games in a published week, including teams with no rostered player; no guessed week equivalence                                                                                                                                                                                                                                            |
| `get_league`          | Selected league settings, scoring definitions, roster rules, standings with records, season points, and category totals, and completed draft history; bounded groups/pages                                                                                                                                                                                                                                                                        |
| `get_rosters`         | Exact selected team/period rosters, or every team's roster in a linked league paged by whole teams; professional-team abbreviation and goalie/pitcher starting status; full detail carries the owner note                                                                                                                                                                                                                                         |
| `search_players`      | Compact league/sport-context player search with ownership/started signals, validated sorts including the league's published recent-form windows, and optional professional games remaining; `detail: full` adds draft provenance, full injury wording, and transaction trend                                                                                                                                                                      |
| `get_players`         | Explicit-list hydration of up to 25 selected-player references, returned whole; stats, availability, draft provenance, the week's projection where published, and an optional per-game log                                                                                                                                                                                                                                                        |
| `get_matchups`        | Selected matchup/scoreboard data with explicit period, category values/winners, and remaining player-games                                                                                                                                                                                                                                                                                                                                        |
| `get_transactions`    | Bounded transaction history with team scope and date filtering, two-sided player movements, trade parties, traded draft picks, and explicit incompleteness; no execution                                                                                                                                                                                                                                                                          |
| `get_team_summary`    | One bounded per-team snapshot: league with its waiver bid shape, season progress, standing and record, standings, current matchup, places, reserve lists, freeable moves, blockers, and a compact roster carrying draft provenance and starting status                                                                                                                                                                                            |
| `get_lineup_outlook`  | Forward starter-slot fit for one owned team. Date leagues use an inclusive `days` or `window`; weekly leagues return one scoring-week period and reject those arguments with guidance. Each period uses the lineup solver and applies scheduled moves by date. Shows sitting players with games, unknown days, and opponents. Player games state `fitsStartingSlot` and `gamesThatFit`. Refuses results over the byte budget; no recommendations. |
| `get_team_snapshot`   | One composed morning read: summary, league rules, full roster, queue, recent transactions, pending offers, the first 25 free agents, and season stats for up to 25 rostered players. Deeper pools and other stat windows need `search_players` and `get_players`; a failed section is named in `failures`.                                                                                                                                        |
| `set_lineup`          | The sole roster mutation operation; creates durable team runs and returns verified or pending outcomes                                                                                                                                                                                                                                                                                                                                            |
| `set_team_automation` | Enable, disable, pause for the rest of the fantasy day, or resume owned team automation; reports resulting state                                                                                                                                                                                                                                                                                                                                  |
| `get_lineup_runs`     | Owned run status, safe concise explanations, observed changes, and unresolved conditions                                                                                                                                                                                                                                                                                                                                                          |

Do not expose a general policy-mode selector, native/premium action selector, custom formula, or fallback override. Return the implementation actually used. The MCP surface covers automation enrollment, pause, and resume because an agent must be able to manage a team it owns; it still does not expose registration, provider session upload, or every frontend control as tools.

A league/opponent read requires verified access through the user's connection; it does not permit managing another team's lineup. Tool annotations and scopes do not replace ownership enforcement in backend services.

## `set_lineup` behavior

Inputs: explicit owned team references and validated target periods, plus stable request identity. MCP's protocol request ID is not assumed to be a durable retry identity. Decide one stable client request field with clear same-key/different-intent rejection.

Phase 1 uses the provider's native lineup action; Phase 2 uses the custom optimizer after direct cutover. No MCP-initiated transaction execution and no provider-premium optimization: a signed-in person may submit chosen moves from the transactions page.

Response includes per-team run reference, status, implementation, target period, observation time, and safe change/no-op/blocked/pending explanations. A bounded wait may return pending work; `get_lineup_runs` retrieves the result later. Do not report success merely because work was queued or a provider returned HTTP 200 with invalid coverage.

Manual authorized requests may run while paused/disabled without enabling automation. They still obey ownership, connection availability, legal/locked assignments, and unresolved-write protection.

## `set_team_automation` behavior

Inputs: a bounded batch of owned private team ids, each with exactly one action: `enable`, `disable`, `pause-today`, or `resume`. Provider team keys, league ids, and connection ids are never accepted here.

`enable` and `disable` change enrollment without deleting team configuration. `pause-today` suspends scheduled work until the end of the team's provider fantasy day, computed with Effect DateTime named-zone arithmetic, and returns the resulting `resumesAt`, time zone, and fantasy day. `resume` clears an active pause. A repeated action is an `unchanged` no-op with the same resulting state, not an error; an action that contradicts the current state is `rejected` with the reason and the unchanged state.

Availability is separate from enrollment. An unavailable team keeps the requested automation setting, reports `availability: "unavailable"`, and remains skipped by scheduled checks. Ownership is enforced in the team service, so another owner's id is `not_found`, not a forbidden-with-details response. Responses report each input in order with its outcome, enrollment, availability, and full automation state, so an agent does not need to re-read before the next action.

This tool changes only durable Lineupgrade automation state; it never contacts the provider. `set_lineup` remains the sole provider mutation and continues to bypass enrollment for a manual run while honoring ownership, connection readiness, availability, locks, and uncertain-write protection.

## Feedback behavior

Feedback is one owner-scoped record for a bug, data issue, friction report, or wishlist item. `submit_feedback` records the acting account's report and returns its id and `open` status; `list_feedback` returns that account's reports in newest-first order with optional status, kind, and start-time filters. It pages older reports through `page.next`, passed back as `before`.

Filing a report and reading back what happened to it both need only `fantasy:read`, the scope every client holds; a submitter could otherwise never confirm what happened to what it filed, which is the channel's whole purpose. Ownership is the boundary: every query is filtered to the acting account, so a submitter sees their own items and never anyone else's, and a foreign report id is `not_found`, not a forbidden-with-details response. There is no agent-wide, operator, or support queue.

The surface is submit and read-back only. A report is filed `open`; a report's status is set when the work lands, not through a tool, so no client can acknowledge, resolve, close, or otherwise change a report. `feedback:manage` is therefore retired: no tool requires it, it is absent from both discovery documents, and a token minted while it existed keeps working for every tool it holds another scope for.

Status is `open`, `acknowledged`, `resolved`, or `wontfix`, and it is stored history. A stored status, optional resolution note, and closure time are read back as they were recorded; nothing in the application writes them now. A resolution note belongs only to a resolved or not-planned report, and a closure time belongs only to one of those statuses.

Submission is bounded and rate-limited: title ≤ 120 characters, body ≤ 4000, control characters removed, and user text always returned as plain text. An account may submit 20 reports per clock hour and one acting client label may submit 10; the per-account limit is the backstop, so a client that renames itself cannot exceed it, and a refusal names the retry delay in seconds. Reports must never contain passwords, provider cookies, account identifiers, or raw provider payloads. Open reports are retained; resolved and not-planned reports already stored are deleted 180 days after closure.

## Budgets and paging

Initial service policy: aim for about 28 KiB and enforce a 32 KiB model-facing application-result ceiling. These are our proposed application budgets, not claimed Muse/MCP limits. A successful tool result carries `structuredContent`; the duplicate JSON text copy is no longer published, so the page fills the ceiling with structured rows instead of splitting it between two copies. Clients that need the text form can serialize the structured result themselves.

A page can return fewer rows than `limit` to fit the response; follow `page.next` until `page.complete`. The page metadata states `returned` and `remaining`, and the descriptions of `get_rosters`, `search_players`, and `get_players` state that pages are byte-budgeted and `limit` is a cap.

`get_team_summary` is the one deliberate exception because it composes up to six sections into one snapshot: it aims for 20 KiB and enforces a 28 KiB hard ceiling over its structured result. The ordinary six-group call fits a 13-team league inside that ceiling. A request that still cannot fit one player row refuses with the largest sections and the groups to drop, so the exception does not turn a genuinely oversized snapshot into a silent truncation or an unbounded result. `get_players` is the second deliberate exception: an explicit list of at most 25 player references is returned whole in one response, so it is bounded by a 256 KiB hard ceiling instead of paging at the pool size. A caller that deliberately passes `limit` can still request a smaller page. `get_team_snapshot` composes the morning reads in one call and leaves each section under its own read budget. Every other tool keeps the 28 KiB target and 32 KiB hard ceiling.

- Bound both row counts and encoded UTF-8 bytes, including metadata and continuation information.
- Return complete records. Do not truncate strings midway, silently drop requested fields, or mark omitted values zero.
- If a requested record cannot fit, return an actionable narrowing-required result naming the groups or filters that can narrow it. `get_team_summary` lists its selectable groups and pages the roster with a cursor it issues and accepts; a paged resource never presents a record token as a cursor.
- Continuations bind the owner, query, selection, period, stable ordering, and expiry; they are not arbitrary database offsets or raw provider URLs. The published `cursor` description says so in every tool that takes one, and a reuse with different arguments is refused as a mismatch naming that binding rather than as an expired cursor.
- Distinguish an internally paged upstream collection from a stable application snapshot. If the provider cannot provide snapshot consistency, disclose that concurrent upstream changes may affect traversal.
- No silent subset success for exact requested teams/player keys. Return explicit per-resource failures/omissions with reasons and meaningful completion metadata.
- Keep per-record failures and page metadata bounded; many failures must not bypass the byte budget.

Starting adapter bounds can reuse verified selected-player batches of at most 25 keys and bounded upstream search pages. These are configuration proposals informed by research, not universal provider limits. Agent pages can be much smaller than upstream pages.

Upstream response caps are separate from agent-output caps. The adapter may fetch a bounded megabyte-scale response, decode and select fields, then return a small page. Filtering statistics upstream was not demonstrated by earlier Yahoo probes; local projection must not pretend it saved upstream bytes.

## Tool-call limits

Every authenticated `tools/call` spends a durable allowance before the tool runs. The limit sits in
`mcpEndpoint` beside the bearer and scope checks, so a tool cannot be added without inheriting it.
Tools are priced by the MCP annotations they already publish: a tool marked `destructiveHint: true`
spends the smallest allowance, a `readOnlyHint: true` tool spends the generous one, and everything else
spends the write allowance. An unannotated tool defaults to destructive, so forgetting to describe a
new tool bounds it more tightly rather than leaving it unlimited.

| Class         | Tools                                                                                         | Window | Per client | Per owner |
| ------------- | --------------------------------------------------------------------------------------------- | ------ | ---------- | --------- |
| `read`        | every `readOnlyHint: true` tool, including the summaries, searches, and the rolling move list | 1 min  | 60         | 180       |
| `write`       | `submit_feedback`, `propose_transactions`, `discard_transaction_move`, `set_team_automation`  | 1 hour | 20         | 60        |
| `destructive` | `set_lineup`                                                                                  | 1 hour | 6          | 18        |

The numbers are a product judgement, not a measurement. A polling agent reading a team summary a few
times a minute uses well under a tenth of the read allowance; 60 reads a minute still lets one client
enumerate a league, search a pool, and poll several teams. A write is rare by nature, so 20 an hour is
far above a person revising and revalidating a team's transaction queue, and bounds a machine loop to one change
every three minutes. `set_lineup` is the one upstream mutation, so it gets the smallest bucket: six
requests an hour is a handful, and one request already covers up to ten teams. Each class has its own
window and its own counters, so a read loop can never spend a write's allowance. The owner allowance is
three client allowances, which means one client at its own limit leaves a full share for a second and a
third client of the same person, while a client that mints more clients still meets the owner's ceiling.

The counters live in the `tool_call_quota` table: one row per owner and class, and one per owner,
acting client, and class. Each row stores its window's start and a count, and a call increments both
rows atomically in one statement, resetting a row whose window has passed. Nothing lives in process
memory, so scale-to-zero, a deploy, or a restart does not hand back an allowance. The key is the owner
id from the access token and the `client_id` claim of that token — never the client address, which the
[security audit](../SECURITY-AUDIT.md#f9--rate-limit-buckets-are-keyed-by-client-address-so-one-account-can-spend-anothers)
records as a cross-account problem elsewhere. A token without a client claim spends only the owner
allowance, so it gets no extra room.

A refused call is a spend like any other: the counters increment before the decision, so a failing tool
cannot be hammered for free, and a malformed call or an unknown tool name still spends its class (an
unknown name spends the write allowance). An unauthenticated or insufficiently scoped call is refused
before the allowance is touched, because it never reaches a tool.

When the allowance is spent the server answers `429 Too Many Requests` with a `Retry-After` header in
seconds and a JSON-RPC error, so a client sees a named refusal rather than a 500 or a truncated result:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "error": {
    "code": -32001,
    "message": "The read tool-call allowance for this client is spent: 60 calls per 60 seconds. Another client of the same account has its own allowance. Retry in 37 seconds; a refused call also counts, so wait rather than retrying immediately.",
    "data": {
      "reason": "tool_call_quota_exhausted",
      "class": "read",
      "bucket": "client",
      "limit": 60,
      "windowSeconds": 60,
      "retryAfterSeconds": 37
    }
  }
}
```

A client should wait the stated seconds and retry once, then slow down: poll less often, batch teams
into one call, and read `get_lineup_runs` rather than re-submitting a lineup. It must not retry in a
tight loop, rotate its client registration, or open a second connection to get a fresh allowance: the
owner ceiling is shared by every client, and a refused call still counts. The `bucket` field says
whether the account or the client is the one that is spent, so a client can tell "slow down" from
"another client of mine is busy".

The numbers and windows are one constant: `toolCallLimits` in
`packages/backend/src/contexts/toolCalls/ToolCallQuota.ts`. Changing a number needs no migration; change
the constant and this table. `apps/web/src/server/mcp/mcpScopes.test.ts` pins the class of every shipped
tool and the ordering of the three allowances, so neither can drift silently. Changing which allowance a
tool spends is the declaration the tool already makes: correct its `Tool.Readonly` and `Tool.Destructive`
annotations, and that test fails until its table agrees.

## Analysis surface behaviour

`get_league` with the `standings` group reports each team's rank, the format inferred from the
provider's scoring type and modifiers, and the record the provider actually publishes. Its `scoring`
group lists the league's **configured** categories in provider order and marks each one with
`scoring: "scoring"` or `scoring: "informational"`, plus a `detail` on every informational entry
naming the provider flag that decided it. A provider lists categories it displays without scoring
them — Yahoo sets `enabled` on every entry and distinguishes a display-only category separately —
so the enabled flag alone cannot tell a client which numbers count. The result is verified against
the live league described under [live scoring evidence](#live-scoring-evidence-2026-10-29): fifteen
categories arrive from the provider, thirteen are scored, and Saves and Shots Against are
informational. Every category entry carries `scoring: "informational"` exactly when the league
publishes but does not score it; the field is absent for a scored category, so a client never has to
read a display-only number as a scored one.
A stat reference that is informational is refused as a stat-sort key with a message saying the
league does not score it, and `get_players` `scoringContext` lists scoring categories only. A
rotisserie league publishes rank, season points, points back, and per-category rotisserie points
but no win-loss record; the row simply omits `record`, and `record` in `get_team_summary` says so
with a reason. Every category entry is `{ stat, name, value }` with
`scoring: "informational"` only when the league publishes the number without scoring it, and
`detail` only when `value` is null. The stat name is inlined so a client can read the number
without a dictionary call, and a category the provider tracks but publishes no value for is stated
as `value: null` with a `detail`, never returned as a silent null and never flattened to zero. A
configured category the provider omits from a totals or points array entirely is still listed, with
`value: null` and a detail, so a reader never has to infer "absent" from a category that vanished.
A present stat whose provider value is `null` is the same case: the adapter accepts the published
null, keeps the category, and publishes it as unpublished instead of failing the read that
contained it. A provider stat id with no league scoring definition cannot be labelled, so it is
omitted from both category arrays and counted in the section-level `omittedCategories`
declaration. The `categoryTotals`/`categoryPoints` coverage states whether any value was published,
so an empty array is never read as zero.

The standings group has two forms, selected by `standingsDetail`. `compact` is the default: it
returns every team's rank, points, points back, games back, the record the format publishes, and the
team's acquisition usage, with no per-category arrays. A 13-team fixture whose league sets no
acquisition limits arrives in one result inside the 28 KiB target; a league that sets limits adds
each team's remaining counts and can therefore page, and a table over the budget pages with a cursor
instead of dropping rows. `detailed` adds the per-category season totals and rotisserie points; that
form genuinely does not fit a league in one result, so it pages teams and says so in the section's
`detailNote` instead of paging silently. Both forms inline each category's name in a row, so the
scoring dictionary is included only when the `scoring` group is requested; asking for detailed
standings and scoring together can exceed the result budget, and the refusal names the groups to
drop. `get_matchups` uses the same `{ stat, name, value, scoring?, detail? }` category entry per side, so
a scoring-week category with no published value is stated the same way. The summary's matchup
section pairs both sides into one row per category — `{ stat, name, own, opponent, scoring?, detail? }`
— so the same category name, stat reference, and scoring marking are not repeated twice.

Each standings row carries `acquisitionUsage`, so a waiver decision compares against league rivals
without a second read. `status: "published"` reports `seasonMovesUsed`, `weeklyAddsUsed`, and the
`coverage` those adds count over (the scoring week in every league verified). `status:
"not_published"` carries a reason and is what a team payload with neither provider counter reports;
it is never zero used. The section's `acquisitionLimits` states the league's weekly and season limits
once, `not_set` when the league declares none. `seasonMovesRemaining` and `weeklyAddsRemaining`
appear only where the league declares the matching limit, so no remaining count is manufactured
against no limit. Standings do not carry a per-team games-played count. For a league with a
positive games or innings cap, the team summary reads that team's games and innings usage
separately. An empty provider response remains `not_published`, never zero played.

`get_matchups` carries per-category values and the category winner (or a tie) for category
leagues, plus `remainingGames` for the scoring week where the provider publishes it. Its `schedule`
section states the unit or declares the capability unsupported with the reason: Yahoo publishes
that remaining-game count only as a fantasy-team total of player-games (National Hockey League),
and a football player plays at most one game per scoring week. The provider publishes no
per-professional-team remaining-game count and no probable-starter field; Lineupgrade counts the
professional team's games from the league's own schedule instead. `get_rosters` reports `proTeam`,
injury, and the bye week where published, and a player row states whether his professional team plays
in the current scoring week and against whom; `get_team_summary`'s `schedule` group publishes the
games themselves and each player's games remaining. With `roster` selected, the summary also carries
`illegalSlots`: rostered players whose eligible positions do not include the slot the league declares
for them, each with the league's own slot name, the positions the player does hold, and one sentence.
It compares the league's slot rules with the provider's eligible positions and nothing else, and it is
absent rather than empty when the roster was not read. With `detail: full`, `get_rosters` also carries
the team's `ownerNote`, while the compact default omits it; the note is the owner's stated intent
for that team, not a provider or league fact, and it belongs with the roster facts a trade or lineup
decision reads. `search_players` reports provider
ownership/started percentages without inventing either, and publishes the player's professional team
as `proTeam`, the same abbreviation a roster entry carries. `gamesWindow` asks for each row's games
in the league's own unit. `{kind: "current"}` is the league's current scoring window; `{start,
end}` is inclusive dates for a league with a professional-game source; `{kind: "next_weeks",
weeks: N}` is this scoring week and the next N-1 for a league that counts games by scoring week. A
date window publishes `gameDays` with the exact dates the player's team plays; a week window
publishes `gameWeeks`, one entry per week with the opponent and home/away, omitting a bye. The
result's `gamesWindow` section states the basis, the window or week range, and the read time, or
why the league cannot answer. The date window is built from the league's own schedule wherever a
professional-game source covers the league, so it is not bounded by the provider's roster read; a
window longer than one season (366 dates) or past the league's last scoring week is refused with
that limit rather than truncated. A league that counts games by scoring week refuses a date window
and names the week form instead. Omit `gamesWindow` for a cheaper search that does not read the
league window or the professional calendar. `get_players` with group `schedule` returns the same
`gameDays` or `gameWeeks` for explicit player references, covering rostered players and pool players
in one call; its `gamesWindow` input defaults to the league's current window. The provider’s dated
pool selector is not exposed: it projected one date’s opponent rather than filtering the pool, and no
client used it. The probe and its results remain in
[RESEARCH.md](RESEARCH.md#pool-player-schedule-shapes-2026-10-31).

`get_calendar` reads the league's professional games for the requested week, not only the teams a
rostered player happens to belong to, so a free agent's opponent and bye can be verified before a
claim. When a player-week read omits an opponent for a future week, the provider falls back to the
same league game list, which keeps next-week waiver checks readable after the player endpoint stops
publishing that week. `get_players` with group `game_log` returns the provider's per-game table for
one player at a time: its header cells and one row per game with date, opponent, and the cells in
header order. Clients map cells by reading the header, not by assuming a column position.

Every roster row carries `slot` as a marked value rather than a bare string: `{ status:
"verified", slot }` when the provider published a slot, or `{ status: "unverified", rawValue,
reason }` when it published a value — such as an empty selected position — that names no slot the
league declares. The unverified form keeps exactly what the provider sent, says why it could not be
verified, and is published in both `get_rosters` and the summary's roster group instead of failing
the read. A slot decides position eligibility, so an unverified slot is never treated as any known
position and is excluded from value and scoring decisions. A player whose slot is unverified is left
where they are: lineup planning skips them, and no explicit assignment is ever written for them,
because a guess could move a player out of a slot the provider never named. One such row does not
affect any other row or any other roster read.

`get_rosters` also reads a whole league with `scope: "league"`. A linked team supplies the league and
ownership boundary; every team in that league is returned, including teams the account does not own.
The read uses the provider's league teams read with roster output: one provider request for a
twelve-team league, for the provider's current coverage only. An exact `period` is refused for the
league scope rather than fanned out into one read per team, and the result states the current week
or date. Pages are whole teams, not players: each team row carries a private `team` reference, its
`name`, `owned`, and the complete `players`, so a page boundary never splits a roster and a client
never correlates two arrays by index. `page.size` states the team page bound and `page.total` the
league's team count; `page.returned` is the actual count after the result budget, and the cursor is
bound to the league scope and its arguments. The league page uses the explicit-list result budget,
so a twelve-team league fits in one page. League player rows carry the same identity, positions,
`proTeam`, slot, injury/availability, bye week, and undroppable fields the provider publishes in
that shape; the shape publishes no add/drop counts, so `transactionTrend` is `not_published` with a
reason and never zero. It also requests no starting status, so its rows carry `startingStatus:
"not_requested"` rather than a misleading `unconfirmed`. `ownerNote` belongs to a linked team read and is
not published for a league page; games are read through `get_team_summary`. If the provider refuses the
league roster shape, the result is `unsupported` or `failed` with a coverage entry and no team rows,
never a successful empty roster.

Every team roster row and every summary roster row carries `startingStatus`: the provider's real-world
starting status for a goalie or pitcher, `confirmed_starting`, `confirmed_not_starting`, or
`unconfirmed` when the provider published none. It is not a projection and does not say the player
will play; it is the site's own statement for the scoring week. A skater's row also carries it, so a
client reads one shape, but only a goalie or pitcher can be a confirmed starter. The team-scope read
already requested the starting status, so this adds no provider request; the league-scope read did
not, and says so.

`search_players` with `detail: full` and the `get_team_summary` roster publish `transactionTrend`
where a player row carries it. A published trend is `{ status: "published", adds, drops, window: "provider_current_day" }`:
the provider's add and drop counts for its current day, across all of the provider's leagues. The
counts are manager moves, not percent owned, and the window is the provider's day rather than a
league scoring period or a caller-selected range. The provider does not publish a date with the
counts, so coverage is the current day only and no historical window is implied. When the provider
omits the transaction node, the trend is `{ status: "not_published", reason }`; a real count of zero
is published as zero. The counts are plain numbers with their window: no derived score, ranking, or
colour coding is attached.

`search_players` rows carry the provider's screening status, because a client choosing between
available players needs to see an injured-reserve free agent before recommending them. `status.value`
is `healthy`, `day_to_day`, `out`, `injured_reserve`, or `unknown` in the compact row. `detail: full`
adds `status.code`, the provider's own code (for example `IR-LT`, `IR-NR`, or `IR-R`), `status.detail`
its own wording where it publishes one, and `status.observedAt`, the instant the status was read. The provider publishes no separate expected-return field, so none is invented;
any such text appears in the note. `unknown` is a real answer: a code this adapter has not been
taught is reported as unknown and never as healthy, because the two lead to opposite
recommendations. The provider's boolean status flag follows the same rule: `false` is healthy, while
`true` says the provider flagged the player without naming why and is therefore `unknown`. A healthy
row omits `code` and `detail` rather than filling them with placeholders.

For a player the linked league does not roster, `get_players` availability carries the provider's
injury note in `injury.detail` and sets `injury.reported` from it, so learning why a free agent is out
needs no second search read. The note is the provider's own wording; no code is invented when its
detail read publishes none. A rostered player still reports injury from the roster row, which is the
same read the roster already used.

`search_players` rows carry the value each provider-ordered sort uses: `actualRank` (the provider's
current-season rank, which orders `actual_rank`), `overallRank` (which orders `overall_rank`),
`statValue` (the season value of the requested `stat`, present only for a `stat` sort), and
`recentRank` (the provider's rank over the requested window, present only for a `recent_rank`
sort). A client can therefore check the order it received without a second read. Provider ownership and started
percentages and their changes are null only when the provider published no value for that row, and
the field descriptions say so. There is exactly one ownership-change field, `percentOwnedDelta`; an
earlier response shape carried a second, always-null `percentOwnedChange`, which is removed rather
than published beside it. `percentOwnedDelta` is the provider's delta over its current ownership
week, and `percentStartedChange` is its delta over its current started-percentage window (a scoring
week in football, the provider's fantasy day in hockey); both windows are stated in the field
descriptions. Weekly rank and stat sorts are refused with the remedy because the provider's search
payload publishes only season values for them; offering the sort would return an order the rows
cannot explain. The recent-form order reads the provider's own rank over the requested window, which
the search payload never carries, so the ranking read that supplies the value also supplies the
order and its explanation.

`search_players` takes one product window: `{kind: "last_days", days}` or
`{kind: "last_weeks", weeks}` for `recent_rank`, and `{kind: "season"}` or
`{kind: "week", week}` for `stat`. A recent window on a season sort is refused with the sort that
accepts it, and a season window on a recent-form sort is refused with the windows the league
publishes. `get_league` publishes `playerSearch` — the `sorts` and `windows` that league actually
publishes, its `games` capability, and a plain `detail` — so a client can see the options before
calling. `games` is `date_window` when a professional-game source covers the league: `gamesWindow`
takes `{kind: "current"}` or inclusive `{start, end}` dates. It is `scoring_week` otherwise: the
league counts games by scoring week, so `gamesWindow` takes `{kind: "current"}` or
`{kind: "next_weeks", weeks}` and a date window is refused with the week form named. A window the
league does not publish is refused with the nearest published window named; a league that publishes
no recent-form rank does not offer `recent_rank`. A `recent_rank` request narrows plain position
codes at the provider, so its first page is that narrowed pool; a roster-slot value stays a local
filter over the provider's page.

`get_transactions` maps `scope: team` onto the provider's team filter. `since` and `until` are ISO
8601 instants such as `2026-09-20T00:00:00Z`. The provider has no date filter, but its history is
newest-first and offset-addressable, so a date-bounded read pages back until the bound is reached or
a bounded event cap stops it; without a date bound it fetches the most recent page. `window` reports
how many events were fetched across those pages, the oldest and newest timestamps, and whether the
cap was reached. A requested `since` older than the oldest event the provider publishes is reported
as `transaction_history_starts_after_range` with degraded coverage, and a capped read as
`transaction_window_truncated`; neither is a silently incomplete success. The bounded read is capped
at 500 events (ten pages of 50), which covers a full owner-season history observed so far without
one unbounded provider response.

Every transaction player row is a movement with two named ends. `from` is the team the player left
and `to` is the team it joined, each a private counterparty reference plus the provider's inline
name where published. A trade player therefore carries both ends, and an added or dropped player
carries exactly one: an add has `to` and a null `from`, a drop has `from` and a null `to`. The raw
`direction` field is gone because it could not express a trade: every traded player has a
destination, so a single direction labelled both sides incoming and hid the outgoing half. Each row
still carries the provider's inline identity where published — name, primary and display position,
eligible positions, and professional team — beside the private player reference, so identifying who
moved needs no second `get_players` call. The references and dictionaries remain the canonical form
for detail.

Every roster, pool, and player-detail row also carries `providerPlayerId`, the provider's durable
player id, beside the per-read `player` reference. The reference changes between reads; the durable
id does not. Use it to track a player across runs, and exchange it for a fresh reference only when a
transaction tool needs one.

A trade also carries `parties`. When the provider publishes the proposing and receiving team keys,
they appear as `proposer` and `receiver` with `source: "provider"`. When it does not, the parties
are the teams the movements involve, as `participant` entries with `source: "player_movements"`;
the adapter never assigns a proposer or receiver role the payload does not establish.

A trade also carries `picks`: each traded draft pick with its round and the teams that sent,
received, and originally owned it. The provider publishes no draft year or overall pick number for a
traded pick, so neither is reported. A pick's `from`, `to`, and `original` are the same private
counterparty references as a player movement, so a player-for-pick trade shows both sides without a
second read. The live Elite League 25 read on 2026-10-29 found this array in the plain
`transactions;count=50` payload; no extra query parameter was needed, and an earlier adapter simply
did not decode it.

A transaction whose movements cannot be reconstructed is marked, not omitted and not presented as
an empty success. `completeness` is `{ status: "complete" }` or `{ status: "incomplete", code,
detail }`, and the reason says what the client can act on. A trade the provider returns with no
player rows and no traded picks is `incomplete` with code `no_movements` and its `players` array
stays empty; a pick-only trade is complete because its picks carry both sides. A movement missing
its required end is `movement_missing_party`; a movement type the adapter cannot place on a team is
`unknown_movement`; and a trade with no returning player and no traded pick is
`trade_return_unpublished`, because the return side cannot be reconstructed from the payload. An
incomplete record is never a comp a client should price against.

The provider does publish pending trade offers, but only to the account that manages one of the two
teams: `transactions;type=pending_trade;team_key={own}` returns a `pending_trade` row with
`status: proposed`, both parties, both ends of every player, the traded picks, the proposal time,
and whether the session can respond. The plain league feed never carries them and another team's
request is refused, so there is no league-wide trade wire and no offer data is inferred.
`get_pending_trade_offers` reads that feed for one owned team, marks the result `readOnly: true`,
and states that this product cannot accept, reject, or vote on a trade. It also carries `ownerNote`,
the linked team's note from Lineupgrade, so an offer can be read against the owner's stated intent;
the note is owner context, not a provider fact. It returns an opaque reference for each offer, and
this product cannot accept, reject, vote on, or withdraw one. It never exposes a provider team key,
player key, or pending-trade key; parties and players arrive as private references. A provider that
publishes no such feed reports `status: "unsupported"` with the reason instead of an empty success.

`get_league`'s `draft_history` group returns the provider's `draftresults` read: every published
pick in provider order with its round, pick number, the team that made it, the provider's inline
player name where it publishes one, and a private player reference, beside the league's published
draft status. The name comes from the same `draftresults;out=players` read, so no second player
hydration is needed; a pick the provider returns without a name keeps only the reference. It is
history, not current or future pick ownership; the provider publishes no pick-ownership read, so
the group does not pretend to know who owns an upcoming pick. A traded pick appears on the trade transaction that moved it, not in this
pick history. Team names come from one batched league-teams read and are omitted when that
read fails while the picks remain. The group pages picks inside the result budget, and the section's
detail note repeats that this is completed draft history rather than pick ownership.

Every player row that carries identity also carries `proTeam` when the league publishes it, and `draft`: `drafted` with `draftRound`,
`overallPick`, `draftedBy`, and `draftSeason`; `undrafted` when the league's completed draft did not
take him; or `not_published` when the league published no draft history that could be read. It
appears on `get_team_summary`'s roster rows, inside `get_players` `identity`, and on a `search_players`
row with `detail: full`, so a keeper decision reads one response instead of paging the draft history.
The provider's `pick` number is the overall number, not a within-round number: a live 13-team read
numbered its rounds 1–13, 14–26, 27–39 across a 20-round, 260-pick draft. `draftSeason` is the
league's season, because the provider's draft read publishes no season of its own. A sealed team
reference cannot be compared across responses, so `draftedBy` carries both the private reference and
the published team name; the name is absent only when the league-teams read that supplies it fails.
The draft history is read once per response, never once per player; the league-teams read is batched
beside it, and the coverage entry states both. On that live league the draft read took about 1.2–1.3
s and the team names 0.2–0.6 s, and a drafted row grew by about 210 bytes (against 22 bytes for
`undrafted`). Keeper cost is not computed: a league's keeper arithmetic is a house rule, so the
client applies its own formula to these facts.

`get_league`'s `overview` carries `transactionRules`, the league's transaction rules in our
vocabulary rather than the provider's field names. It groups the waiver rules (type, rule, and FAAB
flag), timing (the weekly deadline and the days a dropped player stays on waivers), acquisition
limits (per week and per season), trade rules (end date, ratification as `vote` or `commissioner`,
and the objection window in days), and games caps (games played, and innings pitched where the
sport declares one). Every rule is `{ status: "published", value }` or `{ status: "not_set" }`: a
league that sets no such limit reports `not_set` rather than zero or an omitted field, and a cap
that does not apply to the league's sport is not manufactured. An unfamiliar provider ratification
rule is `unknown`, never guessed as one of the named forms. `timing.weeklyDeadline` keeps the
provider's raw value, including an empty string, and `timing.rosterChange` decodes it into
`same_day`, `next_day`, or `weekly_lock`. A published rule names its source fields and repeats the
raw values in `detail`; `not_published` means the published settings do not establish a rule, and no
rule is stated. `intraday` and a game-time deadline are same-day; a weekday number is a weekly
lock; an empty deadline is read together with the provider's editable period — a scoring week is a
weekly lock, the current date is same-day, and the next date is next-day. Per-team usage is published with the
team objects the provider returns: every standings row carries it, and `get_team_summary` repeats
the owning team's usage beside the league limits. League settings publish the games and innings caps
when declared. The team summary reads games and innings usage only when a positive cap applies;
its `gamesPlayedUsage` is `available` with position games and optional innings, including played
and projected counts, or `not_published` with the provider's limitation or read failure. A missing
count is never reported as zero.

`get_team_summary` composes the league overview, the linked team's standing and record, league
standings, the owning team's acquisition usage, the current matchup, this week's and next week's
remaining player-games, and, only when the `roster` group is selected, a compact roster. When the
league rules and the roster are read, the summary also publishes the team's `places`, its `reserve`
lists, `addsPossible`, `canFree`, `addsWithFixes`, and `illegal`: the same facts the plan read
carries. `addsPossible` is open roster places, free active plus free reserve, not the league's weekly
add allowance; `acquisitionUsage` carries the allowance and how many adds remain. The team
object also carries the owner's own note as `ownerNote`: `{ status: "provided", text, updatedAt }`
when one is stored or `{ status: "not_set" }` otherwise. It is owner context, not league or provider
data, and the field description says so; it is never sent to the provider. A note is limited to
2,000 characters, is stored with the team, and is editable only on the team page. Text that looks
like a credential is refused with an explanation rather than stored or echoed. The summary also
carries `waiverBid`: `published` with the owning team's remaining FAAB when the league uses FAAB and
publishes the balance, or `bidless` when the league takes no FAAB bid. A waiver claim names a bid
from 0 to the published balance, and a bidless league refuses any bid and accepts a claim without
one. Roster entries in
this summary carry the same `transactionTrend` shape as a full `search_players` row, with the same current-day
window and the same `not_published` rule, and the same `startingStatus` as a team roster row. Its
league section is the compact static context (name, team count, scoring type, week window, dates,
and `gamesCaps` with published or not-set games and innings limits) and deliberately omits
`transactionRules`, which belongs to `get_league`; the rules would
consume the summary's bounded result budget without changing a per-team snapshot. The
`acquisitionUsage` section carries the same row usage as the standings group beside the league
limits, because the summary omits `transactionRules`; it is available when the `standings` group is
selected and the league settings could be read. Its games usage may be published when a cap applies;
otherwise `not_published` explains why. `groups` selects `league`, `standings`,
`categories`, `matchup`, `schedule`, and `roster`; the default is league, standings, matchup, and
roster, `categories` adds season category totals and points plus the matchup's paired per-category
values, and `schedule` adds the period's per-player games. The six-group call is the ordinary full
snapshot and fits a 13-team league inside the summary's 20 KiB target and 28 KiB hard ceiling; the
roster and schedule rows page with the returned cursor. Each section states its own availability, so a
failed standings read leaves the roster and matchup intact. `remainingPlayerGames` names its unit
(`fantasy_team_player_games`), because that is the only granularity Yahoo publishes for a fantasy
team; football declares it unsupported with the bye-week alternative in its place.

The `schedule` group answers what a client cannot otherwise compute: which games a candidate has in
a stated window, how many games their professional team has left in it, and which nights are light.
For every rostered player it reports the dates they play, the opponent abbreviation, whether the game
is home or away, and a game count for the window. For a league with a professional-game source those
dates come from the league's own schedule, joined to the player by the professional team key the
roster row publishes; a roster row whose professional team cannot be identified is `status:
"unknown"` with no games rather than a published zero, and the section's `detail` names how many rows
that affected. `dates` carries a per-date count across the roster, built from the same rows, so a
light night needs no client-side arithmetic and no second schedule source, and the player rows' own
dates say who plays a given night without a second copy of the same references. Each player also
carries `gamesRemaining` with the source of its own count: `professional_games` when it was counted
from the league's professional games, `provider_opponent` when the league has no professional-game
source and the provider's own roster schedule supplied it; the section aggregates the sources used.
A count is never zero because a source was missing; when neither source can answer, the player or
section says why.
The section states its own `window` — the inclusive `start` and `end` dates and a `source` — and
`observedAt`. The `gamesRemaining` section adds the exact dates its counts cover in `window` when
the provider publishes them (otherwise the schedule's `period` bounds the count), and
`gamesRemaining.observedAt` is the oldest observation among the sources used, so a client never has
to assume which dates were covered or how old the count is.

Off nights are declared once, in `offNights`: a date on which fewer than half of the league's
professional teams play (`league_off_night`, maximum team share `0.5`). The per-date entries in
`dates` publish `leagueGames` and `teamsPlaying` beside the roster count, so a client can apply a
different threshold; each scheduled game carries `offNight` against the same definition. Hockey is
the only sport whose professional games make this computable today. A football, baseball, or
basketball league reports `offNights: { status: "unsupported", detail }`, and the `leagueGames` and
`offNight` fields are absent with that reason, never false.
`source` is `period` when the window is the league's own scoring period, `requested` when the call
passed `window` or `days`, and `rest_of_week` when a league with no scoring period was read from the
provider's current date through the end of that week. A player who does not play in the window is
`status: "no_games"` with a count of zero, never an empty success that reads as unsupported.

A league the provider gives no period window is no longer a dead end: `get_team_summary` accepts a
date `window` or a `days` count for the schedule, and a period-less date-scoped league defaults to
the rest of the provider's current week. There is no scoring period to count, so games remaining is
counted over the stated rest-of-week window instead, and games per date are published too. When the
provider publishes neither a period nor a current date and the call passed neither argument, the
section says so in one sentence and names `window`/`days` instead of inventing dates. An explicit
`window` or `days` takes precedence over a scoring period and is marked `requested`. Coverage
follows what the league declares. A league with a professional-game source builds the window from
that source and is not bounded by the provider's roster read. A date-scoped league without one is
read once per date of the window, from the provider's own scoring-week dates or the
requested/default window, while a league whose cadence is a scoring week reports that week's
opponent as the honest equivalent, refuses a date window, and is never given invented dates. The
provider publishes no start time and no season-long schedule, and `detail` repeats both boundaries
in the result. A league without a professional-game source is bounded by what its provider's roster
schedule can answer: one read of that league's roster schedule covers a stated number of dates, and
a wider window is refused with that limit and the remedy to ask for a narrower window or use `days`,
rather than silently truncated.

The roster and schedule sections are one paged player list, and they exist only when requested: with
neither `roster` nor `schedule` selected the response carries no `roster` key at all, a complete
page, and no player read. An absent key is deliberate, because an empty array is not the same as
absent and a client cannot tell them apart. Schedule rows only ever appear under `schedule`, and
roster rows only under `roster`, so a player who entered the window's dated reads without being on
the roster page cannot be mistaken for a roster member. Each call that does select them returns
every requested fixed section, a page of those players, and `page.next`; the tool accepts that
cursor on the next call, and a player carries one reference across both sections. The summary's
28 KiB ceiling fits a 22-player, three-game schedule in one page and the default snapshot without
dropping league, standing, record, standings, or matchup; when a selection or an explicit `limit`
does not fit, the cursor carries the rest instead of truncating. A budget refusal names the largest
sections that consumed the result, in bytes, before it names the groups to drop, so a client is
never told only to ask for fewer groups.
The result never emits a record token as a substitute cursor.

### Live scoring evidence (2026-10-29)

A read-only pass over the owner's head-to-head hockey league recorded stat ids and flags only.
Fifteen categories arrive, every one with `enabled: "1"`, which is exactly why the enabled flag cannot
be published as the answer to "does this count". Two of the fifteen carry
`is_only_display_stat: "1"` at both the stat level and inside `stat_position_types`: Saves (25) and
Shots Against (24). The other thirteen — goals, assists, points, plus/minus, powerplay points, shots
on goal, hits, blocks, wins, goals against, goals-against average, save percentage, and shutouts —
carry no display-only marking. The provider still publishes season totals for all fifteen, so the
numbers for Saves and Shots Against look real while not scoring. The league's scoring surface now
reports thirteen scoring categories and two informational ones.

The same pass confirmed the search payload shape the status rests on: every sampled row carried
`status` as the JSON boolean `false` when healthy and as a code (`IR`, `IR-LT`, `NA`, `DTD`) when not,
with `status_full` and `injury_note` on some rows. A roster row differs: a healthy rostered player
omits `status` entirely. Both shapes are decoded from the fields the provider already returns, so
reading a page of search results still costs one upstream request.

### Live schedule evidence (2026-10-30)

A read-only pass over the owner's hockey leagues and one football league confirmed the schedule
shapes and their boundaries. Counts and kinds only; no player, team, or league identifiers were
retained.

- `GET /fantasy/v2/team/{team}/roster;date=YYYY-MM-DD/players;out=opponent` answers 200 for every
  date of the current scoring week. Each player row carries `selected_position` with
  `coverage_type: "date"` and the requested date, and one `opponent` that is an abbreviation, a
  leading `@` for an away game, or `null` when the player's team does not play. The committed
  provider read the seven dates of one hockey league's current week and returned 0, 19, 3, 17, 5,
  13, and 9 opponents for a roster of 21 players on any one date; the union across the week was 22
  players because one roster change happened during it, which is why the schedule group unions
  players by key across the dates it reads.
- The roster wrapper on a dated read still declares `coverage_type: "week"`: it names the roster's
  own cadence, while each player row declares the read's coverage. The adapter takes the coverage
  from the player rows and uses the wrapper only to cross-check the date or week value.
- `GET /fantasy/v2/league/{league}/scoreboard;week=N` on a head-to-head hockey league published
  `week_start` and `week_end` for the current scoring week, which is the dated period window the
  schedule group reads. The rotisserie hockey league's scoreboard published no `week`, `week_start`,
  or `week_end`, and its league settings published no `current_week` either. It does publish
  `current_date` (`2026-10-30` in this pass), which is the anchor for the rest-of-week default
  described below; a league with neither a period nor a current date is refused rather than given an
  invented window.
- On a weekly football league, `roster;week=N/players;out=opponent` returned 14 opponents and one
  `Bye` across 15 rostered players, so the week's opponent is the published equivalent when the
  league's coverage is a week rather than dates.
- A roster row identifies the player's own professional team with a provider key
  (`editorial_team_key`, observed as `nhl.t.26`) beside the abbreviation and full name, while the
  opponent arrives only as an abbreviation. Any stored schedule therefore joins the player's team by
  provider key and learns an opponent's key from the abbreviation-to-key pairs roster rows publish,
  rather than matching abbreviations or prefixes; an unlearned abbreviation stays unresolved. A
  non-null opponent already establishes that the player's team plays, which is what scheduled-work
  gating needs.
- The league players collection is date-addressable through its `type=date` selector, not through a
  plain `date` parameter. `players;out=opponent` and `players;out=opponent;date=YYYY-MM-DD` returned
  the same 50 players with identical opponents across two dates, so the plain date is accepted and
  ignored. `players;type=date;date=YYYY-MM-DD;out=opponent,…` moved the opponents: on one hockey
  league 50 rows carried 9 non-null opponents on one date and 26 on the next. The same selector
  works beside the full search output (`ownership`, `percent_owned`, `percent_started`, `ranks`,
  `transactions`), keeping every field and adding `opponent`. The shape was probed for a pool
  candidate, but the public tool does not expose it: the selector projected one date’s opponent
  rather than filtering the pool, and no client used it. On a scoring-week football league the
  selector is accepted but returns the week's opponent unchanged across dates, which is one reason
  the projection was not exposed. A player
  resource with a date is not addressable: `/player/{key}` and
  `/league/{league}/players/{key}` answer `400`, the former naming an invalid game key and the
  latter an invalid player resource. The shapes and outcomes are recorded in
  [RESEARCH.md](RESEARCH.md#pool-player-schedule-shapes-2026-10-31).

### Live tool read for the date-window schedule (2026-10-30, round 9)

A read-only pass ran the committed `FantasyQueries.getTeamSummary` and `searchPlayers` against the
owner's linked teams through the committed Yahoo provider. It recorded counts, dates, field presence,
and statuses only; no player names, team names, identifiers, or session material were retained.

- The rotisserie hockey league (13 teams, 15 categories, date coverage, no scoring period) returned
  `schedule.status: "available"` for groups `["schedule"]` with
  `window: { start: "2026-10-30", end: "2026-11-01", source: "rest_of_week" }`, a three-date
  `dates` array (4, 15, and 5 roster games), one page of 16 players and a second of 7, and the full
  23-player roster across the two pages. `period` was absent, as it must be for a league with no
  period, and no row lacked a professional team.
- The head-to-head hockey league returned the period behaviour unchanged:
  `period: { week: 5 }`, `window: { start: "2026-10-26", end: "2026-11-01", source: "period" }`, the
  same seven-date per-date counts as the earlier pass, and `observedAt` beside the window.
- The client's exact failing group set (`league`, `standings`, `categories`, `matchup`, `roster`)
  returned `narrowing_required` at the 16 KiB ceiling. The default groups (`league`, `standings`,
  `matchup`, `roster`) returned `ok` with a ten-player first page. The later round-9 follow-up
  changed the category shape, paired the summary's matchup categories, and gave the summary its own
  budget; the same 13-team six-group call now succeeds (see below).
- A single-group `["league"]` call returned keys `status`, `team`, `league`, `coverage`, `failures`,
  `page`, and `budget`, with no `roster` key.
- Ten search rows sorted by ownership all carried a `proTeam` string.

The same pass recorded the provider status vocabulary that `search_players` decodes: `O`, `Q`,
`DTD`, `IR`, `IR-LT`, `IR-NR` (wording "Injured Reserve"), `IR-R` (wording "Injured Reserve -
Designated for Return"), and two `NA` wordings ("Not Active" and "Inactive: Coach's Decision or Not
on Roster"); `IR+` remains in the adapter's table from the earlier pass. `IR-NR` and `IR-R` were
previously untaught and read `unknown`; both are injured-reserve shapes, so the adapter now maps them
to `injured_reserve`. A boolean `status` seen in a search payload belongs to `is_keeper.status`, not
the player's injury status, so a row with no injury simply omits `status` and reads healthy for the
right reason. A player-level boolean is still decoded conservatively: `false` is healthy and `true`
is `unknown`, never healthy.

### Live roster and category evidence (2026-10-31)

A read-only pass over the owner's date-scoped hockey league found the two shapes that had
previously failed whole collections. Counts and field shapes only; no team or player identifiers
were retained.

- The week-scoped roster row for a player the provider had not placed carried
  `selected_position.position: ""` (and `is_flex: ""`). The decoder required a non-empty string, so
  one row failed `team.roster.entries.0.players.15.selected_position.position` and took the whole
  roster read, the summary roster group, and every analysis that needed the roster with it. The
  adapter now accepts the published empty value, marks the row's slot `unverified`, keeps the raw
  `""`, and states the reason; the other 20 rows in that read were unaffected. The current-date
  roster published 19 players with no empty slot, and `get_rosters` and the summary roster group
  returned every one of them with no failures. The league is date-scoped, so a requested week is
  served by the provider as a date roster and the tool falls back to the date roster rather than
  presenting the week view.
- The same league's scoreboard published `stat.value: null` for one configured category. The stat
  entry previously required a finite number or a string, so that single null failed the whole
  matchups read. The adapter now reads a null value as no value and publishes the category entry as
  `value: null` with a detail; a fixture pins the shape and the other categories still arrive.

### Live round-9 follow-up reads (2026-10-31)

A read-only pass ran the committed `FantasyQueries.getLeague`, `searchPlayers`, and `getTeamSummary`
against all five of the owner's linked teams. It recorded raw settings values, rule values, dates,
counts, field presence, and byte sizes only; no player names, team names, league identifiers, or
session material were retained.

- Every league reported a raw `weeklyDeadline` and a decoded `rosterChange`. Two hockey leagues
  published `"intraday"` and decoded `same_day` from `weekly_deadline` alone. A football league
  published `""` with a scoring-week editable period and decoded `weekly_lock` from
  `weekly_deadline` and `edit_key`. Two hockey leagues published `""` with an editable date one day
  after the provider's current date and decoded `next_day` from the same pair. No league reported
  `not_set` for the raw field; the three that previously read `not_set` published an empty string.
- A dated pool read was probed on the date-scoped hockey league: of five sampled rows, two carried a
  scheduled opponent and three were `no_game` because the provider published a null opponent. The
  same call on the scoring-week football league returned the week's opponent unchanged. The public
  `search_players` tool does not expose that selector; it was a date projection, not a filter, and no
  client used it.
- The full six-group call (`league`, `standings`, `categories`, `matchup`, `schedule`, `roster`) on
  the 13-team rotisserie hockey league (12 standing rows returned in this pass) returned `ok` with
  seven roster rows, a next cursor, and these sections: `standings` (2,469 bytes), `schedule`
  (2,863), `matchup` (1,440, with paired categories),
  `categoryTotals` (1,009), `acquisitionUsage` (512), `coverage` (851), and `roster` (1,531)
  inside a 28,672-byte hard ceiling. The measured result was 12,439 structured
  bytes and 27,504 wire bytes, where wire counts the structured copy, its escaped text copy, and
  1,024 bytes of envelope. `categoryPoints` was unsupported because this league's provider
  published no rotisserie points for the current team in this pass.

### Games-played read shapes tried (2026-10-30, round 9)

Every shape below was requested read-only against the owner's hockey and football leagues. The
provider accepts `out=games_played` only as a teams output, and every per-team node it returns is
empty, so no per-team games-played count is published:

| Request                                                                  | Result                                                          |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `GET /league/{league}/teams;out=games_played`                            | 200; one `"games_played": []` per team (13 hockey, 12 football) |
| `GET /league/{league}/teams;out=games_played;type=season`                | 200; same empty per-team node                                   |
| `GET /league/{league}/teams;team_keys={team};out=games_played`           | 200; same empty per-team node                                   |
| `GET /league/{league}/teams;team_keys={team};out=games_played;type=date` | 200; same empty per-team node                                   |
| `GET /league/{league}/teams;out=games_played,roster`                     | 200; same empty per-team node                                   |
| `GET /team/{team}/roster;out=games_played`                               | 400; unsupported output                                         |
| `GET /team/{team}/roster;date=…/players;out=games_played`                | 400; unsupported output                                         |
| `GET /team/{team}/roster;week=…/players;out=games_played`                | 400; unsupported output                                         |
| `GET /league/{league}/standings;out=games_played`                        | 400; unsupported output                                         |
| `GET /league/{league}/players;out=games_played`                          | 400; unsupported output                                         |
| `GET /team/{team}/stats;type=season`                                     | 200; no games-played field                                      |

The per-team usage field therefore keeps its honest `not_published` status, and its detail now names
the shapes the provider accepts but leaves empty.

## Coverage correctness

A period reference must be resolved against the provider calendar, sport, season, and league. Day, scoring-period/week, and season datasets are not interchangeable. Ancillary coverage is retained or explicitly distinguished.

Do not advertise multi-week aggregation, advanced-stat availability, diamond data, all legacy sorts, or NHL projection completeness without proof. Rates, percentages, ratios, and time-on-ice averages are not summed like counts. Missing games/stats are not automatically zero.

Separate roster membership reads from bounded player hydration. `get_players` takes an explicit list of at most 25 references and returns the whole list in one response; its `team` is league context, not the subject, so a reference to a player on another team in the same league resolves normally and a reference sealed for another owner or league is refused in `failures`. The provider publishes no projected-statistics series: completed weeks report actual values, while the
current and future weeks report zero. It does publish a league-scoped projected week rank for football, which the
lineup policy reads as the period's projection, so the `projections` group publishes that rank with its basis and
the week it covers for football and reports the absence compactly for a sport the provider serves no projection
for. Pool and roster rows also carry whether the player's pro team plays in the current scoring week, against
whom, and its bye week where published, so a client never has to infer a bye from ownership movement. See
[live read endpoints](RESEARCH.md#live-yahoo-read-endpoints-2026-10-25).

Actual statistics state their basis: `week` with the covered period when the provider declares a weekly player series for the sport, `date_range` with the covered dates when the provider served a window by aggregation, otherwise `season`. A client must not compare a season total against a weekly or window value, and the read reports the basis it used rather than relabelling one as the other. Player identity resolves from the roster, then selected-player hydration, then transaction history, so a player who is no longer rostered anywhere is still named by the drop side of an add/drop; a transaction player row carries its inline identity beside the reference, and its primary position is omitted where the provider does not publish one.

### Player-statistics periods

`get_players` accepts exactly five period shapes for `actual_stats`: `{kind: "season"}` (the default),
`{kind: "week", week}` with `{week}` as its short form, `{kind: "last_days", days}`,
`{kind: "last_weeks", weeks}`, and `{kind: "range", start, end}` with inclusive `YYYY-MM-DD` dates. The
provider declares, as data beside its other capabilities, how it serves each kind for each sport —
`native`, `aggregated`, or `unsupported` — plus the window length cap. The published period schema
lists the shapes and the result repeats the declaration in `periodSupport`, so a client can read the
boundary instead of probing it.

| Provider | Sport    | season | week                          | last_days   | last_weeks  | range       | Notes                                                                                      |
| -------- | -------- | ------ | ----------------------------- | ----------- | ----------- | ----------- | ------------------------------------------------------------------------------------------ |
| Yahoo    | football | native | native (completed weeks only) | unsupported | unsupported | unsupported | No daily player series; a recent window or range is refused with the week or season remedy |
| Yahoo    | hockey   | native | unsupported                   | aggregated  | aggregated  | aggregated  | Daily reads summed; capped at 31 days; the window's rate categories are listed, not summed |

A refusal names the period kind, whether the provider serves that kind at all, and the kinds it can
serve instead; season totals are never substituted silently. Yahoo's hockey recent windows and
ranges are one batched request per day for every requested player reference (25 references at most),
run with bounded concurrency, so a 7-day window for 25 players is 7 upstream reads rather than 175.
A range that covers the league's declared season is served as the season series instead of daily
calls, and a window longer than the declared cap is refused with the cap and the alternative windows.

### What recent-form windows each league publishes

The league read carries `playerSearch` with `status`, `sorts`, `windows`, `games`, and a plain
`detail`. The
window list comes from a five-player rank sample read in the same request as the league settings,
not from a per-sport table, so a league that publishes a different set says so. `games` is derived
from whether a professional-game source covers the league, never from the sport or league name.

Live, read-only, against the owner's linked leagues on 2026-11-11, with the football and hockey
rows read back through the committed league read:

| Provider | Sport      | Windows the league published | What was verified                                                                                                                                 |
| -------- | ---------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yahoo    | hockey     | last 7, 14, 30 days          | All three came back as integer ranks and the pool order was exactly ascending that rank across three leagues.                                     |
| Yahoo    | football   | last 4 weeks                 | The four-week rank came back for every sampled player and the pool order was exactly ascending it (25, 28, 54, 55, 66, 68, 73, 77 on one sample). |
| Yahoo    | baseball   | not verified                 | No linked league. The reference puts it in the non-football pool ordered by a fourteen-day rank, a call shape rather than an observation here.    |
| Yahoo    | basketball | not verified                 | No linked league. The reference puts it in the non-football pool ordered by a fourteen-day rank, a call shape rather than an observation here.    |

Football left the seven-, fourteen-, and thirty-day rank values empty while still accepting those
orders: the rows came back in an order the published values did not explain, so those windows are not
offered. Its four-week token is accepted with the provider's four-week sort type; that sort type is
rejected for hockey, whose plain day tokens are enough. `biweekly` is accepted for hockey's
fourteen-day order and rejected for football's; `lastmonth` is accepted for a thirty-day order and
changes nothing. Those alternate sort types are not used, because the plain token already publishes
the value that orders the pool.

Not verified here: whether every football or hockey league publishes the same set (one football and
one hockey league were sampled for the capability), and any baseball or basketball window. The
AutoCoach reference splits its pool into football and everything else: its non-football request,
covering hockey, baseball, and basketball, uses `sort=AR_L14;sort_type=biweekly`, and its football
request uses `sort=AR_L4W;sort_type=last4weeks`. That is evidence of the reference's vocabulary, not
of today's provider response for baseball or basketball.

An aggregated group states its covered dates, its `daily_sum` method, and a `notAggregated` list for
categories the provider publishes as rates or percentages (Yahoo hockey goals against average and
save percentage): a rate is never summed across days, and an unpublished day stays null rather than
becoming zero.

A coverage entry has one of three states. `available` means the resource was read and verified. `unsupported` means the provider or league does not establish it, and the entry, or a typed group result beside it, carries the reason. `degraded` means a dependency could not be verified while the read still returned what does not depend on it: the entry names the failed field, the affected resource lists a bounded failure, and roster and matchup reads are not erased because league settings failed. A calendar that needs the scoring-week window reports the degraded dependency instead of inventing periods. A group that declares itself unsupported never also reports a period failure; the two statements would contradict each other.

## Transaction queue

Each team has one transaction queue. `propose_transactions` adds moves to that queue, or amends a
move in place when its item names the move's id, and returns the team's stored plan plus any
moves it refused. There is no separate plan identifier. Omitting the id appends a new move; naming
the id of a move changes that move instead of adding another. A move id that is not in the
owner's team queue is refused as `move_not_found`.

The input is one `team` and one or more `moves`. Each move names a `kind` (`free_agent_add`,
`waiver_claim`, `drop`, `stash`, or `activate`), the players to `adds` and `drops`, an optional
`reason`, and an optional `window`. A move adds one player, drops one player, or adds one and drops
one. A stash or activate names its one rostered player in `player` and no place: the server chooses
the reserve list the player's roster row makes them eligible for, or the active place. `window` is one
calendar date written `YYYY-MM-DD`, read in the league's own fantasy day; it becomes the move's send
day and the move starts saved. A move with no window is due today and starts undecided. The send day
is not the effective date: the league's own rule derives that from the send day. A one-player
add or waiver claim may name `fallbacks`, an ordered list of alternatives stored beside the move. If
the league does not award the claim, the first fallback becomes a straight add and runs through the
same dated projection and write path as any other add; a fallback that fails or is taken tries the
next. The queue accepts the same sealed player references as the rest of the surface; a reference
from another account or league is refused.

An add names no place and no reserve list. The server projects the team, decides whether the add
fits, and attaches the Roster fixes that make room, choosing the list itself. The fixes appear as a
group labelled `Roster fixes`, carry `fixesFor` naming the add, and run first when the add is
confirmed. When nothing can make room, the refusal states the fact and the cure in plain words. A
stash and an activate likewise name no place: the server places the player on the reserve list their
roster row makes them eligible for, or on an active place. The literal `slot_move` remains available
to the internal planner and to a person who chooses one deliberately; it is not part of the agent
contract.

The call reads current league, roster, player, and budget state once for the team, then validates the
new and changed moves together with the moves already stored and still open. An accepted move is
stored with its server position, effective date, validation, and claims. An amendment keeps the
move's queue position unless its run day changes; a new run day moves it in the plan and rechecks the
moves after it. A move that cannot run is not stored; it is
returned in `refused` with its position in the request, a code, and a plain sentence that names what
would make it valid. A refused move does not make the other accepted moves fail. A queue write
contacts no write endpoint and spends nothing. The response carries `confirmationCleared`: true when
the amend changed a confirmed move, which now waits for the owner to confirm it again; false when
the amend changed nothing and kept the confirmation.

`get_transaction_plan` reads one owned team's queue in order, grouped by run day, today first. Each
move carries its stored validation and the time it was checked, its send day (`runDay`), its effective
date, its decision, the actor and surface that decided it (`decidedBy` and `surface`), its
confirmation, and the check that carried it out once it has run. A confirmed future move also carries
`sendsAt`, the exact first hourly check on its send day. The day buckets are grouped by `runDay`, and
each states `groupedBy: "runDay"`. A decision reads `undecided`, `saved`, `now`, `confirmed`, or
`discarded`. `snapshot` says whether the places came from a live read, with its time and the coverage
it names, or from the most recent recorded check when the live read failed. `waiverBid` names the
league's bid shape: `published` with this team's remaining FAAB, or `bidless`. The read reports the
team's places as used, maximum, and free, and each reserve list by the league's own name with its
eligibility, capacity, occupancy, and free count. `addsPossible` counts open roster places now:
the free active places plus the free reserve places, not the league's weekly add allowance. A client
pacing adds uses `acquisitionUsage` instead. `canFree` names each player who can move to a reserve
list that accepts them now, with the list and the active place it frees; one entry per move the lists
have room for. `addsWithFixes` is `addsPossible` plus those freeable moves. `illegal`
names each blocker that makes the roster illegal, the fact that blocks it, and the plain cure,
including the drop that clears it; adds and drops wait until every blocker is cured. `nextCheckAt` is
the exact time of the next hourly check, at the 55 minute mark, so a client never computes it. A move
that ran carries `runAt` and the actor that started the run. Every move carries `status`, the one
lifecycle state its card and Earlier row both read. A confirmed later move carries its
confirmation and `sendsAt`, the exact check on its send day, and waits for that moment. A submitted claim instead carries `phase`: `with_league` while the
league decides, then `won` or `lost`. Its `attempts` list each claim and fallback tried, with the
outcome and the plain reason. `waiver` reports the league's own rule, type, and waiver days, so a
claim display says what the league publishes rather than inventing a processing time. A won claim is
done and no fallback runs; a lost claim runs its stored fallbacks as straight adds, and the group
ends `failed` with nothing waiting when every choice has failed. A group whose send day has not
arrived is confirmed as a whole, waits, and is sent on that day; it is never sent in part. A next-day
group confirmed today is sent today and takes effect tomorrow; scheduling it for tomorrow sends it
tomorrow and takes effect the day after. Each group says ready, blocked, ran in part, done, or failed, with the action that
landed, the action that failed, the actions that did not run, and a plain cure. The read uses stored
state and does not change the queue. A team the account does not own is reported as not found.

`discard_transaction_move` takes one `team`, one `move` id, and an optional `reason`. It marks
that move discarded, releases its claims, and leaves the plan and its other moves open. The optional
reason is returned with the result. A move that already ran cannot be discarded; it is returned in
`refused` with `move_not_open` and a sentence saying the move has ended. A move id from another
owner or team is refused as `move_not_found`.

`list_transaction_proposals` is the rolling move list across all owned teams. It accepts an optional
`team`, an optional `state` (`today`, `saved`, or `ended`), a `cursor`, and a `limit` from 1 to 50
(default 20). `today` includes moves due today or earlier, `saved` includes moves with a future run
day, and `ended` includes moves that ran, failed, were skipped, or are `with_league`. Discarded
moves are left out of the list and its counts. A submitted claim is never `today` and never counts as
open. The result is
grouped by day and team, with each move's decision, phase, attempts, confirmation, and run
provenance, `counts` for open, today, saved, and ended moves, and `teamCount` for the teams
represented. A page with more
moves carries a bound cursor; reuse with different arguments is refused as a mismatch. The read
writes nothing and contacts no provider.

Validation is a stored fact, not a new write. A queue move is `current`, `stale`, or `illegal`. A
stale move names why, such as the player leaving the pool, the player leaving the roster, a full
roster with no operation to open a place, a closed period, or a bid over the published balance. An
illegal roster names the player, the slot, and the move that would resolve it. A team whose state
cannot be read marks only its own moves. A saved move can be changed on the team page or by an MCP
amend until its run day. The page edit changes the run day; an MCP amend replaces the move's shape
and rechecks the whole queue. Neither edit runs the move, and changing a move's day clears its
confirmation. An add that needs a place gets a server-generated group labelled `Roster fixes`,
ordered before the move it funds; it is editable and discardable like any other move. A waiver
claim's bid shape comes from the league, not from whether the request carries a bid: a league that
publishes a balance and takes a bid refuses a bidless claim at save, amend, and read, naming the
accepted shape; a league that takes bidless claims refuses a bid. A move that read current stays
current while the team and league facts it was checked against are unchanged. An amend that changes
a confirmed move clears its confirmation and returns `confirmationCleared`; the page says the earlier
confirmation was cleared and shows the move waiting for confirmation again. An amend with no change
keeps the confirmation.

No MCP tool submits, executes, spends, or confirms. Confirmation is the signed-in owner's, on the
transactions page, and a saved move whose day arrives waits in Today until they decide it. The page
shows a group as one card that lists every move in it, with one control for the group. A today group's
control is `Run now`, with `Schedule` beside it to choose a later send day. A later group's control is
`Schedule for <date>` and stores the owner's decision, who made it, the surface, and the time. One card
carries one status in its header: `Needs your decision`, `Scheduled to run <date> at <time>`, `With
the league`, `Ran on schedule`, `Ran immediately`, `Partly ran`, `Blocked`, or `Failed`, and a
blocked or failed card also says what the person can do next. Every open card also states when it will
run and when it will take effect; both times are rendered in the reader's local zone. A submitted move
carries one provenance line, either `You submitted this on <date> at <time>` or `Scheduled on <date>
to run <date> at <time>`, apart from the run outcome. A group
whose moves were all submitted and have nothing left for the person, including a claim with the
league, moves into the earlier list instead of Today; a claim there reads `With the league`, then
`Claim won`, `Claim lost, fallback ran`, or `All choices failed`. The long explanation and the team's
places sit behind `Why these moves`. Only confirmed moves are sent, a saved move that is not due today
is left alone, and every move action proceeds independently; confirms for different teams run at the
same time and confirms for one team queue behind its own run. A confirmed later move is sent at
`sendsAt` on its day, through the same write path; a
run skips a team another run already claims and records a failed, pending, or unknown outcome rather
than retrying a write that may have applied.

Moves run in the server's stored order. A drop or slot move that another move depends on runs first;
a group runs whole, and a league that accepts one write and rejects a later one leaves the group that
ran in part, with each action's outcome recorded. A provider refusal keeps its exact wording on the
move and on the transactions page. A move that executed, was discarded, or can no longer change is
`ended` and appears in the earlier list, newest first, one page at a time. The queue keeps no expiry: a move stays until it ends, and a
team's queue is the stored record of what was proposed and what happened.
A failed call returns one coded failure rather than a bare internal error:

| Code                 | Meaning                                                                            |
| -------------------- | ---------------------------------------------------------------------------------- |
| `facts_unavailable`  | The league, roster, player pool, or budget could not be read; nothing was stored.  |
| `move_not_found`     | The move is no longer open, or does not belong to that team.                       |
| `team_not_found`     | The team is not available to this account.                                         |
| `run_in_progress`    | Another run holds the team's queue; nothing was changed.                           |
| `persistence_failed` | Stored state could not be read or written; nothing partial is presented as a plan. |

## Client onboarding and scopes

### Per-tool scopes

Every tool enforces one scope, and only that scope. Holding a scope no tool needs, or
lacking a scope a different tool needs, does not change whether a call succeeds.

| Tool                         | Required scope        |
| ---------------------------- | --------------------- |
| `list_connections`           | `fantasy:read`        |
| `start_connection`           | `fantasy:read`        |
| `list_teams`                 | `fantasy:read`        |
| `get_calendar`               | `fantasy:read`        |
| `get_league`                 | `fantasy:read`        |
| `get_rosters`                | `fantasy:read`        |
| `search_players`             | `fantasy:read`        |
| `get_players`                | `fantasy:read`        |
| `get_matchups`               | `fantasy:read`        |
| `get_team_summary`           | `fantasy:read`        |
| `get_lineup_outlook`         | `fantasy:read`        |
| `get_team_snapshot`          | `fantasy:read`        |
| `get_transactions`           | `fantasy:read`        |
| `list_transaction_proposals` | `fantasy:read`        |
| `get_pending_trade_offers`   | `fantasy:read`        |
| `get_lineup_runs`            | `fantasy:read`        |
| `submit_feedback`            | `fantasy:read`        |
| `list_feedback`              | `fantasy:read`        |
| `propose_transactions`       | `transactions:review` |
| `discard_transaction_move`   | `transactions:review` |
| `set_lineup`                 | `lineups:write`       |
| `set_team_automation`        | `teams:manage`        |
| `add_team_agent_note`        | `notes:write`         |

A scope-coverage test derives this table from the tool declarations, so a tool that omits a
scope fails the test suite instead of becoming an open endpoint.

Five resource scopes cover the surface, and each exists because a tool needs exactly that risk:

- `fantasy:read` is one read scope over everything the owner owns. Reading a connection and
  reading a team are the same act of reading the owner's own data, so they are not separate
  scopes. It also covers a lineup run's status, because a run read is a read, and feedback
  submission and read-back, because reporting a problem must stay possible under the scope every
  client holds and it writes only the acting account's own report.
- `transactions:review` stages moves into a team queue. It writes nothing to the provider and
  submits nothing.
- `lineups:write` is the roster mutation: `set_lineup` and only `set_lineup`. A lineup change and
  a transaction submission are not the same risk, so they are not the same scope.
- `teams:manage` changes team-level state the owner keeps in Lineupgrade: automation enrollment,
  pause, and resume, and the owner note on the team page. It never contacts the provider.
- `notes:write` appends agent notes to a team the account owns. Each note records the authenticated
  client that wrote it and the time it was written; notes are append-only, and none of them changes
  the owner's note, a lineup, an automation setting, or a transaction.

`submit_feedback` and `list_feedback` require `fantasy:read` rather than a manage grant.
Submission creates only the acting account's own report under the same rate limits and owner
scoping as before, and it is the channel for reporting the scope problem itself, so it cannot sit
behind a scope the client cannot request. Read-back follows submission for the same reason: a
submitter that cannot read its own report's status cannot confirm the report was received or
resolved. Both are owner-filtered, so neither widens access to another account's reports. There is
no tool that changes a report's status; a report closes when the work lands, as the Feedback
behavior section states.

### Retired scope names

Two earlier scope names are gone. A retired name that has a successor is **accepted but never
advertised**: a token or authorization request that carries one is resolved to the current scope at
the enforcement boundary, and neither discovery document nor the onboarding baseline names one. A
new client registration may ask for one, and the registration records it as a capability beside the
current scopes.

| Retired name       | Accepted as    | Why it went                                                                                                             |
| ------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `connections:read` | `fantasy:read` | Reading a connection and reading a team are the same act of reading the owner's own data.                               |
| `feedback:manage`  | none           | The feedback surface is submit-and-read only. A token that still holds it keeps working for every other scope it holds. |

`connections:read` is accepted in a token's `scope` claim, in an authorization request, at dynamic
client registration, and on the consent screen; the consent screen shows the description of the
scope it resolves to. A stored client registration keeps the scopes it was granted, so a client
that still requests `connections:read` receives a token whose claim names that scope and every read
tool answers it.
`feedback:manage` has no successor: no tool requires it, and the authorization server no longer
grants it, so a new registration cannot request it.

### First authorization

Request this minimal baseline first:

```text
fantasy:read offline_access
```

It reads connections, teams, leagues, players, matchups, transaction history, and lineup-run
status, submits and reads back feedback, and buys a refresh token. Every other tool answers `403
insufficient_scope` naming the one scope it needs; authorize again for that scope and keep the
existing grant. The complete authorization-server set is
`fantasy:read transactions:review lineups:write teams:manage notes:write offline_access`.
A client platform that refuses `teams:manage` or `transactions:review` still reads, submits
feedback, and runs the tools it was granted.

An unauthenticated request gets `401` with the protected-resource metadata link and a `scope`
naming only what the request needs: the called tool's scope for `tools/call`, and the baseline
above for a request that names no tool (`initialize`, `tools/list`). The body repeats the
plain-language remedy and never asks for the whole advertised set. A `403` names the called tool's
missing scope in both the `WWW-Authenticate` challenge and the body. `server/discover` answers
without a token and publishes only the product name, supported protocol versions, and
capabilities.

### Adding a scope

Scope enforcement is per tool, so a token issued before a new scope existed keeps working for
every tool whose scope it already holds; only a tool that declares the new scope answers `403`.
Adding a scope is an additive change to the advertised set, not a grant reset. Dynamic
registration records the advertised set and each accepted retired name as a client's capability
ceiling, and the application widens a stored dynamic registration that predates a newly advertised
scope, so an existing client can step up without re-registering. An authorization grant remains
exactly the scope the authorize request asks for.

A client that requests a newly advertised scope and receives `invalid_scope` is hitting a stored
registration ceiling, not a metadata cache: the authorization server validates the request
against the scopes persisted when the client registered, and Client ID Metadata Document clients
refresh that record from their own document on every authorization. The step-up failure reported
against the earlier seven-scope request was this ceiling, amplified by the old `401` telling the
client to request the whole set in one authorization. That seven-scope request was also the
friction the smaller set removes: a client that holds a subset now holds the read scope that
covers every read.

### Manage-scope connection failure (2026-10-29 investigation)

Status note: the feedback surface is submit-and-read only, so `feedback:manage` is retired. The
investigation below is the record of what was tested at the time; `teams:manage` is still advertised.

A client reported that a connect flow asking for `teams:manage` and `feedback:manage` reached the
hosted consent page and then failed with a generic error that named no scope. The investigation did
not reproduce a rejection anywhere on our side, and no scope path refuses either manage scope:

- Both scopes are in `resourceScopes`, so authorization-server metadata, protected-resource metadata,
  and the consent page's own list all carry them.
- A fresh dynamic registration against the deployed origin stores the full seven-scope set as the
  client ceiling, and `/authorize` with `teams:manage feedback:manage` — alone and beside the read
  scopes — answers `302` to the sign-in step, which is past client-scope validation, resource policy,
  and PKCE checks. A rejected scope would instead answer `invalid_scope` naming it.
- The consent path was exercised end to end against a local instance with a signed-in session: the
  full seven-scope request produced the consent page and its confirm step returned a signed redirect
  with an authorization code.
- The delegated table in `BetterAuthAdapter` resolves a request's scopes from the same advertised
  array, and the `/mcp` resource row is seeded with no scope allowlist (`insertOnly` seeding never
  rewrites one), so a resource policy is not dropping the manage scopes.

What remains is on the client side, and telling the two candidates apart needs one observation we do
not have: whether the failing client registers dynamically or as a Client ID Metadata Document
client, and what its own `scope`/`scopes_supported` declares. A Client ID Metadata Document that
omits the manage scopes produces exactly this shape — consent renders, then the authorization fails
— with the error travelling to the client's redirect rather than to our page.

Two honest limits are ours and are recorded rather than silently fixed: the consent page's invalid
state says only that the request is invalid, and the confirm step maps any failure to "we couldn't
confirm your decision". Either could be made to render the authorization server's own `error` and
`error_description` where it supplies them, which would turn a generic failure into a named one. That
is a diagnostics improvement, not a scope fix, so it waits for evidence that a real client still
fails after the client-side questions below are answered.

**Next step.** Ask the reported client for the failing authorization URL's `error` and
`error_description`, whether it uses a metadata document, and that document's declared scopes. If a
metadata document omits either manage scope, the fix belongs in the client; if the error names a
scope while our metadata advertises it, the mismatch is ours and the stored registration is the first
place to look.

### Discovery documents

Authorization-server metadata publishes all six scopes above. Protected-resource metadata
publishes the five resource scopes and omits `offline_access`. That difference is deliberate:
[RFC 9728 §2](https://www.rfc-editor.org/rfc/rfc9728#section-2) defines protected-resource
`scopes_supported` as the scope values used to request access to that resource, while
[OpenID Connect Core §11](https://openid.net/specs/openid-connect-core-1_0.html#OfflineAccess)
defines `offline_access` as a request to the authorization server for a refresh token, not an
access right on the resource. A test pins both lists and this single difference.

Access tokens last five minutes; refresh tokens last 30 days from issue or last rotation. The
refresh grant rotates on every use. A client must request `offline_access` on the first
authorization and persist each returned `refresh_token`; a rotated-out token is accepted for five
minutes so a retried refresh can recover, then reuse is treated as replay and revokes the whole
grant for that client and person. A client that keeps reusing an already-rotated token therefore
loses the connection at its next renewal and must authorize again. The full request and response
shape, including the public-client refresh with no secret, is in the
[client setup](../../README.md#token-lifetime-and-renewal).

A deployment, a restart, and a signing-key rotation do not invalidate an access token or revoke a
grant. Signing keys and grants are persisted in the service database: the signing key stays in the
`jwks` table and a rotated key is added beside it, so a token signed before a rotation still verifies
after it. The round-3 deploy on 2026-10-28 accepted a pre-deploy access token and then a pre-deploy
refresh token, which rotated normally. The 2026-11-17 audit found the single 2026-10-25 EdDSA key and
every refresh row intact across the deploys of 16 and 17 November. What does strand a client is
renewal, not invalidation: the web service scales to zero, so the first token request after an idle
night or a long gap lands on a cold instance and can take longer than a client's request timeout. A
client whose refresh aborts, or that calls a tool before its refreshed token is stored, sees a 401 on
a grant that is still alive. Persist the rotated token before using the new access token.

`server/discover` reports the grant in `_meta["lineupgrade/grant"]`:
`accessTokenLifetimeSeconds` and `refreshTokenGrantSupported`, and when the request carries a bearer
token an `accessToken` of `{status: "active", expiresAt, expiresInSeconds}` for a token the server
still accepts or `{status: "rejected"}` for one it refuses. A client can read that before its first
authenticated call, refresh while it still has time, and retry a refresh that timed out. A 401 on a
request that presented a bearer token carries `error="invalid_token"` in `WWW-Authenticate` and the
body. The body adds `error_code: "token_expired"` when the token is expired, and
`error_code: "token_invalid"` when it is invalid for another reason; the 401 without an error code
means "authorize".

Invalid `tools/call` arguments return HTTP 400 with JSON-RPC `-32602` and name the offending field
path, for example `Invalid tool arguments: Expected a value greater than or equal to 1 at
["limit"]`; `error.data.field` repeats the path. Optional feedback context fields that the published JSON
schema marks nullable accept `null`, which is normalized to absent before the service sees it.

Complete first-request examples, header and `_meta` requirements, and the registration fallback
are in the [client setup](../../README.md#connecting-an-mcp-client).

## Client acceptance

Use actual hosted Muse with a harmless read first: discovery, OAuth/consent, correct scopes, egress, an access-token expiry followed by a public-client refresh rather than a reconnect, structured/text output, continuation use, and bounded-run waiting. The hosted browser runs on our origin, so the client only needs to authorize MCP.

The shared scope check is `bun run mcp:accept`. Its local flow starts a disposable stack and proves discovery, dynamic registration, PKCE, browser sign-in and consent, the full advertised grant, the onboarding baseline, and a legacy grant minted with a retired scope name, with a per-tool table for each. Its provided-token mode checks a deployed origin's metadata, 401 baseline, and per-tool enforcement for the token's scopes without writing. Each tool's required scope comes from the server's own unauthenticated 401 challenge, so the command cannot drift from the declaration the handler enforces. The local flow registers a fresh dynamic client per modern grant; the legacy grant authorizes through the client whose own metadata document still asks for the retired name, which is how a grant minted before the rename looks. See [MCP proof](../../.agents/skills/verify-app/references/mcp.md) for both modes and the report.

OpenCode is a possible fallback after an actual test. Pi compatibility can improve later; retain the starter's stateless/serverless transport rather than adding a legacy/stateful branch.

Acceptance requires actual protocol tests, not only direct handlers. Preserve Effect-free browser/universal runtime contracts and request-scoped identity across simultaneous users.
