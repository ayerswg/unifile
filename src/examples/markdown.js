/** The {document} example: what a fresh instance opens with (core/doc-instance.js). */
export const EXAMPLE = `---
title: A field guide to {document}
author: You
---

# A field guide to {document}

This is an **example**. It shows what the app can do; change any of it, or
select all and start your own. Nothing is kept until you **Save** — then it
becomes version \`001\`, and every save after that is the next number.

## Writing

Plain Markdown: *italic*, **bold**, ~~struck~~, \`code\`, [links](https://unifile.app)
and emoji — type a colon and a few letters, like :rocket:.

> Quotes are for the things worth repeating.

- Lists nest
  - like this
- [x] and tasks tick
- [ ] when you click them in the preview

A centred line ends in a marker. {.center}

## Tables that calculate

Every table is a small spreadsheet: a cell starting with \`=\` is a formula,
and a bare column letter means *this row*.

### Budget

| Item      | Qty | Price | Total      |
|-----------|----:|------:|-----------:|
| Paper     |   4 |  3.50 | =B*C       |
| Ink       |   2 | 12.00 | =B*C       |
| Postage   |  10 |  0.68 | =B*C       |
| **Total** |     |       | =SUM(D2:D4) |

Another table can use it: the grand total is \`=Budget!D5\`.

| Budget left | =200-Budget!D5 |
|-------------|----------------|

## Code

\`\`\`js
function greet(name) {
  return \`Hello, \${name}\`;
}
\`\`\`

## Pages

Export as PDF from the menu: the page size, margins and page numbers come
from the front matter at the top (\`page: a4\`, \`margin: 1in\`,
\`page-numbers: off\` …).

===

A line of three \`=\` starts a new page.
`;
