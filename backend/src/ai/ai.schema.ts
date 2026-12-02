import { BadGatewayException, HttpStatus } from '@nestjs/common';
import {
  ANCHOR_POINTS,
  ARROW_TYPES,
  AnchorPoint,
  ArrowType,
  DIAGRAM_TYPES,
  DiagramConnector,
  DiagramShape,
  DiagramType,
  FRAGMENT_TYPES,
  FragmentType,
  GenerateDiagramRequest,
  GeneratedDiagram,
  LINE_STYLES,
  LineStyle,
  ShapeAttribute,
  ShapeStyle,
  ShapeType,
  TextStyle,
  VALID_SHAPE_TYPES,
} from './ai.types';

export const DIAGRAM_SYSTEM_INSTRUCTION = `You are a diagram architect for StarGraph.
Generate clean, well-laid-out diagrams matching StarGraph's exact shape and connector schema.

Layout rules:
- Use positive canvas coordinates starting around x: 80, y: 80.
- Space nodes generously (at least 220px between horizontal centers and 150px between vertical centers) so shapes and labels never overlap.
- Use clear, concise labels (2-5 words per node).
- Pick the diagram type and shape types that best fit the prompt:
  * Flowcharts / journeys / activity flows: flowchart_start_end, flowchart_process, flowchart_decision, flowchart_io, flowchart_database, flowchart_document.
  * System / cloud architectures: arch_user, arch_cloud, arch_server, arch_service, arch_database, arch_queue.
  * UML class diagrams: uml_class, uml_interface, uml_enum (include attributes & methods arrays).
  * ERD: erd_entity (include erdAttributes array with name, type, isPk, isFk).
  * UML sequence diagrams: uml_lifeline, uml_activation, uml_fragment.
  * UML use cases: uml_actor, uml_usecase, uml_boundary.
- Recommended sizes: standard boxes 140x70, start/end 130x50, decisions 130x90, classes/ERD entities 220x160, actors/users 80x90.
- Every connector's fromShapeId and toShapeId MUST match one of the shape ids in the shapes array.
- Pick anchor points (top, right, bottom, left) that match the flow direction (e.g., bottom->top for vertical flow, right->left for horizontal flow), and prefer style "orthogonal" for flowcharts/architecture or "straight" for UML/sequence.`;

export const DIAGRAM_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['name', 'type', 'shapes', 'connectors'],
  properties: {
    name: {
      type: 'STRING',
      description: 'Short descriptive diagram title',
    },
    type: {
      type: 'STRING',
      enum: [...DIAGRAM_TYPES],
    },
    shapes: {
      type: 'ARRAY',
      description: 'Ordered list of diagram shapes (3 to 20 nodes for clarity)',
      items: {
        type: 'OBJECT',
        required: ['id', 'type', 'label', 'x', 'y', 'width', 'height'],
        properties: {
          id: { type: 'STRING' },
          type: { type: 'STRING', enum: [...VALID_SHAPE_TYPES] },
          label: { type: 'STRING' },
          x: { type: 'NUMBER' },
          y: { type: 'NUMBER' },
          width: { type: 'NUMBER' },
          height: { type: 'NUMBER' },
          fill: {
            type: 'STRING',
            nullable: true,
            description: 'Optional hex fill color like #EEF2FF',
          },
          stroke: {
            type: 'STRING',
            nullable: true,
            description: 'Optional hex stroke color like #6366F1',
          },
          attributes: {
            type: 'ARRAY',
            nullable: true,
            items: { type: 'STRING' },
          },
          methods: {
            type: 'ARRAY',
            nullable: true,
            items: { type: 'STRING' },
          },
          stereotype: { type: 'STRING', nullable: true },
          erdAttributes: {
            type: 'ARRAY',
            nullable: true,
            items: {
              type: 'OBJECT',
              required: ['name', 'type'],
              properties: {
                name: { type: 'STRING' },
                type: { type: 'STRING' },
                isPk: { type: 'BOOLEAN', nullable: true },
                isFk: { type: 'BOOLEAN', nullable: true },
              },
            },
          },
          lifelineLength: { type: 'NUMBER', nullable: true },
          fragmentType: {
            type: 'STRING',
            nullable: true,
            enum: [...FRAGMENT_TYPES],
          },
        },
      },
    },
    connectors: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: [
          'id',
          'fromShapeId',
          'fromPoint',
          'toShapeId',
          'toPoint',
          'style',
          'startArrow',
          'endArrow',
          'dashed',
        ],
        properties: {
          id: { type: 'STRING' },
          fromShapeId: { type: 'STRING' },
          fromPoint: { type: 'STRING', enum: [...ANCHOR_POINTS] },
          toShapeId: { type: 'STRING' },
          toPoint: { type: 'STRING', enum: [...ANCHOR_POINTS] },
          style: { type: 'STRING', enum: [...LINE_STYLES] },
          startArrow: { type: 'STRING', enum: [...ARROW_TYPES] },
          endArrow: { type: 'STRING', enum: [...ARROW_TYPES] },
          dashed: { type: 'BOOLEAN' },
          label: { type: 'STRING', nullable: true },
          startLabel: { type: 'STRING', nullable: true },
          endLabel: { type: 'STRING', nullable: true },
        },
      },
    },
  },
} as const;

const DEFAULT_SHAPE_STYLE: ShapeStyle = {
  fill: '#FFFFFF',
  stroke: '#64748B',
  strokeWidth: 1.5,
  strokeDash: false,
  opacity: 1,
  cornerRadius: 6,
  shadow: true,
};

const DEFAULT_TEXT_STYLE: TextStyle = {
  fontSize: 13,
  fontFamily: 'Inter, sans-serif',
  color: '#1E293B',
  bold: false,
  italic: false,
  underline: false,
  align: 'center',
};

const SHAPE_STYLE_PRESETS: Partial<Record<ShapeType, Partial<ShapeStyle>>> = {
  flowchart_start_end: { fill: '#EEF2FF', stroke: '#6366F1' },
  flowchart_decision: { fill: '#FEF3C7', stroke: '#D97706' },
  flowchart_database: { fill: '#E0F2FE', stroke: '#0284C7' },
  arch_database: { fill: '#E0F2FE', stroke: '#0284C7' },
  uml_class: { stroke: '#6366F1' },
  uml_lifeline: { fill: '#EEF2FF', stroke: '#6366F1' },
  uml_activation: { fill: '#E2E8F0' },
  erd_entity: { stroke: '#3B82F6' },
  arch_cloud: { stroke: '#6366F1' },
  arch_queue: { fill: '#FEE2E2', stroke: '#DC2626' },
  note: { fill: '#FEF9C3', stroke: '#CA8A04' },
  uml_note: { fill: '#FEF9C3', stroke: '#CA8A04' },
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function invalidPayload(message: string): never {
  throw new BadGatewayException({
    statusCode: HttpStatus.BAD_GATEWAY,
    code: 'INVALID_AI_PAYLOAD',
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readOptionalStringArray(
  value: unknown,
  field: string,
): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    invalidPayload(`Shape field "${field}" must be an array of strings.`);
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      invalidPayload(`Shape field "${field}" must contain only strings.`);
    }
    const trimmed = item.trim();
    if (trimmed) result.push(trimmed);
  }
  return result;
}

function readOptionalErdAttributes(
  value: unknown,
): ShapeAttribute[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    invalidPayload('Shape field "erdAttributes" must be an array.');
  }
  return value.map((item, idx) => {
    const rec = asRecord(item);
    if (
      !rec ||
      typeof rec.name !== 'string' ||
      !rec.name.trim() ||
      typeof rec.type !== 'string' ||
      !rec.type.trim()
    ) {
      invalidPayload(
        `Invalid erdAttributes entry at index ${idx}: name and type are required.`,
      );
    }
    const attr: ShapeAttribute = {
      name: rec.name.trim(),
      type: rec.type.trim(),
    };
    if (typeof rec.isPk === 'boolean') attr.isPk = rec.isPk;
    if (typeof rec.isFk === 'boolean') attr.isFk = rec.isFk;
    return attr;
  });
}

function buildShapeStyle(
  type: ShapeType,
  fill: unknown,
  stroke: unknown,
): ShapeStyle {
  const preset = SHAPE_STYLE_PRESETS[type] ?? {};
  const style: ShapeStyle = { ...DEFAULT_SHAPE_STYLE, ...preset };
  if (typeof fill === 'string' && HEX_COLOR_RE.test(fill.trim())) {
    style.fill = fill.trim();
  }
  if (typeof stroke === 'string' && HEX_COLOR_RE.test(stroke.trim())) {
    style.stroke = stroke.trim();
  }
  return style;
}

function buildTextStyle(type: ShapeType): TextStyle {
  if (type === 'flowchart_start_end') {
    return { ...DEFAULT_TEXT_STYLE, bold: true, color: '#4338CA' };
  }
  return { ...DEFAULT_TEXT_STYLE };
}

function validateShape(
  rawShape: unknown,
  index: number,
  seenIds: Set<string>,
): DiagramShape {
  const rec = asRecord(rawShape);
  if (!rec) {
    invalidPayload(`Shape at index ${index} must be an object.`);
  }

  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  if (!id) {
    invalidPayload(`Shape at index ${index} is missing a valid id.`);
  }
  if (seenIds.has(id)) {
    invalidPayload(`Duplicate shape id "${id}".`);
  }
  seenIds.add(id);

  if (!isEnumValue(rec.type, VALID_SHAPE_TYPES)) {
    invalidPayload(`Shape "${id}" has unsupported type "${String(rec.type)}".`);
  }

  if (typeof rec.label !== 'string') {
    invalidPayload(`Shape "${id}" must have a string label.`);
  }
  const label = rec.label.trim();
  if (!label && rec.type !== 'uml_activation') {
    invalidPayload(`Shape "${id}" must have a non-empty label.`);
  }

  if (
    !isFiniteNumber(rec.x) ||
    !isFiniteNumber(rec.y) ||
    !isFiniteNumber(rec.width) ||
    !isFiniteNumber(rec.height)
  ) {
    invalidPayload(`Shape "${id}" must have numeric x, y, width, and height.`);
  }

  if (
    rec.width < 20 ||
    rec.width > 1200 ||
    rec.height < 20 ||
    rec.height > 1200
  ) {
    invalidPayload(
      `Shape "${id}" has out-of-range dimensions (${rec.width}x${rec.height}).`,
    );
  }

  const shape: DiagramShape = {
    id,
    type: rec.type,
    x: Math.round(rec.x),
    y: Math.round(rec.y),
    width: Math.round(rec.width),
    height: Math.round(rec.height),
    rotation: 0,
    label,
    style: buildShapeStyle(rec.type, rec.fill, rec.stroke),
    textStyle: buildTextStyle(rec.type),
    zIndex: index + 1,
  };

  const attributes = readOptionalStringArray(rec.attributes, 'attributes');
  if (attributes) shape.attributes = attributes;

  const methods = readOptionalStringArray(rec.methods, 'methods');
  if (methods) shape.methods = methods;

  if (typeof rec.stereotype === 'string' && rec.stereotype.trim()) {
    shape.stereotype = rec.stereotype.trim();
  }

  const erdAttributes = readOptionalErdAttributes(rec.erdAttributes);
  if (erdAttributes) shape.erdAttributes = erdAttributes;

  if (rec.lifelineLength !== undefined && rec.lifelineLength !== null) {
    if (
      !isFiniteNumber(rec.lifelineLength) ||
      rec.lifelineLength < 40 ||
      rec.lifelineLength > 2000
    ) {
      invalidPayload(`Shape "${id}" has invalid lifelineLength.`);
    }
    shape.lifelineLength = Math.round(rec.lifelineLength);
  }

  if (rec.fragmentType !== undefined && rec.fragmentType !== null) {
    if (!isEnumValue<FragmentType>(rec.fragmentType, FRAGMENT_TYPES)) {
      invalidPayload(`Shape "${id}" has invalid fragmentType.`);
    }
    shape.fragmentType = rec.fragmentType;
  }

  return shape;
}

function validateConnector(
  rawConnector: unknown,
  index: number,
  shapeIds: Set<string>,
  seenConnectorIds: Set<string>,
): DiagramConnector {
  const rec = asRecord(rawConnector);
  if (!rec) {
    invalidPayload(`Connector at index ${index} must be an object.`);
  }

  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  if (!id) {
    invalidPayload(`Connector at index ${index} is missing a valid id.`);
  }
  if (seenConnectorIds.has(id)) {
    invalidPayload(`Duplicate connector id "${id}".`);
  }
  seenConnectorIds.add(id);

  const fromShapeId =
    typeof rec.fromShapeId === 'string' ? rec.fromShapeId.trim() : '';
  const toShapeId =
    typeof rec.toShapeId === 'string' ? rec.toShapeId.trim() : '';

  if (!fromShapeId || !shapeIds.has(fromShapeId)) {
    invalidPayload(
      `Connector "${id}" references unknown source shape "${fromShapeId}".`,
    );
  }
  if (!toShapeId || !shapeIds.has(toShapeId)) {
    invalidPayload(
      `Connector "${id}" references unknown target shape "${toShapeId}".`,
    );
  }

  if (!isEnumValue<AnchorPoint>(rec.fromPoint, ANCHOR_POINTS)) {
    invalidPayload(`Connector "${id}" has invalid fromPoint.`);
  }
  if (!isEnumValue<AnchorPoint>(rec.toPoint, ANCHOR_POINTS)) {
    invalidPayload(`Connector "${id}" has invalid toPoint.`);
  }
  if (!isEnumValue<LineStyle>(rec.style, LINE_STYLES)) {
    invalidPayload(`Connector "${id}" has invalid line style.`);
  }
  if (!isEnumValue<ArrowType>(rec.startArrow, ARROW_TYPES)) {
    invalidPayload(`Connector "${id}" has invalid startArrow.`);
  }
  if (!isEnumValue<ArrowType>(rec.endArrow, ARROW_TYPES)) {
    invalidPayload(`Connector "${id}" has invalid endArrow.`);
  }
  if (typeof rec.dashed !== 'boolean') {
    invalidPayload(`Connector "${id}" must specify boolean "dashed".`);
  }

  const connector: DiagramConnector = {
    id,
    from: { shapeId: fromShapeId, point: rec.fromPoint },
    to: { shapeId: toShapeId, point: rec.toPoint },
    style: rec.style,
    startArrow: rec.startArrow,
    endArrow: rec.endArrow,
    dashed: rec.dashed,
    stroke: '#64748B',
    strokeWidth: 1.5,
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

  return connector;
}

/**
 * Validates raw structured output from Gemini and hydrates it into the
 * exact shape/connector structures consumed by the StarGraph editor.
 */
export function validateAndNormalizeDiagram(raw: unknown): GeneratedDiagram {
  const root = asRecord(raw);
  if (!root) {
    invalidPayload('AI response must be a JSON object.');
  }

  const name = typeof root.name === 'string' ? root.name.trim() : '';
  if (!name) {
    invalidPayload('Generated diagram is missing a non-empty name.');
  }

  if (!isEnumValue<DiagramType>(root.type, DIAGRAM_TYPES)) {
    invalidPayload(`Unsupported diagram type "${String(root.type)}".`);
  }

  if (!Array.isArray(root.shapes) || root.shapes.length === 0) {
    invalidPayload('Generated diagram must contain at least one shape.');
  }
  if (root.shapes.length > 50) {
    invalidPayload('Generated diagram exceeds maximum shape limit (50).');
  }

  if (!Array.isArray(root.connectors)) {
    invalidPayload('Generated diagram must include a connectors array.');
  }
  if (root.connectors.length > 100) {
    invalidPayload('Generated diagram exceeds maximum connector limit (100).');
  }

  const shapeIds = new Set<string>();
  const shapes = root.shapes.map((shape, idx) =>
    validateShape(shape, idx, shapeIds),
  );

  const connectorIds = new Set<string>();
  const connectors = root.connectors.map((connector, idx) =>
    validateConnector(connector, idx, shapeIds, connectorIds),
  );

  return {
    name,
    type: root.type,
    shapes,
    connectors,
  };
}

/**
 * Expands the user prompt with session history and existing canvas layout
 * when updating an existing diagram so untouched nodes stay anchored.
 */
export function buildDiagramUserPrompt(
  request: GenerateDiagramRequest,
): string {
  if (
    request.mode === 'replace' ||
    !request.currentDiagram ||
    request.currentDiagram.shapes.length === 0
  ) {
    return request.prompt;
  }

  const sections: string[] = [
    'Update the existing StarGraph diagram while preserving its layout.',
  ];

  if (request.promptHistory && request.promptHistory.length > 0) {
    const historyLines = request.promptHistory
      .map((item, idx) => `${idx + 1}. ${item}`)
      .join('\n');
    sections.push(`Previous session prompts:\n${historyLines}`);
  }

  sections.push(
    `Current diagram JSON:\n${JSON.stringify(request.currentDiagram)}`,
  );
  sections.push(`New user instruction:\n${request.prompt}`);
  sections.push(`Layout preservation rules:
- Keep existing shape "id" values unchanged for every node that remains in the diagram.
- Keep existing (x, y, width, height) coordinates unchanged for all untouched nodes so the previous layout stays anchored.
- Only add, modify, or remove the specific shapes and connectors requested by the new user instruction.
- Place newly added shapes in open space near their connected nodes (at least 220px horizontal or 150px vertical spacing, with no overlaps against preserved nodes).
- Keep existing connector "id" values and endpoints unchanged unless modified or connected to a removed node.
- Return the complete updated diagram JSON conforming to the response schema.`);

  return sections.join('\n\n');
}
