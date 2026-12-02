import {
  BadRequestException,
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { AiService } from './ai.service';
import {
  ANCHOR_POINTS,
  ARROW_TYPES,
  AiGenerationMode,
  CompactDiagramConnector,
  CompactDiagramShape,
  CompactDiagramSnapshot,
  DIAGRAM_TYPES,
  FRAGMENT_TYPES,
  GenerateDiagramRequest,
  LINE_STYLES,
  ShapeAttribute,
  VALID_SHAPE_TYPES,
} from './ai.types';

const MAX_PROMPT_LENGTH = 2000;
const MAX_HISTORY_ITEMS = 6;
const MAX_HISTORY_LENGTH = 300;
const MAX_SHAPES = 50;
const MAX_CONNECTORS = 100;

function invalidRequest(message: string): never {
  throw new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'INVALID_PROMPT',
    message,
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isEnumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return (
    typeof value === 'string' && (allowed as readonly string[]).includes(value)
  );
}

function readPrompt(raw: unknown): string {
  if (typeof raw !== 'string') {
    invalidRequest('Provide a diagram prompt as a string.');
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > MAX_PROMPT_LENGTH) {
    invalidRequest(
      `Enter a diagram prompt between 3 and ${MAX_PROMPT_LENGTH} characters.`,
    );
  }
  return trimmed;
}

function readPromptHistory(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return undefined;

  const items: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (trimmed) {
      items.push(trimmed.slice(0, MAX_HISTORY_LENGTH));
    }
  }
  return items.length > 0 ? items.slice(-MAX_HISTORY_ITEMS) : undefined;
}

function readStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items = raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function readErdAttributes(raw: unknown): ShapeAttribute[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const attrs: ShapeAttribute[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const type = typeof rec.type === 'string' ? rec.type.trim() : '';
    if (!name || !type) continue;
    const attr: ShapeAttribute = { name, type };
    if (typeof rec.isPk === 'boolean') attr.isPk = rec.isPk;
    if (typeof rec.isFk === 'boolean') attr.isFk = rec.isFk;
    attrs.push(attr);
  }
  return attrs.length > 0 ? attrs : undefined;
}

function readCurrentDiagram(raw: unknown): CompactDiagramSnapshot | undefined {
  if (raw === undefined || raw === null) return undefined;
  const root = asRecord(raw);
  if (!root || !Array.isArray(root.shapes)) {
    return undefined;
  }

  const shapes: CompactDiagramShape[] = [];
  const shapeIds = new Set<string>();

  for (const rawShape of root.shapes.slice(0, MAX_SHAPES)) {
    const rec = asRecord(rawShape);
    if (!rec) continue;

    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id || shapeIds.has(id)) continue;
    if (!isEnumValue(rec.type, VALID_SHAPE_TYPES)) continue;
    if (typeof rec.label !== 'string') continue;

    const x =
      typeof rec.x === 'number' && Number.isFinite(rec.x) ? rec.x : null;
    const y =
      typeof rec.y === 'number' && Number.isFinite(rec.y) ? rec.y : null;
    const width =
      typeof rec.width === 'number' && Number.isFinite(rec.width)
        ? rec.width
        : null;
    const height =
      typeof rec.height === 'number' && Number.isFinite(rec.height)
        ? rec.height
        : null;

    if (x === null || y === null || width === null || height === null) {
      continue;
    }

    shapeIds.add(id);
    const shape: CompactDiagramShape = {
      id,
      type: rec.type,
      label: rec.label.trim(),
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    };

    const styleRec = asRecord(rec.style);
    const fill =
      typeof rec.fill === 'string'
        ? rec.fill.trim()
        : typeof styleRec?.fill === 'string'
          ? styleRec.fill.trim()
          : undefined;
    const stroke =
      typeof rec.stroke === 'string'
        ? rec.stroke.trim()
        : typeof styleRec?.stroke === 'string'
          ? styleRec.stroke.trim()
          : undefined;
    if (fill) shape.fill = fill;
    if (stroke) shape.stroke = stroke;

    const attributes = readStringArray(rec.attributes);
    if (attributes) shape.attributes = attributes;
    const methods = readStringArray(rec.methods);
    if (methods) shape.methods = methods;
    if (typeof rec.stereotype === 'string' && rec.stereotype.trim()) {
      shape.stereotype = rec.stereotype.trim();
    }
    const erdAttributes = readErdAttributes(rec.erdAttributes);
    if (erdAttributes) shape.erdAttributes = erdAttributes;
    if (
      typeof rec.lifelineLength === 'number' &&
      Number.isFinite(rec.lifelineLength)
    ) {
      shape.lifelineLength = Math.round(rec.lifelineLength);
    }
    if (isEnumValue(rec.fragmentType, FRAGMENT_TYPES)) {
      shape.fragmentType = rec.fragmentType;
    }

    shapes.push(shape);
  }

  if (shapes.length === 0) {
    return undefined;
  }

  const connectors: CompactDiagramConnector[] = [];
  if (Array.isArray(root.connectors)) {
    for (const rawConn of root.connectors.slice(0, MAX_CONNECTORS)) {
      const rec = asRecord(rawConn);
      if (!rec) continue;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      if (!id) continue;

      const fromRec = asRecord(rec.from);
      const toRec = asRecord(rec.to);
      const fromShapeId =
        typeof rec.fromShapeId === 'string'
          ? rec.fromShapeId.trim()
          : typeof fromRec?.shapeId === 'string'
            ? fromRec.shapeId.trim()
            : '';
      const toShapeId =
        typeof rec.toShapeId === 'string'
          ? rec.toShapeId.trim()
          : typeof toRec?.shapeId === 'string'
            ? toRec.shapeId.trim()
            : '';
      if (!shapeIds.has(fromShapeId) || !shapeIds.has(toShapeId)) continue;

      const rawFromPoint = rec.fromPoint ?? fromRec?.point;
      const rawToPoint = rec.toPoint ?? toRec?.point;
      if (
        !isEnumValue(rawFromPoint, ANCHOR_POINTS) ||
        !isEnumValue(rawToPoint, ANCHOR_POINTS) ||
        !isEnumValue(rec.style, LINE_STYLES) ||
        !isEnumValue(rec.startArrow, ARROW_TYPES) ||
        !isEnumValue(rec.endArrow, ARROW_TYPES) ||
        typeof rec.dashed !== 'boolean'
      ) {
        continue;
      }

      const connector: CompactDiagramConnector = {
        id,
        fromShapeId,
        fromPoint: rawFromPoint,
        toShapeId,
        toPoint: rawToPoint,
        style: rec.style,
        startArrow: rec.startArrow,
        endArrow: rec.endArrow,
        dashed: rec.dashed,
      };
      if (typeof rec.label === 'string' && rec.label.trim()) {
        connector.label = rec.label.trim();
      }
      if (typeof rec.startLabel === 'string' && rec.startLabel.trim()) {
        connector.startLabel = rec.startLabel.trim();
      }
      if (typeof rec.endLabel === 'string' && rec.endLabel.trim()) {
        connector.endLabel = rec.endLabel.trim();
      }

      connectors.push(connector);
    }
  }

  const name =
    typeof root.name === 'string' && root.name.trim()
      ? root.name.trim()
      : 'Untitled Diagram';
  const type = isEnumValue(root.type, DIAGRAM_TYPES) ? root.type : 'general';

  return { name, type, shapes, connectors };
}

function readRequest(body: unknown): GenerateDiagramRequest {
  const rec = asRecord(body) ?? {};
  const prompt = readPrompt(rec.prompt);
  const currentDiagram = readCurrentDiagram(rec.currentDiagram);
  const promptHistory = readPromptHistory(rec.promptHistory);

  let mode: AiGenerationMode;
  if (rec.mode === undefined || rec.mode === null) {
    mode = currentDiagram ? 'update' : 'replace';
  } else if (rec.mode === 'update' || rec.mode === 'replace') {
    mode = rec.mode;
  } else {
    invalidRequest('Generation mode must be "update" or "replace".');
  }

  return {
    prompt,
    mode,
    currentDiagram: mode === 'update' ? currentDiagram : undefined,
    promptHistory: mode === 'update' ? promptHistory : undefined,
  };
}

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('generate-diagram')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async generateDiagram(@Body() body: unknown) {
    const request = readRequest(body);
    const diagram = await this.aiService.generateDiagram(request);
    return { diagram };
  }
}
