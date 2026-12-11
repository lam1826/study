---
name: "Ôn Tập Việt Quiz"
description: "Blue wayfinding around a focused Vietnamese study column."
colors:
  course-blue: "#28547d"
  primary-hover: "#1d4266"
  canvas: "#f1f4f7"
  paper: "#ffffff"
  ink: "#243447"
  muted: "#586b7e"
  line: "#ccd6e1"
  focus: "#2d6397"
  field-edge: "#6b7d91"
  selected: "#e4edf6"
  selected-edge: "#577da3"
  rail: "#244b70"
  rail-ink: "#f1f6fb"
  correct: "#20613f"
  correct-bg: "#e8f3ec"
  correct-edge: "#629a78"
  incorrect: "#a52d44"
  incorrect-bg: "#fbecef"
  incorrect-edge: "#c97789"
  note: "#79500f"
  note-bg: "#fff4da"
  note-edge: "#b98b38"
  dark-canvas: "#181d25"
  dark-paper: "#202731"
  dark-ink: "#e1e7ef"
  dark-muted: "#b0bbc9"
  dark-line: "#46515f"
  dark-blue: "#a6c6e8"
  dark-primary: "#9ebddf"
  dark-primary-hover: "#b2cce7"
  dark-primary-ink: "#172a3f"
  dark-focus: "#b4d2f0"
  dark-field-edge: "#8293a8"
  dark-selected: "#2a3c50"
  dark-selected-edge: "#8eafd2"
  dark-rail: "#1e2c3d"
  dark-rail-ink: "#e5edf6"
  dark-correct: "#b2dfc2"
  dark-correct-bg: "#20382c"
  dark-correct-edge: "#719b80"
  dark-incorrect: "#f2b3bf"
  dark-incorrect-bg: "#3c2830"
  dark-incorrect-edge: "#b97c8b"
  dark-note: "#e8ce9d"
  dark-note-bg: "#332c20"
  dark-note-edge: "#aa8a51"
typography:
  body:
    fontFamily: '"Segoe UI", system-ui, sans-serif'
    fontSize: "1rem"
    lineHeight: 1.65
  headline:
    fontSize: "clamp(1.55rem, 2.5vw, 2rem)"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.025em"
  section:
    fontSize: "1.22rem"
    fontWeight: 650
    lineHeight: 1.4
    letterSpacing: "-0.015em"
  question:
    fontSize: "clamp(1.25rem, 1.8vw, 1.65rem)"
    lineHeight: 1.5
  statement:
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.75
  explanation:
    fontSize: "0.95rem"
    lineHeight: 1.8
  verdict:
    fontSize: "0.9rem"
    fontWeight: 750
    lineHeight: 1.5
  badge:
    fontSize: "0.76rem"
    fontWeight: 650
rounded:
  badge: "5px"
  tile: "6px"
  choice: "7px"
  control: "8px"
  field: "9px"
  card: "11px"
spacing:
  choice-gap: "0.5rem"
  content-gap: "1rem"
  statement-block: "1.3rem"
  column-gap: "2rem"
components:
  button-primary:
    backgroundColor: "{colors.course-blue}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    padding: "0.6rem 0.95rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0.6rem 0.95rem"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "0.7rem 0.8rem"
  navigation-current:
    backgroundColor: "{colors.rail-ink}"
    textColor: "#234c72"
    rounded: "{rounded.choice}"
    padding: "0.65rem 0.6rem"
  badge:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.course-blue}"
    typography: "{typography.badge}"
    rounded: "{rounded.badge}"
    padding: "0.35rem 0.6rem"
  card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.card}"
    padding: "1.3rem"
  grouped-choice:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.muted}"
    rounded: "{rounded.choice}"
    padding: "0.6rem 0.8rem"
  verdict-correct:
    backgroundColor: "{colors.correct-bg}"
    textColor: "{colors.correct}"
    rounded: "{rounded.control}"
    padding: "0.85rem 1rem"
  source-note:
    backgroundColor: "{colors.note-bg}"
    textColor: "{colors.note}"
    rounded: "{rounded.control}"
    padding: "0.85rem 1rem"
---

# Design System: Ôn Tập Việt Quiz

## Overview

**Creative North Star: "A focused question column"**

The owner chose the botanical preview's layout with the course-blue palette. Blue gives the navigation shell its identity; the central study column stays quiet. Operate mode supports answering and navigation. Read mode gives explanations, lesson text and sources room to breathe.

Frequent dark-mode use calls for neutral charcoal surfaces and readable off-white text. Correctness, selection and unresolved source review have separate visual meanings. Keep familiar web controls, Vietnamese text with diacritics, and each parent question with all its statements.

**Key Characteristics:**
- Blue wayfinding around a calm reading area.
- Explicit chosen-answer, source-answer and grading labels.
- Stationary laptop navigation with responsive secondary content.
- Flat surfaces, restrained borders and compact rounding.

This documents the built application in `web/style.css` (the final selected-system block takes precedence), `web/learn.css`, `web/index.html`, `web/app.js` and `web/answer-key.js`. The owner-approved direction lives in `.impeccable/surfaces/study-redesign.md`; `PRODUCT.md` owns product scope. This presentation change preserves content, grading rules, saved work, backend, packages, scripts and hosting. Review captures under `.impeccable/review/application/` record evaluated states; they do not establish blanket accessibility conformance.

## Colors

Muted course blue provides orientation; neutral surfaces carry the content. Frontmatter pairs light roles with explicit `dark-` counterparts; switch the semantic CSS variables together through `data-theme="dark"`.

### Primary

- **Course Blue** (`course-blue`): links, navigation and light primary actions. Dark links use `dark-blue`, while solid actions use `dark-primary` with `dark-primary-ink`.
- **Blue Rail** (`rail`, `rail-ink`): the left navigation shell. Selected navigation reverses to a pale surface and dark blue text; dark mode uses its dedicated rail colors.
- **Selection Blue** (`selected`, `selected-edge`): an answer chosen before grading. Selection is distinct from correctness.

### Semantic

- **Correct Green** (`correct`, `correct-bg`, `correct-edge`): source-key answers and successful learner verdicts.
- **Incorrect Rose** (`incorrect`, `incorrect-bg`, `incorrect-edge`): a selected answer that does not match the key.
- **Review Amber** (`note`, `note-bg`, `note-edge`): unresolved source notes, including existing source-review warnings.

### Neutral

- **Mineral Ground / White Surface** (`canvas`, `paper`): page and controls; dark equivalents are neutral charcoal.
- **Reading Ink / Supporting Ink** (`ink`, `muted`): primary text and secondary/source text. Headings explicitly inherit the current text role.
- **Separator / Field Edge / Focus** (`line`, `field-edge`, `focus`): quiet divisions, discoverable controls and keyboard position. Rail focus uses rail ink.

**The Semantic Labels Rule.** Color repeats explicit text and icons. The answer word “Sai” can be the correct source answer: grade the chosen option against the key, then show “BẠN TRẢ LỜI ĐÚNG” or “BẠN TRẢ LỜI SAI” independently of that word. Keep “Bạn chọn” and “Đáp án đúng” separate; amber source uncertainty never substitutes for an incorrect verdict.

## Typography

**Body Font:** Segoe UI, system-ui, sans-serif. The root defaults to 16px and the Aa preference supports 14–22px; rem dimensions grow with it. There is no external display face or decorative type system.

### Hierarchy

- **Headline:** the fluid `headline` role; page titles, with compact negative tracking.
- **Section:** the `section` role; local headings. Home sections use 1.12rem.
- **Question:** the fluid `question` role, up to 60ch; at 680px and below use 1.28rem with 1.5 line-height.
- **Statement / Explanation:** normal-weight 1rem statements at 1.75 line-height; explanations use 0.95rem at 1.8. Long Vietnamese content wraps inside its column.
- **Verdict / Label:** 750-weight verdict headings; option status uses 650–700 weight. Supporting labels stay quieter than the question.

## Layout

Above 900px, a fixed 12.25rem rail and sticky top bar frame the page. Main content has a 94rem maximum, 2rem top padding and `clamp(1.1rem, 2.5vw, 2.7rem)` horizontal padding. Quiz content uses `minmax(0, 1fr) 14rem` columns with a 2rem gap. The right question map is sticky below the top bar, independently scrollable when tall, and remains visible as central content scrolls. The rail can be collapsed by its existing desktop control.

At 900px and below, the rail becomes an off-canvas drawer and the map loses sticky positioning. From 681–900px, the existing static 200px map column remains. At 680px and below, quiz content becomes one column, the map's details start collapsed, and horizontal page padding is 1rem. Learning splits collapse at 930px; the session outline hides. Chapter reading gains a sticky question list only from 1200px.

Keep the 0.5rem choice gap, 1rem content spacing, 1.3rem statement padding and 2rem desktop column gap. Grouped binary choices form two equal columns with a 24rem maximum. Align their choices, verdicts and notes beneath the statement text. Revealed explanations stay below their question rather than creating another side-by-side answer column; learning readers stop at 70ch.

The top offset is `max(76px, 4.25rem)`. Question navigation is sticky on larger screens and fixed below 680px, with 48px-high actions. Safe-area and platform-widget lift feed `--safe-bottom`; content and scroll padding reserve space around fixed bars. Site-wide mobile navigation yields to the question's own navigation during answering and focused study.

## Elevation & Depth

Cards, top bars and answer areas use flat tonal layering and separator lines; the selected system removes their ambient shadows. Popovers and transient feedback retain `--shadow`: `0 8px 24px #162c4218` in light mode and `0 8px 24px #0004` in dark mode. The mobile drawer retains `10px 0 40px #102a4920`; the selected segment uses `0 1px 4px #0000001f`. Inset outlines mark chosen answers and current map tiles without replacing keyboard focus.

## Shapes

Use the existing compact radius vocabulary: badges 5px, map tiles 6px, grouped choices and rail links 7px, buttons/options/verdicts 8px, fields/notes 9px where their component specifies it, and general cards 11px (10px on phones). Borders are mostly 1px; revealed key and wrong-answer options use 2px semantic edges. Keep the question itself unboxed and use separators between grouped statements. Existing avatars and progress bars retain their circular/pill shapes.

## Components

- **Buttons — direct and familiar.** Primary uses the solid blue token, a darker hover fill in light mode and a lighter hover fill in dark mode. Secondary uses the paper surface. Standard controls have 44px minimum height, 8px corners and `0.6rem 0.95rem` padding. Disabled buttons use 0.5 opacity; revealed answer options remain fully opaque. Pressed state is expressed through the control's selected state, without added motion.
- **Fields — clearly bounded.** Inputs, selects and textareas use paper/ink, field-edge borders, 9px corners and 46px minimum height. Labels remain visible; placeholders use supporting ink. Textareas resize vertically. Errors appear adjacent to form actions with explicit text and incorrect semantic colors.
- **Navigation — a stable place marker.** Selected rail links use a pale fill, dark blue text and `aria-current="page"`; hover shares the fill. The map uses numbers, an inset current marker, check/cross grading marks and a separate flag. Phone drawers preserve focus handling; map expansion uses native details/summary.
- **Badges and cards — quiet organization.** Blue badges use 5px corners and `0.35rem 0.6rem` padding. General cards use paper, a line border and 1.3rem padding. Home and learning catalogs prefer rows and separators. Question content and source references stay flat.
- **Grouped choices — one complete question.** Each statement is a fieldset with a legend and native radio choices, 46px minimum choice height, 7px corners and `0.6rem 0.8rem` padding. Chosen state uses blue plus an inset edge. Revealed key/wrong states use green/rose, 2px borders and text labels; native radios support arrow keys within each statement.
- **Verdicts and sources — inspectable feedback.** Each reviewed statement has a strong labeled verdict, separate picked/key lines and its explanation below. Unanswered stays neutral; answer-only reading says “ĐÁP ÁN ĐÚNG.” Correct source answers remain green even when their literal text is “Sai.” Source-review notes use amber panels; source citations use muted text and traceable links.

Keyboard focus is a 3px outline with 3px offset, with rail-ink focus against the blue shell. Keep skip navigation, accessible names, pressed/current states and status announcements. Mobile controls and fixed bars must remain usable at large text and browser zoom. Reduced motion disables the drawer transition and spinner animation and uses automatic scrolling. Normal drawer motion is `transform 0.2s ease`; the loading spinner is `spin 0.75s linear infinite`.

## Do's and Don'ts

### Do:

- **Do** switch the paired light/dark semantic roles together; keep off-white reading ink on neutral charcoal.
- **Do** retain explicit verdict, chosen-answer and source-answer labels alongside green/rose feedback.
- **Do** keep amber source-review notes separate from grading and preserve each group's statement order and explanations.
- **Do** preserve the stationary laptop rail/map, native keyboard behavior, 3px focus outline and reduced-motion behavior.

### Don't:

- **Don't** infer correctness from the literal answer word “Sai” or from color alone.
- **Don't** add decorative textures, ornamental maps, invented gamification or marketing claims.
- **Don't** replace the calm reading column with nested cards, or hide text behind fixed bars.
- **Don't** treat presentation tokens as authorization to change course content, saved work, backend or hosting.
