---
name: wire-ux-finish
description: Review WIRE screens, control layout, wording, repeated design feedback, hover, motion, focus and return position. Check documentation visuals, diagrams, guide structure and contents lists.
license: MIT
---

# WIRE UX finish

## 1. Recover the intent, not just the treatment

Read original feedback and relevant [design](../../../docs/design.md) and
[user guide](../../../docs/user-guide.md) sections. Reuse confirmed decisions.
For controls, reading order or return, check the affected
[interaction](../../../docs/interaction-design.md).
Inspect needed reference images or report them missing. Later rejection
overrides earlier mock approval.

Before editing, name what people can't understand or do and where. State
their question, useful facts, reading order and each action's effect.
In the reader, the prompt gives context; tools, services, outcomes and
supporting details explain what happened.

Apply the principle, not the mock everywhere. Consistency doesn't mean
copying filter pills. Reduce noise by removing repeated facts in the same
scope, not hiding evidence behind disclosures or merging distinct records
with identical text or timestamps.

## 2. Correct the shared cause

Compare a [shipped peer](../../../docs/design.md#one-coherent-workspace)
in its full screen. Use existing components. Address repeated feedback in
the shared component or projection across affected cards, reader, Search,
filters, Settings and reports. Avoid unrelated redesigns. Personal design
tools are optional unless requested.

- Lead with the answer. Read each label beside its heading, neighbors and
  destination. Can readers explain what happened and what to do next without
  knowing WIRE's internals? Use `humanizer` when available. Be concise and
  concrete. State material unknowns and keep original diagnostics available
  without listing every field or repeating headings.
- Align labels and values. Use regular type and spacing to distinguish
  primary facts, context and actions. Follow shared type, icon and color
  roles. Pair color with labels or icons. Keep author, service and outcome
  meanings consistent: service isn't success; missing isn't failure.
- Inspect glyphs, baselines, line boxes, padding and hit areas together.
  Accessible targets needn't mean oversized paint or empty rows. Check
  contrast on actual surfaces and keyboard access without shrinking targets.
- Put controls beside their task. Style by consequence: reviewing deletion
  isn't confirming it. Keep consent, destruction and recovery distinct.
  Preserve exact content, behavior, accessibility, shared Search and
  separation of screen and saved report styles.

## 3. Operate the affected journey

Start at the reported entry on the exact candidate. Inspect the rendered
page in the browser. Exercise the control in both React and standalone markup
when both implement it. Shared logic doesn't prove layout or focus.
Use [isolated fixtures](../../../docs/development.md#disposable-fixtures-and-tests),
not another port alone. Invent realistic cases with multiple tools and
services, long text, missing facts or failures. Respect permissions for
private data, clipboard effects and live operations.

Inspect the whole screen through the result and back. Explain what someone
learns before using controls. Where relevant, follow a visible summary or
chart value to its exact authorized evidence and back. Distinguish changing
visibility from changing the measured population.

Check both themes and relevant narrow or enlarged-text views. Exercise
applicable cases, not every combination:

- Hover, press, selection, keyboard focus, Copy and menus.
- Filters and queries without page jumps, lost focus or stale results.
- Sidebar entry, reversal, exit and content replacement under actual page
  settings, including applicable reduced motion. Don't force animation.
- Close, Escape, Back, Forward and pagination. Watch focus and scrolling
  during transitions. Restore reading position only while authorized and
  still intended. A new scroll during a glide wins.
- Empty, loading, error and recovery states.

Crops, computed styles and passing tests don't prove usability. Stills
can't prove motion or focus. Fix defects with the existing owner and retest
the scenario, not a broader campaign.

## 4. Documentation visuals

Edit diagrams in their generator. Inspect diagrams and guides at reading size in Light,
Dark and phone width on GitHub and in WIRE's Documentation view.

- Apply shared changes across every diagram. Use one style, type scale,
  icon set and arrow design. Match component names across diagrams and prose.
- Align icon starts and text starts within columns, bottom edges across
  side-by-side outer boxes and side edges on stacked boxes. Full-width bands
  span the outermost box edges exactly. Correct even small offsets.
- List only top-level sections in contents, one per line in page order.
  Explain reader actions. Keep build steps, generator notes, version and
  test-run details in contributor references.
- After structural edits verify section links and image loading in WIRE's
  Documentation view.

## 5. Finish honestly

Workers self-review. An active coordinator inspects the combined experience
before presenting one build. Reuse matching proof and existing reviewers;
don't create another team or approval chain.

Record path, problem, consequence, correction and concise evidence. Keep
private feedback, screenshots and logs outside source. Publish only approved
synthetic documentation images with fixture provenance.

Report baseline limits and any untested renderer or journey instead of
claiming acceptance. Visual proof cannot establish acquisition, persistence
or reporting. Use [end-to-end delivery](../wire-end-to-end-delivery/SKILL.md)
to prove those outcomes when required.
