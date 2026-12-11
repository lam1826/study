# Product

<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
The owner uses this Vietnamese-language study application personally to learn university subjects and prepare for exams on a phone and laptop. Commercial-grade completeness is a quality requirement, not a request to sell subscriptions.

## Product Purpose
Help the learner understand new lessons, consolidate older knowledge, practice questions, inspect explanations and return to saved work across devices.

## Operating Context
Four existing subjects: Vietnamese Communist Party history, LAN technology, distributed application development, and requirements analysis and management. Source materials are the owner's Word question papers and course lecture PDFs. Long Vietnamese text, explanations, source citations and grouped true/false items are core content.

## Capabilities and Constraints
- Existing workflows: subject/chapter navigation, practice/exams, single and multiple choice, grouped true/false and matching, essay drafts, answer review, guided learning/review, progress, source documents and owner administration.
- Preserve all question text, options, answer keys, explanations, source references, IDs, saved attempts and progress. Preserve grouped questions as one question. Preserve numbered blanks and current shuffle/grading rules.
- Preserve current framework-free web application and its Cloudflare Worker, D1, R2 and ChatGPT Sites identity. No backend, schema, migration, build-script, package or hosting changes in this redesign.
- Retain autosave, conflict handling, offline recovery and the keyboard/focus/reduced-motion fixes shipped in PR18.
- No sales, billing, advertising, invented metrics or additional features.
- Redesign is authorized for frontend presentation, with preview and explicit owner choice required before production UI replacement or deployment.

## Brand Commitments
Keep the product name Ôn Tập Việt Quiz and Vietnamese interface. Owner selected the botanical preview's layout and the course preview's blue palette in chat on 2026-12-11, with frequent dark-mode use. Use a blue rail with a calm, neutral charcoal dark reading area, legible off-white text and prominent green/red grading that distinguishes the selected answer from the source answer. Source-review notes remain amber and separate from incorrect-answer verdicts. This choice authorizes Phase2 application rollout after the requested preview corrections; no repeated world-choice gate.

## Evidence on Hand
- GitHub main 4a6a505 at discovery, current production Sites36; reverify before publication.
- content/added/requirements-1.json contains the original grouped Q7 and Q18, including source explanations and a real CẦN XEM LẠI note.
- Existing source, local in-memory preview, and previous before/after screenshots under ../impeccable-audit/.

## Product Principles
1. Put learning content and truthful feedback before decoration.
2. Separate selected answers, correct answers, explanation and unresolved source notes.
3. Keep a group's sub-statements together and sources traceable.
4. Adapt the task to phone and laptop while preserving familiar controls.
5. Preserve user work and accurately disclose what has been verified.

## Accessibility & Inclusion
Target WCAG 2.2 AA; legible Vietnamese with diacritics, visible keyboard focus, non-color state labels, reduced motion and large text. Review at 320, 390, 768, 1366 and 1440 CSS pixels and browser zoom 200%. Mobile is a web viewport, not a native app.
