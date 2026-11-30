import type {
  AiDiagram,
  AiEdge,
  AiLayoutDirection,
  AiNode,
} from './diagram.schema';

export interface LaidOutNode extends AiNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaidOutDiagram extends Omit<AiDiagram, 'nodes'> {
  nodes: LaidOutNode[];
  layout: {
    algorithm: 'layered';
    direction: AiLayoutDirection;
    width: number;
    height: number;
  };
}

const ORIGIN = 80;
const GAP_IN_RANK = 70;
const GAP_BETWEEN_RANKS = 100;

const BASE_SIZE: Record<string, [number, number]> = {
  flowchart_start_end: [140, 50],
  flowchart_process: [160, 56],
  flowchart_decision: [140, 90],
  flowchart_io: [160, 56],
  flowchart_document: [150, 65],
  flowchart_database: [120, 80],
  arch_database: [120, 80],
  uml_actor: [80, 90],
  arch_user: [80, 90],
  uml_usecase: [170, 70],
  uml_note: [160, 80],
  note: [160, 80],
  arch_server: [150, 80],
  arch_service: [150, 80],
  arch_queue: [150, 70],
  arch_cloud: [170, 100],
  ellipse: [150, 80],
};

/** Fixed-size icons whose label sits outside the shape. */
const ICON_TYPES = new Set(['uml_actor', 'arch_user']);

function textWidth(text: string, charWidth = 7.2) {
  return text.length * charWidth;
}

/** Sizes mirror how ShapeRenderer draws each type, so text fits its box. */
export function measureNode(node: AiNode): { width: number; height: number } {
  if (
    node.type === 'uml_class' ||
    node.type === 'uml_interface' ||
    node.type === 'uml_enum'
  ) {
    const attributes = node.attributes ?? [];
    const methods = node.methods ?? [];
    const header = node.stereotype ? 44 : 34;
    const attrHeight = Math.max(30, attributes.length * 18 + 12);
    const methodHeight = Math.max(30, methods.length * 18 + 12);
    const longest = Math.max(
      textWidth(node.label, 8),
      ...attributes.map((a) => textWidth(a, 6.6)),
      ...methods.map((m) => textWidth(m, 6.6)),
    );
    return {
      width: Math.round(Math.min(340, Math.max(200, longest + 30))),
      height: header + attrHeight + methodHeight,
    };
  }

  if (node.type === 'erd_entity') {
    const attrs = node.erdAttributes ?? [];
    const longest = Math.max(
      textWidth(node.label, 8),
      ...attrs.map((a) => textWidth(`${a.name} ${a.type}`, 6.6) + 40),
    );
    return {
      width: Math.round(Math.min(340, Math.max(210, longest + 30))),
      height: 32 + attrs.length * 22 + 14,
    };
  }

  const [baseWidth, baseHeight] = BASE_SIZE[node.type] ?? [150, 70];
  if (ICON_TYPES.has(node.type))
    return { width: baseWidth, height: baseHeight };

  // Diamonds only have room for text in their middle half.
  const factor = node.type === 'flowchart_decision' ? 1.7 : 1;
  const wanted = textWidth(node.label) * factor + 36;
  const width = Math.round(Math.min(300, Math.max(baseWidth, wanted)));
  const lines = Math.ceil((textWidth(node.label) * factor + 36) / width);
  return { width, height: Math.max(baseHeight, baseHeight + (lines - 1) * 16) };
}

/** Edges whose arrow points at the parent; the parent belongs on the earlier rank. */
function rankEdge(edge: AiEdge): [string, string] {
  return edge.kind === 'inheritance' || edge.kind === 'realization'
    ? [edge.target, edge.source]
    : [edge.source, edge.target];
}

/**
 * A small Sugiyama-style layered layout: break cycles, assign ranks by longest
 * path, order each rank by barycentre, then place ranks as rows (TB) or columns (LR).
 */
export function layoutDiagram(diagram: AiDiagram): LaidOutDiagram {
  const ids = diagram.nodes.map((n) => n.id);
  const outgoing = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const edge of diagram.edges) {
    const [from, to] = rankEdge(edge);
    outgoing.get(from)!.push(to);
  }

  // 1. Drop back edges found by DFS so the graph is acyclic.
  const state = new Map<string, 'visiting' | 'done'>();
  const dag = new Map<string, string[]>(ids.map((id) => [id, []]));
  const visit = (id: string) => {
    state.set(id, 'visiting');
    for (const next of outgoing.get(id)!) {
      const seen = state.get(next);
      if (seen === 'visiting') continue;
      dag.get(id)!.push(next);
      if (!seen) visit(next);
    }
    state.set(id, 'done');
  };
  ids.forEach((id) => state.has(id) || visit(id));

  // 2. Longest-path ranking (Kahn's algorithm).
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  dag.forEach((targets) =>
    targets.forEach((t) => indegree.set(t, indegree.get(t)! + 1)),
  );
  const rank = new Map<string, number>(ids.map((id) => [id, 0]));
  const queue = ids.filter((id) => indegree.get(id) === 0);
  while (queue.length) {
    const id = queue.shift()!;
    for (const next of dag.get(id)!) {
      rank.set(next, Math.max(rank.get(next)!, rank.get(id)! + 1));
      indegree.set(next, indegree.get(next)! - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }

  const rankCount = Math.max(...rank.values()) + 1;
  const ranks: string[][] = Array.from({ length: rankCount }, () => []);
  ids.forEach((id) => ranks[rank.get(id)!].push(id));

  // 3. Barycentre ordering sweeps to reduce crossings.
  const neighbours = new Map<string, string[]>(ids.map((id) => [id, []]));
  dag.forEach((targets, id) =>
    targets.forEach((t) => {
      neighbours.get(id)!.push(t);
      neighbours.get(t)!.push(id);
    }),
  );
  const position = new Map<string, number>();
  const index = () =>
    ranks.forEach((row) => row.forEach((id, i) => position.set(id, i)));
  index();
  const sweep = (order: number[], refOffset: number) => {
    for (const r of order) {
      const refRank = r + refOffset;
      if (refRank < 0 || refRank >= rankCount) continue;
      const score = (id: string) => {
        const linked = neighbours
          .get(id)!
          .filter((n) => rank.get(n) === refRank);
        if (!linked.length) return position.get(id)!;
        return (
          linked.reduce((sum, n) => sum + position.get(n)!, 0) / linked.length
        );
      };
      ranks[r] = ranks[r]
        .map((id) => [id, score(id)] as const)
        .sort((a, b) => a[1] - b[1])
        .map(([id]) => id);
      ranks[r].forEach((id, i) => position.set(id, i));
    }
  };
  const down = ranks.map((_, r) => r);
  const up = [...down].reverse();
  for (let pass = 0; pass < 4; pass++) {
    sweep(down, -1);
    sweep(up, 1);
  }

  // 4. Coordinates.
  const nodeById = new Map(diagram.nodes.map((n) => [n.id, n]));
  const sizes = new Map(diagram.nodes.map((n) => [n.id, measureNode(n)]));
  const horizontal = diagram.direction === 'LR';
  const along = (id: string) =>
    horizontal ? sizes.get(id)!.height : sizes.get(id)!.width;
  const across = (id: string) =>
    horizontal ? sizes.get(id)!.width : sizes.get(id)!.height;

  const rankLengths = ranks.map(
    (row) =>
      row.reduce((sum, id) => sum + along(id), 0) +
      GAP_IN_RANK * Math.max(0, row.length - 1),
  );
  const maxLength = Math.max(...rankLengths);
  const laidOut = new Map<string, LaidOutNode>();
  let rankOffset = ORIGIN;

  ranks.forEach((row, r) => {
    const depth = Math.max(...row.map(across));
    let cursor = ORIGIN + (maxLength - rankLengths[r]) / 2;
    for (const id of row) {
      const { width, height } = sizes.get(id)!;
      // Centre each node within its rank's band.
      const inBand = (depth - across(id)) / 2;
      const x = horizontal ? rankOffset + inBand : cursor;
      const y = horizontal ? cursor : rankOffset + inBand;
      laidOut.set(id, {
        ...nodeById.get(id)!,
        x: Math.round(x),
        y: Math.round(y),
        width,
        height,
      });
      cursor += along(id) + GAP_IN_RANK;
    }
    rankOffset += depth + GAP_BETWEEN_RANKS;
  });

  const nodes = diagram.nodes.map((n) => laidOut.get(n.id)!);
  const right = Math.max(...nodes.map((n) => n.x + n.width));
  const bottom = Math.max(...nodes.map((n) => n.y + n.height));

  return {
    ...diagram,
    nodes,
    layout: {
      algorithm: 'layered',
      direction: diagram.direction,
      width: Math.round(right - ORIGIN),
      height: Math.round(bottom - ORIGIN),
    },
  };
}
