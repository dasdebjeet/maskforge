# AI Assist UI Engineering Guidelines

This document defines the working agreement for UI changes to the MaskForge AI Assist floating toolkit. Its purpose is to make visual work predictable while protecting the model-specific behavior that already works.

## Core principle

**Treat presentation and model behavior as separate concerns.**

A UI change must not alter inference, model initialization, prompt interpretation, candidate generation, mask/vector rendering, acceptance, rejection, or persistence unless the task explicitly requests a behavior change.

When a request is ambiguous, inspect the current implementation and ask for the smallest missing clarification. Do not guess by broadly refactoring the toolkit.

## 1. Inspect before implementing

Before editing:

1. Identify the toolkit shell, shared components, model-specific panels, and their scoped styles.
2. Trace which components own model state and inference behavior.
3. Record the current behavior of every affected model and note important model-specific differences.
4. Inspect existing design tokens, typography, spacing, controls, and responsive rules.
5. Identify the smallest set of files and selectors that can deliver the requested change.

Do not start by replacing the whole component or rewriting shared CSS.

## 2. Preserve model behavior

Unless explicitly requested, preserve:

- Model identifiers, registration, initialization, loading, and configuration.
- Prompt types and prompt-to-model adapters (including positive/negative points, boxes, and text prompts).
- Candidate generation, confidence values, detection ordering, and model-specific outputs.
- Existing mask and vector preview lifecycles.
- Accept/reject actions and their state transitions.
- Annotation creation, saving, and persistence.
- Error handling, diagnostics, and model logging.

Important regression guards:

- **SAM 2.1 Tiny:** retain the live mask preview produced by positive/negative point prompts and box prompts.
- **SAM 3:** detection vector previews are shown for the detection being hovered/focused; do not add an automatic first-candidate preview or show every detection's boxes unless explicitly requested.
- **YOLOE:** preserve text-prompt and class-browser behavior while improving layout only when that is the task.

These are examples of behavior that must be checked, not permission to special-case or rewrite model adapters during a visual task.

## 3. Visual design direction

Follow the existing MaskForge visual identity:

- Dark, restrained, professional interface.
- Compact, deliberate spacing and clear hierarchy.
- Sharp geometry with restrained corner radii.
- Subtle separators and hover states.
- Existing project colors and typography tokens where they are reliable.

Avoid:

- Decorative gradients.
- Heavy or high-contrast borders.
- Oversized cards and excessive padding.
- Excessive rounding or generic dashboard styling.
- Tiny text used to force more content into a panel.
- Unnecessary animations or layout shifts.
- Emoji in the product UI.

Prefer existing design tokens. If a token is missing or unreliable, define a narrowly scoped fallback rather than changing global styles.

## 4. Shared shell, model-specific content

Standardize the parts that should feel consistent across models:

- Toolkit header and title.
- Model selector and model status.
- Section-heading hierarchy.
- Shared spacing, typography, and control sizing.
- Common review actions and diagnostics presentation.

Keep model-specific prompt controls, settings, outputs, and explanations where they are genuinely different. A shared visual shell must not flatten meaningful differences in model capabilities.

Use model-neutral class names for genuinely shared AI Assist styling. Scope styles to the AI Assist toolkit; do not rename unrelated selectors or perform broad class migrations as part of a small visual change.

## 5. Layout and scrolling

For the floating toolkit, preserve clear ownership of scrolling:

- The outer floating shell has a bounded height and does not become an independent page scroller.
- Header and model-selection areas remain visible.
- Main content scrolls within its designated region.
- Diagnostics/log content scrolls independently when appropriate.
- Opening or using the toolkit must not introduce body scrolling or unexpected canvas resizing.
- At smaller viewport sizes, controls and readable text remain usable; do not shrink typography to fit.

Do not change the scroll model without checking the complete toolkit and its interaction with the annotation canvas.

## 6. Typography and controls

Use a deliberate hierarchy rather than arbitrary per-selector font reductions:

- Toolkit title: clear primary heading.
- Model selector and primary controls: readable control text.
- Status and explanatory copy: readable body text.
- Technical metadata and compact section labels: secondary text, still legible.
- Diagnostics: compact but readable, with technical values visually distinct.

Use the established font families and local fallbacks consistently. Controls should have practical hit areas and consistent alignment. Icon-only actions must have clear accessible names/tooltips and centered icon alignment.

## 7. Implement incrementally

Work in small, reviewable steps:

1. Make the smallest shared-shell change first.
2. Check it against each supported model.
3. Update model-specific panels individually only where needed.
4. Keep behavior changes out of a presentation-only patch.
5. Avoid unrelated cleanup, renaming, or formatting churn.
6. Review the final diff for accidental changes to model logic and state handling.

If the requested result depends on a visual reference, use the supplied screenshot as the target. Do not invent a substantially different design direction.

## 8. Verification checklist

Before considering a change complete:

- [ ] TypeScript checks pass.
- [ ] Production build passes.
- [ ] Changed selectors are scoped and do not conflict with existing styles.
- [ ] Shared shell is checked across every affected model.
- [ ] Model-specific prompt controls and outputs remain intact.
- [ ] SAM 2.1 Tiny live prompt-mask preview remains functional.
- [ ] SAM 3 hover/focus detection preview behavior remains correct.
- [ ] YOLOE text prompt/class browser remains usable when affected.
- [ ] Accept/reject and annotation persistence remain unchanged.
- [ ] Floating layout, internal scrolling, and responsive behavior are checked.
- [ ] Diff contains no unrelated refactors.

A passing build is not proof of visual correctness. If a browser-rendered check was not performed, state that clearly and mark visual verification as still needed.

## 9. Git and reporting workflow

- Use a focused feature/fix branch for implementation work.
- Keep documentation-only changes separate from application changes where practical.
- Open a pull request with a concise scope and explicit behavior-preservation notes.
- Run the relevant checks before merging.
- Do not claim a visual regression check was performed unless the UI was actually rendered and inspected.

Every completion report should distinguish:

1. What files and UI areas changed.
2. What behavior was intentionally preserved.
3. Which automated checks passed or failed.
4. Which models and flows were manually checked.
5. What remains unverified.

## Reusable implementation instruction

Use this instruction when requesting or performing an AI Assist UI task:

> Inspect the current implementation before editing. Make only the requested visual change, using the existing MaskForge design direction and the smallest appropriate set of components and scoped styles. Keep presentation changes separate from model behavior. Do not modify inference, initialization, model identifiers/configuration, prompt handling, candidate generation, confidence values, mask/vector preview lifecycles, accept/reject behavior, or persistence unless explicitly requested. Preserve model-specific differences while standardizing genuinely shared UI. Avoid unrelated refactoring, global CSS changes, broad renames, gradients, heavy borders, oversized cards, and tiny typography. Verify the affected UI across all relevant models, run TypeScript and production build checks, inspect the final diff, and clearly report anything that was not browser-tested.
