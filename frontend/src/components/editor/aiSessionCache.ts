import {
  AnchorPoint,
  ArrowType,
  DiagramConnector,
  DiagramData,
  DiagramShape,
  DiagramType,
  LineStyle,
  ShapeAttribute,
} from "./types";

export type AiGenerationMode = "update" | "replace";

export interface AiSessionTurn {
  prompt: string;
  diagramName: string;
  shapeCount: number;
  connectorCount: number;
  timestamp: number;
}

export interface CompactDiagramShape {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fill?: string;
  stroke?: string;
  attributes?: string[];
  methods?: string[];
  stereotype?: string;
  erdAttributes?: ShapeAttribute[];
  lifelineLength?: number;
  fragmentType?: "alt" | "loop" | "opt" | "par";
}

export interface CompactDiagramConnector {
  id: string;
  fromShapeId: string;
  fromPoint: AnchorPoint;
  toShapeId: string;
  toPoint: AnchorPoint;
  style: LineStyle;
  startArrow: ArrowType;
  endArrow: ArrowType;
  dashed: boolean;
  label?: string;
  startLabel?: string;
  endLabel?: string;
}

export interface CompactDiagramSnapshot {
  name: string;
  type: DiagramType;
  shapes: CompactDiagramShape[];
  connectors: CompactDiagramConnector[];
}

export interface AiSessionCache {
  turns: AiSessionTurn[];
  lastSnapshot: CompactDiagramSnapshot | null;
}

const MAX_SESSION_TURNS = 6;

function sessionStorageKey(diagramId: string): string {
  return `stargraph_ai_session_${diagramId}`;
}

export function toCompactDiagramSnapshot(
  diagram: Pick<DiagramData, "name" | "type" | "shapes" | "connectors">,
): CompactDiagramSnapshot {
  return {
    name: diagram.name,
    type: diagram.type,
    shapes: diagram.shapes.map((s) => {
      const compact: CompactDiagramShape = {
        id: s.id,
        type: s.type,
        label: s.label,
        x: Math.round(s.x),
        y: Math.round(s.y),
        width: Math.round(s.width),
        height: Math.round(s.height),
      };
      if (s.style?.fill) compact.fill = s.style.fill;
      if (s.style?.stroke) compact.stroke = s.style.stroke;
      if (s.attributes?.length) compact.attributes = [...s.attributes];
      if (s.methods?.length) compact.methods = [...s.methods];
      if (s.stereotype) compact.stereotype = s.stereotype;
      if (s.erdAttributes?.length) {
        compact.erdAttributes = s.erdAttributes.map((a) => ({ ...a }));
      }
      if (typeof s.lifelineLength === "number") {
        compact.lifelineLength = s.lifelineLength;
      }
      if (s.fragmentType) compact.fragmentType = s.fragmentType;
      return compact;
    }),
    connectors: diagram.connectors.map((c) => {
      const compact: CompactDiagramConnector = {
        id: c.id,
        fromShapeId: c.from.shapeId,
        fromPoint: c.from.point,
        toShapeId: c.to.shapeId,
        toPoint: c.to.point,
        style: c.style,
        startArrow: c.startArrow,
        endArrow: c.endArrow,
        dashed: c.dashed,
      };
      if (c.label) compact.label = c.label;
      if (c.startLabel) compact.startLabel = c.startLabel;
      if (c.endLabel) compact.endLabel = c.endLabel;
      return compact;
    }),
  };
}

export function loadAiSessionCache(diagramId: string): AiSessionCache {
  if (!diagramId || typeof window === "undefined") {
    return { turns: [], lastSnapshot: null };
  }
  try {
    const raw = window.sessionStorage.getItem(sessionStorageKey(diagramId));
    if (!raw) return { turns: [], lastSnapshot: null };
    const parsed = JSON.parse(raw) as Partial<AiSessionCache>;
    const turns = Array.isArray(parsed.turns)
      ? parsed.turns.slice(-MAX_SESSION_TURNS)
      : [];
    const lastSnapshot =
      parsed.lastSnapshot && Array.isArray(parsed.lastSnapshot.shapes)
        ? parsed.lastSnapshot
        : null;
    return { turns, lastSnapshot };
  } catch {
    return { turns: [], lastSnapshot: null };
  }
}

export function saveAiSessionCache(
  diagramId: string,
  cache: AiSessionCache,
): void {
  if (!diagramId || typeof window === "undefined") return;
  try {
    const normalized: AiSessionCache = {
      turns: cache.turns.slice(-MAX_SESSION_TURNS),
      lastSnapshot: cache.lastSnapshot,
    };
    window.sessionStorage.setItem(
      sessionStorageKey(diagramId),
      JSON.stringify(normalized),
    );
  } catch {
    // Ignore sessionStorage quota or privacy-mode errors
  }
}

export function clearAiSessionCache(diagramId: string): void {
  if (!diagramId || typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(sessionStorageKey(diagramId));
  } catch {
    // Ignore storage access errors
  }
}

export function mergeAcceptedDiagram(
  existing: Pick<DiagramData, "shapes" | "connectors">,
  generated: { shapes: DiagramShape[]; connectors: DiagramConnector[] },
  mode: AiGenerationMode,
): { shapes: DiagramShape[]; connectors: DiagramConnector[] } {
  const stamp = Date.now();
  const shouldMerge = mode === "update" && existing.shapes.length > 0;
  const existingShapeMap = new Map(existing.shapes.map((s) => [s.id, s]));
  const existingConnMap = new Map(existing.connectors.map((c) => [c.id, c]));
  const idMap = new Map<string, string>();

  const shapes: DiagramShape[] = generated.shapes.map((shape, idx) => {
    const cloned = JSON.parse(JSON.stringify(shape)) as DiagramShape;
    const prev = shouldMerge ? existingShapeMap.get(shape.id) : undefined;
    if (prev) {
      idMap.set(shape.id, prev.id);
      return {
        ...cloned,
        id: prev.id,
        rotation: prev.rotation,
        locked: prev.locked,
        groupId: prev.groupId,
        style: prev.type === shape.type ? { ...prev.style } : cloned.style,
        textStyle: { ...prev.textStyle },
        zIndex: idx + 1,
      };
    }

    const newId = `shape_ai_${stamp}_${idx}`;
    idMap.set(shape.id, newId);
    return {
      ...cloned,
      id: newId,
      zIndex: idx + 1,
    };
  });

  const connectors: DiagramConnector[] = generated.connectors.map((conn, idx) => {
    const cloned = JSON.parse(JSON.stringify(conn)) as DiagramConnector;
    const prev = shouldMerge ? existingConnMap.get(conn.id) : undefined;
    return {
      ...cloned,
      id: prev ? prev.id : `conn_ai_${stamp}_${idx}`,
      stroke: prev ? prev.stroke : cloned.stroke,
      strokeWidth: prev ? prev.strokeWidth : cloned.strokeWidth,
      from: {
        ...cloned.from,
        shapeId: idMap.get(conn.from.shapeId) || conn.from.shapeId,
      },
      to: {
        ...cloned.to,
        shapeId: idMap.get(conn.to.shapeId) || conn.to.shapeId,
      },
    };
  });

  return { shapes, connectors };
}

export function computePreviewDiff(
  existingShapes: DiagramShape[],
  generatedShapes: DiagramShape[],
): { added: number; kept: number; removed: number } {
  const existingIds = new Set(existingShapes.map((s) => s.id));
  const generatedIds = new Set(generatedShapes.map((s) => s.id));
  let kept = 0;
  let added = 0;
  for (const id of generatedIds) {
    if (existingIds.has(id)) kept++;
    else added++;
  }
  let removed = 0;
  for (const id of existingIds) {
    if (!generatedIds.has(id)) removed++;
  }
  return { added, kept, removed };
}
