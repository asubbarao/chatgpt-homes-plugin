# UI guidelines

- URL: https://developers.openai.com/plugins/concepts/ui-guidelines
- Fetched: 2026-12-21 via WebFetch (stored copy 2026-12-19 05:06 UTC)
- Note: summarized by the fetch tool, not verbatim.

## Overview
Optional plugin UI should extend user actions without breaking conversation flow. Use display modes "only when visual interaction improves the workflow."

## Design system
- `@openai/apps-sdk-ui` (https://openai.github.io/apps-sdk-ui/) optional: Tailwind styling, CSS-variable design tokens, accessible components.
- Optional Figma component library (https://www.figma.com/community/file/1625636989296445101).

## Display modes
Every app initially appears **inline**. Modes: inline (inline card, inline carousel), fullscreen, picture-in-picture (PiP).

### Inline
- Appears before the generated model response. Layout: icon + tool-call label, inline display, follow-up (model text).
- Follow-up: "Avoid content that is redundant with the card."

### Inline card
- For: single action/decision, small structured data, self-contained widget.
- Title if document-based or parent-child items. Expand → fullscreen. Show more → more list items.
- Primary actions: "Limit to two actions," at bottom; actions start a conversation turn or a tool call.
- Edits persist. Layout may expand up to mobile display height.
- Rules: max two actions (one primary, one optional secondary); "Cards should not contain multiple drill-ins."; no nested scrolling — "Cards should auto fit their content."; "Don't replicate ChatGPT features in a card."

### Inline carousel
- For small lists of similar items with rich visuals. Items should always include an image; titles typical.
- Metadata text: "Avoid showing more than two lines of text" (layout section) vs "three lines max" (rules) — **page is internally inconsistent**.
- Rules: 3–8 items; one optional CTA per item; consistent visual hierarchy.

### Fullscreen
- Rich tasks / detailed browsing. System composer stays overlaid: "Design your UX to work with the system composer."
- Existing editors/admin UIs can be embedded if they meet iframe requirements.
- Thinking state: composer shimmers while streaming; responses show a truncated snippet above composer.

### Picture-in-picture (PiP)
- Ongoing activities (games, live sessions). Fixed to top on scroll until dismissed/session ends.
- Keep state responsive to composer input; close automatically when session ends; don't overload with controls.

## Visual design guidelines
- Color: system colors for text, icons, dividers; brand accents on primary buttons; avoid custom gradients/patterns.
- Typography: inherit system font stack; no custom fonts, even fullscreen; limit size variation (prefer body, body-small).
- Spacing/layout: system grid spacing, system corner radii; avoid cramped or edge-to-edge text.
- Icons/imagery: monochromatic outlined icons; "Do not include your logo as part of the response."; imagery follows enforced aspect ratios.

## Accessibility
- WCAG AA minimum contrast; alt text for all images; support text resizing without breaking layout.

## Content security policy (CSP)
- Configure CSP for network requests, resources, embedded frames; keep allowlists narrow; avoid "broadly permissive sources." (Details: /plugins/build/chatgpt-ui#content-security-policy-csp)

## Rules
- SHOULD: use larger display modes "only when visual interaction improves the workflow."
- MUST/SHOULD (card): max 2 actions (1 primary + 1 secondary); "Cards should not contain multiple drill-ins."; "Cards should auto fit their content." (no nested scroll); "Don't replicate ChatGPT features in a card."
- SHOULD: "Avoid content that is redundant with the card" in the model follow-up.
- Carousel: 3–8 items; image always; one optional CTA per item; ≤2 (or 3) lines of metadata.
- Fullscreen: "Design your UX to work with the system composer."
- PiP: close automatically when session ends; responsive to composer.
- Visual: system colors/fonts/spacing/radii; no custom fonts; no gradients/patterns; "Do not include your logo as part of the response."; monochrome outlined icons.
- A11y: WCAG AA contrast; alt text for all images; text resizing.
- CSP: narrow allowlists; avoid "broadly permissive sources."
