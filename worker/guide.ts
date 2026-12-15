// 에이전트에게 주는 그리기 안내문. drawing_guide 도구가 돌려준다.
// 도구 설명에 다 넣으면 Moonpil을 쓰지 않는 대화에서도 매번 읽히므로, 그리기 전에 한 번 읽게 따로 두었다.

export const DRAWING_GUIDE = `# Drawing on a Moonpil board

The board belongs to the user. They sketch and write on it by hand, and what you add sits next to their work. First decide which of two jobs you are doing.

## Job 1: marking up the user's work

The user asks you to point at, circle, correct or comment on something they drew.

- If the thing has an id in read_region's list, mark it with \`around\`: {"type":"ellipse","around":"<id>"}. The position is then exact.
- Handwriting has no id. Take its position from the image, convert pixels to units with the factor read_region gives, and draw a little larger than the thing so nothing is cut through.
- Use a color that stands out from what is there. Red is the default for \`around\`. Give no fill, so their work stays visible.
- Keep it light: a circle, an arrow, a few words. Write comments in empty space beside the thing with an arrow to it, never on top of their writing. The "Pen strokes" line of read_region tells you which area is covered.

## Job 2: drawing a diagram or an explanation

Pick the tool:

- \`draw_diagram\` takes Mermaid and lays the diagram out for you. Use it for a flowchart, sequence, class, state or ER diagram when automatic layout is good enough. Other Mermaid types (pie, gantt, mindmap) arrive as one picture that cannot be edited piece by piece, so draw those with draw_shapes. Color nodes with Mermaid's own \`style A fill:#a5d8ff,stroke:#1971c2\` or \`classDef\` lines.
- \`draw_shapes\` puts each shape where you say. Use it when position, grouping or color carries meaning, or when the drawing has to fit around what the user already drew.

Both produce ordinary shapes that the user can move and edit afterwards.

### Layout with draw_shapes

Plan on a grid before writing any shape: decide the x of each column and the y of each row, then fill in.

- Boxes: at least 160 x 70. Give boxes of the same kind the same size.
- Gaps: at least 80 between two boxes joined by an arrow, 140 if the arrow has a label, 40 between unrelated things.
- Text: fontSize 20 in boxes, 28 for a title, 16 for side notes. Never below 16.
- Text width: one line is about (characters x fontSize x 0.55) wide for Latin text and (characters x fontSize) for Korean, Chinese or Japanese. A label that is too long for its box is broken into lines between words, and the box grows taller. If a single word is wider than the box, the box is widened around its center. Either can push it into a neighbor, so size boxes for their text.
- Put a title with {"type":"text","anchor":"center","x":<center of the diagram>, ...}. With \`anchor\` you do not need to estimate the width.
- Stay inside the region: x from 0 to its width, y from 0 to its height. Anything outside is still drawn, but it lies outside the region. If the drawing cannot fit, say so and offer to use #all or a larger region.
- Do not cover the user's work. Draw in empty space.

### Connecting

- Give each box a \`name\`, then join boxes with {"type":"arrow","from":"a","to":"b"}. The arrow runs from edge to edge, and it stays attached when the user moves a box. \`from\` and \`to\` also accept the id of an element that is already on the board.
- Use \`points\` only for a line that is not attached to anything.
- Arrowheads: \`endArrowhead\` and \`startArrowhead\` take none, arrow, triangle, circle, bar or diamond. An arrow has "arrow" at its end by default; a line has none.
- Names only last for one call. Afterwards use the ids the call returned.

### Color and style

A color name means a dark tone as \`color\` (the outline) and a pastel of the same family as \`fill\`. Hex values are taken as given.

| name | outline | fill | a common use |
|---|---|---|---|
| blue | #1971c2 | #a5d8ff | input, client, the main path |
| green | #2f9e44 | #b2f2bb | result, success, storage |
| orange | #f08c00 | #ffd8a8 | external service, waiting |
| purple | #9c36b5 | #eebefa | processing, logic |
| red | #e03131 | #ffc9c9 | error, problem, mark-up |
| teal | #0c8599 | #99e9f2 | data, cache |
| yellow | #f5b800 | #ffec99 | note, decision |
| gray | #868e96 | #e9ecef | background, inactive |

- Give each kind of thing one color, and use two to four colors in a diagram. A legend is not needed if the colors are few.
- A filled box reads best with a matching outline: {"color":"blue","fill":"blue"}. Its label is black unless you set \`textColor\`.
- \`rounded: true\` suits most boxes. \`strokeStyle: "dashed"\` suits optional or asynchronous steps. \`strokeWidth\` is 1 thin, 2 normal, 4 bold.
- To group boxes, draw a large rectangle behind them: list it first (earlier in the list means further back), with a fill, \`opacity: 40\` and a small text title at its top-left corner.
- \`roughness\` 1 is the hand-drawn look of the board and the default. Use 0 only if the user wants straight lines.

### Example

A request passes through three services, with the middle one highlighted and a note under it.

[
  {"type":"text","x":400,"y":20,"anchor":"center","text":"Login flow","fontSize":28},
  {"type":"rectangle","name":"app","x":40,"y":90,"width":180,"height":80,"rounded":true,"color":"blue","fill":"blue","text":"App"},
  {"type":"rectangle","name":"auth","x":310,"y":90,"width":180,"height":80,"rounded":true,"color":"purple","fill":"purple","text":"Auth service"},
  {"type":"rectangle","name":"db","x":580,"y":90,"width":180,"height":80,"rounded":true,"color":"green","fill":"green","text":"User DB"},
  {"type":"arrow","from":"app","to":"auth","text":"token"},
  {"type":"arrow","from":"auth","to":"db","strokeStyle":"dashed"},
  {"type":"text","x":400,"y":200,"anchor":"center","text":"checks the token on every request","fontSize":16,"color":"gray"}
]

## After every drawing

- draw_shapes, draw_diagram and edit_elements return a picture of the region as it now looks. Look at it. Check for overlapping boxes, text that runs out of its box, arrows crossing labels, and anything that covers the user's work.
- Fix what you find with \`edit_elements\`: move or resize by id, change text or style, or delete. Do not draw the whole thing again.
- When the user asks for a change to something you drew earlier, edit those elements by id. Redraw only when the structure itself changes.
- Elements you made are listed with \`by=agent\`. Change or delete the user's own elements only when they ask you to.
`;
