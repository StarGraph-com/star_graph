/**
 * Stargraph's AI diagram contract.
 *
 * `GEMINI_RESPONSE_SCHEMA` constrains what Gemini may emit (Structured Outputs).
 * `validateAiDiagram` re-checks that payload server-side for semantic integrity,
 * because a schema cannot express unique IDs or edge references.
 */

export const AI_DIAGRAM_TYPES = [
  'flowchart',
  'uml_class',
  'uml_usecase',
  'erd',
  'architecture',
  'general',
] as const;
export type AiDiagramType = (typeof AI_DIAGRAM_TYPES)[number];

/** Shape types the editor renders and the auto-layout can place. */
export const AI_NODE_TYPES = [
  'flowchart_start_end',
  'flowchart_process',
  'flowchart_decision',
  'flowchart_io',
  'flowchart_document',
  'flowchart_database',
  'uml_class',
  'uml_interface',
  'uml_enum',
  'uml_actor',
  'uml_usecase',
  'uml_note',
  'erd_entity',
  'arch_user',
  'arch_server',
  'arch_service',
  'arch_database',
  'arch_queue',
  'arch_cloud',
  'rect',
  'rounded_rect',
  'ellipse',
  'note',
] as const;
export type AiNodeType = (typeof AI_NODE_TYPES)[number];

export const AI_EDGE_KINDS = [
  'flow',
  'association',
  'dependency',
  'inheritance',
  'realization',
  'composition',
  'aggregation',
  'include',
  'extend',
  'one_to_one',
  'one_to_many',
  'many_to_many',
] as const;
export type AiEdgeKind = (typeof AI_EDGE_KINDS)[number];

export const AI_LAYOUT_DIRECTIONS = ['TB', 'LR'] as const;
export type AiLayoutDirection = (typeof AI_LAYOUT_DIRECTIONS)[number];

export const LIMITS = {
  nodes: 60,
  edges: 150,
  title: 120,
  label: 120,
  edgeLabel: 80,
  members: 30,
  member: 120,
  id: 64,
} as const;

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface ErdAttribute {
  name: string;
  type: string;
  isPk?: boolean;
  isFk?: boolean;
}

export interface AiNode {
  id: string;
  type: AiNodeType;
  label: string;
  attributes?: string[];
  methods?: string[];
  stereotype?: string;
  erdAttributes?: ErdAttribute[];
}

export interface AiEdge {
  id: string;
  source: string;
  target: string;
  kind: AiEdgeKind;
  label?: string;
  sourceLabel?: string;
  targetLabel?: string;
}

export interface AiDiagram {
  title: string;
  diagramType: AiDiagramType;
  direction: AiLayoutDirection;
  nodes: AiNode[];
  edges: AiEdge[];
}

/**
 * Gemini `responseSchema` (OpenAPI subset). Everything the model emits must fit
 * this shape; the API rejects nothing for us, so we still validate afterwards.
 */
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: 'Short diagram title.' },
    diagramType: {
      type: 'STRING',
      format: 'enum',
      enum: [...AI_DIAGRAM_TYPES],
    },
    direction: {
      type: 'STRING',
      format: 'enum',
      enum: [...AI_LAYOUT_DIRECTIONS],
      description: 'TB = top to bottom, LR = left to right.',
    },
    nodes: {
      type: 'ARRAY',
      // No min/maxItems here: Gemini rejects large array bounds as "too many states".
      // validateAiDiagram enforces LIMITS instead.
      items: {
        type: 'OBJECT',
        properties: {
          id: {
            type: 'STRING',
            description: 'Unique id using letters, digits, _ or -.',
          },
          type: { type: 'STRING', format: 'enum', enum: [...AI_NODE_TYPES] },
          label: { type: 'STRING' },
          stereotype: { type: 'STRING' },
          attributes: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'UML class/enum members, e.g. "- email: String".',
          },
          methods: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'UML class methods, e.g. "+ login(): Session".',
          },
          erdAttributes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                type: { type: 'STRING' },
                isPk: { type: 'BOOLEAN' },
                isFk: { type: 'BOOLEAN' },
              },
              required: ['name', 'type'],
              propertyOrdering: ['name', 'type', 'isPk', 'isFk'],
            },
          },
        },
        required: ['id', 'type', 'label'],
        propertyOrdering: [
          'id',
          'type',
          'label',
          'stereotype',
          'attributes',
          'methods',
          'erdAttributes',
        ],
      },
    },
    edges: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          source: { type: 'STRING', description: 'id of an existing node.' },
          target: { type: 'STRING', description: 'id of an existing node.' },
          kind: { type: 'STRING', format: 'enum', enum: [...AI_EDGE_KINDS] },
          label: { type: 'STRING' },
          sourceLabel: {
            type: 'STRING',
            description: 'Multiplicity near the source, e.g. "1".',
          },
          targetLabel: {
            type: 'STRING',
            description: 'Multiplicity near the target, e.g. "0..*".',
          },
        },
        required: ['id', 'source', 'target', 'kind'],
        propertyOrdering: [
          'id',
          'source',
          'target',
          'kind',
          'label',
          'sourceLabel',
          'targetLabel',
        ],
      },
    },
  },
  required: ['title', 'diagramType', 'direction', 'nodes', 'edges'],
  propertyOrdering: ['title', 'diagramType', 'direction', 'nodes', 'edges'],
} as const;

export class DiagramValidationError extends Error {
  constructor(readonly issues: string[]) {
    super(`AI diagram failed validation: ${issues.slice(0, 5).join('; ')}`);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function oneOf<T extends string>(
  list: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === 'string' && (list as readonly string[]).includes(value)
  );
}

/** Collapses whitespace so labels cannot smuggle control characters onto the canvas. */
function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, max) : undefined;
}

function cleanList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((item) => cleanText(item, LIMITS.member))
    .filter((item): item is string => !!item)
    .slice(0, LIMITS.members);
  return items.length ? items : undefined;
}

function cleanErdAttributes(value: unknown): ErdAttribute[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: ErdAttribute[] = [];
  for (const raw of value.slice(0, LIMITS.members)) {
    if (!isObject(raw)) continue;
    const name = cleanText(raw.name, LIMITS.member);
    if (!name) continue;
    const attr: ErdAttribute = {
      name,
      type: cleanText(raw.type, 40) ?? 'TEXT',
    };
    if (raw.isPk === true) attr.isPk = true;
    if (raw.isFk === true) attr.isFk = true;
    items.push(attr);
  }
  return items.length ? items : undefined;
}

function cleanId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  return id && id.length <= LIMITS.id && ID_PATTERN.test(id) ? id : undefined;
}

/**
 * Validates and normalises a raw Gemini payload. Structural or referential
 * problems throw `DiagramValidationError`; cosmetic problems (whitespace,
 * over-long labels, members on shapes that cannot show them) are fixed.
 */
export function validateAiDiagram(raw: unknown): AiDiagram {
  const issues: string[] = [];
  if (!isObject(raw))
    throw new DiagramValidationError(['payload is not an object']);

  const title = cleanText(raw.title, LIMITS.title) ?? 'AI Diagram';
  if (!oneOf(AI_DIAGRAM_TYPES, raw.diagramType)) {
    issues.push(`unknown diagramType "${String(raw.diagramType)}"`);
  }
  const direction = oneOf(AI_LAYOUT_DIRECTIONS, raw.direction)
    ? raw.direction
    : 'TB';

  const nodes: AiNode[] = [];
  const nodeIds = new Set<string>();
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    issues.push('nodes must be a non-empty array');
  } else if (raw.nodes.length > LIMITS.nodes) {
    issues.push(`too many nodes (${raw.nodes.length} > ${LIMITS.nodes})`);
  } else {
    raw.nodes.forEach((rawNode: unknown, index) => {
      if (!isObject(rawNode)) {
        issues.push(`nodes[${index}] is not an object`);
        return;
      }
      const id = cleanId(rawNode.id);
      if (!id) {
        issues.push(`nodes[${index}] has an invalid id`);
        return;
      }
      if (nodeIds.has(id)) {
        issues.push(`duplicate node id "${id}"`);
        return;
      }
      if (!oneOf(AI_NODE_TYPES, rawNode.type)) {
        issues.push(`node "${id}" has unknown type "${String(rawNode.type)}"`);
        return;
      }
      const label = cleanText(rawNode.label, LIMITS.label);
      if (!label) {
        issues.push(`node "${id}" has an empty label`);
        return;
      }
      nodeIds.add(id);

      const node: AiNode = { id, type: rawNode.type, label };
      const isUml =
        rawNode.type === 'uml_class' ||
        rawNode.type === 'uml_interface' ||
        rawNode.type === 'uml_enum';
      if (isUml) {
        node.attributes = cleanList(rawNode.attributes);
        if (rawNode.type !== 'uml_enum')
          node.methods = cleanList(rawNode.methods);
        node.stereotype =
          cleanText(rawNode.stereotype, 40) ??
          (rawNode.type === 'uml_interface'
            ? 'interface'
            : rawNode.type === 'uml_enum'
              ? 'enumeration'
              : undefined);
      }
      if (rawNode.type === 'erd_entity') {
        node.erdAttributes = cleanErdAttributes(rawNode.erdAttributes) ?? [
          { name: 'id', type: 'UUID', isPk: true },
        ];
      }
      nodes.push(node);
    });
  }

  const edges: AiEdge[] = [];
  const edgeIds = new Set<string>();
  if (!Array.isArray(raw.edges)) {
    issues.push('edges must be an array');
  } else if (raw.edges.length > LIMITS.edges) {
    issues.push(`too many edges (${raw.edges.length} > ${LIMITS.edges})`);
  } else {
    raw.edges.forEach((rawEdge: unknown, index) => {
      if (!isObject(rawEdge)) {
        issues.push(`edges[${index}] is not an object`);
        return;
      }
      let id = cleanId(rawEdge.id);
      // Edge ids are internal; a missing or clashing one is renamed, not fatal.
      if (!id || edgeIds.has(id)) id = `edge_${index}`;
      while (edgeIds.has(id)) id = `${id}_`;

      const source =
        typeof rawEdge.source === 'string' ? rawEdge.source.trim() : '';
      const target =
        typeof rawEdge.target === 'string' ? rawEdge.target.trim() : '';
      if (!nodeIds.has(source)) {
        issues.push(`edge "${id}" references missing source "${source}"`);
        return;
      }
      if (!nodeIds.has(target)) {
        issues.push(`edge "${id}" references missing target "${target}"`);
        return;
      }
      if (source === target) {
        issues.push(`edge "${id}" connects node "${source}" to itself`);
        return;
      }
      if (!oneOf(AI_EDGE_KINDS, rawEdge.kind)) {
        issues.push(`edge "${id}" has unknown kind "${String(rawEdge.kind)}"`);
        return;
      }
      edgeIds.add(id);
      const edge: AiEdge = { id, source, target, kind: rawEdge.kind };
      const label = cleanText(rawEdge.label, LIMITS.edgeLabel);
      const sourceLabel = cleanText(rawEdge.sourceLabel, 12);
      const targetLabel = cleanText(rawEdge.targetLabel, 12);
      if (label) edge.label = label;
      if (sourceLabel) edge.sourceLabel = sourceLabel;
      if (targetLabel) edge.targetLabel = targetLabel;
      edges.push(edge);
    });
  }

  if (issues.length) throw new DiagramValidationError(issues);

  return {
    title,
    diagramType: raw.diagramType as AiDiagramType,
    direction,
    nodes,
    edges,
  };
}
