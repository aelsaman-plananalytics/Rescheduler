# Design decisions

Running log of decisions that aren't obvious from [development-phases.md](development-phases.md) or [architecture.md](architecture.md) alone - what was decided, why, and what it rules out.

## 1. It is a viewer: the XER is read-only, nothing is ever written back

A move is applied in memory and shown as a diff. The tool never produces or modifies an XER for re-import into P6 - that is ruled out, not parked.

**Why:** the value is seeing the impact of a change. Changes to the programme itself are made in P6, by the planner.

## 2. P6's own stored results are the test oracle

A scheduled XER already holds P6's early/late dates and float in TASK. Every fixture is re-scheduled unchanged and compared against those values.

**Why:** "looks right" is not a test. Matching P6 to the hour on real programmes is.

## 3. Real client programmes are never committed

They live in `backend/tests/fixtures/private/` (gitignored). Committed fixtures are synthetic.

## 4. Features missing from the real fixture are built from the format and known P6 behaviour

The fixture (Programme A, P6 v22.12) has one calendar, no LOE / WBS summary, no hard constraints, no resources, no negative float. These are still implemented, since other people's programmes will contain them, from the XER format and documented P6 behaviour, and covered with synthetic fixtures. No further real test programmes are coming.

## 5. Exact P6 behaviour

The scheduler does what P6's Schedule (F9) does, same results. Any edit P6 allows a planner (constraints including mandatory, durations, logic and lags, progress) is a valid move, followed by a full reschedule. Negative float is produced where P6 would produce it.

## 6. Standalone

Not part of Gantt-Viewer. No accounts, database or auth.

## 7. Logic stays lean on lags

Any schedule logic proposed in tests, synthetic fixtures or examples uses lags sparingly, and prefers restructuring the logic over inserting a lag.

**Why:** heavy lag use is poor planning practice - it hides real sequencing in a number that no one can audit. The scheduler must of course calculate lags exactly as P6 does, including the 22 in the Programme A fixture; this is about what the project's own example logic looks like, not about what it supports.

## 8. Parsing patterns are ported from Gantt-Viewer, not imported from it

Gantt-Viewer (the other XER app in this workspace) is a reference, not a dependency. Its generic `%T`/`%F`/`%R` tokenizer pattern - read each table's own `%F` header, never assume column order - and its per-file encoding rule (UTF-8 first, cp1252 on decode error) are reimplemented here. Nothing is imported, and nothing else carries over.

**Why:** the two apps want different things from the same file. Gantt-Viewer draws bars on a day scale, so it converts hours to days at a hardcoded 8h/day and parses P6 timestamps to a date, discarding the time. Both are wrong here: this project keeps work hours throughout, needs the hour to tell an 08:00 start milestone from a 16:00 finish milestone, and cannot assume 8h/day for any calendar but the one it happens to be reading. Its relationship parser also keys on `task_code` and drops links whose far end is absent, which a CPM pass cannot do - external links have to survive.

Its line-oriented tokenizer additionally cannot read `clndr_data`, which Gantt-Viewer never parses. See [xer-format.md](xer-format.md).

## 9. The tokenizer accumulates multi-line `%R` records rather than assuming one line is one row

A `%R` record is read until the next `%T` / `%F` / `%R` / `%E` marker, and the intervening physical lines are joined back together with newlines intact.

**Why:** `CALENDAR.clndr_data` is a single field holding P6's nested-bracket blob, and some exports write it across many lines. A line-oriented reader keeps only the first fragment, pads the rest of the row with empty strings, and yields a calendar that looks like a valid row while having lost its work week and every exception - which a scheduler would then use to produce confidently wrong dates. This is the one parsing failure here that is silent rather than loud, so it is handled at the tokenizer rather than patched later.

The Programme A export happens to write `clndr_data` on one line, so it does not exercise this at all. `sample_minimal.xer` does, deliberately.

**What it rules out:** reusing Gantt-Viewer's tokenizer as-is. It is line-oriented, which is correct for an app that never parses calendars.

## 10. P6's stored results live on a separate object from the activity's inputs

`Activity` carries what the scheduler may read. `Activity.p6` (a `P6Result`) carries P6's early/late dates, total and free float, and driving-path flags.

**Why:** those stored values are the test oracle (decision 2). If they sat alongside the inputs, a forward pass could read `early_start_date` - the very number it is supposed to be deriving - and the validation in Phase 4 would pass by construction. Separating them makes that mistake visible in the code rather than invisible in the results.

## 11. Scheduling options are read from SCHEDOPTIONS first, PROJECT second, documented defaults last

A non-blank value in SCHEDOPTIONS wins; otherwise the same-named PROJECT column is used; otherwise the default on `ScheduleOptions`.

**Why:** in the Programme A export PROJECT's `%F` header carries no `sched_*` column at all beyond `sched_wbs_heir_type`, so a reader that starts from PROJECT finds nothing and silently schedules on defaults - progress override instead of retained logic, start float instead of finish float, the wrong lag calendar. Other exports do populate the PROJECT columns, so this is a precedence order rather than a hard requirement on either table.

## 12. External relationships are kept; relationships whose successor is absent are dropped

A TASKPRED row whose `pred_proj_id` differs from its `proj_id` is parsed and flagged `is_external`. A row whose *successor* is not in the file is dropped.

**Why:** an external predecessor is a real constraint whose far end is simply not in a single-project export - the successor's `external_early_start_date` / `external_late_end_date` stand in for it per `sched_outer_depend_type`, so discarding the row would silently loosen the schedule. A row whose successor is absent, by contrast, has nothing in this file to constrain.

Programme A contains no external links, so this is covered by `sample_minimal.xer` alone.

## 13. A blank cell is not zero

`None` and `0.0` are kept distinct throughout the parsed model.

**Why:** in TASK they mean opposite things. A complete activity carries no `total_float_hr_cnt` at all; a critical one carries `0`. Coercing blank to zero would turn all 189 complete activities in Programme A into critical ones, and Phase 4 would be validating float against 432 activities when only 243 have a stored value to validate against.

## 14. The calendar engine is validated against P6's stored results before any CPM pass exists

Phase 2 is tested against the real programme, not only synthetic fixtures, by exploiting a constraint P6's own output already satisfies: for every unfinished activity, the working hours between P6's early start and early finish must equal P6's remaining duration, measured on P6's calendar.

That holds for all 243 unfinished activities in Programme A, and so do three further checks - adding the remaining duration to the early start reproduces the early finish, subtracting it reproduces the early start, and the late dates span the same duration.

**Why:** waiting for Phase 4 to find out whether the calendar is right would mean debugging the calendar and the CPM pass together, through each other. This isolates it: 303 exceptions, the Excel epoch, the work week and the boundary convention are all exercised against real data with no scheduler in the way.

A fourth check falls out of the same data: total float equals the working hours between early finish and late finish, on the activity's own calendar. That confirms `FT_FF` finish float is what the file actually contains, rather than taking the SCHEDOPTIONS value on trust.

## 15. Work that exactly fills a shift ends at the shift's end, not at the next shift's start

`add_work_hours(Monday 08:00, 8)` returns Monday 16:00. Moving to the next working instant is a separate operation, `next_working_start()`, which turns Monday 16:00 into Tuesday 08:00.

**Why:** both are needed and they are not the same question. An activity finishing at 16:00 and its FS successor starting at 08:00 the next morning are the same instant in work-hour terms but different timestamps, and P6 writes both. Collapsing them into one function puts every finish in the programme out by a shift. Keeping them apart is also what makes the 243-activity check in decision 14 pass exactly rather than approximately.

## 16. A finish milestone does not always sit at the end of a work period

The shorthand in the first draft of `p6-scheduling.md` - start milestones at 08:00, finish milestones at 16:00 - is wrong, and the fixture says so. Of the 44 unfinished finish milestones in Programme A, 25 sit at a shift end, 11 sit on a `CS_MEOA` constraint date carrying its own time of day, and 8 sit at the first working instant after the data date. None are unexplained.

**Why it matters:** a forward pass that normalises every finish milestone onto a shift end would move 17 activities in this programme. The rule is that a finish milestone sits where its driver puts it; a shift end is simply the most common driver, not the definition.

Found by writing the test against the documented behaviour and letting the fixture overrule it, per the standing instruction in `p6-scheduling.md`. The document has been corrected.

## 17. clndr_data nodes are separated by 0x7F in the Programme A export, not newlines

The parser treats `0x7F` as whitespace alongside the usual characters.

**Why:** `str.isspace()` is False for `0x7F` and `.strip()` leaves it in place, so a parser written against "some exports have line breaks in here" still fails on this file - and fails by producing an empty or malformed work week rather than by raising. The real separator was found by looking at the bytes rather than trusting the earlier note, which had recorded only that the field contained no `\n`.

## 18. The forward pass normalises a task's start, but not a finish milestone's

Three rules, each measured against Programme A rather than reasoned out:

- **An activity with remaining duration starts at the beginning of a work period and finishes at the end of one.** All 196 of them in Programme A start at 08:00 and finish at 16:00, without exception.
- **A zero-duration finish milestone sits on its driver's instant and is not advanced.** It is the only thing in the programme that starts at a shift end: all 27 activities whose early start is stored at 16:00 are zero-duration finish milestones, as are the 14 that take a predecessor's finish unnormalised.
- **An FS successor with duration starts at the next working start after its driver**, which is the next morning when the driver finishes at a shift end.

So a task driven by a predecessor finishing Monday 16:00 starts Tuesday 08:00, while a finish milestone driven by the same predecessor stays at Monday 16:00.

**Why:** these are the same instant in work-hour terms, so no amount of reasoning picks between them - only the file does. Applying `next_working_start` to everything moves 27 milestones; applying it to nothing puts 163 task starts out by a shift.

## 19. A completed predecessor drives from its actual finish, not its early finish

P6 writes the data date into `early_end_date` for completed activities. PA-1860 finished on 2026-08-21 16:00 and carries an early finish of 2026-12-01 00:00, which is simply the data date at midnight.

**Why:** driving an FS link from that field puts the successor two weeks late - it was the one mismatch in 178 when the rule above was first checked. For any predecessor whose status is `TK_Complete`, the driving finish is `act_end_date`. The early dates of completed work are not scheduling inputs at all, and midnight is not a working instant in any calendar in the file.

With both rules in place, the stored early start is reproduced for all 178 not-started activities whose predecessors are FS, internal and unconstrained.

## 20. The backward pass has its own boundary convention, and it is the mirror of the forward one

A late finish is `previous_working_finish` of what the successors allow, never `next_working_start`. A successor whose late start is Monday 08:00 is driven by a predecessor finishing Friday 16:00, not Monday 08:00.

And the milestone exception mirrors too: decision 18 lets a *finish* milestone sit at a shift end going forwards, and the backward pass lets a *start* milestone sit at a shift start rather than pulling it back to the previous evening.

**Why:** running late dates through the forward normaliser put 207 of the 243 late finishes in Programme A out by one shift, while leaving the early dates perfect - the failure is invisible from the forward pass alone. The two functions were already written as mirrors in Phase 2 (decision 15); the mistake was calling the wrong one, which is exactly the trap that decision warned about.

## 21. A lag stops binding once the event it measures to has happened

In the backward pass, a lag on an FS or SS link into a successor that has already started is dropped. A lag on an FF or SF link is not.

PA-270 has an SS successor, PA-470, with 80 hours of lag. PA-470 has started, so "may begin 80 hours after PA-270 begins" is now historical fact, and P6 caps PA-270's late start at PA-470's late start with nothing subtracted. PA-1900 has an FF successor, PA-450, with 40 hours of lag. PA-450 is also in progress - but it has not *finished*, so the gap between the two finishes still binds and P6 does subtract it.

**Why:** the rule is about which end of the successor the relationship drives, not about whether the successor has started. The broader version was tried first, and it fixed PA-270 while breaking PA-1900. A completed successor never reaches this code; the backward pass skips it.

Two activities in one programme is thin evidence. The rule is principled rather than fitted, which is why it stands, but a fixture with more in-progress work should be made to confirm it.

## 22. Circular logic is refused, not iterated around

The pass sorts the network topologically and raises `CircularLogicError`, naming the activities in the loop. It does not sweep repeatedly until the dates stop moving.

**Why:** both approaches agree on an acyclic network, so the choice only matters when there is a loop - and there the repeat-until-stable form either fails to terminate or quietly settles on dates that mean nothing. P6 reports circular logic and declines to schedule. For a what-if tool the silent version is the worse failure: the user moves an activity, gets a plausible set of dates back, and nothing says the answer is meaningless.

## 23. A move is an input change, and the diff invents nothing

Dragging an activity writes a constraint onto a *copy* of the programme and re-runs the same pass that is validated against P6. The diff only reads two finished schedules; there is no scheduling logic anywhere outside `scheduler.py`.

**Why:** the goal is to behave exactly as P6 does, and the pass is the only part that has been proved to. Any date arithmetic living in the move or the diff would be a second, unvalidated scheduler - and it would be the one producing the numbers the user actually reads. Keeping those layers inert means every date in a diff came out of the pass that matches P6 on 243 activities.

A move never edits the programme it is given, because the baseline has to stay schedulable to compare against.

## 24. A drag is a soft start constraint by default

`CS_MSOA` (start on or after), with the constraint type a parameter so a caller can ask for `CS_MANDSTART` instead.

**Why:** a soft constraint bends around the logic; a mandatory one overrides it and can drive the programme negative. Dragging a bar should mean the first unless the user says otherwise - the second is a deliberate act with consequences that need showing.

The consequences are real. A `CS_MANDSTART` on the last activity of a three-activity chain pulls it in front of its own predecessors, drives all three negative, and makes the *completion date improve*, because the constrained activity is no longer the last thing to finish. A diff that reported the slip without the negative float would be actively misleading, which is why it carries both.

**What this does not rest on:** which constraint P6 itself writes when a planner drags a bar in the Gantt chart. The XER records constraints that exist, not how they were created, so a single exported file cannot settle it. Two exports of the same programme - one before a change made in P6, one after - would.

## 25. An imported programme is held in memory and nowhere else

The API keeps a bounded number of imported programmes in a process-local store, and writes nothing to disk.

**Why:** the subject matter is real client programmes. The tool is a read-only viewer run locally, so an import is a working session rather than a record, and the safest place for a client's schedule is a place it never gets written to. The cap exists so a long session importing one file after another cannot grow without limit; the oldest is dropped first.

The store holds the baseline schedule alongside the programme, so a move always starts from the original rather than compounding on the previous move.

## 26. A drag names a day; the constraint it becomes names an instant

The pass honours a constraint date exactly as written, time of day included - that is what puts the eleven `CS_MEOA` milestones in Programme A where P6 puts them, and it must not change. But a user dropping a bar picks a day, and a constraint at midnight on a Sunday would hold an activity to a moment no work can happen in.

So the gesture is resolved in `moves.py`, where a move is interpreted: forward to the first working instant for a start drag, back to the last one for a finish drag, on the activity's own calendar. `snap_to_working_time=False` turns it off for a caller supplying a precise datetime.

**Why there:** translating a gesture is part of what a move means. Doing it in the pass would change how constraints read from the file behave; doing it in the UI would put calendar arithmetic in the browser, where there is no calendar.

This is a decision about what a drag means, not a claim about what P6 does with a constraint date that falls in non-working time. That remains unverified.

## 27. An improvement bought with negative float is not shown as an improvement

The impact headline is red whenever anything has gone negative, whatever the completion date did.

**Why:** a mandatory constraint can pull the last activity in front of its own predecessors. The programme then *finishes earlier on paper* while being unbuildable - moving PA-3530 to a mandatory February date shortens Programme A by five days and drives two activities negative. A green "5 days earlier" on that result would be the single most misleading thing the tool could say, so the diff reports the slip and the negative float together and colours the headline for the worse of the two.

## 28. P6 drives a start-to-start link from the predecessor's actual start, with sched_lag_early_start_flag set

Programme A sets `sched_lag_early_start_flag=Y`, carries five SS links whose predecessor has already started, and the lags on them run from 80 to 232 hours. Driving those links from the predecessor's **actual** start reproduces P6 on all 243 unfinished activities. Driving them from the early start instead puts 15 activities wrong.

**Why this is written down:** the flag reads as "calculate start-to-start lag from the early start", and that reading is measurably not what happens here. The behaviour was already correct before the flag was noticed, which is the only reason it was never a bug.

It was found by the support checker warning about it. The warning was wrong - the first thing that check did was flag working, verified code - and the useful part was investigating it rather than believing it. The flag is now deliberately not checked, and what it does govern is unknown.

## 29. The tool says what it cannot do, before the dates are read

Every import is checked against what is actually implemented, and anything unsupported or unverified is reported with the programme rather than discovered later.

**Why:** a schedule this tool gets wrong looks exactly like one it gets right. There is no cue in a set of dates that says the LOE activities were never scheduled. Coverage gaps are acceptable in a simple engine; silent ones are not, and the silence was the real defect rather than any individual missing feature.

Two severities, because the difference is real: `unsupported` means the numbers will be wrong, `unverified` means implemented but never compared against P6's own output. Programme A reports neither, which is the check's own regression test - if it ever reports something, either the checker has become too eager or the engine has stopped covering the one programme it is known to match.

Importing is not refused. A programme with two stray LOE activities among four hundred is still worth looking at, as long as the two are named.

## 30. Criticality follows critical_path_type, and the longest path is always computed

`CT_LongestPath` walks back from the project finish through driving relationships; `CT_TotFloat` compares total float against `critical_drtn_hr_cnt`. The longest path is computed either way and kept on the schedule.

**Why always:** it costs almost nothing - the forward pass already knows which predecessor won - and it means the two definitions can be compared on any programme rather than only on one configured for longest path. They are genuinely different questions. Raise the float threshold to two days on a programme with a two-day-float branch and total float calls that branch critical while the longest path does not, because it is not what sets the end date.

The walk stops at an activity pinned by a constraint or sitting at the data date, since neither is driven by anything upstream.

On Programme A the two agree exactly, and both match the activities P6 flags with `driving_path_flag`. That is a real check on the walk - a broken one would return a wildly different set - but it does not tell the two definitions apart, because this programme is one where they coincide.

## 31. The change report is the deliverable, and it carries its own caveats

The impact panel is a preview; the report is a document. It names the programme, the data date, when it was prepared, what was changed and on what basis, because the person reading it will not have the tool in front of them.

**Why a printed document rather than a generated file:** the browser's own print-to-PDF produces it, so there is no PDF library in the stack and no second rendering path to keep in step with the screen. A print stylesheet removes the application around it and the document is the page.

**What it must carry:** everything `limitations.py` found, reproduced in full under "Basis of this report". A report that goes into a claim or a client meeting is a far worse place for a silent error than a panel on screen - the panel is read by the person who made the change and knows what they did, the document is read by someone who does not. Anything the tool could not account for is stated in the document itself rather than left behind in the session that produced it.

It also states that the programme of record is unchanged and no schedule file has been modified, which follows from decision 1 and is the first thing a recipient would otherwise have to ask.

## 32. The report's own tests needed a DOM

`@testing-library/react` and jsdom were added for this and nothing else.

**Why it was worth the dependencies:** the section of the report that matters most is the one that could not be seen in a browser. Programme A reports no limitations, so "Not accounted for" never renders against the one real programme available - and that section is precisely what stops a confidently wrong document reaching a client. A component test is the only way to exercise it, along with the negative-float wording on a change that breaks the programme.

## 33. The views show the programme as rescheduled, not the baseline

Importing returns the baseline; a move returns only a diff. Neither on its own is what the user is looking at, so the two are composed in `rescheduled.ts` and both the table and the chart draw from the result.

**Why it matters:** before this, running a move left the activity list showing pre-move dates while the impact panel described the change. Every figure on screen was correct and the screen as a whole said something false - the same failure as colouring a negative-float result green, and found the same way, by looking at it rather than at the tests.

The selection is now held as an id rather than an activity object, because an object captured from the list goes stale the moment a change is run, and a stale date presented as current is precisely what this tool exists to prevent.

The move panel still works from **baseline** dates, because the server applies every move to the baseline rather than stacking it on the last one. Showing it the composed view would invite a move relative to a state the server is about to discard.

## 34. The Gantt exists for the comparison, not for the bars

Each activity draws where it is now; anything the change moved also draws a hollow bar where it was.

**Why build one at all:** a chart of current dates is something P6 already does better. What P6 cannot show is this programme against the same programme after a proposed change, and that is the whole point of the tool. The legend only appears once there is something to compare.

Two things the chart makes visible that a table does not. A bar that lengthens without its duration changing is work spanning a shutdown - moving PA-3530 from 15 November to 20 December stretches it across Christmas and costs 25 days rather than the five the drag suggests. And the span of the whole programme, which is how you see that a change has pushed work past a date that matters.

The chart opens on the data date rather than at the left edge: the scale runs from the earliest actual start in the programme, which on a part-built job is months of finished work with nothing drawn in it.

## 35. Changes apply together, in one pass

The API takes the whole set and schedules once. It does not apply one move, reschedule, apply the next, reschedule again.

**Why:** a change event is a set of things that happen, not a sequence of reschedules. Applying moves one at a time would answer a different question, and the answer would depend on the order they were entered - which is nothing to do with the programme.

The client sends the entire set on every call rather than adding to what went before, so removing a change needs no separate endpoint and the server holds no per-session edit state. The baseline is never touched, so each set is applied to the original rather than compounding on the last.

## 36. One change per activity, and two is refused rather than resolved

`apply_moves` raises if an activity appears twice.

**Why:** two dates for one activity is not a change set, it is a mistake. Keeping the last silently would discard the other without saying which, and there is no reading of "move this to March and also to June" worth guessing at. The panel that builds the set edits an activity's existing change rather than adding a second, so the refusal should never be reached from the UI - it is there for everything that is not the UI.

## 37. What the user changed is marked apart from what moved as a result

Activities carrying a change are marked in both views; the rest simply show their new dates.

**Why:** with one move the distinction is obvious, because only one thing was dragged. With several it stops being obvious, and "this activity moved" and "I moved this activity" are different claims. The report keeps them apart too - *activities changed directly* sits above *activities whose dates moved* in the summary, and on the set that was tested the first was two and the second was nine.

## 38. A change can be a date, a duration, or both - so it is an edit, not a move

`DateMove` became `Edit`, `apply_moves` became `apply_edits`, and the API takes `edits` rather than `moves`.

**Why rename rather than add a field:** "moves" carrying a duration change would be a name that lies, and the cost of that is paid later by whoever reads it. The rename is mechanical and the concept genuinely changed.

**Why both in one edit:** shortening an activity and pulling it forward is one change to the programme, not two. Keeping them separate would also collide with one-change-per-activity (decision 36) - the user would have to choose which half to express.

Duration needed no new scheduling. The pass already reads `remain_drtn_hr_cnt`; an edit simply writes a different one. The original duration follows on work that has not started, which is what P6 does, and is left alone once it has - at that point the original is history and only the remainder is a scheduling input.

## 39. Days in, hours out, on the activity's own calendar

Durations are typed in days and stored in hours, converted using the calendar the activity actually uses - so `ActivityOut` carries its own `hours_per_day` rather than the project's.

**Why not the project's:** five days means forty hours on an eight-hour calendar and sixty on a twelve-hour one. Programme A has a single calendar so the two can never disagree there, which is exactly the kind of place a wrong assumption would sit undetected until a programme with two calendars arrived.

## 40. A four-hour activity frees up the afternoon

Shortening an activity to half a day lets its FS successor start at noon, not the next morning.

**Why this is written down:** the test asserting otherwise was written first, from the shift-end rule in decision 18, and it was wrong. That rule sends a successor to 08:00 when the predecessor finishes at a shift *end* - because no work remains that day. Noon is ordinary working time, so the successor picks up there and the whole chain comes in by half a day. The rule is about where work can begin, not about days.

## 41. A link is keyed by both ends and its type

`(predecessor, successor, type)` identifies a relationship, not the pair alone.

**Why:** P6 lets one pair carry two relationships of different types - the FS-and-FF ladder - and Programme A has five such pairs. Keying on the pair would make cutting one of them ambiguous and adding the second impossible. There are no duplicate triples in the fixture and no self-links, so the triple is a real key.

Link changes sit beside activity edits in the same change set rather than inside them, because a link has two ends and an edit is keyed by one activity. They go through the same call and the same single reschedule.

## 42. The engine does not police cycles; the pass does

`apply_edits` will happily add a link that closes a loop. The scheduler then refuses the network and names it.

**Why:** the pass has the whole network in front of it and already does this. Checking in the edit layer would duplicate the work with less information, and would have to answer the same question twice for a set that adds several links at once.

This path was written and tested in Phase 3 and could not be reached from the UI until links could be edited. Reaching it found a bug in it (decision 43).

## 43. Walk backwards to find a loop

`_find_cycle` follows predecessors, not successors.

**Why:** the guarantee runs backwards. A node is left over after the topological sort precisely because it still has an unprocessed predecessor, and that predecessor is left over too - so stepping to a stuck predecessor always succeeds, and in a finite set it must revisit a node.

Following successors looks equivalent and is not. An activity downstream of a loop is stuck without being in it, and has no stuck successor to step to. The walk dead-ended and the code then reported that activity as its own predecessor: on Programme A, `circular logic: PA-1730 -> PA-1730`, a loop that does not exist, naming an activity the user could do nothing about.

The original docstring stated the predecessor guarantee correctly and the code below it followed successors. The tests passed because every one of them put the whole stuck set inside the loop; a four-activity network with one activity hanging off the loop is now in the suite.

**Found by** adding a loop through the UI on the real programme - the first time the message had ever been read rather than merely asserted on.

## 44. A file the tool cannot schedule is a fact about the file, not a fault

Importing an XER that fails to schedule returns 422 with the reason, whatever the reason is - the import now catches `ValueError`, which covers circular logic and a bad calendar alike.

**Why it was not:** the clause read `except CircularLogicError` and the import for that name had been removed when the routes were rewired for edits. The clause only runs when something goes wrong, so it sat there raising `NameError` instead of handling anything, and no test noticed because none of them imported a file that fails to schedule. There is one now, for each reason.

## 45. An activity whose calendar is not in the file is told so by name

`SYN-110 uses calendar '9999', which is not in this file - the export is missing its CALENDAR rows`.

**Why:** a TASK row can name a calendar a trimmed or partial export does not contain. Reaching for it by subscript made that a `KeyError` carrying an id and nothing else, which reached the user as a server fault. The same guard is on the diff's project-calendar lookup.

## 46. A setting the tool does not recognise is unsupported, not merely unproven

An unknown `sched_calendar_on_relationship_lag` or `critical_path_type` is reported as unsupported, with what will happen instead.

**Why:** both silently fall back - to the predecessor's calendar, and to total float. The checker used to describe an unrecognised lag calendar as "implemented, but never checked", which claims the tool does something it does not. Overstating coverage in the one place built to state coverage honestly is worse than the gap it was describing.

## 47. The documented way to run the tests is the way they get run

`backend/pytest.ini` puts the backend directory on `sys.path`, so `pytest` works from there.

**Why it was needed:** `python -m pytest` adds the working directory to `sys.path`; bare `pytest` does not. There was no pytest configuration at all, so the suite could only ever be collected through the first form - and the README told you to use the second. Sixteen modules failed to import on `ModuleNotFoundError: No module named 'app'`.

The tests themselves were fine and had always passed. What had never been run was the command written down for someone else to run, because the only person running them was using a different one. A count of passing tests is a claim about an invocation as much as about the code.

## 48. The image serves the UI it builds

`app.main` mounts the compiled frontend at the root when `frontend/dist` exists, after the API routes so they are matched first. Absent in development, where Vite serves the UI itself.

**Why:** the Dockerfile built the frontend, copied it into the image and said "One public origin for the UI and API" at the top - and nothing served it. The container gave you an API and a 404 at `/`.

Found immediately after the pytest failure, looking for the same shape of defect: a path that is written down, is relied on by someone else, and that nobody has ever actually walked. The precedence test asserts the body of the API's 404 rather than its status, because a static mount would answer 404 as well and the test would pass while the API had become unreachable.

## 49. The table and the bars are one grid, not two views

The activity table is the frozen left of the Gantt. There is no longer a Table / Gantt toggle.

**Why:** they were two views of the same rows behind a switch, which made the obvious question - where is this row's bar - a matter of flipping across and finding it again. As the frozen columns of the chart, a row and its bar are the same row and cannot drift apart. It is also what P6 and every other planning tool does, so it needs no explaining.

Two panes kept in step by synchronised scrolling would have been the other way, and is strictly worse: it can be out of step, so it eventually will be.

## 50. Bars are dragged to push and pull

A drag on a bar moves the activity by whole days, measured off the scale, and lands as the same constraint a typed date would.

It is measured from where the activity already stands in the change set rather than from the baseline, so a second drag carries on from the first instead of starting over - while the edit itself still replaces rather than stacks, because the server applies one change per activity to the baseline.

Below three pixels a drag is a click, so a bar can be selected without being moved. Completed activities cannot be dragged. At the widest zoom one pixel is most of a day, so the finer zooms are where this is usable.

Dropping a bar on a Saturday is not a problem to guard against: the constraint resolves to the first working instant on that activity's calendar (decision 26), which is how a drag onto 20 November landed on Monday the 22nd.

## 51. A grid track must be told it may be narrower than its contents

`main` uses `minmax(0, 1fr)` and its children `min-width: 0`.

**Why:** `1fr` means `minmax(auto, 1fr)`, and that auto floor is the widest thing inside the track. With the whole programme in there the track grew to three thousand pixels, the scroll container grew with it, and the chart had nothing left to scroll - it simply ran off the side of the window. Both the track and the item in it have to be told, because either one alone still blows out.

The stacked layout under 1100px had the same `1fr` and the same fault, which is what the browser pane was showing.

## 52. Changes are collected, then run - the tool has an F9

Editing an activity, dragging a bar or changing a link adds to the change set. Nothing is scheduled until **Reschedule** is pressed.

**Why:** the whole tool reproduces what P6 does when you press F9, so it should have an F9. Running on every keystroke was mine, not P6's, and it answers a different question - it makes each change look like it stands alone when the point of a change set is the effect of the set.

It also makes the stale case explicit rather than impossible. Once the set has moved on from what produced the figures on screen, the impact panel is dimmed and titled *out of date*, and **the Report button is withdrawn**: a document stating figures that are not the answer to the changes listed beside them is the worst thing this tool could hand someone.

## 53. Missing is not zero, in sorting as in parsing

The grid sorts on any column, ascending then descending then off. Values that are not there sort last in both directions, and that decision is taken before the direction is applied.

**Why:** an activity with no total float is unknown, not zero. Sorting it as zero files it among the most critical work in the programme - the most misleading place it could go. And negating the missing-value answer along with everything else would sweep unknowns to the top the moment the column is reversed, which is the opposite of the intent.

This is the same rule as decision 13, which is about reading blanks out of the XER. It applies again wherever an absent value meets an ordering.

Ties break on the activity code, so clicking a header twice cannot shuffle rows that tie on the sorted column.

## 54. The filters are the ones a planner reaches for

Status, float, milestones, WBS and text, with a count of how many are on and one control to clear them.

Taken from the reference tool's own filter panel rather than invented: that project had already worked out that these are the questions people ask of a programme. Three of them - status, criticality, text - were all this had, which is enough to look at a programme and not enough to work on one.

**Negative float is its own choice, not a shade of critical.** On a programme where critical means float at or below zero, negative work is buried among hundreds of activities sitting exactly on zero - and negative float is the first thing a planner goes looking for after a change.

The WBS list shows only branches that actually hold activities, each by its full path. A filter offering branches that can select nothing wastes the reader's time.

## 55. The viewer is Gantt-Viewer's, not a second one written here

Its view layer is copied into this repo and kept at its own paths: `grouping/`, `table/`, `print/`, `export/`, the filter, sort and group-by panels, and the modules they read. AG Grid comes with it.

**Why:** the brief was always "Gantt-Viewer with a reschedule engine", and I had read that as being about the scheduling only. Decision 8 - ported not imported - was right about the scheduling internals and wrong as a habit: it stopped me opening the half that transfers. What this repo had instead was a grid I wrote by hand, which grew a search box, then sorting, then filters, one complaint at a time, and still had no WBS at all.

**It cost almost nothing to find out.** The viewing modules reach outside themselves only for dates, status, colours, CSV and print - no auth, no API, no projects. Copied in, they type-checked with zero errors and 314 of their own tests passed unchanged. That is what a clean seam looks like, and it was there to be measured at any point in the last two days.

**What came with it:** WBS grouping with collapsible bands and rolled-up spans, expand-to-level, a column chooser, relationship lines, date-range and overdue and float-under filters, multi-key sorting, CSV export, and a print layout. Every one of those is a thing I would otherwise have written badly.

## 56. The change set is a baseline comparison, and the viewer already had one

A changed activity is adapted into two bars - `baseline` where it was, `current` where it is - because the viewer's model already draws an activity as a list of bars by role, built for comparing a baseline against a current schedule.

**Why this matters more than it sounds:** that is the same question a reschedule asks. Every rollup the grouping engine does per bar role, every variance column, every group-level span now applies to a proposed change without being asked for. The hollow before-bars I had hand-drawn were a worse version of something already there and already tested.

`adapt.ts` is the only seam between the two models, so renames and unit conversions happen in exactly one place. Hours become days there, on each activity's own calendar.

## 57. What the port cost

Dragging a bar to push or pull an activity is gone for now. It lived in the chart written here and the ported one has no such gesture; re-adding it belongs in the ported Gantt pane, against its date scale, not bolted back on.

The grid's own filter and sort modules replaced the ones written here a few hours earlier, and those were deleted rather than left beside them. Two sorting modules disagreeing about where unknown float goes is worse than either.

## 58. The drag belongs to the pane that owns the scale

Dragging a bar is back, inside the ported Gantt pane rather than bolted beside it. `pixelsToDays` sits next to `dateToX` in the same module, as the same mapping read the other way.

**Why there:** the pane is the only thing that knows how many pixels a day is at the current zoom. A second module working the scale out independently is how a drag ends up disagreeing with the bar it is dragging - and the zoom can change under it.

The pane reports whole days, not a date. It knows pixels and a scale and nothing about calendars; resolving a day to a working instant on the activity's own calendar is the engine's business, and already decided (decision 26).

**Only the current bar is grabbable.** A baseline bar is where the activity was before the change - a fact about the past, not something a drag can alter. Leaving it still is also what makes the gap open as the current bar moves, which is the whole point of drawing both. Finished work cannot be dragged at all: its dates are what happened.

Below three pixels the gesture is a click, so a bar can still be selected without moving it.

## 59. Additions to ported files say that they are additions

The gesture is the first thing written into a file that came from the reference project, and its comment says so.

**Why it is worth a line:** everything else in that file was written for a viewer that only ever displayed a schedule, where no bar had a gesture on it. Someone reading it later should be able to tell which decisions came from there and which were made here, without diffing two repositories to find out.

## 60. The shell follows the viewer's theme, not the other way round

`viewer.css` is the reference project's stylesheet, loaded before ours, and our own colour names are now aliases onto its variables.

**Why the shell gave way:** the ported components reference seventeen `--gv-*` variables that did not exist here, so they had been rendering against undefined values - which is most of what made the result look unfinished rather than merely plain. The variables had to come across regardless.

Its palette is light and contrast-checked; its own comments record why the baseline bar is the shade it is, having measured the lighter one at 2.6:1 on white. Re-deriving a dark equivalent would mean redoing that work and getting it wrong, so the dark theme written here was dropped. Aliasing `--bg`, `--panel`, `--ink` and the rest onto `--gv-*` meant every rule already written kept working in the new palette.

That stylesheet also carries the grid theme, the form and button classes the ported panels use, and the whole print layout - none of which would work without it.

## 61. The window is the frame

The app is a viewport-height column: the grid fills what is left after the header and controls, and the change panels scroll beside it rather than below it.

**Why:** the page had grown to 1,934 pixels against a 900 pixel window, so reading the impact of a change meant scrolling the chart that caused it off the screen. A planning tool's chrome stays put.

The grid's height was a constant in the viewer this came from, where the page scrolled; it is now a prop that still defaults to the original, so nothing that does not care has to pass it.

## 62. The page fills the window, and each layout rule is stated once

`.app` no longer carries a max-width, and the layout is one block near the top of the stylesheet rather than four rounds of overrides.

**Why the cap went:** it was left from the single-column layout this started as. On a wide monitor it left dead margin either side of the one thing the user opened the tool to look at, with the chart squeezed into a strip while the window sat empty.

**Why it was stated four times:** each round of work appended a fresh `main` rule to the end of the file instead of changing the one already there, and the last one quietly won. Two `.app` blocks and four `main` blocks had accumulated, including a stacking breakpoint at 1000px and another at 1100px disagreeing with each other. A stylesheet where the rule that applies is whichever was appended last is one nobody can reason about, so they were collapsed into a single block with the reasoning attached.

The table-and-chart split inside the grid is left alone: the ported grid already has a draggable divider, and a default that the user can move is better than a guess written into CSS.

## 63. An empty panel fills its column

Before an activity is picked, the prompt is the whole right-hand column rather than a short box adrift at the top of an empty one.

## 64. A drag that has not been run still shows where it was dropped

An activity with an outstanding change draws a second, hollow bar at the day it was dragged to, beside the solid one it still occupies.

**Why:** collecting changes and running them together (decision 52) is right, but it made a drag look like it had failed. The bar sprang back - honestly, because the dates really had not moved - and the only evidence left was a button further down the page than the eye was. A gesture whose entire feedback is elsewhere on the screen reads as a gesture that did not take.

Hollow rather than filled, because it is a request and not a computed date. The solid bar is where the activity *is* until the programme is run, and saying otherwise would be the same error as a stale impact panel claiming to be current.

**It keeps the span of the bar it came from rather than working out a new finish.** The finish on the new dates is the engine's answer and is not known yet; drawing one would put a date on screen that nobody has calculated. A start drag anchors the start and carries the finish along, a finish drag the other way round.

## 65. Reschedule leads the change column

The change set, which carries the Reschedule button, is the first panel beside the programme rather than the third.

**Why:** it is what a drag has just made necessary, and it was below the move and logic panels - off the bottom of the screen at the exact moment it was wanted. A control the user needs next belongs where they are already looking, not where it fits the reading order of the panels.

## 66. The printed sheet says whether the dates are a proposal

Printing is reachable: a Print button and an on-screen Preview, both of which the ported grid already supported and neither of which had been wired.

Every page carries the programme, the data date, how it was grouped and sorted, and how much of the programme is on the sheet - the reference project's own header, whose comment explains why the count is there: "48 of 3,566" is the difference between a partial view and a schedule that has lost 3,500 activities.

**Rescheduler adds one line to it**, in red, and it is the reason this is worth a decision. A printed Gantt of rescheduled dates that does not say so is the worst thing this tool could put on paper. Paper outlives the screen it was read on; nobody will be looking at the impact panel when they read it, and nothing on the sheet would ever correct them. So the banner states either that changes are proposed and *not yet run* - the dates are as imported - or that the dates shown include changes and are not the programme of record.

**How this was found:** the ported grid takes four print props and the app passed none of them, so `PrintView`, `printGeometry`, `printLines` and three hundred lines of print stylesheet sat in the repository, tested, with no way to reach any of it. Checking which of a ported component's inputs are never supplied is a cheaper question than asking what a screen is missing, and it has a definite answer.

Two of its inputs are still unsupplied: `colours` (painting activities) and `selection` (the tick column). Both belong with the saved-views panel that was not ported, and neither is stranded the way printing was.

## 67. A prop that replaces a constant has to reach every reader of it

`heightPx` was added so the grid fills the window (decision 62) instead of sitting at the viewer's fixed 600px. It reached the box around the two panes. It did not reach the chart's own pane, the relationship-line window, or the wheel's scroll clamp, all three of which went on reading the `GRID_HEIGHT` constant it was meant to replace.

So on a 950px window the table ran 843px to the bottom and the chart stopped at 600, with its horizontal scrollbar floating two hundred pixels up the panel; logic lines below 560px were culled before they were drawn; and a wheel over the chart would not scroll to the last rows, because it clamped against a viewport height that was no longer true.

Every one of the three reads looked right in isolation - `GRID_HEIGHT - HEADER_HEIGHT` is the correct expression for the height of the scrolling area, and it was the correct expression before the prop existed. That is what makes this class of defect quiet: nothing is wrong with the line you are looking at.

**The check that finds it is mechanical**: when a prop is introduced to replace a constant, grep the constant and account for every remaining use. Two survive here - the declaration, and `heightPx = GRID_HEIGHT` as the default - and the constant's comment now says that is all it is for.

**How this was found:** by measuring the rendered panes in a browser at a real window size, not by reading the code. The suite passed, the types were clean, and at the default height the defect does not exist at all - 600 is 600. The regression test therefore asserts the two panes match at several heights rather than at one.

## 68. The chart opens at a share of the pane, not at its minimum

The table was pinned to whatever its visible columns summed to, and the chart took the rest. On a real schedule with seven columns showing, that was 955px of table and 222px of chart in a 1,178px pane: a Gantt reduced to a sliver, in a tool whose entire subject is where the bars move to.

Nothing was wrong with the rule - "as wide as the columns need, and never more than the container can spare". The trouble is what *spare* meant: `MIN_GANTT_PANE`, the floor that stops a dragged splitter from closing a pane. A floor is not a starting point, and using it as one let the table open at nearly five times the chart.

So the chart now opens with at least two fifths of the pane. The columns keep their say - the table is never given more than they need, so on a wide screen both get everything they asked for and nothing changes - and on a pane too narrow to share at all the chart falls back to its minimum and the table keeps the remainder, rather than both being squeezed towards their floors.

**A dragged width is not re-shared.** `defaultTablePaneWidth` applies the share; `clampTablePaneWidth` applies only the two minimums, and a width the user dragged to goes through the second. Otherwise the splitter would spring back the moment it was pulled past three fifths, which is a worse thing than a narrow chart: the control would be visibly lying about what it does. Double-clicking the splitter still clears the dragged width and returns to the share.

This is the one place the ported viewer's behaviour was changed rather than adopted. The reference project has no 380px panel beside the grid; Rescheduler does, and the share is what pays for it.

## 69. A constraint date in non-working time rolls forward; an open end's free float runs to the project finish

A second real programme - Programme B, 255 activities, three calendars, all four relationship types, 125 of them complete - was run against its own stored P6 results, the same way Programme A is. It matched on 128 of 130 early starts, 130 of 130 on everything else, and found two rules this engine had wrong.

**A start constraint whose date falls in non-working time does not hold the activity there.** P6 moves it to the next working start on the activity's own calendar. The file settles this about as cleanly as evidence gets: of its twelve unfinished `CS_MSOA` activities, the ten constrained to working days matched exactly, and the two constrained to a bank holiday - Easter Monday and the Spring Bank Holiday, both non-working on their calendar - were each a day early. Ten controls, two treatments, one variable.

This is the behaviour `edits.py` had already flagged as unverified when it chose to snap a dropped day to working time. The snap was right; the scheduler was not doing the same for a constraint it read from a file.

It hid because the finish is right either way. Duration is counted in working time, so a start on the holiday and a start on the next morning produce the same finish, the same total float and the same critical path - every aggregate agreed while a date on screen was wrong. Programme A has no constraint landing on a holiday, so 243 activities never showed it.

A mandatory date is left where it was written: it is the constraint that overrides the logic rather than bending around it, and it is already declared unsupported. The mirror case - a *finish* constraint in non-working time - stays unverified; both of Programme B's landed on working instants, and guessing whether P6 reaches forward or back is how `_as_finish` came to be wrong once already (decision 20).

**An activity with no successors has free float to the end of the programme, not its total float.** The two look identical on an ordinary open end, which is why returning total float survived this long. They part company when a constraint has taken the total float away: Programme B's Contract Finish Milestone is pinned by `CS_MEO`, so its total float is zero, and P6 still gives it 9,872 hours of free float - exactly what its calendar counts between that milestone and the project finish. Its Project Finish Milestone sits on the project finish and gets none. Both now reproduce to the hour.

**Both programmes now match P6 on all six fields** - early start, early finish, late start, late finish, total float, free float - across 373 unfinished activities in two independent files.

The regression tests do not use either file. Programme B is a client programme and is not in the repository, so both rules are pinned against the synthetic five-day calendar, where a Saturday serves as well as a bank holiday: what matters is that the day is non-working, not why.

## 70. No client programme is named in this repository

The repository is public. The documentation named one client programme 74 times and a second 11, the tests asserted on real activity identifiers from both, and `conftest.py` named a client export down to its revision and data date. None of that is schedule data - no dates, no logic, no costs - but it is enough to say which organisation's programme this tool was built against, and which activities on it are late.

The programmes are now **Programme A** and **Programme B**, and the private fixture is found by globbing `backend/tests/fixtures/private/*.xer` rather than by name, so nothing in the repository says what the file is called either. A side effect worth having: any private export dropped in that directory now runs the comparison suite.

**Where a test needed a particular activity, it now derives it.** `CRITICAL = "PA-3530"` became a fixture that asks for the activity whose early finish is the project finish; the slack activity became the unfinished open end with the most float; the API test picks the driving activity out of its own response. The assertions that depended on that activity's exact float - 1832 hours, then 1792 - became the relationship between the two, which is what the test was ever really claiming. Each of these now states what the test depends on instead of hiding it behind an identifier, which is a better test as well as a quieter one.

Two lists of real codes - the six unfinished open ends, the three out-of-sequence pairs - are gone entirely, leaving the counts. The codes were never the evidence.

**This does not reach the history.** Every commit before this one still carries the old names, and they have been pushed. Scrubbing them means rewriting every SHA in the repository, which is a different decision from this one and belongs to whoever owns the remote.

## 71. A caveat is withdrawn the moment a programme settles it

The limitations check told anyone importing a multi-calendar programme that "every programme checked against P6 so far has used a single calendar, so scheduling across several is unproven". That stopped being true the moment Programme B was run: three calendars, all three in use, **66 relationships crossing between them**, lag taken on the predecessor's calendar - and every early date, late date, total float and free float matching P6 across its 130 unfinished activities.

Leaving the warning up would have been the worst kind of error this tool can make. Its one real claim is that it says what it cannot do; a caveat that is no longer true spends the reader's trust on nothing, and teaches them to skim the panel where the true ones appear.

**What replaces it is narrower and still true.** A calendar built on another one - `base_clndr_id` set, resolved by recursion in the calendar engine - has never been seen in a programme measured against P6. That is now what gets reported, and only when such a calendar is actually used by an activity. Programme B reports nothing about calendars; the synthetic fixture, whose second calendar stands on its own, no longer reports anything either.

The general rule: these checks are claims about evidence, so they go stale as evidence arrives, in the one direction that matters. A new programme is worth running against the limitations check as well as against the dates - what it stops saying is a result too.

## 72. A third programme, and what twelve thousand activities expose

Programme C is a major highways baseline: 12,062 activities, 18,663 relationships, 28 calendars, nothing started. It is the first file here large and varied enough to contain the features the earlier two did not, and it moves three things.

**It settles the finish-constraint question left open in decision 69.** Six of its constraint dates fall outside working time, including two `CS_MEOA` on finish milestones at 16:00 and three `CS_MSOA` written at midnight. P6 and this engine agree on every one: the midnight start constraints resolve to 08:00, and the 16:00 finish constraints stay where they are. The mirror case is no longer unverified, and it needed no code - the normalisers already had it right.

**It found a real error in the finish-milestone boundary rule.** `_as_finish` pulled anything that was not a start milestone back to the previous working finish. That is correct for an activity with work in it, which cannot finish at 08:00 having done nothing, and wrong for a milestone, which has no work to pull back. 51 of Programme C's finish milestones are driven by an FF link from a milestone P6 places at a shift start, and every one of them came out a shift early.

The widening is **forward-pass only**, and that asymmetry is measured rather than assumed. A start milestone keeps its exception in both passes - Programme A has one whose late dates P6 puts at a shift start, and dropping that rule from the backward pass moves it off P6. Letting a *finish* milestone sit at a shift start in the backward pass moves Programme A off P6 as well. Three rules, each for the pass that was measured.

Programme A and Programme B still reproduce exactly, on all six fields: 243 and 130 unfinished activities, every early date, late date, total float and free float.

**What Programme C does not do is pass.** 874 of its early starts still differ, and its late dates and float are far out, because its project finish lands two years past P6's. That is not a surprise and not hidden: the limitations panel names 363 ALAP activities, 74 expected finishes, 12 level-of-effort and 6 WBS summary activities as unsupported, and scheduling those as ordinary tasks is exactly what pushes the finish out. 7,754 of its activities are, or sit downstream of, one of them. The tool says the dates are wrong, and they are.

Of what is left once those are set aside, **222 sit on a calendar built on another calendar** - which the check already reports as unverified, and which now has an oracle for the first time. That is the next thing worth doing, and it is a smaller job than the four unsupported features.

## 73. It was never the derived calendars

Programme C's unexplained early-start errors concentrated on activities whose calendar was built on another one - 222 of 273 - and the limitations check already called that path unproven. The obvious reading was that inheritance was wrong.

It was not. Breaking the figure down by calendar rather than by category killed the theory in one line: one derived calendar, carrying 1,825 activities, **none** wrong. One calendar carried nearly all of it, and most activities in this programme are on derived calendars because that is simply how a project copies its standards - so "derived" was the most common property of the wrong answers without being the cause of any of them.

**What it actually was: sub-minute drift.** 199 of 213 errors on that calendar differed by less than a second - `08:01:00` against `08:01:00.001200`. P6 holds a duration to six decimal places and writes every date to the whole minute; adding 159.983333 hours as a timedelta lands a fraction of a second off, and every date downstream inherits it. The two earlier programmes have whole-hour durations throughout, so they could not show it.

The arithmetic now rounds to the minute as each date is produced, clamped so a rounded date can never cross the shift boundary it was computed inside. Rounding only at the end of the pass would let the error compound down a chain of activities, which is the shape this programme has.

**Unexplained early-start errors on activities untouched by an unsupported feature: 225 before, 15 after**, out of 4,308. Programme A and Programme B still reproduce exactly on all six fields.

**And the caveat narrows again.** Fifteen derived calendars carrying 3,500 activities now reproduce P6 exactly, so warning about every derived calendar would be decision 71's stale caveat all over again. A P6 project calendar normally carries a full copy of the week and holidays it was made from, and inheritance never runs for it. The check now fires only for a calendar that states no working time of its own - the one case where the inheritance code actually decides the answer, and the one case still unmeasured.

**The lesson is about the diagnosis, not the bug.** "Most of the wrong answers have property X" is not evidence that X causes them until the right answers are counted too. The rate per calendar took one query and overturned a conclusion that had already been written into a plan.

## 74. A level of effort is measured, not scheduled

Programme C carries twelve level-of-effort activities and six WBS summary
activities, and both were declared unsupported in decision 12 on the grounds
that nothing here had ever seen one. It has them now, with P6's own answers
beside them, and the rules turned out to be short.

**A level of effort spans its logic.** Its start comes from its predecessors,
its finish from its successors, and the number in `remain_drtn_hr_cnt` is what
P6 wrote back after measuring the span rather than an input that produced it.

The one surprise is which predecessor wins. Every other date in this engine
takes the *latest* of its candidates, because an activity waits for all of its
predecessors. A level of effort takes the **earliest**. It is not waiting for
anything - it measures a period of attention, and the period opens as soon as
the first thing it attends to can begin. One of the twelve has two
finish-to-start predecessors fourteen months apart, and P6 starts it with the
earlier. That single activity is the whole of the evidence, and it is the only
place in the pass where the rule runs this way, so it is written down here
rather than left to be rediscovered.

The same asymmetry gives the late dates: the start is the earliest any
predecessor offers, the finish the latest any successor needs, and the two are
computed from opposite ends of the programme with nothing to make them agree.
Ten of the twelve come out inverted - a predecessor whose late start is years
past the activity's own late finish - and P6 reports late start and late
finish as the same instant in every one. So the span is clamped.

**A WBS summary ignores its own logic entirely.** It spans the activities
filed beneath it. One of the six has a finish-to-start predecessor that P6
does not read at all: the summary starts months before that predecessor
finishes, where the earliest activity in its branch starts. The branch, not
the node - five sit on a node holding activities directly and the sixth sits
on a parent whose own node is empty, so reading only the node leaves that one
with no dates.

**Neither type drives anything.** This is the half that mattered. Their own
dates being arbitrary was the declared limitation; what was not declared was
that a level of effort scheduled as an ordinary task then handed its invented
finish to its successors, and its late dates - some of them in 2034 - back up
the chain to everything upstream. On Programme C that leaked into a quarter of
the programme:

| | before | after | of |
|---|---|---|---|
| early start  | 11,677 | 11,693 | 12,062 |
| early finish | 11,671 | 11,686 | 12,062 |
| late start   | 8,959  | 11,123 | 12,062 |
| late finish  | 8,967  | 11,126 | 12,062 |
| total float  | 8,241  | 10,324 | 12,062 |
| free float   | 10,778 | 11,261 | 12,062 |

Two thousand late dates, from eighteen activities. The project finish, which
decision 72 recorded as landing two years past P6's, now matches the latest
early finish P6 itself wrote, to the minute.

All eighteen spanning activities match P6 on every one of the six fields, with
a single exception: one late start is ten days out because its predecessor's
own late finish is wrong, for a reason that has nothing to do with spans.

**What is still unproven is actuals.** All eighteen were unstarted, so a span
over work already begun is a path the code takes and nothing has measured. The
recorded actual date is kept rather than overwritten with a guess, and the
limitations check says so - the old `loe` and `wbs_summary` entries are gone
and a narrower `spanning_with_actuals` takes their place.

Programme A and Programme B still reproduce exactly on all six fields.

## 75. As late as possible means until the free float is gone

Decision 12 declared the as-late-as-possible constraint unsupported and said
so on import: the activity would be scheduled as early as its logic allowed
instead. Programme C has 363 of them, and they turned out to be the single
largest source of wrong dates in it - not because 363 activities were wrong,
but because every one of them was sitting weeks early and pulling its whole
downstream with it.

**The rule is one line of evidence.** All 363 carry a free float of zero. P6's
wording - "as late as possible without delaying successor activities" - is
exact: the activity is pushed forward by the gap in front of it and not an
hour further. Nothing else about them is special. Their late dates come from
the ordinary backward pass, their total float from the ordinary subtraction,
and the slide is the whole of it.

Like the spanning pass, it is a forward answer that depends on the
successors' forward dates, so it cannot run inside the sweep that produces
them. It runs afterwards, in **reverse topological order**, because an ALAP
activity whose successor is also ALAP gains room when that successor moves.

**Two details that are not obvious from the wording.** The gap is measured to
whichever end of the successor the relationship drives, so a start-to-start
link pins the start and leaves the finish to the duration. And adding float to
a start lands on the end of the last period it fills, so the result goes back
through the same start normaliser every other start goes through - an activity
that would begin at 17:00 begins the next morning. Both are visible in the
fixture: the milestones land on 08:00 and the tasks finish at 17:00.

| | before | after | of |
|---|---|---|---|
| early start  | 11,693 | 12,038 | 12,062 |
| early finish | 11,686 | 12,031 | 12,062 |
| total float  | 10,324 | 10,618 | 12,062 |
| free float   | 11,261 | 11,918 | 12,062 |

All 363 match P6 on early start, early finish and free float, to the minute.
Their late dates are still wrong on 36 of them, for reasons upstream of the
constraint and nothing to do with it. Programme A and Programme B still
reproduce exactly on all six fields.

**One thing the slide quietly breaks, and does not get to leave broken.**
Moving an activity into the gap in front of it makes it the thing the
activity beyond that gap is now waiting for, and the longest path is built
from the driving relationships the forward sweep recorded. Those records are
stale the moment anything slides. The dates are not - a slide consumes free
float and by construction no successor moves - so the fix is to re-run the
forward step for everything the slide did not touch and keep only the driving
sets it rebuilds. The alternative was to leave the longest path quietly wrong
on exactly the programmes this change was written for.

**What is left unmeasured is narrow and now named.** An ALAP activity that has
already started is left where its remaining logic puts it, and one with no
successor goes to its late dates. All 363 were unstarted and every one had a
successor, so both are reasoning rather than measurement, and `alap_in_progress`
and `alap_without_successors` say so on import.

With this and decision 74, **the clean subset of Programme C - activities
untouched by anything still unsupported - is 5,212 of 12,062, and 5,197 of
their early starts match P6.** The fifteen that do not are the same fifteen
decision 73 left behind.

## 76. An expected finish was already right, and right for the wrong reason

The expected-finish date was the third of the four features decision 12
declared unsupported, and the limitations panel said so on import: "which is
ignored. P6 recalculates the remaining duration from it."

Programme C has 74 of them, and the engine matched P6 on **every date and both
floats for all 74 before a line was written.**

The reason is worth stating plainly, because it is the trap. P6 does
recalculate the remaining duration - and then writes the result back into
`remain_drtn_hr_cnt` on export. All 74 carry a duration exactly equal to the
working hours between the start and finish P6 published. Reading the field
therefore reproduces P6 perfectly, and would go on doing so for as long as
nobody moved anything.

**Which is the one thing this tool is for.** Move an activity with an expected
finish and the field is stale: P6 holds the stated finish and resizes the
work, and reading the field holds the work and moves the finish. On a real
example - dragging a predecessor seven weeks later - P6's answer is a start of
2024-10-22 with 64 hours left and the finish still on 2024-10-31; the stored
field gives 184 hours and a finish in December.

So the duration stops being read off the activity and starts being derived:
the working span from wherever the logic puts the start to the expected
finish, normalised back to a working finish like any other finish in the pass.
The backward pass and the float read the same derived figure, because an
activity that is one length going forward and another coming back has a float
that is the difference between two different activities.

**The clamp is measured, not assumed.** Two of the 74 have a start the logic
drives past the expected finish. P6 writes a remaining duration of zero and
puts the finish on the start, days after the date the planner asked for, and
that is what the code does.

Programme C's figures do not move, and that is the result: 12,038 early starts
of 12,062, the same before and after, with Programme A and Programme B still
exact on all six fields.

**The caveat is now narrow and stays.** The check reports expected finishes as
unverified rather than unsupported, and says exactly what is and is not known:
the programme as it stands reproduces P6 exactly, and the answer after a
change follows P6's documentation without ever having been compared against
it. Settling that needs two exports of the same programme, one before a change
made in P6 and one after - the same thing the drag question has been waiting
on since decision 24.

**The general lesson.** A field P6 writes back is an output of the last
schedule, not an input to the next one. `remain_drtn_hr_cnt` on an
expected-finish activity, the duration on a level of effort, and
`early_end_date` on completed work are all the same mistake waiting to be
made, and two of the three have now been made here.

## 77. Thirteen activities held nine hundred late dates

Programme C's late dates were the last thing wrong with it: 936 late finishes
off, against 31 early finishes. The number looked like a systemic fault in the
backward pass and was not.

**Only 13 of the 936 were wrong on their own account.** Every other one had a
successor that was already wrong, so the error was inherited. Counting the
activities whose successors were all correct turned a figure too big to
approach into a list short enough to read, and that step is the whole of the
method here - the same move decision 73 records, applied to a different
question.

The 13 were four separate faults.

**Nothing may finish after the programme does.** The project end was treated
as the fallback for an activity with no successor, when it is a ceiling on
every late finish. Logic asks to breach it in two ways, and Programme C has
both: a start-to-start successor caps the start and leaves the finish to run
on from there, and a finish-to-finish link with a negative lag reaches past
the end directly. P6 clips both.

**A constraint that fixes the start fixes it in both passes.** `CS_MSO` and
`CS_MANDSTART` say the activity starts *on* a date, not on or after it. The
forward pass honoured that and the backward pass did not, so the activity
carried float it did not have and handed it back up the chain. The one
start-on activity was reporting 256 hours of total float where P6 reports
none - the difference between an activity on the critical path and one off
it.

**A mandatory start was pinning the late finish.** `kind in _HARD` in the
late-finish constraint covered `CS_MANDSTART` as well as `CS_MANDFIN`, so a
mandatory *start* date became the late finish and the duration was subtracted
from it, putting the whole activity one duration early. Three of the four
show it. The fourth has no duration, so the error cancelled and the case
looked covered.

**And a mandatory date does roll forward after all.** Decision 69 left it
exactly where it was written, on the stated grounds that overriding the logic
might mean overriding the calendar and that nothing had measured it. Something
has: a mandatory start written on a Friday the calendar does not work, which
P6 puts on the Monday - the same roll a soft start constraint gets.

| | before | after | of |
|---|---|---|---|
| late start   | 11,123 | 12,048 | 12,062 |
| late finish  | 11,126 | 12,050 | 12,062 |
| total float  | 10,618 | 12,050 | 12,062 |
| free float   | 11,918 | 12,037 | 12,062 |

**The last 543 of the float figures were not wrong at all.** They agreed with
P6 on all four dates and disagreed on total float by less than a millionth of
an hour - 776.0166666666667 against P6's 776.016667. A duration one minute
past the hour produces thirds of an hour forever, P6 writes six decimal places
and stops, and comparing the unrounded figure against the one in the file is
comparing two different answers to the same question. Float is now reported at
the precision P6 stores it in. The arithmetic behind it is not rounded, for
the reason decision 73 gives about dates: an error rounded in at each step
compounds down a chain.

Programme A and Programme B still reproduce exactly on all six fields.
Programme C now stands at 23 early starts wrong of 12,062, 14 late starts, and
12 of each float.

## 78. Which way a date on a boundary moves

Twenty-three of Programme C's early starts were still wrong, and eighteen of
them were wrong on their own account. They turned out to be one question
asked in four places: a date lands on a shift start, on a shift end, or
outside working time altogether, and something has to decide which way it
moves. Each of the four had been guessed at and each guess was half right,
which is why they survived three programmes.

**A finish constraint in non-working time rolls forward.** Decision 69 left
this open on purpose - both of Programme B's finish constraints landed on
working instants, and guessing is how `_as_finish` came to be wrong once
already. Eight of Programme C's finish milestones carry a `CS_MEOA` written
at 17:00 on a calendar whose day ends at 16:00, and P6 puts every one on the
next working morning: fifteen hours over a night, sixty-three over a weekend.
The two at a valid 16:00 in decision 72 still stay where they are, so the
rule is about the date being unworkable, not about it being a constraint.

**A finish driven to a shift start stays there, whatever the activity is.**
Decision 72 widened the no-retreat rule as far as finish milestones, on the
reasoning that a zero-duration activity has no work left undone at 08:00.
That reasoning was wrong about what the retreat is for. It exists to turn a
successor's *start* into the finish that drives it, and a finish-to-finish or
start-to-finish link is not turning anything round - it says finish when the
predecessor does. Programme C has four ordinary tasks driven to a shift start
that way, one of them two thousand hours long, and P6 ends all four at 08:00.
The test asserting that eight hours cannot end at 08:00 was asserting a guess.

**A finish floor outside working time rolls forward too.** The mirror of the
first finding, reached by a different route: a finish-to-finish link across
calendars is the one way the forward pass is handed a finish that is not
working time at all. Four of Programme C's are, and P6 moves each to the next
working morning rather than back to the previous evening.

**A start cap outside working time retreats.** And the backward pass does not
mirror the forward one here. A start-to-finish successor whose day ends at
17:00 caps an activity whose day ends at 16:00, and P6 puts that activity's
late start at 16:00 the same day - the latest moment it could still begin.
Rolling it forward like a forward-pass date puts it at 08:00 the next
morning, a shift late. One activity in 12,062 shows this, and it was the last
late start to come right.

**And a duration is held to the minute before it is spent, not after.**
Decision 73 rounds each date to the minute as it is produced. That is not
quite enough: 80.016667 hours is eighty hours and one minute plus a
millisecond that does not exist, and the millisecond matters at exactly one
point - when the rest of the duration has just used up the last shift. A
whole millisecond is still owing, so the activity rolls into the next morning
and finishes a shift late. Two of Programme C's did.

| | before | after | of |
|---|---|---|---|
| early start  | 12,039 | 12,058 | 12,062 |
| early finish | 12,031 | 12,058 | 12,062 |
| late start   | 12,048 | 12,050 | 12,062 |
| late finish  | 12,050 | 12,050 | 12,062 |
| total float  | 12,050 | 12,050 | 12,062 |
| free float   | 12,037 | 12,050 | 12,062 |

Programme A still reproduces exactly on all six fields, and caught two of
these in the trying: the first attempt at the finish-floor rule moved one of
its early finishes, and the first attempt at the start cap moved three of its
late starts.

**What is left is not a fault in the pass.** Every remaining mismatch, all
twelve of them, is downstream of four activities driven across a project
boundary. Their predecessors are in the export but belong to another project,
and P6 does not reschedule across that boundary: it used the other project's
dates as they stood when *that* project was last scheduled, which this file
does not record. One of the four has a P6 early start earlier than both its
external predecessors' stored finishes, which no reading of this file can
produce. External links were reported as unproven; they are now reported as
unsupported, because the thing that is missing is not in the file to be read.

## 79. Two controls that were built and never reached

`GroupByBuilder` and the table's `colours` and `selection` props were
written, unit-tested and rendered by nothing. The view still offered a
one-dimension dropdown and no way to paint anything, so a planner using the
tool had neither feature however green the suite was.

That is the gap a unit test cannot see. `GroupByBuilder` had tests, the
selection gestures had nineteen, the palette had nineteen more - and all of
them passed against a product where none of it was reachable. Only mounting
the view catches it, so `ProgrammeView.test.tsx` now does, and asserts the
things the wiring could get wrong rather than that the components exist: that
grouping takes more than one dimension in the order they were picked, that
the last one cannot be removed (which would empty the tree), and that the
palette is hidden until the user is selecting and cannot paint an empty set.

Two small decisions came with the wiring. Leaving selection mode clears the
set rather than keeping it invisible, because a hidden selection that a later
paint acts on is the surprising thing to build. And the "Nothing" option the
old dropdown offered is gone: `buildGroupTree` treats an empty `groupBy` as
"every activity has no path" and drops everything silently, and
`GroupByBuilder` was written to make that unreachable rather than to tolerate
it. A flat ungrouped list is a real thing to want and is not this.

Checkboxes in the builder gained an `aria-label`. They had a `<span>` beside
them and no label element, so nothing could address them by name - a test
noticed first, but a screen reader would have had the same problem.

## 80. The report printed one page and threw the rest away

The first real print of a change report stopped partway down the float
table. Everything after it - the basis of the report, and the limitations the
document carries precisely so they cannot be left behind on screen - was not
on the paper at all.

**`.app` is a 100vh flex column with its overflow hidden, and print never
undid it.** On screen the window is the frame, which is the right call for a
programme view that fills it. On paper the *page* is the frame and there are
as many of them as the document needs. The print stylesheet reset the
padding and the max-width and left the height and the overflow, so the
browser clipped the document to one screen's worth and printed that. Nothing
warns about this: the page looks finished, because a clipped document ends
cleanly.

**`break-inside: avoid` on every section was making it worse.** It is not a
request a printer can honour for a section taller than a page, and the
resolution is implementation-defined; Chrome's is to overflow. The rule now
applies to the things that genuinely fit on one page - a table row, the
alarm box, a heading and the table head - and sections are free to break.

The lesson is narrower than "test the print CSS": it is that the screen
layout and the paper layout disagree about what the frame is, and anything
that constrains the frame has to be undone in one place when the other takes
over. Both resets now sit together in the print block with that stated.

**And the summary contradicted the table below it.** The row labelled
"Activities whose float changed" held the count of activities that changed
*without* their dates moving - the figure that makes moved, this and
unaffected add up to the programme. So a report listing three activities that
had each lost 146 days of float announced, four inches above, that none had
changed. The number was right and the label was wrong, and it now says what
it counts.

## 81. The report could not be previewed, and that is why it broke

Decision 80 fixed a report that printed one page and threw the rest away.
The better question is why nobody saw it until a real one was printed and
read, and the answer was sitting in viewer.css all along.

The Gantt sheet's print rules hang off a class on `<html>`, not `@media
print`, and the comment says exactly why: print-only styles cannot be
inspected, and the first version shipped a blank sheet that nothing caught,
because measuring the DOM during `beforeprint` showed correct values while
the rendered page was empty. With a class, the printed layout can be switched
on in the browser and looked at. There is a Preview button next to Print
doing precisely that.

**The report never got the same treatment.** Its rules were in `@media
print`, so the Preview button could not show it - it is the Gantt's preview,
and under `html.gv-printing` the rule `#root { display: none }` hides the
report outright. The report was unpreviewable by construction, and a document
nobody can look at before sending is where a silent clipping bug survives.

So the report now does what the Gantt does. Its print rules hang off
`html.gv-report-printing`, a separate class from the Gantt's because the two
want opposite things of `#root`. The report sets it from its own
`beforeprint` listener and from its own Preview button, through one flag, so
the previewed stylesheet and the printed one cannot diverge. `flushSync` and
`useLayoutEffect` for the same reason the Gantt uses them: the class has to
reach `<html>` before the browser paginates.

Only `@page` is left inside `@media print`. It is the one rule with no
on-screen equivalent to look at.

**The preview button that came with this lasted one round and was wrong.**
It rendered the document at page width with an exit bar, and the question
that killed it was "why is there a preview button when we could just enable
scrolling in this page right here". Because the report screen could not
scroll. `.app` is a 100vh column with its overflow hidden - right for a
programme view, where the grid scrolls itself, and wrong for a document,
which is as long as it is. The report was clipped at the first screen and
the rest of it could not be reached at all, so a preview mode was the only
way to see the end of a document that was sitting right there.

A document scrolls. `.report-overlay` is now the scrolling box, this screen
*is* the preview, and the button is gone. The only thing it could have added
over scrolling is pagination, and the browser's own print dialog shows that
properly while an on-screen preview cannot show it at all.

What survives is the part that was worth having: the print layout still
hangs off a class, still driven by the report's own `beforeprint` listener,
so it can be switched on and inspected. That rule has no automated guard -
vitest stubs stylesheets and jsdom computes no layout, so there is nothing
to measure - and it was checked in a browser instead: 1,470px of document in
a 572px box, scrolling to the footer that was previously unreachable.

## 82. A P6 baseline is matched by Activity ID, and is not the grey bar

A second XER can be loaded as the baseline. Activities are matched on `task_code`, the Activity ID, as P6 matches them - not on `task_id`, which is a database key and differs between two exports of the same project. WBS nodes are matched on their path. What only one side has is listed as added or deleted rather than silently dropped.

Variance is baseline minus current, in the activity's own working days - P6's sign, so negative is behind. It appears as BL Start, BL Finish and variance columns for activities and WBS bands, and in the change report.

**It is not drawn on the chart.** The grey bar already means "where this activity was before the change", and that is how it has been explained to people using the tool. A second meaning for the same colour would make every changed activity ambiguous, so the P6 baseline stays in the columns and the report.

## 83. Original duration and % complete are read the way P6 reads them

Original duration is `target_drtn_hr_cnt`. % complete follows the activity's percent complete type: physical is what was entered, duration is how much of the original duration is used up, and units - which needs resource assignments this tool does not read - is left blank rather than guessed, except at 0% and 100%, where the status settles it.

## 84. Critical force: single cuts, on the driving paths, each from the programme as imported

Pick an unfinished milestone. Every activity on a driving path into it - its drivers, theirs, back to the data date - has its remaining duration set to zero in turn, the programme is rescheduled, and how far the milestone comes in is measured in working hours on the milestone's calendar.

- **Single cuts only.** Combinations were considered and rejected: they answer a different question and bury the single-activity answer the report exists to give.
- **Zero is a best case, not a plan.** It is the most an activity could ever give back, which is the right measure for where to look first, and the report says so.
- **Each test starts from the programme as imported**, never from the previous test, so no figure leans on another.
- **Only driving paths are tested.** Taking time out of work with float only adds to that float. This was checked rather than assumed: every upstream activity was zeroed on random networks with all four link types and lags, and nothing off a driving path ever brought the milestone in. Off-path unfinished work is counted and the count is reported.
- **The figures do not add up**, and the report says so in bold: once one activity is cut, something else holds the milestone, and that is named beside each figure.

A cut that brings the milestone in by nothing is a special case, not a non-result, and each one is classified: the milestone's own constraint takes over; a parallel chain still holds it and both chains run back to a shared activity that can be cut instead (named, with its own pull); the chains meet only at something with nothing to cut; they never meet before the data date; or nothing upstream holds it at all. Chains cannot meet at finished work - it ends before the data date, so it drives nothing.

## 85. Critical force runs in the background, and recomputes only what moves

On a large programme it takes minutes, longer than a browser or Render holds a request. So a POST starts a job and returns, the page polls it for progress, and it can be stopped. Jobs live in memory beside the programmes, for the reason those do.

Each test reruns only the forward pass, and only for what actually moves. An activity's early dates depend on nothing but its own fields and its predecessors' early dates, so the walk starts at the zeroed activity, goes on only from activities whose dates changed, in the full sweep's order, and stops wherever float absorbs the change. The milestone's finish and drivers come out of that alone; the backward pass is never needed.

**The answer is exactly a full reschedule's**, and the tests hold it to that on random networks with constraints, progress and every link type. The one thing that feeds back into early dates after the forward pass is the as-late-as-possible slide, so where unstarted ALAP work sits upstream of the milestone the run falls back to full reschedules. Worst case measured: 30,000 activities with no float went from about two hours to about thirty-five minutes; a 3,000-activity programme runs in about fifteen seconds.

## 86. A date only sticks if a constraint holds it

In P6, a new date typed on an activity that has not started is put straight back by F9 unless a constraint holds it. Moves used to set Start On or After silently, so a date always stuck. Now a move names its constraint - any of P6's nine primary ones - or none, and with none the programme is left as it is, the reschedule puts the activity where logic and the data date allow, and the impact panel and report say where it went and what put it there.

**A dragged bar is the exception that keeps the rule.** A drag with no constraint would snap straight back, so it sets Start On or After at the end dragged (Finish On or After for a finish), the softest of them, unless the change already has one.

`CS_NONE` takes an existing constraint off. Every constraint replaced or removed is reported, never dropped silently.

## 87. Nothing is scheduled before the data date, whatever its constraint

A Start On, Mandatory Start or finish constraint dated before the data date used to put remaining work before it. Now the forward pass floors every unfinished activity at the data date; the constraint still binds the backward pass, where it shows as negative float.

**This is our understanding of P6, not a measured result.** No programme checked against P6 so far has had a constraint dated before its data date. It is the first thing to check against a real export that has one.

Start On or Before, which the scheduler had ignored, now caps the late start the way Finish On or Before caps the late finish.

## 88. A secondary constraint is the other limit of a window

Secondary constraints were read from files and scheduled, but could not be changed. They now can be, alongside the primary. As offered, a secondary is one of the four on-or-before / on-or-after kinds, paired with a primary of the other direction - an earliest date with a latest - so the two make a window. A primary changed to something that cannot have a secondary takes it off, and that is reported. A secondary already in a file is left alone unless the edit touches the constraints: P6 put it there.

**The pairing rule is our reading of P6's dialog, not something read off a P6 export.** If a real file carries a combination outside it, the file is still scheduled as written; only editing is restricted.

## 89. The demo programme replaces the real one in the suite

Fifty tests needed a programme the size of a real one and skipped whenever the real file was absent, which on a fresh clone is always. They now run against `demo_programme.xer`: invented, built by `make_demo.py`, shaped like Programme A - 346 activities, every link type, progress and retained logic, constraints, two calendars carrying UK bank holidays to 2036, cp1252.

**It proves less than Programme A did, and says so.** Its stored dates are this tool's own, so the comparisons against them are regression tests: they catch the engine changing, not the engine disagreeing with P6. The file is held to its generator byte for byte, so it cannot be hand-edited quietly. Checking against P6 itself still needs a real export, and decision 3 still holds: one is named by `RESCHEDULER_P6_XER` from outside the repository, or dropped in the gitignored private folder, and the same checks run on it too.

## 90. One clock for the bars and the ruler

P6 dates carry no time zone. JavaScript read "2027-06-01T08:00:00" as local time and "2027-06-01" as UTC, so in British Summer Time every bar sat an hour off the ruler beneath it. Both are now read as UTC - not because they are UTC, but so that they are on the same clock in every season and time zone.

Two smaller corrections in the same spirit: the milestones filter goes by activity type, as P6's does, rather than by zero duration, which caught finished tasks; and a lag in the change list is shown in days, as P6 and the Logic panel show it.

## 91. A click opens the activity

A click on an activity's row in the table, or its bar or row in the chart, opens its details at the head of the side column - the way P6's activity details follow the selection. Where a reschedule has moved it, where it was imported sits beside where it is now; with a P6 baseline loaded, its baseline dates and variance are there too. A click is told from a drag by distance, so opening an activity never proposes a change.

## 92. One instance, in memory

Programmes, change sets and critical force jobs are held in the server's memory. On Render that means one instance - a second would not see what the first was given - and a restart or an idle sleep loses them, so the programme has to be imported again. Persisting them is a real piece of work, deferred until it is needed.

## 93. A fourth programme: one calendar read wrong, two P6 rules found

A real export of 533 unfinished activities, five calendars and four level-of-effort activities, rescheduled unchanged and compared against P6's own stored results. Before this, 450 of the 533 had the wrong float and 525 the wrong early start. Now every one matches - all four dates, both floats, the project finish and the critical activities - and the checks in `test_scheduler_stored.py` pass against it. Each finding is pinned on a small synthetic network in `test_fourth_programme.py`, so it stays fixed without the programme in the repository.

**Almost all of it was one calendar.** Its shifts were written `s|8:00|f|12:00` - a one-digit hour, not ISO - and `time.fromisoformat` refused it, so the shift was dropped without a word. The calendar was left with its afternoon only, every activity on it took twice as long and started at 13:00, and the whole programme was wrong while looking entirely plausible. Shift times are now read as hours and minutes, with or without the leading zero. The silent skip on a malformed shift is the reason this hid; it remains for shifts that are genuinely unreadable.

**A task with a finish constraint after the working day finishes at the end of that day.** A `CS_MEOA` at 17:00 on a calendar whose day ends at 16:00 puts an eight-hour task's finish at 16:00 that day, where decision 78's milestones with the same constraint went to the next morning. One rule covers both: P6 counts the duration back from the constraint date and schedules forward from there. A milestone has no duration to count back, so it starts at 17:00 and rolls forward; a task's finish lands on the last working instant before the date.

**A level of effort can hang its finish on its predecessors.** Programme C's level-of-effort activities took their finish from successors. These four have none: they are tied finish-to-finish to the work they track. P6 gives each a late finish equal to the latest of those predecessors' - not the project finish an ordinary open end runs to - and a free float of zero.

**And one test was checking the wrong column.** It compared critical activities against `driving_path_flag`, which is P6's Longest Path column. On Programme A the two coincided; here P6 flags 71 activities on the longest path and 55 are critical by total float. Critical is now checked against the stored float. The longest path itself still differs from P6's on this programme - 52 activities against 71 - which matters only to a programme that defines critical by longest path, and is not settled yet.

## 94. The critical force report is written in Simplified Technical English

The report goes to people outside the planning team, and not all of them read English as a first language. Its text now follows ASD-STE100: short sentences, one statement in each, active voice, simple tenses, no phrasal verbs ("brings in", "takes over"), and one word for one meaning. "Pull" is now "Days earlier"; "then held by" is "New driver"; every cause in the tables is a full sentence. The reasons the server gives for an untested activity follow the same rules. New text in the report must keep to them - the rule is written at the top of `CriticalForceView.tsx`.

## 95. Views are ported from the Gantt Viewer, kept in the browser per project

Saved views (P6 layouts, in effect) and the discipline view suggestions came across from the Gantt Viewer: `views/disciplines.ts` and `views/viewSummary.ts` unchanged with their tests, the reader for activity codes (`parsing/activity_codes.py`) with nested values, and the View menu in the Programme heading. Three differences from the Gantt Viewer:

- **Stored in the browser, not on a server.** The Gantt Viewer shares views with everyone on a project through its database. Rescheduler has no accounts and keeps nothing between visits, so views go in `localStorage`. Only `views/savedViews.ts` would change to move them to a server.
- **Kept against P6's Project ID** (`proj_short_name`, sent as `project_code`), not the file. Every update of one project has the same ID, so a view made on one update is there for the next. A view names WBS ids and code values, which mean nothing on another project. The file name is the fallback when the ID is blank.
- **A menu, not a panel.** The Gantt Viewer's panel also held colouring, which needed it open while rows were clicked. Rescheduler colours from the Select button, so the views fit in a menu in the heading and the full toolbar is left alone.

A view holds grouping, sort, filters and zoom, as in the Gantt Viewer - not the change set, colours or columns. Opening one leaves out anything this programme does not have: a grouping dimension it lacks would put every activity under "(none)", and a WBS id it lacks would filter to nothing. With a view open, the menu marks it once the arrangement on screen no longer matches.

Activity codes are now read for this, and as a result can be grouped by and filtered on. The scheduler does not read them. The EGL3-4 export carries no code tables and no discipline words in its WBS names, so it correctly offers no discipline views.

## 96. More of the programme on a laptop screen

Finley could see two columns of the table at a time. At 1366×768 the table had 529px of an 892px panel, under 282px of header, gaps and toolbar, beside a 380px side column that said only "Pick an activity". Four changes:

- **The side column folds itself away until it has something to show:** an open activity, changes, or a critical force run. It comes back at the width the user last gave it, and opening it by hand keeps it open. The table at 1366 goes from 529px to 762px, and the panel from 892px to 1280px.
- **The header is one line.** The facts wrap inside their own box instead of pushing the buttons onto a second line, and the empty margins between header, banner and panel are gone. The grid starts 83px higher.
- **The Gantt can be hidden completely by dragging the splitter to the right edge** (`MIN_GANTT_PANE` is now 0). Within 80px of the edge it snaps shut, because a sliver of chart that narrow shows nothing readable. The splitter stays at the edge to drag it back, and double-clicking it restores the default split. A file still opens with at least 200px of chart.
- **Any column can be frozen**, from a Freeze box beside Show in the Columns menu, and the Activity ID and name can be unfrozen. They start frozen as before. The rule from the column-reordering fix still holds: if the frozen columns would not leave room for one more beside them, nothing is frozen and the menu says why, rather than AG Grid unfreezing columns one at a time in its own order.
