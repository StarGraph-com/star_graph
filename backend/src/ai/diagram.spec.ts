import { layoutDiagram } from './diagram.layout';
import { DiagramValidationError, validateAiDiagram } from './diagram.schema';

const loginFlow = {
  title: '  User   login ',
  diagramType: 'flowchart',
  direction: 'TB',
  nodes: [
    { id: 'start', type: 'flowchart_start_end', label: 'Start' },
    { id: 'enter', type: 'flowchart_io', label: 'Enter email and password' },
    { id: 'valid', type: 'flowchart_decision', label: 'Valid?' },
    { id: 'home', type: 'flowchart_process', label: 'Open dashboard' },
    { id: 'end', type: 'flowchart_start_end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'enter', kind: 'flow' },
    { id: 'e2', source: 'enter', target: 'valid', kind: 'flow' },
    { id: 'e3', source: 'valid', target: 'home', kind: 'flow', label: 'Yes' },
    { id: 'e4', source: 'valid', target: 'enter', kind: 'flow', label: 'No' },
    { id: 'e5', source: 'home', target: 'end', kind: 'flow' },
  ],
};

function issuesOf(raw: unknown): string[] {
  try {
    validateAiDiagram(raw);
  } catch (error) {
    if (error instanceof DiagramValidationError) return error.issues;
    throw error;
  }
  return [];
}

describe('validateAiDiagram', () => {
  it('accepts a well-formed diagram and normalises text', () => {
    const diagram = validateAiDiagram(loginFlow);
    expect(diagram.title).toBe('User login');
    expect(diagram.nodes).toHaveLength(5);
    expect(diagram.edges.map((e) => e.label)).toEqual([
      undefined,
      undefined,
      'Yes',
      'No',
      undefined,
    ]);
  });

  it('rejects unknown node types and diagram types', () => {
    expect(
      issuesOf({
        ...loginFlow,
        diagramType: 'mindmap',
        nodes: [...loginFlow.nodes, { id: 'x', type: 'hexagon', label: 'X' }],
      }),
    ).toEqual([
      'unknown diagramType "mindmap"',
      'node "x" has unknown type "hexagon"',
    ]);
  });

  it('rejects broken edge references and self loops', () => {
    expect(
      issuesOf({
        ...loginFlow,
        edges: [
          { id: 'a', source: 'start', target: 'ghost', kind: 'flow' },
          { id: 'b', source: 'nobody', target: 'end', kind: 'flow' },
          { id: 'c', source: 'end', target: 'end', kind: 'flow' },
        ],
      }),
    ).toEqual([
      'edge "a" references missing target "ghost"',
      'edge "b" references missing source "nobody"',
      'edge "c" connects node "end" to itself',
    ]);
  });

  it('rejects duplicate node ids, empty labels and unsafe ids', () => {
    expect(
      issuesOf({
        ...loginFlow,
        nodes: [
          { id: 'a', type: 'rect', label: 'A' },
          { id: 'a', type: 'rect', label: 'Again' },
          { id: 'b', type: 'rect', label: '   ' },
          { id: '<script>', type: 'rect', label: 'C' },
        ],
        edges: [],
      }),
    ).toEqual([
      'duplicate node id "a"',
      'node "b" has an empty label',
      'nodes[3] has an invalid id',
    ]);
  });

  it('rejects non-objects, empty diagrams and oversized diagrams', () => {
    expect(issuesOf('nope')).toEqual(['payload is not an object']);
    expect(issuesOf({ ...loginFlow, nodes: [] })).toContain(
      'nodes must be a non-empty array',
    );
    const many = Array.from({ length: 61 }, (_, i) => ({
      id: `n${i}`,
      type: 'rect',
      label: 'N',
    }));
    expect(issuesOf({ ...loginFlow, nodes: many, edges: [] })).toEqual([
      'too many nodes (61 > 60)',
    ]);
  });

  it('renames missing or duplicate edge ids instead of failing', () => {
    const diagram = validateAiDiagram({
      ...loginFlow,
      edges: [
        { id: 'e', source: 'start', target: 'enter', kind: 'flow' },
        { id: 'e', source: 'enter', target: 'valid', kind: 'flow' },
        { source: 'valid', target: 'home', kind: 'flow' },
      ],
    });
    expect(new Set(diagram.edges.map((e) => e.id)).size).toBe(3);
  });

  it('keeps class members only on UML shapes and defaults ERD keys', () => {
    const diagram = validateAiDiagram({
      title: 'Model',
      diagramType: 'uml_class',
      direction: 'TB',
      nodes: [
        {
          id: 'user',
          type: 'uml_class',
          label: 'User',
          attributes: ['- id: UUID'],
          methods: ['+ save()'],
        },
        {
          id: 'role',
          type: 'uml_enum',
          label: 'Role',
          attributes: ['ADMIN'],
          methods: ['+ x()'],
        },
        { id: 'box', type: 'rect', label: 'Box', attributes: ['ignored'] },
        { id: 'tbl', type: 'erd_entity', label: 'users' },
      ],
      edges: [],
    });
    const [user, role, box, tbl] = diagram.nodes;
    expect(user).toMatchObject({
      attributes: ['- id: UUID'],
      methods: ['+ save()'],
    });
    expect(role).toMatchObject({
      stereotype: 'enumeration',
      attributes: ['ADMIN'],
    });
    expect(role.methods).toBeUndefined();
    expect(box.attributes).toBeUndefined();
    expect(tbl.erdAttributes).toEqual([
      { name: 'id', type: 'UUID', isPk: true },
    ]);
  });
});

describe('layoutDiagram', () => {
  type Box = { x: number; y: number; width: number; height: number };
  const overlaps = (a: Box, b: Box) =>
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height;

  it('places a cyclic flowchart top to bottom without overlaps', () => {
    const laid = layoutDiagram(validateAiDiagram(loginFlow));
    const byId = Object.fromEntries(laid.nodes.map((n) => [n.id, n]));
    expect(byId.start.y).toBeLessThan(byId.enter.y);
    expect(byId.enter.y).toBeLessThan(byId.valid.y);
    expect(byId.valid.y).toBeLessThan(byId.home.y);
    expect(byId.home.y).toBeLessThan(byId.end.y);
    for (const a of laid.nodes) {
      for (const b of laid.nodes) {
        if (a !== b) expect(overlaps(a, b)).toBe(false);
      }
    }
    expect(laid.layout).toMatchObject({
      algorithm: 'layered',
      direction: 'TB',
    });
  });

  it('puts parent classes above subclasses and lays LR ranks in columns', () => {
    const classes = layoutDiagram(
      validateAiDiagram({
        title: 'Shapes',
        diagramType: 'uml_class',
        direction: 'TB',
        nodes: [
          { id: 'circle', type: 'uml_class', label: 'Circle' },
          { id: 'shape', type: 'uml_class', label: 'Shape' },
        ],
        edges: [
          { id: 'i', source: 'circle', target: 'shape', kind: 'inheritance' },
        ],
      }),
    );
    const [circle, shape] = classes.nodes;
    expect(shape.y + shape.height).toBeLessThan(circle.y);

    const arch = layoutDiagram(
      validateAiDiagram({
        title: 'Arch',
        diagramType: 'architecture',
        direction: 'LR',
        nodes: [
          { id: 'web', type: 'arch_user', label: 'Browser' },
          { id: 'api', type: 'arch_service', label: 'API' },
          { id: 'db', type: 'arch_database', label: 'Postgres' },
        ],
        edges: [
          { id: 'a', source: 'web', target: 'api', kind: 'flow' },
          { id: 'b', source: 'api', target: 'db', kind: 'flow' },
        ],
      }),
    );
    const [web, api, db] = arch.nodes;
    expect(web.x + web.width).toBeLessThan(api.x);
    expect(api.x + api.width).toBeLessThan(db.x);
  });

  it('sizes class boxes to fit their members', () => {
    const laid = layoutDiagram(
      validateAiDiagram({
        title: 'C',
        diagramType: 'uml_class',
        direction: 'TB',
        nodes: [
          {
            id: 'c',
            type: 'uml_class',
            label: 'Account',
            attributes: ['- a: A', '- b: B', '- c: C'],
            methods: ['+ m(): void'],
          },
        ],
        edges: [],
      }),
    );
    // header 34 + attributes (3*18+12) + methods max(30, 1*18+12)
    expect(laid.nodes[0].height).toBe(34 + 66 + 30);
  });
});
