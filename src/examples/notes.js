/** The {notes} example: what a fresh instance opens with (core/doc-instance.js). */
export const EXAMPLE = `---
title: Garden plan
tags: [example, garden]
season: spring 2027
---

# Garden plan

An **example** note. Notes are Markdown with a few extras — try them here,
then make this note your own. #garden/planning

## Beds

- [x] Measure the south bed ^measure
- [ ] Order seed potatoes before @2027-02-01
- [ ] Move the rhubarb

> [!tip] Sun
> The south bed gets six hours of sun from May — tomatoes go there.

> [!toggle] What went wrong last year
> Slugs. Copper tape around the lettuce bed next time.

## Links and blocks

A \`[[link]]\` to a heading in this note: [[#Beds]]. A block can be quoted
anywhere by its id:

![[#^measure]]

| Bed   | Crop      | Sown       |
|-------|-----------|------------|
| South | Tomatoes  | @2027-04-15 |
| East  | Lettuce   | @2027-03-20 |

Press **Ctrl+K** (⌘K on a Mac) to search, and open the graph from the bar
above the page.
`;
