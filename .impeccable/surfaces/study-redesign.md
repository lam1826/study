# Study redesign — owner-selected direction and implementation

## Owner steer 2026-12-11 (supersedes open world choice)
Additional owner requirement: on laptop, the left navigation and right answer map remain fixed in the viewport while the central question/answers/explanations scroll. A tall right map may scroll independently. Mobile keeps secondary columns collapsed. Preserve the incumbent side-position behavior in the redesign; verify actual before/after scroll bounds, not just a screenshot.
Owner explicitly chooses botanical layout and course-blue palette, with dark mode as frequent/default usage. User screenshots show old prototype's black-on-dark inheritance defect and insufficiently differentiated grading. Keep the selected layout, adopt muted blue shell with neutral charcoal dark reading surfaces, explicit text inheritance, and stronger semantic feedback: green correct-answer option, red incorrect picked option, prominent labeled verdict, distinct chosen-vs-source-answer text. Preserve source-review warnings as amber. Corrected revision3 preview has now passed30configs/60axechecks and has been shown to the owner. Their explicit selection plus requested corrections authorizes Phase2 without asking them to approve the same scope again. Do not ask the owner to choose the old three worlds again.

## Direction contract
THESIS: A focused question column with its answer map alongside, source-backed feedback and immediately distinguishable grading. Keep standard web learning controls.
OWN-WORLD: Owner-pinned botanical layout plus course-blue shell. Light mineral gray reading ground; dark neutral charcoal with off-white main text. Blue is navigation/selection, green/red are grading, amber is unresolved source review.
STORY: Find the chapter, answer one complete group, inspect each sub-statement's chosen and correct answer, then read its reason and source without losing the parent question.
FIRST VIEWPORT: Compact left rail, restrained top tools, broad central question and right question map on laptop; one reading column with clear touch choices on phone. Navigation bars respect safe areas and platform widget lift.
FORM: seed: none (pinned); owner words: "dùng bố cục của nhãn xanh lá, màu của xanh như tôi gửi" and dark-mode/readability/grading corrections. This explicit steer supersedes the earlier roll's visual assignment while retaining its familiar quiz organization.
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, then token-bearing documentation." Final application review and documentation pending.

## Modes
Operate for answering and navigation; Read for explanations and learning material. Use standard web controls. Let the reading column remain calm and the shell carry the visual identity.

## Phase boundary
Initial research/preview gate was satisfied by the owner's explicit choice in chat. Current phase: implement the selected layout/palette and requested dark-mode/grading/fixed-side corrections, verify, document and publish exact merged GitHub main. Owner already answered audience (personal use), device classes (phone and laptop), product scope, protected content, learning priorities and preview preference; do not repeat those questions.

## First surface
Real requirements-1 grouped Q7, with selectable true/false sub-statements and source explanations revealed only after checking. Also offer actual Q18, which contains a real source-review warning. Keep one parent question and all child statements together. Expose each candidate at phone/laptop sizes and in light/dark. Preview attempts are synthetic browser-local data and never saved to the live service.

## Replacement-world derivation (not presented or selected)
Mechanism: one source-backed question becomes a focused self-check, then a structured explanation with a traceable note when the answer source needs review. Cultural home: a Vietnamese university learner moving between course documents and short phone practice sessions.

Seven candidate visual systems, ordered by resonance, across printed references, campus wayfinding, spaces/materials and civic information:
1. A university course handout with a reader's margin: cool white paper, inky headings, mint reference tabs; make answer reasoning and source apparatus separable without extra boxes.
2. Campus library catalog: off-white labels, forest ink, compact humanist type and careful indexing; make a chapter and question's location effortless to recover.
3. A campus pedestrian wayfinding system: mineral blue panels, clear white type and amber destination markers; strong shell and answer-map orientation around a quiet content area.
4. Glazed ceramic in a shaded classroom courtyard: blue-green glaze, pale stone, graphite text and satin surfaces; one selected statement receives a precise inset-free tint and full outline.
5. A botanical garden identification system: leaf ink, pale gray labels, muted berry taxonomy marks; distinguish proposition, verdict and source through label hierarchy rather than ornament.
6. A public-library reading room: cool daylight, dark timber-like ink and book-spine color labels; low-chrome reading measure with a clear place marker and visible question directory.
7. A civic transport timetable: steel-blue headers, neutral paper, legible tabular rhythm and restrained orange exceptions; give grouped statements aligned choices and traceable per-part explanations without turning navigation into a transport map.

Keep ordinary quiz navigation/control patterns regardless of world. No literal paper ruling, ornamental maps, textures, cockpit/terminal costumes, invented gamification or marketing claims. The old interface is product evidence, not the redesign's visual authority.

## Historical decision round and preview evidence
Existing engine0.1.42 became available externally since earlier context failure. Did not rerun context or install/modify engine. Direction command first degraded, then one explicitly prescribed network-enabled retry succeeded with API catalog revision c3b204a1eed6. Assigned grounded candidate5, botanical labels; seed:cac7473010128112. Pick is candidate1 course handout; canon remains standing exit. Six challengers declined with fusion/case/kept lines in questions/study-direction.json and mocks/research/index.html. No winner selected.

Decision page http://127.0.0.1:58133/ (question key f3e4b846); interactive companion http://127.0.0.1:9120/interactive/?v=2 . Three no-JS first-viewport sketches under mocks/decision/; interactive sample uses exact original Q7/Q18 data, ephemeral preview selections and mock score only. Menu labels outside the sample are layout illustrations. Owner must choose before application editing or publishing. Real initial dark-mode inheritance defect was fixed before handoff.

Preview QA: 30 world/width/theme configurations,60 axe checks,0remainingviolations/overflow/pageerrors; grouped text, reason strings and source-review note match source, grade4/4using source key. Font22px at390 and reduced motion pass. Evidence review/preview/checks.json; screenshots same folder.

## Application verification and finish
Applied selected system to all existing frontend surfaces through shared tokens, structural rules, authored SVG navigation, quiet explanation/source hierarchy and explicit per-part grading. Protected content/backend/build/hosting remain untouched. Main Node24 release checks: check1PASS/test46PASS/build0. Broad168case app scan (14routes, five widths, both themes and two large-font configurations)0automaticviolations/overflow/pageerrors. Practice/exam/learning/admin flows pass; essays save/reload/compare and error retry pass; earlier keyboard/offline fixes pass. True browser200% zoom was verified in isolated Edge profiles (DPR1->2,inner1414->707 atsameouter1440,visualViewport.scale1), no overflow across four routes and both themes. Desktop sidebar bounds unchanged while center moves300px. Evidence review/application/flows.json,essay-errors.json,zoom.json and ../impeccable-audit/redesign-app.json. first-viewport passed desktop/mobile, detector ran once and returned[]. Independent finish review ship, then scoped Verdict Pass ship after one whitespace fix. Token-bearing DESIGN.md and design.json written from actual code by independent documenter. Production authenticated UI and physical-device/Safari/Firefox verification remain outside observed evidence.
