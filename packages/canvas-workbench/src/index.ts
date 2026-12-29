// @meowa/canvas-workbench 统一公共导出入口
export {
  CanvasWorkbench,
  type CanvasWorkbenchProps,
} from "./CanvasWorkbench.js";

export {
  CanvasWorkbenchProvider,
  useCanvasWorkbench,
  type CanvasWorkbenchContextValue,
  type CanvasWorkbenchProviderProps,
} from "./context/CanvasWorkbenchContext.js";

export {
  InfiniteCanvas,
  isElementInViewportAabb,
  type InfiniteCanvasProps,
  type OpenWorkshopRequest,
} from "./viewport/InfiniteCanvas.js";

export {
  CanvasHistoryManager,
  areCanvasElementListsEqual,
  type CanvasHistorySnapshot,
  type CanvasHistoryState,
} from "./core/canvasHistory.js";

export {
  alignCanvasElements,
  arrangeCanvasElements,
  distributeCanvasElements,
  getDefaultArrangeGrid,
  getMovableArrangeTargets,
  type CanvasAlignment,
  type CanvasArrangeOptions,
  type CanvasDistribution,
} from "./core/canvasArrange.js";

export {
  materializeClipboardElements,
  readCanvasSelectionClipboard,
  writeCanvasSelectionClipboard,
  type CanvasSelectionClipboardPayload,
} from "./core/canvasClipboard.js";

export {
  buildGodotSpriteBundleZip,
  buildStoreZipBytes,
  cropImageLocal,
  encodeRgbaToTgaBytes,
  fetchImagePixelsAndPngBytes,
  fillImageBackgroundLocal,
  flipImageLocal,
  mergeCanvasImagesLocal,
  packImagesToSpritesheetLocal,
  repairImageAlphaLocal,
  rotateImageLocal,
  sliceSpriteSheetFramesToZip,
  triggerBytesDownload,
  type NormalizedCropRect,
  type PixelTransformResult,
  type ZipFileEntry,
} from "./core/canvasImageOps.js";

export {
  findNonOverlappingPlacement,
  type CanvasPendingPlace,
  type CanvasWorldRect,
} from "./core/canvasLayout.js";

export {
  computeDropdownPosition,
  computeToolbarPriorityLayout,
  estimateToolbarButtonWidth,
  estimateToolbarLabelWidth,
  isPointInMenuAimTriangle,
  type DropdownPlacement,
  type MenuAimPoint,
  type MenuAimRect,
  type ToolbarPriorityItem,
  type ToolbarPriorityLayoutResult,
} from "./core/canvasToolbarPriority.js";

export {
  CANVAS_LAUNCHPAD_QUICK_PILLS,
  CANVAS_LEFT_RAIL_SLOTS,
  getCanvasFeaturePreviewUrlCandidates,
  resolveFeaturePreviewMedia,
  type CanvasCreationModeId,
  type CanvasFeatureAction,
  type CanvasFeatureIconKey,
  type CanvasFeaturePreviewKind,
  type CanvasFeaturePreviewMediaSpec,
  type CanvasLaunchpadQuickPill,
  type CanvasRailMenuGroup,
  type CanvasRailMenuItem,
  type CanvasRailSlot,
  type CanvasRailSlotId,
  type CanvasRailSubItem,
  type LocalFxWorkshopTab,
} from "./core/canvasFeatureCatalog.js";

export {
  CANVAS_SHORTCUT_ACTIONS,
  canvasBindingFromEvent,
  DEFAULT_CANVAS_BINDINGS,
  DEFAULT_CANVAS_PREFERENCES,
  formatBindingKeys,
  getPrimaryModifierLabel,
  hasCanvasBindingConflict,
  isAllowedCanvasBinding,
  loadCanvasViewportPreferences,
  matchesCanvasKeyBinding,
  resolveCanvasWheelAction,
  saveCanvasViewportPreferences,
  type CanvasShortcutAction,
  type CanvasThemeId,
  type CanvasViewportPreferences,
  type CanvasWheelMode,
} from "./core/canvasShortcuts.js";

export {
  DRAG_CANVAS_IMAGE_MIME,
  EN_US_CANVAS_COPY,
  STUDIO_EXTENDED_NODE_TYPES,
  WEB_CANONICAL_NODE_TYPES,
  ZH_CN_CANVAS_COPY,
  type CanonicalCanvasBoard,
  type CanonicalCanvasElement,
  type CanonicalCanvasNodeType,
  type CanvasDocumentNode,
  type CanvasImageNode,
  type CanvasNodeBase,
  type CanvasRuntimeAdapter,
  type CanvasSamplingMode,
  type CanvasSceneEntryNode,
  type CanvasStandardWebNode,
  type CanvasTableNode,
  type CanvasWorkbenchCopy,
  type GameDataTableColumn,
  type GameDataTableDocument,
  type GameDataTableRow,
  type ImageMediaKind,
  type SpriteFrameGridFact,
  type WorkspaceFileBinding,
} from "./types.js";
