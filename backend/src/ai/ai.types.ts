export const DIAGRAM_TYPES = [
  'flowchart',
  'uml_class',
  'uml_usecase',
  'uml_sequence',
  'erd',
  'architecture',
  'general',
] as const;

export type DiagramType = (typeof DIAGRAM_TYPES)[number];

export const LINE_STYLES = ['straight', 'orthogonal', 'curved'] as const;
export type LineStyle = (typeof LINE_STYLES)[number];

export const ARROW_TYPES = [
  'none',
  'arrow',
  'open_arrow',
  'hollow_triangle',
  'filled_diamond',
  'hollow_diamond',
  'crows_foot_one',
  'crows_foot_many',
] as const;

export type ArrowType = (typeof ARROW_TYPES)[number];

export const ANCHOR_POINTS = [
  'top',
  'right',
  'bottom',
  'left',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const;

export type AnchorPoint = (typeof ANCHOR_POINTS)[number];

export const VALID_SHAPE_TYPES = [
  'rect',
  'rounded_rect',
  'ellipse',
  'diamond',
  'triangle',
  'text',
  'note',
  'flowchart_start_end',
  'flowchart_process',
  'flowchart_decision',
  'flowchart_io',
  'flowchart_document',
  'flowchart_database',
  'flowchart_swimlane',
  'uml_class',
  'uml_interface',
  'uml_enum',
  'uml_package',
  'uml_note',
  'uml_actor',
  'uml_usecase',
  'uml_boundary',
  'uml_lifeline',
  'uml_activation',
  'uml_fragment',
  'erd_entity',
  'arch_server',
  'arch_database',
  'arch_cloud',
  'arch_user',
  'arch_service',
  'arch_queue',
] as const;

export type ShapeType = (typeof VALID_SHAPE_TYPES)[number];

export const FRAGMENT_TYPES = ['alt', 'loop', 'opt', 'par'] as const;
export type FragmentType = (typeof FRAGMENT_TYPES)[number];

export interface ShapeStyle {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeDash: boolean;
  opacity: number;
  cornerRadius: number;
  shadow: boolean;
}

export interface TextStyle {
  fontSize: number;
  fontFamily: string;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: 'left' | 'center' | 'right';
}

export interface ShapeAttribute {
  name: string;
  type: string;
  isPk?: boolean;
  isFk?: boolean;
}

export interface DiagramShape {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  label: string;
  style: ShapeStyle;
  textStyle: TextStyle;
  zIndex: number;
  attributes?: string[];
  methods?: string[];
  stereotype?: string;
  erdAttributes?: ShapeAttribute[];
  lifelineLength?: number;
  fragmentType?: FragmentType;
}

export interface ConnectorEndpoint {
  shapeId: string;
  point: AnchorPoint;
}

export interface DiagramConnector {
  id: string;
  from: ConnectorEndpoint;
  to: ConnectorEndpoint;
  style: LineStyle;
  startArrow: ArrowType;
  endArrow: ArrowType;
  dashed: boolean;
  stroke: string;
  strokeWidth: number;
  label?: string;
  startLabel?: string;
  endLabel?: string;
}

export interface GeneratedDiagram {
  name: string;
  type: DiagramType;
  shapes: DiagramShape[];
  connectors: DiagramConnector[];
}

export type AiGenerationMode = 'update' | 'replace';

export interface CompactDiagramShape {
  id: string;
  type: ShapeType;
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
  fragmentType?: FragmentType;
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

export interface GenerateDiagramRequest {
  prompt: string;
  mode?: AiGenerationMode;
  currentDiagram?: CompactDiagramSnapshot;
  promptHistory?: string[];
}
