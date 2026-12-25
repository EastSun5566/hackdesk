---
title: Render Preview
tags: [hackdesk, sample]
lang: zh-tw
---

# Render Preview

A sample note for `pnpm render:preview`. It covers each live-preview feature, so a styling change can be checked in one shot. Paragraph with **bold**, *italic*, ~~strike~~, `inline code`, ==mark==, and a [link](https://hackmd.io).

Icons as HackMD writes them (Font Awesome 4.7): <i class="fa fa-pencil"></i> edit, <i class="fa fa-file-text-o"></i> note, <i class="fa fa-github"></i> GitHub, <i class="fa fa-star fa-fw"></i> star.

A line with [one link](https://hackmd.io) and [another link](https://hackmd.io/s/features) and **bold** text.

Reference links: [by label][hackmd], [hackmd][] and [hackmd]. Without a definition, [text][nothing] stays as it is.

[hackmd]: https://hackmd.io "HackMD"

## Lists

- First bullet item
- Second bullet item that is long enough to wrap onto a second line at the default editor width, so the hanging indent shows
  - Nested bullet
    - Deeper bullet
- [ ] An open task
- [x] A finished task

1. One
2. Two
   1. Nested ordered

## Images

![A mountain at dusk](photo.svg)

![image](photo.svg "Caption from the title")

![Sized to 200 wide](photo.svg =200x)

![Sized by height](photo.svg =x90)

![Half width](photo.svg =50%x)

## Inline HTML

Press <kbd>Cmd</kbd> + <kbd>K</kbd>. H<sub>2</sub>O and x<sup>2</sup>, <mark>marked</mark>, <ins>inserted</ins>, <del>deleted</del>, <u>underlined</u>, <b>bold</b>, <i>italic</i>, <small>small</small>, <abbr title="HyperText Markup Language">HTML</abbr>.
<span style="color: #d14">Red text</span> and <span style="background-color: yellow; position: fixed">highlighted</span><br>after a break.

<details>
<summary>Click to expand</summary>

Hidden body.
</details>

<img src="photo.svg" width="160" alt="An HTML image">

## Code blocks

```js=
const greet = (name) => {
  // say hello
  return `Hello, ${name}!`;
};
console.log(greet('world'), 42, true);
```

```python=+
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)
```

```bash!
echo "a deliberately long command line that wraps because the fence ends with an exclamation mark" --flag=value
```

```
plain fence with a very long line that should either wrap or scroll horizontally depending on the chosen design for code blocks in this editor
```

## Blocks

> A blockquote line.
> A second line that is long enough to wrap onto another line at the default width, so the bar shows its full height.

> A quote with metadata.
> [name=Someone] [time=Thu, Oct 29, 2026 7:41 PM] [color=#2b8a3e]

- A list item with a tag [name=Someone]

Outside a list or quote, [name=Someone] and [undefined reference] are plain text.

> [!NOTE]
> A GitHub-style alert.

> [!TIP] An alert with its own title
> The title replaces "Tip".

> [!danger]
> Not an alert type on hackmd.io, so an ordinary quote.

:::info
An info container.
:::

:::success
A success container.
:::

:::warning
A warning container.
:::

:::danger
A danger container.
:::

:::spoiler Click to **expand**
A spoiler, collapsed when published.
:::

:::spoiler {state="open"} Open by default
A spoiler that starts open.
:::

:::spoiler
A spoiler without a summary.
:::

An inline ||spoiler|| in a sentence.

| Column | Value |
| ------ | ----- |
| a      | 1     |

$$
E = mc^2
$$

Inline math $a^2 + b^2 = c^2$ and display math within a line $$\sum_{i=1}^n i = \frac{n(n+1)}{2}$$ as HackMD shows it.

$$e^{i\pi} + 1 = 0$$

```csvpreview header="true" delimiter=";"
Plugin;Fences
hackdesk.markdown;"math; mermaid; csvpreview"
```

```math
\int_0^1 x^2 \, dx = \frac{1}{3}
```

## Diagrams

```mermaid
flowchart LR
  A[Write a note] --> B{Synced?}
  B -- yes --> C[Share link]
  B -- no --> D[(Local vault)]
```

```mermaid
flowchart LR
  E["Area $$\pi r^2$$"] --> F["$$x^2 + \frac{a}{b}$$"]
```

```mermaid
sequenceDiagram
  Alice->>HackMD: Push note
  HackMD-->>Alice: Saved
```

```mermaid
pie title Notes by team
  "Docs" : 30
  "Design" : 18
  "Infra" : 14
  "Sales" : 11
  "Support" : 9
  "Legal" : 7
  "Ops" : 6
  "QA" : 5
```

```mermaid
gantt
  dateFormat YYYY-MM-DD
  section Release
  Spike   :a1, 2026-12-01, 3d
  Ship it :after a1, 2d
```

```mermaid
gitGraph
  commit
  branch feature
  commit
  checkout main
  branch fix
  commit
  checkout main
  merge feature
  merge fix
```

```mermaid
mindmap
  root((HackDesk))
    Editor
    Sidebar
    Sync
```

Last line.
