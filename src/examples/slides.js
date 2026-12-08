/** The {slides} example: what a fresh instance opens with (core/doc-instance.js). */
export const EXAMPLE = `---
theme: gaia
paginate: true
footer: An example deck
---

<!-- _class: lead -->

# Making slides with {slides}

Plain Markdown · one file · works offline

---

## How a deck is written

- A line of \`---\` starts the next slide
- The block at the top sets the **theme**, page numbers, the footer
- A comment like \`<!-- _class: lead -->\` styles one slide

---

## Two columns of thought

Images are added from the menu (**Insert image…**) or by pasting —
they are kept with the document, not in the text.

Write \`![bg right:40%](photo.jpg)\` to put one beside the text.

---

<!-- _backgroundColor: #1a1a1a -->
<!-- _color: #f5f5f5 -->

## Present it

Export **HTML** for a deck that presents itself (\`F\` for full screen,
arrows to move), or **PDF** for one slide per page.

> Change anything — nothing is kept until you Save version 001.
`;
