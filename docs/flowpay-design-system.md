# FlowPay visual design system

Apply this standard to new FlowPay interfaces. Money Map and Upkeep are the first implementations. Use the existing FlowPay surface, ink, focus, and divider tokens alongside the financial tokens in `scripts/guest-design.css`.

## Start with the decision

- Put the number or status that drives the next action first. Show its unit, period, and source beside it. Keep actual funds, projections, and hypothetical amounts visibly distinct.
- Give related information a shared edge, surface, or spacing. Use a single strong visual anchor, then arrange detail in reading order. Leave enough space around charts, numbers, and controls for clear figure-ground separation.
- Put words and values at chart endpoints. Pair colors with position, stable icons, and text. Keep a structured equivalent for charts and expose exact amounts even when a visual band is thin.
- Keep common actions within the item they affect. Show advanced controls when requested. Use visible choices for a small set and accessible search or a native selector for a long list. Keep one obvious path back.
- Use a short definition where the user encounters an unfamiliar term. Example amounts and scenarios should be clearly labeled. Explain the financial effect at the point of change.

These rules apply preattentive cues through size, position, and contrast, and Gestalt grouping through proximity and alignment. Recognition cues and grouped choices reduce memory and decision demands. A chart plus a nearby label supports visual and verbal processing without requiring users to decode a legend. [Visual hierarchy](https://www.nngroup.com/articles/visual-hierarchy-ux-definition/) · [Visual design principles](https://www.nngroup.com/articles/principles-visual-design/) · [Attention and visual memory](https://pubmed.ncbi.nlm.nih.gov/21788672/) · [Recognition rather than recall](https://www.nngroup.com/articles/recognition-and-recall/) · [Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) | [Choice response times](https://journals.sagepub.com/doi/10.1080/17470215208416600) | [Cognitive load](https://dblp.org/rec/journals/cogsci/Sweller88.html)

## Semantic tokens

| Role | Light accent | Redundant cues |
| --- | --- | --- |
| Income | #16866A | Wallet icon, source label |
| Bills | #5267BC | Receipt icon, obligation label |
| Necessities | #A57520 | Basket icon, category label |
| Savings and security | #197DA5 | Shield icon, value or progress |
| Personal goals | #8055C5 | Target icon, saved and target values |
| Upkeep | #B16526 | Tools icon, asset and schedule |
| Wants and enjoyment | #AD4B8F | Heart icon, category label |
| Tax | #3E6997 | Invoice icon, period and amount |
| Flexible money | #56883B | Coins icon, remaining value |
| Warning | #BC3B46 | Warning icon and explicit status |

Use the theme variants from CSS. The accent is for icons, ribbons, indicators and selected borders. Use theme ink for text and financial values. Use a 10% accent mix for hover and 15% for selected state, plus a visible border and accessible pressed state. Neutral surfaces carry supporting content. Keep warning and completion states separate from category identity. Never encode a warning or approval by color alone.

Use 8, 16, and 24 px as local spacing steps, around 10 px control and 18 px panel radii, and 44 px as the default touch target. Use visible keyboard focus and native keyboard behavior. Ensure 4.5:1 contrast for normal text, 3:1 for qualifying large text and essential graphical indicators, and verify dark mode separately. Check keyboard order, focus visibility, screen-reader names, zoom, reflow, and color-vision deficiency simulations. [Material accessibility](https://m1.material.io/usability/accessibility.html) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Type

Manrope gives primary headings and amounts a stronger silhouette. Inter supports forms, labels, and dense records. Use tabular numerals for comparisons. Plus Jakarta Sans and DM Sans are viable alternatives for a warmer tone. Space Grotesk has a distinctive display voice and would compete with dense labels if used as the default. Use system fallbacks and avoid fetching fonts at runtime. The guest build embeds the Latin variable WOFF2 files from Fontsource 5.3.2. The OFL license for each is in `scripts/vendor/planning-fonts`. [Manrope](https://fonts.google.com/specimen/Manrope) · [Inter](https://fonts.google.com/specimen/Inter) · [Plus Jakarta Sans](https://fonts.google.com/specimen/Plus+Jakarta+Sans) · [DM Sans](https://fonts.google.com/specimen/DM+Sans) · [Space Grotesk](https://fonts.google.com/specimen/Space+Grotesk)

## Motion

Use roughly 100 ms for press feedback, 150 ms for selection, 120–180 ms for tooltips, 220 ms for detail panels, and 320 ms for chart transformations. Allow up to 600 ms for an occasional goal-completion signal. Keep the latest amount immediately visible. Animate spatial relationships and confirmation, and avoid loops or delayed access to controls. Reduced motion should show the final state immediately and preserve the same actions. [Purposeful motion](https://www.nngroup.com/articles/animation-purpose-ux/) · [Animation usability](https://www.nngroup.com/articles/animation-usability/)

## Product references

Borrow principles and verify whether they help the FlowPay task. Use original layout, graphics, and wording.

| Reference | Principle to evaluate in FlowPay |
| --- | --- |
| [Monarch Money](https://help.monarch.com/hc/en-us/articles/21846787088916-Using-Reports) | Use a flow diagram for amounts that split into categories. Label destinations directly. |
| [Copilot Money](https://help.copilot.money/en/articles/9682232-cash-flow-tab-overview) | Bring category identity and amounts together in a compact financial summary. |
| [Apple Fitness](https://www.apple.com/apple-fitness-plus/) | Pair glanceable progress graphics with explicit metrics. Avoid using rings for unrelated financial totals. |
| [Stripe](https://stripe.com/payments) | Use clear typography and quieter supporting detail for dense financial information. |
| [Revolut](https://www.revolut.com/) | Use compact visual summaries and progressively reveal transaction or asset details. |
| [Duolingo](https://www.duolingo.com/) | Make progress easy to recognize and acknowledge completed actions briefly. Use a calm adult visual tone. |

## Planning review

Money Map keeps approval separate from planning. Changing a chart amount or financial perspective must leave cash, obligations, and approved reserves intact. Upkeep groups tasks, quotes, history, and decision tools around a selected asset. Photo previews are optional, processed locally into bounded images, and follow existing browser backup and recovery. Show maintenance status, projected costs, and recorded payments as distinct information. Asset age alone never determines a recommendation.

## Dates and times

Use the shared FlowPay date and time formatters and follow the repository standard in [AGENTS.md](../AGENTS.md). Use a separate line for the last retrieval timestamp beneath the balance source. Keep institution update timestamps independently labeled.
