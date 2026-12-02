import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  DiagramShape,
  DiagramConnector,
  DiagramSettings,
  AnchorPoint,
  Point,
  LineStyle,
  ArrowType,
} from "./types";
import {
  ANCHOR_POINTS,
  getAnchorPoint,
  snapValue,
  rectsIntersect,
  computeAlignmentGuides,
  AlignmentGuide,
} from "./geometry";
import { ShapeRenderer } from "./shapes/ShapeRenderer";
import { ConnectorRenderer } from "./connectors/ConnectorRenderer";
import { ConnectorMarkers } from "./connectors/ConnectorMarkers";

interface CanvasProps {
  shapes: DiagramShape[];
  connectors: DiagramConnector[];
  settings: DiagramSettings;
  viewport: { panX: number; panY: number; zoom: number };
  onUpdateViewport: (viewport: { panX: number; panY: number; zoom: number }) => void;
  selectedShapeIds: string[];
  selectedConnectorId: string | null;
  onSelectShapes: (ids: string[]) => void;
  onSelectConnector: (id: string | null) => void;
  onUpdateShapes: (
    updated: DiagramShape[],
    pushHistory?: boolean,
    historySnapshot?: { shapes: DiagramShape[]; connectors: DiagramConnector[] }
  ) => void;
  onUpdateConnector: (updated: DiagramConnector, pushHistory?: boolean) => void;
  onAddConnector: (connector: DiagramConnector) => void;
  onAddShapeFromDrop?: (shapeType: string, point: Point) => void;
  activeConnectorPreset?: {
    style: LineStyle;
    startArrow: ArrowType;
    endArrow: ArrowType;
    dashed: boolean;
    label?: string;
  };
  onDeleteSelected: () => void;
  onDuplicateSelected: () => void;
  onCopySelected: () => void;
  onPaste: () => void;
  onUndo: () => void;
  onRedo: () => void;
  readOnly?: boolean;
}

// Connect dots for touch, drawn outside the selected shape's edges (the top has the rotate handle)
const TOUCH_CONNECT_ANCHORS: { anchor: AnchorPoint; dx: number; dy: number }[] = [
  { anchor: "right", dx: 24, dy: 0 },
  { anchor: "bottom", dx: 0, dy: 24 },
  { anchor: "left", dx: -24, dy: 0 },
];

export function Canvas({
  shapes,
  connectors,
  settings,
  viewport,
  onUpdateViewport,
  selectedShapeIds,
  selectedConnectorId,
  onSelectShapes,
  onSelectConnector,
  onUpdateShapes,
  onUpdateConnector,
  onAddConnector,
  onAddShapeFromDrop,
  activeConnectorPreset,
  onDeleteSelected,
  onDuplicateSelected,
  onCopySelected,
  onPaste,
  onUndo,
  onRedo,
  readOnly = false,
}: CanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredShapeId, setHoveredShapeId] = useState<string | null>(null);
  const [hoveredAnchor, setHoveredAnchor] = useState<{ shapeId: string; point: AnchorPoint } | null>(null);

  // Interaction mode
  const [mode, setMode] = useState<
    "idle" | "panning" | "pinching" | "dragging" | "resizing" | "rotating" | "marquee" | "connecting"
  >("idle");

  // Touch input: the last pointer type, the active touch points, and pinch-zoom start state
  const [isTouchInput, setIsTouchInput] = useState(false);
  const activeTouchesRef = useRef(new Map<number, Point>());
  const pinchStartRef = useRef<{ distance: number; mid: Point; viewport: { panX: number; panY: number; zoom: number } } | null>(null);
  const lastTapRef = useRef<{ shapeId: string; time: number } | null>(null);

  const [dragStartMouse, setDragStartMouse] = useState<Point>({ x: 0, y: 0 });
  const [initialShapePositions, setInitialShapePositions] = useState<Record<string, { x: number; y: number }>>({});
  const [resizeHandle, setResizeHandle] = useState<string | null>(null);
  const [initialResizeBox, setInitialResizeBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  // Connecting
  const [connectingFrom, setConnectingFrom] = useState<{ shapeId: string; point: AnchorPoint } | null>(null);
  const [connectingMouse, setConnectingMouse] = useState<Point>({ x: 0, y: 0 });

  // Marquee
  const [marqueeStart, setMarqueeStart] = useState<Point | null>(null);
  const [marqueeCurrent, setMarqueeCurrent] = useState<Point | null>(null);

  // Inline editing
  const [editingShapeId, setEditingShapeId] = useState<string | null>(null);
  const [editingShapeText, setEditingShapeText] = useState("");
  const [editingConnectorId, setEditingConnectorId] = useState<string | null>(null);
  const [editingConnectorText, setEditingConnectorText] = useState("");

  // Alignment Guides
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);

  // Space key tracking for panning
  const [isSpacePressed, setIsSpacePressed] = useState(false);

  // Screen to Canvas coords
  const screenToCanvas = useCallback(
    (screenX: number, screenY: number): Point => {
      if (!containerRef.current) return { x: 0, y: 0 };
      const rect = containerRef.current.getBoundingClientRect();
      const clientX = screenX - rect.left;
      const clientY = screenY - rect.top;
      return {
        x: (clientX - viewport.panX) / viewport.zoom,
        y: (clientY - viewport.panY) / viewport.zoom,
      };
    },
    [viewport]
  );

  // Drag/Resize/Rotate snapshot before interaction begins, for Undo history
  const dragStartSnapshotRef = useRef<{
    shapes: DiagramShape[];
    connectors: DiagramConnector[];
  } | null>(null);

  // Refs for keyboard shortcuts to always have fresh state without re-attaching window listeners
  const shortcutsRef = useRef({
    readOnly,
    shapes,
    connectors,
    selectedShapeIds,
    onDeleteSelected,
    onSelectShapes,
    onSelectConnector,
    onUndo,
    onRedo,
    onCopySelected,
    onPaste,
    onDuplicateSelected,
    onUpdateShapes,
  });

  useEffect(() => {
    shortcutsRef.current = {
      readOnly,
      shapes,
      connectors,
      selectedShapeIds,
      onDeleteSelected,
      onSelectShapes,
      onSelectConnector,
      onUndo,
      onRedo,
      onCopySelected,
      onPaste,
      onDuplicateSelected,
      onUpdateShapes,
    };
  });

  // Global Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when user is typing in an input
      if (
        document.activeElement?.tagName === "INPUT" ||
        document.activeElement?.tagName === "TEXTAREA"
      ) {
        return;
      }

      const {
        readOnly: curReadOnly,
        shapes: curShapes,
        connectors: curConnectors,
        selectedShapeIds: curSelectedIds,
        onDeleteSelected: curDelete,
        onSelectShapes: curSelectShapes,
        onSelectConnector: curSelectConnector,
        onUndo: curUndo,
        onRedo: curRedo,
        onCopySelected: curCopy,
        onPaste: curPaste,
        onDuplicateSelected: curDuplicate,
        onUpdateShapes: curUpdateShapes,
      } = shortcutsRef.current;

      if (e.code === "Space") {
        setIsSpacePressed(true);
      } else if (curReadOnly) {
        return;
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        curDelete();
      } else if (e.key === "Escape") {
        if (dragStartSnapshotRef.current && (mode === "dragging" || mode === "resizing" || mode === "rotating")) {
          curUpdateShapes(dragStartSnapshotRef.current.shapes, false);
          dragStartSnapshotRef.current = null;
        }
        curSelectShapes([]);
        curSelectConnector(null);
        setEditingShapeId(null);
        setEditingConnectorId(null);
        setMode("idle");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) curRedo();
        else curUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        // Standard Windows Redo shortcut
        e.preventDefault();
        curRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        e.preventDefault();
        curCopy();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        curPaste();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        curDuplicate();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        curSelectShapes(curShapes.map((s) => s.id));
      } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        if (curSelectedIds.length > 0) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 2;
          const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
          const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
          const updated = curShapes.map((s) =>
            curSelectedIds.includes(s.id) ? { ...s, x: s.x + dx, y: s.y + dy } : s
          );
          curUpdateShapes(updated, true, {
            shapes: curShapes,
            connectors: curConnectors,
          });
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setIsSpacePressed(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [mode]);

  // Keep refs for viewport & callbacks to avoid stale closures in native wheel listener
  const viewportRef = useRef(viewport);
  const onUpdateViewportRef = useRef(onUpdateViewport);
  useEffect(() => {
    viewportRef.current = viewport;
    onUpdateViewportRef.current = onUpdateViewport;
  }, [viewport, onUpdateViewport]);

  // Native non-passive Wheel listener to prevent native browser page zoom
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheelNative = (e: WheelEvent) => {
      // Critical: e.preventDefault() on a non-passive listener prevents the browser from zooming the webpage
      e.preventDefault();
      e.stopPropagation();

      const currentViewport = viewportRef.current;
      const rect = container.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      if (e.ctrlKey || e.metaKey) {
        // Zoom centered on cursor position
        const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
        const newZoom = Math.min(3, Math.max(0.2, currentViewport.zoom * zoomFactor));

        const newPanX = mouseX - (mouseX - currentViewport.panX) * (newZoom / currentViewport.zoom);
        const newPanY = mouseY - (mouseY - currentViewport.panY) * (newZoom / currentViewport.zoom);

        onUpdateViewportRef.current({
          panX: newPanX,
          panY: newPanY,
          zoom: newZoom,
        });
      } else {
        // Pan canvas
        onUpdateViewportRef.current({
          panX: currentViewport.panX - e.deltaX,
          panY: currentViewport.panY - e.deltaY,
          zoom: currentViewport.zoom,
        });
      }
    };

    container.addEventListener("wheel", handleWheelNative, { passive: false });
    return () => {
      container.removeEventListener("wheel", handleWheelNative);
    };
  }, []);

  // Track touch points before any child handler runs, and start a pinch on the second finger
  const handlePointerDownCapture = (e: React.PointerEvent) => {
    const isTouch = e.pointerType === "touch";
    setIsTouchInput(isTouch);
    if (!isTouch) return;

    activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activeTouchesRef.current.size !== 2) return;

    // Second finger: stop the shape or canvas handler and switch to pinch-zoom
    e.stopPropagation();
    const snapshot = dragStartSnapshotRef.current;
    if (snapshot) {
      // Undo the part of a drag/resize/rotate that the first finger already made
      onUpdateShapes(snapshot.shapes, false);
      dragStartSnapshotRef.current = null;
    }
    const [a, b] = Array.from(activeTouchesRef.current.values());
    pinchStartRef.current = {
      distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      viewport: { ...viewport },
    };
    setMode("pinching");
    setConnectingFrom(null);
    setMarqueeStart(null);
    setMarqueeCurrent(null);
    setAlignmentGuides([]);
  };

  // Canvas Pointer Down (empty canvas)
  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return; // Only left or middle click (touch and pen report 0)
    const canvasPt = screenToCanvas(e.clientX, e.clientY);
    const isTouch = e.pointerType === "touch";

    if (!readOnly) {
      // Deselect if clicking on empty canvas
      onSelectShapes([]);
      onSelectConnector(null);
      setEditingShapeId(null);
      setEditingConnectorId(null);
    }

    // Pan with space, middle click, one finger on touch, or in read-only preview
    if (readOnly || isSpacePressed || e.button === 1 || isTouch) {
      setMode("panning");
      setDragStartMouse({ x: e.clientX, y: e.clientY });
      return;
    }

    // Start Marquee
    setMode("marquee");
    setMarqueeStart(canvasPt);
    setMarqueeCurrent(canvasPt);
  };

  // Shape Pointer Down (Move)
  const handleShapePointerDown = (e: React.PointerEvent, shape: DiagramShape) => {
    if (readOnly || isSpacePressed) return;
    e.stopPropagation();

    // Touch has no reliable dblclick: a second tap on the same shape within 350 ms edits its label
    if (e.pointerType === "touch") {
      const lastTap = lastTapRef.current;
      const now = e.timeStamp;
      if (lastTap && lastTap.shapeId === shape.id && now - lastTap.time < 350) {
        lastTapRef.current = null;
        setEditingShapeId(shape.id);
        setEditingShapeText(shape.label);
        return;
      }
      lastTapRef.current = { shapeId: shape.id, time: now };
    }

    onSelectConnector(null);

    let newSelected = [...selectedShapeIds];
    if (e.shiftKey) {
      if (newSelected.includes(shape.id)) {
        newSelected = newSelected.filter((id) => id !== shape.id);
      } else {
        newSelected.push(shape.id);
      }
    } else {
      if (!newSelected.includes(shape.id)) {
        newSelected = [shape.id];
      }
    }
    onSelectShapes(newSelected);

    // Prepare dragging
    setMode("dragging");
    setDragStartMouse(screenToCanvas(e.clientX, e.clientY));

    // Store snapshot before starting to drag
    dragStartSnapshotRef.current = {
      shapes: JSON.parse(JSON.stringify(shapes)),
      connectors: JSON.parse(JSON.stringify(connectors)),
    };

    const initialMap: Record<string, { x: number; y: number }> = {};
    for (const id of newSelected) {
      const s = shapes.find((item) => item.id === id);
      if (s) initialMap[id] = { x: s.x, y: s.y };
    }
    setInitialShapePositions(initialMap);
  };

  // Anchor Pointer Down (Start Connecting)
  const handleAnchorPointerDown = (
    e: React.PointerEvent,
    shapeId: string,
    point: AnchorPoint
  ) => {
    if (readOnly) return;
    e.stopPropagation();
    const canvasPt = screenToCanvas(e.clientX, e.clientY);
    setMode("connecting");
    setConnectingFrom({ shapeId, point });
    setConnectingMouse(canvasPt);
  };

  // Resize Handle Pointer Down
  const handleResizePointerDown = (e: React.PointerEvent, handle: string, primaryShape: DiagramShape) => {
    e.stopPropagation();
    setMode("resizing");
    setResizeHandle(handle);
    setDragStartMouse(screenToCanvas(e.clientX, e.clientY));
    dragStartSnapshotRef.current = {
      shapes: JSON.parse(JSON.stringify(shapes)),
      connectors: JSON.parse(JSON.stringify(connectors)),
    };
    setInitialResizeBox({
      x: primaryShape.x,
      y: primaryShape.y,
      width: primaryShape.width,
      height: primaryShape.height,
    });
  };

  // Rotate Handle Pointer Down
  const handleRotatePointerDown = (e: React.PointerEvent, primaryShape: DiagramShape) => {
    e.stopPropagation();
    setMode("rotating");
    setDragStartMouse(screenToCanvas(e.clientX, e.clientY));
    dragStartSnapshotRef.current = {
      shapes: JSON.parse(JSON.stringify(shapes)),
      connectors: JSON.parse(JSON.stringify(connectors)),
    };
    setInitialResizeBox({
      x: primaryShape.x,
      y: primaryShape.y,
      width: primaryShape.width,
      height: primaryShape.height,
    });
  };

  // Pointer Move
  const handlePointerMove = (e: React.PointerEvent) => {
    if (activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // 0. Pinch-zoom: keep the canvas point under the starting midpoint under the current midpoint
    if (mode === "pinching") {
      const pinch = pinchStartRef.current;
      const container = containerRef.current;
      if (!pinch || !container || activeTouchesRef.current.size < 2) return;
      const [a, b] = Array.from(activeTouchesRef.current.values());
      const rect = container.getBoundingClientRect();
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2 - rect.left;
      const midY = (a.y + b.y) / 2 - rect.top;
      const start = pinch.viewport;
      const zoom = Math.min(3, Math.max(0.2, start.zoom * (distance / pinch.distance)));
      const anchorX = (pinch.mid.x - rect.left - start.panX) / start.zoom;
      const anchorY = (pinch.mid.y - rect.top - start.panY) / start.zoom;
      onUpdateViewport({ panX: midX - anchorX * zoom, panY: midY - anchorY * zoom, zoom });
      return;
    }

    const currentCanvasPt = screenToCanvas(e.clientX, e.clientY);

    // 1. Panning
    if (mode === "panning") {
      const dx = e.clientX - dragStartMouse.x;
      const dy = e.clientY - dragStartMouse.y;
      setDragStartMouse({ x: e.clientX, y: e.clientY });
      onUpdateViewport({
        panX: viewport.panX + dx,
        panY: viewport.panY + dy,
        zoom: viewport.zoom,
      });
      return;
    }

    // 2. Connecting
    if (mode === "connecting") {
      setConnectingMouse(currentCanvasPt);
      return;
    }

    // 3. Marquee
    if (mode === "marquee" && marqueeStart) {
      setMarqueeCurrent(currentCanvasPt);
      return;
    }

    // 4. Dragging Shapes
    if (mode === "dragging") {
      let rawDx = currentCanvasPt.x - dragStartMouse.x;
      let rawDy = currentCanvasPt.y - dragStartMouse.y;

      // Smart Alignment Guides & Snapping for the primary selected shape
      const primaryId = selectedShapeIds[0];
      const primaryShape = shapes.find((s) => s.id === primaryId);

      if (primaryShape && initialShapePositions[primaryId]) {
        let proposedX = initialShapePositions[primaryId].x + rawDx;
        let proposedY = initialShapePositions[primaryId].y + rawDy;

        if (settings.snapToGrid) {
          proposedX = snapValue(proposedX, settings.gridSize, true);
          proposedY = snapValue(proposedY, settings.gridSize, true);
          rawDx = proposedX - initialShapePositions[primaryId].x;
          rawDy = proposedY - initialShapePositions[primaryId].y;
        }

        const candidateBox = {
          x: proposedX,
          y: proposedY,
          width: primaryShape.width,
          height: primaryShape.height,
        };

        const { guides, snappedDelta } = computeAlignmentGuides(candidateBox, shapes, primaryId);
        setAlignmentGuides(guides);
        rawDx += snappedDelta.x;
        rawDy += snappedDelta.y;
      }

      const updated = shapes.map((s) => {
        if (selectedShapeIds.includes(s.id) && initialShapePositions[s.id]) {
          return {
            ...s,
            x: Math.round(initialShapePositions[s.id].x + rawDx),
            y: Math.round(initialShapePositions[s.id].y + rawDy),
          };
        }
        return s;
      });

      onUpdateShapes(updated, false);
      return;
    }

    // 5. Resizing
    if (mode === "resizing" && resizeHandle && initialResizeBox && selectedShapeIds[0]) {
      const primaryId = selectedShapeIds[0];
      const s = shapes.find((item) => item.id === primaryId);
      if (!s) return;

      const dx = currentCanvasPt.x - dragStartMouse.x;
      const dy = currentCanvasPt.y - dragStartMouse.y;

      let { x, y, width, height } = initialResizeBox;

      if (resizeHandle.includes("e")) width += dx;
      if (resizeHandle.includes("s")) height += dy;
      if (resizeHandle.includes("w")) {
        width -= dx;
        x += dx;
      }
      if (resizeHandle.includes("n")) {
        height -= dy;
        y += dy;
      }

      width = Math.max(40, width);
      height = Math.max(30, height);

      if (settings.snapToGrid) {
        width = snapValue(width, settings.gridSize, true);
        height = snapValue(height, settings.gridSize, true);
      }

      const updated = shapes.map((item) =>
        item.id === primaryId ? { ...item, x, y, width, height } : item
      );
      onUpdateShapes(updated, false);
      return;
    }

    // 6. Rotating
    if (mode === "rotating" && initialResizeBox && selectedShapeIds[0]) {
      const primaryId = selectedShapeIds[0];
      const s = shapes.find((item) => item.id === primaryId);
      if (!s) return;

      const centerX = s.x + s.width / 2;
      const centerY = s.y + s.height / 2;
      const radians = Math.atan2(currentCanvasPt.y - centerY, currentCanvasPt.x - centerX);
      let degrees = Math.round(radians * (180 / Math.PI)) + 90;
      if (degrees < 0) degrees += 360;

      // Snap to 15 deg if shift held
      if (e.shiftKey) degrees = Math.round(degrees / 15) * 15;

      const updated = shapes.map((item) =>
        item.id === primaryId ? { ...item, rotation: degrees } : item
      );
      onUpdateShapes(updated, false);
    }
  };

  // Find the anchor at a screen point: an anchor dot, or the nearest anchor of the shape there.
  // Touch has no hover, so the connect target comes from a hit test at release.
  const findAnchorAt = (clientX: number, clientY: number): { shapeId: string; point: AnchorPoint } | null => {
    const el = document.elementFromPoint(clientX, clientY);
    const anchorEl = el?.closest("[data-anchor-point]");
    if (anchorEl) {
      const shapeId = anchorEl.getAttribute("data-anchor-shape");
      const point = anchorEl.getAttribute("data-anchor-point") as AnchorPoint | null;
      if (shapeId && point) return { shapeId, point };
    }
    const shapeId = el?.closest("[data-shape-id]")?.getAttribute("data-shape-id");
    const shape = shapeId ? shapes.find((s) => s.id === shapeId) : undefined;
    if (!shape) return null;
    const pt = screenToCanvas(clientX, clientY);
    let nearest: AnchorPoint = ANCHOR_POINTS[0];
    let nearestDistance = Infinity;
    for (const anchor of ANCHOR_POINTS) {
      const ap = getAnchorPoint(shape, anchor);
      const d = Math.hypot(ap.x - pt.x, ap.y - pt.y);
      if (d < nearestDistance) {
        nearestDistance = d;
        nearest = anchor;
      }
    }
    return { shapeId: shape.id, point: nearest };
  };

  // Pointer Up (window listener, so a release outside the canvas still commits)
  const handlePointerUp = (clientX: number, clientY: number, cancelled: boolean) => {
    if (mode === "pinching") {
      pinchStartRef.current = null;
      setMode("idle");
      return;
    }

    if (mode === "dragging" || mode === "resizing" || mode === "rotating") {
      const snapshot = dragStartSnapshotRef.current;
      if (snapshot) {
        let hasMoved = false;
        for (const s of shapes) {
          const oldS = snapshot.shapes.find((item) => item.id === s.id);
          if (
            !oldS ||
            oldS.x !== s.x ||
            oldS.y !== s.y ||
            oldS.width !== s.width ||
            oldS.height !== s.height ||
            oldS.rotation !== s.rotation
          ) {
            hasMoved = true;
            break;
          }
        }
        if (hasMoved) {
          // Pass pre-drag snapshot so Undo (Ctrl+Z) restores the exact previous position!
          onUpdateShapes([...shapes], true, snapshot);
        }
      }
      dragStartSnapshotRef.current = null;
    }

    if (mode === "marquee" && marqueeStart && marqueeCurrent) {
      const box = {
        x: Math.min(marqueeStart.x, marqueeCurrent.x),
        y: Math.min(marqueeStart.y, marqueeCurrent.y),
        width: Math.abs(marqueeCurrent.x - marqueeStart.x),
        height: Math.abs(marqueeCurrent.y - marqueeStart.y),
      };

      if (box.width > 4 || box.height > 4) {
        const enclosed = shapes
          .filter((s) => rectsIntersect(box, { x: s.x, y: s.y, width: s.width, height: s.height }))
          .map((s) => s.id);
        onSelectShapes(enclosed);
      }
    }

    const connectTarget =
      mode === "connecting" && connectingFrom && !cancelled
        ? hoveredAnchor ?? findAnchorAt(clientX, clientY)
        : null;
    if (mode === "connecting" && connectingFrom && connectTarget) {
      if (connectTarget.shapeId !== connectingFrom.shapeId) {
        const newConnector: DiagramConnector = {
          id: `conn_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          from: { shapeId: connectingFrom.shapeId, point: connectingFrom.point },
          to: { shapeId: connectTarget.shapeId, point: connectTarget.point },
          style: activeConnectorPreset?.style || "orthogonal",
          startArrow: activeConnectorPreset?.startArrow || "none",
          endArrow: activeConnectorPreset?.endArrow || "arrow",
          dashed: activeConnectorPreset?.dashed || false,
          stroke: "#64748B",
          strokeWidth: 1.5,
          label: activeConnectorPreset?.label,
        };
        onAddConnector(newConnector);
      }
    }

    setMode("idle");
    setConnectingFrom(null);
    setMarqueeStart(null);
    setMarqueeCurrent(null);
    setAlignmentGuides([]);
    setResizeHandle(null);
    setInitialResizeBox(null);
  };

  // Window pointerup listener to guarantee drag/resize/rotate commits even when the pointer leaves canvas
  const handlePointerUpRef = useRef(handlePointerUp);
  useEffect(() => {
    handlePointerUpRef.current = handlePointerUp;
  });

  useEffect(() => {
    const onWindowPointerUp = (e: PointerEvent) => {
      activeTouchesRef.current.delete(e.pointerId);
      handlePointerUpRef.current(e.clientX, e.clientY, e.type === "pointercancel");
    };
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerUp);
    return () => {
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
    };
  }, []);

  // Drop from shape library
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const shapeType = e.dataTransfer.getData("application/stargraph-shape");
    if (!shapeType || !onAddShapeFromDrop) return;
    const pt = screenToCanvas(e.clientX, e.clientY);
    const finalPt = settings.snapToGrid
      ? {
          x: snapValue(pt.x, settings.gridSize, true),
          y: snapValue(pt.y, settings.gridSize, true),
        }
      : pt;
    onAddShapeFromDrop(shapeType, finalPt);
  };

  // Primary selected shape for handles; touch gets larger handles
  const handleSize = isTouchInput ? 14 : 8;
  const primarySelectedShape =
    selectedShapeIds.length === 1
      ? shapes.find((s) => s.id === selectedShapeIds[0])
      : null;

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full select-none overflow-hidden touch-none ${
        mode === "panning"
          ? "cursor-grabbing"
          : isSpacePressed || readOnly
            ? "cursor-grab"
            : "cursor-default"
      }`}
      style={{ backgroundColor: settings.backgroundColor }}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handlePointerMove}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <svg
        className="w-full h-full absolute inset-0 pointer-events-none"
        style={{ width: "100%", height: "100%" }}
      >
        <ConnectorMarkers />

        {/* Dotted Grid Pattern */}
        {settings.showGrid && (
          <defs>
            <pattern
              id="dot-grid"
              width={settings.gridSize * viewport.zoom}
              height={settings.gridSize * viewport.zoom}
              patternUnits="userSpaceOnUse"
              x={viewport.panX % (settings.gridSize * viewport.zoom)}
              y={viewport.panY % (settings.gridSize * viewport.zoom)}
            >
              <circle
                cx={(settings.gridSize * viewport.zoom) / 2}
                cy={(settings.gridSize * viewport.zoom) / 2}
                r={1}
                fill="#CBD5E1"
              />
            </pattern>
          </defs>
        )}

        {/* Render Background Grid */}
        {settings.showGrid && (
          <rect width="100%" height="100%" fill="url(#dot-grid)" className="pointer-events-none" />
        )}

        {/* Viewport Transform Group */}
        <g transform={`translate(${viewport.panX}, ${viewport.panY}) scale(${viewport.zoom})`}>
          {/* Alignment Guides */}
          {alignmentGuides.map((guide, idx) => (
            <line
              key={idx}
              x1={guide.orientation === "vertical" ? guide.pos : -5000}
              y1={guide.orientation === "horizontal" ? guide.pos : -5000}
              x2={guide.orientation === "vertical" ? guide.pos : 15000}
              y2={guide.orientation === "horizontal" ? guide.pos : 15000}
              stroke="#6366F1"
              strokeWidth={1}
              strokeDasharray="4,4"
              className="pointer-events-none"
            />
          ))}

          {/* Connectors Layer */}
          <g className="connectors-layer">
            {connectors.map((connector) => (
              <ConnectorRenderer
                key={connector.id}
                connector={connector}
                shapes={shapes}
                isSelected={!readOnly && selectedConnectorId === connector.id}
                onSelect={() => {
                  if (readOnly) return;
                  onSelectShapes([]);
                  onSelectConnector(connector.id);
                }}
                onDoubleClickLabel={() => {
                  if (readOnly) return;
                  setEditingConnectorId(connector.id);
                  setEditingConnectorText(connector.label || "");
                }}
              />
            ))}

            {/* Connecting in-flight line */}
            {mode === "connecting" && connectingFrom && (
              <line
                x1={(() => {
                  const s = shapes.find((item) => item.id === connectingFrom.shapeId);
                  return s ? getAnchorPoint(s, connectingFrom.point).x : 0;
                })()}
                y1={(() => {
                  const s = shapes.find((item) => item.id === connectingFrom.shapeId);
                  return s ? getAnchorPoint(s, connectingFrom.point).y : 0;
                })()}
                x2={connectingMouse.x}
                y2={connectingMouse.y}
                stroke="#6366F1"
                strokeWidth={2}
                strokeDasharray="5,4"
                className="pointer-events-none"
              />
            )}
          </g>

          {/* Shapes Layer */}
          <g className="shapes-layer">
            {shapes.map((shape) => {
              const isSelected = !readOnly && selectedShapeIds.includes(shape.id);
              const isHovered = !readOnly && hoveredShapeId === shape.id;

              return (
                <g
                  key={shape.id}
                  transform={`translate(${shape.x}, ${shape.y}) rotate(${shape.rotation || 0}, ${
                    shape.width / 2
                  }, ${shape.height / 2})`}
                  className={readOnly ? "pointer-events-auto cursor-grab" : "pointer-events-auto cursor-move"}
                  data-shape-id={shape.id}
                  onPointerEnter={(e) => {
                    if (!readOnly && e.pointerType === "mouse") setHoveredShapeId(shape.id);
                  }}
                  onPointerLeave={() => {
                    if (hoveredShapeId === shape.id) setHoveredShapeId(null);
                  }}
                  onPointerDown={(e) => handleShapePointerDown(e, shape)}
                  onDoubleClick={(e) => {
                    if (readOnly) return;
                    e.stopPropagation();
                    setEditingShapeId(shape.id);
                    setEditingShapeText(shape.label);
                  }}
                >
                  <ShapeRenderer
                    shape={shape}
                    isSelected={isSelected}
                    onAddCompartmentLine={
                      readOnly
                        ? undefined
                        : (shapeId, section) => {
                            const updated = shapes.map((s) => {
                              if (s.id !== shapeId) return s;
                              if (section === "attributes") {
                                return {
                                  ...s,
                                  attributes: [...(s.attributes || []), "- newAttribute: Type"],
                                  height: Math.max(s.height, s.height + 22),
                                };
                              } else {
                                return {
                                  ...s,
                                  methods: [...(s.methods || []), "+ newMethod(): Void"],
                                  height: Math.max(s.height, s.height + 22),
                                };
                              }
                            });
                            onUpdateShapes(updated, true);
                          }
                    }
                  />

                  {/* Anchor Connection Points (Shown on hover or when connecting) */}
                  {!readOnly &&
                    (isHovered || mode === "connecting") &&
                    ANCHOR_POINTS.map((anchor) => {
                      // Relative to shape
                      const pt = getAnchorPoint({ ...shape, x: 0, y: 0 }, anchor);
                      const isPointHovered =
                        hoveredAnchor?.shapeId === shape.id && hoveredAnchor.point === anchor;

                      return (
                        <circle
                          key={anchor}
                          cx={pt.x}
                          cy={pt.y}
                          r={isPointHovered ? 6 : 4.5}
                          fill={isPointHovered ? "#4338CA" : "#6366F1"}
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                          className="cursor-crosshair pointer-events-auto transition-transform"
                          data-anchor-shape={shape.id}
                          data-anchor-point={anchor}
                          onPointerEnter={(e) => {
                            if (e.pointerType === "mouse") setHoveredAnchor({ shapeId: shape.id, point: anchor });
                          }}
                          onPointerLeave={() => setHoveredAnchor(null)}
                          onPointerDown={(e) => handleAnchorPointerDown(e, shape.id, anchor)}
                        />
                      );
                    })}

                  {/* Touch connect handles: the selected shape's resize handles cover its anchors,
                      so touch shows connect dots outside the right, bottom and left edges */}
                  {!readOnly &&
                    isTouchInput &&
                    // Stay mounted while connecting: the dot under the finger holds the touch's pointer capture
                    (mode === "idle" || (mode === "connecting" && connectingFrom?.shapeId === shape.id)) &&
                    isSelected &&
                    selectedShapeIds.length === 1 &&
                    TOUCH_CONNECT_ANCHORS.map(({ anchor, dx, dy }) => {
                      const pt = getAnchorPoint({ ...shape, x: 0, y: 0 }, anchor);
                      return (
                        <g key={`touch-${anchor}`}>
                          <line
                            x1={pt.x}
                            y1={pt.y}
                            x2={pt.x + dx}
                            y2={pt.y + dy}
                            stroke="#6366F1"
                            strokeWidth={1}
                            className="pointer-events-none"
                          />
                          <circle
                            cx={pt.x + dx}
                            cy={pt.y + dy}
                            r={8}
                            fill="#6366F1"
                            stroke="#FFFFFF"
                            strokeWidth={2}
                            className="pointer-events-auto"
                            data-touch-connect={anchor}
                            onPointerDown={(e) => handleAnchorPointerDown(e, shape.id, anchor)}
                          />
                        </g>
                      );
                    })}
                </g>
              );
            })}
          </g>

          {/* Bounding Box & Handles for Single Selection */}
          {!readOnly && primarySelectedShape && mode !== "dragging" && (
            <g
              transform={`translate(${primarySelectedShape.x}, ${primarySelectedShape.y}) rotate(${
                primarySelectedShape.rotation || 0
              }, ${primarySelectedShape.width / 2}, ${primarySelectedShape.height / 2})`}
              className="pointer-events-auto"
            >
              <rect
                x={-2}
                y={-2}
                width={primarySelectedShape.width + 4}
                height={primarySelectedShape.height + 4}
                fill="none"
                stroke="#6366F1"
                strokeWidth={1}
                strokeDasharray="4,3"
                className="pointer-events-none"
              />

              {/* 8 Resize Handles (larger for touch) */}
              {[
                { name: "nw", x: 0, y: 0, cursor: "nwse-resize" },
                { name: "n", x: primarySelectedShape.width / 2, y: 0, cursor: "ns-resize" },
                { name: "ne", x: primarySelectedShape.width, y: 0, cursor: "nesw-resize" },
                { name: "e", x: primarySelectedShape.width, y: primarySelectedShape.height / 2, cursor: "ew-resize" },
                { name: "se", x: primarySelectedShape.width, y: primarySelectedShape.height, cursor: "nwse-resize" },
                { name: "s", x: primarySelectedShape.width / 2, y: primarySelectedShape.height, cursor: "ns-resize" },
                { name: "sw", x: 0, y: primarySelectedShape.height, cursor: "nesw-resize" },
                { name: "w", x: 0, y: primarySelectedShape.height / 2, cursor: "ew-resize" },
              ].map((h) => (
                <rect
                  key={h.name}
                  x={h.x - handleSize / 2}
                  y={h.y - handleSize / 2}
                  width={handleSize}
                  height={handleSize}
                  fill="#FFFFFF"
                  stroke="#6366F1"
                  strokeWidth={1.5}
                  style={{ cursor: h.cursor }}
                  onPointerDown={(e) => handleResizePointerDown(e, h.name, primarySelectedShape)}
                />
              ))}

              {/* Rotate Handle */}
              <g
                transform={`translate(${primarySelectedShape.width / 2}, ${isTouchInput ? -32 : -22})`}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => handleRotatePointerDown(e, primarySelectedShape)}
              >
                <line x1={0} y1={isTouchInput ? 30 : 20} x2={0} y2={4} stroke="#6366F1" strokeWidth={1} />
                <circle cx={0} cy={0} r={isTouchInput ? 8 : 4.5} fill="#FFFFFF" stroke="#6366F1" strokeWidth={1.5} />
              </g>
            </g>
          )}

          {/* Marquee Selection Rectangle */}
          {mode === "marquee" && marqueeStart && marqueeCurrent && (
            <rect
              x={Math.min(marqueeStart.x, marqueeCurrent.x)}
              y={Math.min(marqueeStart.y, marqueeCurrent.y)}
              width={Math.abs(marqueeCurrent.x - marqueeStart.x)}
              height={Math.abs(marqueeCurrent.y - marqueeStart.y)}
              fill="rgba(99, 102, 241, 0.08)"
              stroke="#6366F1"
              strokeWidth={1}
              strokeDasharray="4,4"
              className="pointer-events-none"
            />
          )}
        </g>
      </svg>

      {/* Inline Text Editor Overlay for Shapes */}
      {!readOnly && editingShapeId && (() => {
        const shape = shapes.find((s) => s.id === editingShapeId);
        if (!shape) return null;
        const screenX = shape.x * viewport.zoom + viewport.panX;
        const screenY = shape.y * viewport.zoom + viewport.panY;
        const screenW = shape.width * viewport.zoom;
        const screenH = shape.height * viewport.zoom;

        return (
          <div
            className="absolute z-50 flex items-center justify-center pointer-events-auto"
            style={{
              left: screenX,
              top: screenY,
              width: screenW,
              height: screenH,
            }}
          >
            <input
              type="text"
              autoFocus
              value={editingShapeText}
              onChange={(e) => setEditingShapeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onUpdateShapes(
                    shapes.map((s) => (s.id === editingShapeId ? { ...s, label: editingShapeText } : s)),
                    true
                  );
                  setEditingShapeId(null);
                } else if (e.key === "Escape") {
                  setEditingShapeId(null);
                }
              }}
              onBlur={() => {
                onUpdateShapes(
                  shapes.map((s) => (s.id === editingShapeId ? { ...s, label: editingShapeText } : s)),
                  true
                );
                setEditingShapeId(null);
              }}
              className="w-full text-center bg-white border border-[#6366F1] rounded px-1 py-0.5 shadow-md outline-none text-xs text-slate-800"
            />
          </div>
        );
      })()}

      {/* Inline Text Editor Overlay for Connectors */}
      {!readOnly && editingConnectorId && (() => {
        const conn = connectors.find((c) => c.id === editingConnectorId);
        if (!conn) return null;
        const fromShape = shapes.find((s) => s.id === conn.from.shapeId);
        const toShape = shapes.find((s) => s.id === conn.to.shapeId);
        if (!fromShape || !toShape) return null;

        const startPt = getAnchorPoint(fromShape, conn.from.point);
        const endPt = getAnchorPoint(toShape, conn.to.point);
        const midX = ((startPt.x + endPt.x) / 2) * viewport.zoom + viewport.panX;
        const midY = ((startPt.y + endPt.y) / 2) * viewport.zoom + viewport.panY;

        return (
          <div
            className="absolute z-50 flex items-center justify-center pointer-events-auto transform -translate-x-1/2 -translate-y-1/2"
            style={{ left: midX, top: midY }}
          >
            <input
              type="text"
              autoFocus
              value={editingConnectorText}
              onChange={(e) => setEditingConnectorText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onUpdateConnector({ ...conn, label: editingConnectorText }, true);
                  setEditingConnectorId(null);
                } else if (e.key === "Escape") {
                  setEditingConnectorId(null);
                }
              }}
              onBlur={() => {
                onUpdateConnector({ ...conn, label: editingConnectorText }, true);
                setEditingConnectorId(null);
              }}
              placeholder="Connector label..."
              className="bg-white border border-[#6366F1] rounded px-2 py-0.5 shadow-md outline-none text-xs text-slate-800 w-36 text-center"
            />
          </div>
        );
      })()}
    </div>
  );
}
