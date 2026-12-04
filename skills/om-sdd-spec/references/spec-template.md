# <Title>

Source: <path of the requirements document, when the change has one>

## TLDR
Two or three sentences: who needs this, what happens today, what will happen instead.

## Outcome
What is true for whom when this is done, and how we will know.

## Problem
What is being solved and the evidence that it matters (a ticket, a call note, a line of code). Unsupported claims are tagged [ASSUMPTION].

## Scope
In: ...
Out: ...

## Open Questions
- Q1: <question, answerable with a word or a choice>

## Later slices
Independently shippable parts left for their own changes, one line each. Omit when there are none.

## Solution
The approach in a paragraph. Alternatives considered and why they lost.

## Requirements

### Capability: <capability-slug>

#### ADDED Requirement: <name>
The system SHALL <observable behavior>.

##### AC-1 (ui): <scenario name>
- WHEN <condition>
- THEN <observable outcome>

#### MODIFIED Requirement: <exact existing name>
The system SHALL <full replacement behavior>.

##### AC-2: <scenario name>
- WHEN <condition>
- THEN <observable outcome>

Frozen by: `<path of the characterization test>`

#### REMOVED Requirement: <exact existing name>
Reason: <why it goes and what replaces it>
Frozen by: `<path of the characterization test>`

## UI
Screens and states, one line each, with the AC ids they show.
Mockup: `mockup/` in this change folder, once approved. Do not edit this line later.

## Design
Only what is unique: modules touched, data model and migrations, API contracts, sensitive data handling.

## Failure behavior
What breaks, and what the user sees when it does.

## Compatibility
Public surfaces that change and the migration or deprecation path for each.

## Performance
Expected volumes, the cost of each new or changed operation, and the limits that keep it bounded.
Or one line: `Performance: no hot path, list or external call touched.`

## Security
Surface: none - <reason>            (only when nothing is added or altered; then omit the rest)

### Surface
Entry points, data and its sensitivity, trust boundaries, outbound calls, who may now do what.

### Threats
#### T-1: <who does what> (<STRIDE category>, <high|medium|low>)
- Element: <entry point or data>
- Decision: mitigate | accept
- Control: <what stops it, with the file when it already exists>
- Test: SEC-1

### Security criteria
##### SEC-1: <attack and required outcome>
- WHEN <the attack>
- THEN <the required outcome>

## Plan

### Phase 1: <independently shippable outcome>
1. <step> - delivers AC-1, SEC-1 - test: `<path or name>`
2. <step> - delivers AC-2 - test: `<path or name>`
