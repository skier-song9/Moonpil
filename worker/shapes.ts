// 에이전트가 보낸 도형과 고치기 요청을 검사한다.
// 아는 항목만 골라 담아 화면으로 넘기고, 잘못된 것은 에이전트가 고칠 수 있게 설명을 돌려준다.

export const SHAPE_TYPES = ["ellipse", "rectangle", "diamond", "arrow", "line", "text"] as const;
export const ARROWHEADS = ["none", "arrow", "triangle", "circle", "bar", "diamond"] as const;
export const FILL_STYLES = ["solid", "hachure", "cross-hatch"] as const;
export const STROKE_STYLES = ["solid", "dashed", "dotted"] as const;
export const ANCHORS = ["left", "center", "right"] as const;

export const MAX_SHAPES = 200;
export const MAX_EDITS = 200;
export const MAX_MERMAID_CHARS = 20_000;
const MAX_COORDINATE = 100_000;
const MAX_TEXT_CHARS = 2_000;

interface CleanStyle {
  color?: string;
  fill?: string;
  fillStyle?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  rounded?: boolean;
  opacity?: number;
  roughness?: number;
  textColor?: string;
  fontSize?: number;
}

/** 화면으로 넘기는 도형. src/agentDraw.ts의 AgentShape와 같다. */
export interface CleanShape extends CleanStyle {
  type: string;
  name?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  around?: string;
  padding?: number;
  points?: Array<[number, number]>;
  from?: string;
  to?: string;
  text?: string;
  anchor?: string;
  startArrowhead?: string;
  endArrowhead?: string;
}

/** 화면으로 넘기는 고치기 요청. src/agentEdit.ts의 AgentEdit와 같다. */
export interface CleanEdit extends CleanStyle {
  id: string;
  delete?: boolean;
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export function coordinate(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE ? value : undefined;
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** 서식 항목을 골라 담는다. 값이 잘못됐으면 설명을 돌려준다. */
function cleanStyle(raw: Record<string, unknown>, where: string, into: CleanStyle): string | null {
  if (typeof raw.color === "string") into.color = raw.color.slice(0, 30);
  if (typeof raw.fill === "string") into.fill = raw.fill.slice(0, 30);
  if (typeof raw.textColor === "string") into.textColor = raw.textColor.slice(0, 30);
  if (raw.fillStyle !== undefined) {
    const fillStyle = oneOf(raw.fillStyle, FILL_STYLES);
    if (!fillStyle) return `${where}.fillStyle must be one of: ${FILL_STYLES.join(", ")}.`;
    into.fillStyle = fillStyle;
  }
  if (raw.strokeStyle !== undefined) {
    const strokeStyle = oneOf(raw.strokeStyle, STROKE_STYLES);
    if (!strokeStyle) return `${where}.strokeStyle must be one of: ${STROKE_STYLES.join(", ")}.`;
    into.strokeStyle = strokeStyle;
  }
  if (raw.strokeWidth !== undefined) {
    const strokeWidth = coordinate(raw.strokeWidth);
    if (strokeWidth === undefined) return `${where}.strokeWidth must be a number (1 thin, 2 normal, 4 bold).`;
    into.strokeWidth = clamp(strokeWidth, 0.5, 12);
  }
  if (raw.opacity !== undefined) {
    const opacity = coordinate(raw.opacity);
    if (opacity === undefined) return `${where}.opacity must be a number from 10 to 100.`;
    into.opacity = clamp(Math.round(opacity), 10, 100);
  }
  if (raw.roughness !== undefined) {
    const roughness = coordinate(raw.roughness);
    if (roughness === undefined) return `${where}.roughness must be 0, 1 or 2.`;
    into.roughness = clamp(Math.round(roughness), 0, 2);
  }
  if (raw.fontSize !== undefined) {
    const fontSize = coordinate(raw.fontSize);
    if (fontSize === undefined) return `${where}.fontSize must be a number.`;
    into.fontSize = clamp(fontSize, 8, 200);
  }
  if (typeof raw.rounded === "boolean") into.rounded = raw.rounded;
  return null;
}

/** 도형을 검사한다. 잘못된 것이 있으면 에이전트에게 돌려줄 설명을 문자열로 준다. */
export function cleanShapes(input: unknown): CleanShape[] | string {
  if (!Array.isArray(input) || input.length === 0) return "`shapes` must be a non-empty array.";
  if (input.length > MAX_SHAPES) return `Too many shapes. Send at most ${MAX_SHAPES} per call.`;
  const shapes: CleanShape[] = [];
  const names = new Set<string>();
  for (const [index, candidate] of input.entries()) {
    const where = `shapes[${index}]`;
    if (typeof candidate !== "object" || candidate === null) return `${where} must be an object.`;
    const raw = candidate as Record<string, unknown>;
    const type = oneOf(raw.type, SHAPE_TYPES);
    if (!type) return `${where}.type must be one of: ${SHAPE_TYPES.join(", ")}.`;
    const shape: CleanShape = { type };
    const styleProblem = cleanStyle(raw, where, shape);
    if (styleProblem) return styleProblem;

    // 이름은 `name`으로 받는다. 다른 도구들처럼 `id`로 보내는 경우도 받아 준다.
    const name = typeof raw.name === "string" ? raw.name : typeof raw.id === "string" ? raw.id : undefined;
    if (name !== undefined) {
      if (!/^[\w.-]{1,60}$/.test(name)) return `${where}.name may only use letters, digits, _ . and - (at most 60).`;
      if (names.has(name)) return `${where}.name "${name}" is used twice. Names must be unique within one call.`;
      names.add(name);
      shape.name = name;
    }
    // 글자는 `text`로 받는다. `label`로 보내는 경우(글자 또는 { text })도 받아 준다.
    const label = raw.label as unknown;
    const content =
      typeof raw.text === "string"
        ? raw.text
        : typeof label === "string"
          ? label
          : typeof label === "object" && label !== null && typeof (label as { text?: unknown }).text === "string"
            ? ((label as { text: string }).text)
            : undefined;
    if (content !== undefined && content.trim() !== "") shape.text = content.slice(0, MAX_TEXT_CHARS);

    if (type === "arrow" || type === "line") {
      if (typeof raw.from === "string" && raw.from !== "") shape.from = raw.from.slice(0, 100);
      if (typeof raw.to === "string" && raw.to !== "") shape.to = raw.to.slice(0, 100);
      for (const key of ["startArrowhead", "endArrowhead"] as const) {
        if (raw[key] === undefined) continue;
        const head = raw[key] === null ? "none" : oneOf(raw[key], ARROWHEADS);
        if (!head) return `${where}.${key} must be one of: ${ARROWHEADS.join(", ")}.`;
        shape[key] = head;
      }
      const attached = Boolean(shape.from && shape.to);
      if (raw.points !== undefined || !attached) {
        const least = shape.from || shape.to ? 1 : 2;
        if (!Array.isArray(raw.points) || raw.points.length < least || raw.points.length > 50) {
          return shape.from || shape.to
            ? `${where}: with only one of \`from\` / \`to\`, give \`points\` with the [x, y] of the free end.`
            : `${where} needs \`from\` and \`to\` (element names or ids), or \`points\` with 2 to 50 [x, y] pairs.`;
        }
        const points: Array<[number, number]> = [];
        for (const point of raw.points) {
          const x = Array.isArray(point) ? coordinate(point[0]) : undefined;
          const y = Array.isArray(point) ? coordinate(point[1]) : undefined;
          if (x === undefined || y === undefined) return `${where}.points must be [x, y] pairs of numbers.`;
          points.push([x, y]);
        }
        shape.points = points;
      }
    } else if (type === "text") {
      const x = coordinate(raw.x);
      const y = coordinate(raw.y);
      if (x === undefined || y === undefined) return `${where} needs numeric x and y.`;
      if (shape.text === undefined) return `${where} needs \`text\`.`;
      shape.x = x;
      shape.y = y;
      if (raw.anchor !== undefined) {
        const anchor = oneOf(raw.anchor, ANCHORS);
        if (!anchor) return `${where}.anchor must be one of: ${ANCHORS.join(", ")}.`;
        shape.anchor = anchor;
      }
    } else if (typeof raw.around === "string" && raw.around !== "") {
      shape.around = raw.around.slice(0, 100);
      const padding = coordinate(raw.padding);
      if (padding !== undefined) shape.padding = clamp(padding, 0, 500);
    } else {
      const x = coordinate(raw.x);
      const y = coordinate(raw.y);
      const width = coordinate(raw.width);
      const height = coordinate(raw.height);
      if (x === undefined || y === undefined || width === undefined || height === undefined || width <= 0 || height <= 0) {
        return `${where} needs numeric x, y, width and height (width and height above 0), or \`around\` with an element id.`;
      }
      Object.assign(shape, { x, y, width, height });
    }
    shapes.push(shape);
  }
  return shapes;
}

/** 고치기 요청을 검사한다. */
export function cleanEdits(input: unknown): CleanEdit[] | string {
  if (!Array.isArray(input) || input.length === 0) return "`edits` must be a non-empty array.";
  if (input.length > MAX_EDITS) return `Too many edits. Send at most ${MAX_EDITS} per call.`;
  const edits: CleanEdit[] = [];
  for (const [index, candidate] of input.entries()) {
    const where = `edits[${index}]`;
    if (typeof candidate !== "object" || candidate === null) return `${where} must be an object.`;
    const raw = candidate as Record<string, unknown>;
    if (typeof raw.id !== "string" || raw.id === "" || raw.id.length > 100) {
      return `${where}.id must be the id of an element, as listed by read_region.`;
    }
    const edit: CleanEdit = { id: raw.id };
    if (raw.delete === true) {
      edits.push({ id: raw.id, delete: true });
      continue;
    }
    const styleProblem = cleanStyle(raw, where, edit);
    if (styleProblem) return styleProblem;
    if (typeof raw.text === "string") edit.text = raw.text.slice(0, MAX_TEXT_CHARS);
    for (const key of ["x", "y", "width", "height"] as const) {
      if (raw[key] === undefined) continue;
      const value = coordinate(raw[key]);
      if (value === undefined) return `${where}.${key} must be a number.`;
      if ((key === "width" || key === "height") && value <= 0) return `${where}.${key} must be above 0.`;
      edit[key] = value;
    }
    if (Object.keys(edit).length === 1) {
      return `${where} changes nothing. Give \`delete: true\` or at least one of: text, x, y, width, height, color, fill, fillStyle, strokeWidth, strokeStyle, rounded, opacity, fontSize, textColor.`;
    }
    edits.push(edit);
  }
  return edits;
}
