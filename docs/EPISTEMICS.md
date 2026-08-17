# What is proved, what is checkable, and what is not

This document exists because "tested" is not one thing. Some claims in this
repository are enforced mechanically on every run; some can only be confirmed by
a person with a real browser; and some cannot be established at all, by anyone,
and are instead designed around. Conflating the three is how a system acquires
confidence it has not earned.

Read this before deploying.

---

## Proved mechanically, on every `npm test`

These fail the build if they regress. No human judgement is involved.

- **The audit trail is append-only across three independent layers**, including
  live Postgres triggers that are verified by *attempting* the forbidden writes
  rather than by reading the DDL. Verified on both SQLite and PostgreSQL 17.10.
- **The audit seal is independent of the session key**, and its re-key path is
  proved by an actual rotation with every seal re-verified afterwards.
- **k-anonymity and the privacy tiers**, now scanned across `lib/admin/` and
  `lib/sites/` — and the scan's own coverage is pinned, so a predicate that
  quietly stops matching fails rather than passing.
- **Credential refusal in both directions**: a payment form is refused even with
  an uppercase `autocomplete`, and a legitimate "White Card" question stays
  fillable. Including fields hidden inside open shadow roots.
- **Structure-only feedback at both ends** — stripped in the browser by an
  allow-list, stripped again on receipt because a server that trusts a client to
  have sanitised is not sanitising.
- **No source file synthesises a click, a key, or a submit**, and the workday
  fixture's decoy navigation button is never pressed during a full discovery pass.
- **No wildcard host pattern can be constructed anywhere in the extension.**
- **The reconciler never registers a content script without an exact-host grant**
  — including when the server says a site is enabled, when Chrome reports "on all
  sites", and for the SEEK builtin.
- **Detection-only gates transmission**: a real fixture is discovered, a real
  pass attempts four messages, and exactly one — the one carrying nothing about
  the page — leaves. The payload is then searched for the fixture's own question
  text to prove absence rather than infer it.
- **The gate is the first statement of a pass**, asserted by source position, and
  survives into the built bundle.

## Checkable only by a person, with a real Chrome

The extension harness has no `chrome.*` namespace. Asserting Chrome's runtime
behaviour under jsdom would assert the behaviour of our own mock — the archetypal
false pass. These are in `extension/PERMISSIONS-VERIFICATION.md`, Q1–Q16:

whether injection actually happens on a non-enabled origin; what the permission
dialog says; whether `permissions.remove` returns false under a broad grant and
whether the popup admits it; whether registrations survive a restart; and whether
the detection-only pass really outlines-without-filling in a live browser.

Plus one operational gap: **`docker compose up` on a clean machine**, which has
never been executed because this machine has no Docker daemon.

## Not verifiable by anyone — designed around instead

Three things cannot be established by testing, and the design's response to each
is to refuse rather than to guess.

**What is inside a closed shadow root.** It is invisible by specification. We do
not guess that it is harmless; the scope is reported unverifiable and skipped,
because "I looked and saw nothing" is not a statement we are entitled to make
about a subtree we cannot read.

**What an arbitrary employer's page actually means.** A `<label>` is a claim by
a stranger's markup, not a fact. This is precisely why detection-only mode
exists: on a newly enabled site JobFill shows what it *believes* the questions
are and fills nothing until a human agrees. The first run is a question, not an
action.

**Whether a model's answer is true.** The reconciler bounds it — options are
re-selected verbatim by identity, free text is capped at medium confidence,
credential and licence questions with no profile backing return null — so the
output is structurally incapable of inventing a qualification. But no test can
make a language model honest. It can only make dishonesty unrepresentable in the
shape of what it is allowed to return, and leave the rest to a human who reads
the form before pressing Submit.

That last sentence is the whole product. JobFill fills; a person submits. Every
control in this repository exists to keep those two facts separate.
