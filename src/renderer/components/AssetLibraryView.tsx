// 跨项目个人素材库（「我的素材」本地优先离线仓 + 「云端资产」聚合视图）
// 核心特性：
// 1. 「我的素材」完全本地优先、无需登录、离线可用，支持图片、序列帧（自动合成精灵表 + 步进动画预览）与音频收藏管理；
// 2. 支持文件选择/多图合成序列帧/系统文件拖拽入库，大图前端 <canvas> 纯 JS 自动生成轻量 WebP 缩略图回传缓存（零原生依赖）；
// 3. 支持直接拖拽卡片到右侧 InfiniteCanvas 或一键复制投放到当前项目（未信任项目自动拉起信任审查）；
// 4. 自动检测当前工程中已投放素材是否有库端新版本，支持三方脏状态协商后的显式覆盖更新；
// 5. 「云端资产」保留跨项目聚合秒读，每张卡片支持一键「收藏到我的素材」永久离线化。

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  AtSign,
  Bone,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Cloud,
  Download,
  Edit3,
  ExternalLink,
  Film,
  FolderOpen,
  Grid,
  HardDrive,
  Image as ImageIcon,
  LogIn,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Volume2,
  X,
} from "lucide-react";
import type { CloudAssetLibraryItem } from "../../shared/cloud-v2-contract.js";
import type { ProjectState, UndoDirtyHazard } from "../../shared/contracts.js";
import {
  LIBRARY_DRAG_DATA_MIME,
  type LibraryCanvasDragPayload,
  type LibraryItem,
  type LibrarySamplingMode,
  type LibraryStorageStatus,
  type LibraryUploadFilePayload,
  type ProjectLibraryUpdateCandidate,
} from "../../shared/library-contract.js";
import {
  buildCloudMediaProxyUrl,
  buildLibraryBlobMediaUrl,
  buildLocalCasMediaUrl,
  studioApi,
} from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface AssetLibraryViewProps {
  /** 当前是否已登录 Meowa 云账号 */
  readonly connected: boolean;
  readonly signingIn: boolean;
  readonly onRequestSignIn: () => void;
  /** 若在具体游戏工程工作台内打开，传入当前工程以支持一键投放到该工程画布与 `assets/` */
  readonly activeProject?: ProjectState | null;
  /** 工作区修订计数（变更时自动刷新工程可更新素材检测） */
  readonly workspaceRevision?: number;
  /** 导入或更新资产进工程后的刷新回调 */
  readonly onProjectWorkspaceMutated?: () => void;
  /** 当工程尚未信任时引导弹出信任审查框 */
  readonly onRequestTrustProject?: () => void;
  /** 一键将资产 `@` 引用插入聊天输入框让 Agent 直接放进游戏 */
  readonly onInsertChatMention?: (mentionText: string) => void;
  /** 在首页导航模式下点击「打开源画布」直接打开所属网页版项目 */
  readonly onOpenCloudProject?: (cloudProjectId: string) => void;
}

type TopLibraryTab = "personal" | "cloud";
type PersonalCategoryFilter = "all" | "image" | "sprite-frames" | "audio" | "trash";
type CloudCategoryFilter = "all" | CloudAssetLibraryItem["category"];

/** 将浏览器 File 读取为 Base64 字符串 */
async function readBrowserFileAsBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * 纯前端 `<canvas>` 生成 WebP 缩略图（仅对 > 512 KB 的静态大图触发，保持 Daemon 纯 Node.js 零 sharp 依赖）
 */
async function tryGenerateFrontendWebpThumbBase64(file: File): Promise<string | undefined> {
  if (
    !file.type.startsWith("image/") ||
    file.size < 512 * 1024 ||
    typeof createImageBitmap !== "function"
  ) {
    return undefined;
  }
  try {
    const bmp = await createImageBitmap(file);
    try {
      const maxEdge = 360;
      const scale = Math.min(1, maxEdge / Math.max(1, bmp.width, bmp.height));
      const targetW = Math.max(1, Math.round(bmp.width * scale));
      const targetH = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return undefined;
      ctx.drawImage(bmp, 0, 0, targetW, targetH);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", 0.84),
      );
      if (!blob || blob.size === 0 || blob.size >= file.size) return undefined;
      return await readBrowserFileAsBase64(new File([blob], "thumb.webp", { type: blob.type }));
    } finally {
      bmp.close();
    }
  } catch {
    return undefined;
  }
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AssetLibraryView(props: AssetLibraryViewProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const text = dict.assetLibrary;

  const [activeTab, setActiveTab] = useState<TopLibraryTab>("personal");

  // ── 个人素材库状态 ──
  const [personalCat, setPersonalCat] = useState<PersonalCategoryFilter>("all");
  const [personalTag, setPersonalTag] = useState<string | null>(null);
  const [personalQuery, setPersonalQuery] = useState("");
  const [personalItems, setPersonalItems] = useState<readonly LibraryItem[]>([]);
  const [personalUnreadable, setPersonalUnreadable] = useState(false);
  const [personalLoading, setPersonalLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fileDropOver, setFileDropOver] = useState(false);
  const [materializingId, setMaterializingId] = useState<string | null>(null);
  const [materializedIds, setMaterializedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [projectUpdates, setProjectUpdates] = useState<readonly ProjectLibraryUpdateCandidate[]>([]);
  const [applyingUpdatePath, setApplyingUpdatePath] = useState<string | null>(null);
  const [pendingDirtyUpdate, setPendingDirtyUpdate] = useState<{
    readonly candidate: ProjectLibraryUpdateCandidate;
    readonly hazards: readonly UndoDirtyHazard[];
    readonly locallyModified: boolean;
  } | null>(null);

  // 编辑弹窗与存储设置弹窗状态
  const [editingItem, setEditingItem] = useState<LibraryItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editTagsText, setEditTagsText] = useState("");
  const [editSampling, setEditSampling] = useState<LibrarySamplingMode>("nearest");
  const [editFps, setEditFps] = useState(10);
  const [editBusy, setEditBusy] = useState(false);

  const [storageOpen, setStorageOpen] = useState(false);
  const [storageStatus, setStorageStatus] = useState<LibraryStorageStatus | null>(null);
  const [customPathInput, setCustomPathInput] = useState("");
  const [storageBusy, setStorageBusy] = useState(false);

  const singleOrMultiUploadRef = useRef<HTMLInputElement | null>(null);
  const spriteFramesUploadRef = useRef<HTMLInputElement | null>(null);
  const replaceVersionUploadRef = useRef<HTMLInputElement | null>(null);

  // ── 云端资产库状态 ──
  const [cloudCategory, setCloudCategory] = useState<CloudCategoryFilter>("all");
  const [cloudQuery, setCloudQuery] = useState("");
  const [cloudItems, setCloudItems] = useState<readonly CloudAssetLibraryItem[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [importingCloudId, setImportingCloudId] = useState<string | null>(null);
  const [importedCloudIds, setImportedCloudIds] = useState<ReadonlySet<string>>(() => new Set());
  const [savingCloudToPersonalId, setSavingCloudToPersonalId] = useState<string | null>(null);
  const [savedCloudToPersonalIds, setSavedCloudToPersonalIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  // 通用错误与音频试听
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const loadPersonalLibrary = useCallback(async () => {
    setPersonalLoading(true);
    setError(null);
    try {
      const isTrash = personalCat === "trash";
      const res = await studioApi.listLibraryItems({
        kind: isTrash || personalCat === "all" ? "all" : personalCat,
        trash: isTrash,
      });
      setPersonalItems(res.items);
      setPersonalUnreadable(res.unreadable);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPersonalLoading(false);
    }
  }, [personalCat]);

  const loadProjectUpdates = useCallback(async () => {
    if (!props.activeProject) {
      setProjectUpdates([]);
      return;
    }
    try {
      const res = await studioApi.checkProjectLibraryUpdates(props.activeProject.id);
      setProjectUpdates(res.updates);
    } catch {
      setProjectUpdates([]);
    }
  }, [props.activeProject]);

  const loadCloudLibrary = useCallback(async () => {
    if (!props.connected) {
      setCloudItems([]);
      return;
    }
    setCloudLoading(true);
    setError(null);
    try {
      const res = await studioApi.listCloudAssetLibrary({});
      setCloudItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloudLoading(false);
    }
  }, [props.connected]);

  useEffect(() => {
    void loadPersonalLibrary();
  }, [loadPersonalLibrary]);

  useEffect(() => {
    void loadProjectUpdates();
  }, [loadProjectUpdates, props.workspaceRevision]);

  useEffect(() => {
    if (activeTab === "cloud") {
      void loadCloudLibrary();
    }
  }, [activeTab, loadCloudLibrary]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const allPersonalTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of personalItems) {
      for (const t of item.tags) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([tag]) => tag);
  }, [personalItems]);

  const filteredPersonalItems = useMemo(() => {
    const kw = personalQuery.trim().toLowerCase();
    return personalItems.filter((item) => {
      if (personalTag && !item.tags.includes(personalTag)) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.tags.some((t) => t.toLowerCase().includes(kw)) ||
        (item.provenance.sourceProjectName?.toLowerCase().includes(kw) ?? false) ||
        (item.provenance.promptExcerpt?.toLowerCase().includes(kw) ?? false)
      );
    });
  }, [personalItems, personalQuery, personalTag]);

  const filteredCloudItems = useMemo(() => {
    const kw = cloudQuery.trim().toLowerCase();
    return cloudItems.filter((item) => {
      if (cloudCategory !== "all" && item.category !== cloudCategory) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.cloudProjectTitle.toLowerCase().includes(kw) ||
        (item.promptExcerpt?.toLowerCase().includes(kw) ?? false) ||
        (item.groupTitle?.toLowerCase().includes(kw) ?? false)
      );
    });
  }, [cloudCategory, cloudItems, cloudQuery]);

  const togglePlayAudioUrl = (id: string, url: string | null) => {
    if (playingId === id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    if (!url) return;
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const audio = new Audio(url);
    audioRef.current = audio;
    setPlayingId(id);
    audio.onended = () => setPlayingId((cur) => (cur === id ? null : cur));
    audio.onerror = () => setPlayingId((cur) => (cur === id ? null : cur));
    void audio.play().catch(() => setPlayingId(null));
  };

  // 上传一组浏览器 File：combineAsSpriteFrames 为 true 时多图合并为一条 sprite-frames，否则每个文件独立入库
  const handleIngestBrowserFiles = async (
    fileList: FileList | readonly File[],
    options?: { readonly combineAsSpriteFrames?: boolean; readonly replaceItemId?: string },
  ) => {
    const files = Array.from(fileList).filter((f) => f.size > 0);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      if (options?.combineAsSpriteFrames || options?.replaceItemId) {
        const payloads: LibraryUploadFilePayload[] = [];
        for (const f of files) {
          payloads.push({
            filename: f.name,
            mimeType: f.type || undefined,
            bytesBase64: await readBrowserFileAsBase64(f),
          });
        }
        const thumbWebpBase64 =
          files.length === 1 ? await tryGenerateFrontendWebpThumbBase64(files[0]!) : undefined;
        const stemTitle = files[0]!.name.replace(/\.[a-z0-9]+$/iu, "");
        const res = await studioApi.uploadLibraryItems({
          files: payloads,
          ...(options?.combineAsSpriteFrames ? { kind: "sprite-frames" } : {}),
          ...(!options?.replaceItemId ? { title: stemTitle } : {}),
          ...(thumbWebpBase64 ? { thumbWebpBase64 } : {}),
          ...(options?.replaceItemId ? { replaceItemId: options.replaceItemId } : {}),
        });
        if (options?.replaceItemId) {
          setEditingItem(res.item);
        }
      } else {
        for (const f of files) {
          const [bytesBase64, thumbWebpBase64] = await Promise.all([
            readBrowserFileAsBase64(f),
            tryGenerateFrontendWebpThumbBase64(f),
          ]);
          await studioApi.uploadLibraryItems({
            files: [
              {
                filename: f.name,
                mimeType: f.type || undefined,
                bytesBase64,
              },
            ],
            title: f.name.replace(/\.[a-z0-9]+$/iu, ""),
            ...(thumbWebpBase64 ? { thumbWebpBase64 } : {}),
          });
        }
      }
      if (personalCat === "trash") {
        setPersonalCat("all");
      } else {
        await loadPersonalLibrary();
      }
      await loadProjectUpdates();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleMaterializePersonalItem = async (item: LibraryItem) => {
    if (!props.activeProject || materializingId) return;
    if (!props.activeProject.trustedAt) {
      setError(text.untrustedProjectNotice);
      props.onRequestTrustProject?.();
      return;
    }
    setMaterializingId(item.id);
    setError(null);
    try {
      const res = await studioApi.materializeLibraryItemToProject(props.activeProject.id, {
        itemId: item.id,
        placeOnBoard: true,
      });
      setMaterializedIds((prev) => new Set([...prev, item.id]));
      props.onProjectWorkspaceMutated?.();
      await loadProjectUpdates();
      if (props.onInsertChatMention && res.addedElementId) {
        props.onInsertChatMention(
          `@canvas:${res.addedElementId}(${item.title} -> ${res.primaryRelativePath})`,
        );
      }
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "PROJECT_UNTRUSTED") {
        setError(text.untrustedProjectNotice);
        props.onRequestTrustProject?.();
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setMaterializingId(null);
    }
  };

  const handleMentionPersonalItem = (item: LibraryItem) => {
    if (!props.onInsertChatMention) return;
    props.onInsertChatMention(`@library:${item.id}(${item.title} [${item.kind}])`);
  };

  const handleApplyProjectUpdate = async (
    candidate: ProjectLibraryUpdateCandidate,
    forceOverwrite = false,
  ) => {
    if (!props.activeProject) return;
    if (!props.activeProject.trustedAt) {
      setError(text.untrustedProjectNotice);
      props.onRequestTrustProject?.();
      return;
    }
    setApplyingUpdatePath(candidate.workspaceRelativePath);
    setError(null);
    try {
      const res = await studioApi.applyProjectLibraryUpdate(props.activeProject.id, {
        workspaceRelativePath: candidate.workspaceRelativePath,
        libraryItemId: candidate.libraryItemId,
        forceOverwrite,
      });
      if (res.status === "dirty_conflict") {
        setPendingDirtyUpdate({
          candidate,
          hazards: res.hazards,
          locallyModified: res.locallyModified,
        });
        return;
      }
      setPendingDirtyUpdate(null);
      props.onProjectWorkspaceMutated?.();
      await loadProjectUpdates();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingUpdatePath(null);
    }
  };

  const openEditModal = (item: LibraryItem) => {
    setEditingItem(item);
    setEditTitle(item.title);
    setEditTagsText(item.tags.join(", "));
    setEditSampling(item.meta.sampling ?? "nearest");
    setEditFps(item.meta.fps ?? 10);
  };

  const handleSaveMetadataEdit = async () => {
    if (!editingItem) return;
    setEditBusy(true);
    setError(null);
    try {
      const tags = editTagsText
        .split(/[,，]+/u)
        .map((s) => s.trim())
        .filter(Boolean);
      await studioApi.patchLibraryItem(editingItem.id, {
        title: editTitle,
        tags,
        ...(editingItem.kind !== "audio" ? { sampling: editSampling } : {}),
        ...(editingItem.kind === "sprite-frames" ? { fps: editFps } : {}),
      });
      setEditingItem(null);
      await loadPersonalLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setEditBusy(false);
    }
  };

  const openStorageModal = async () => {
    setStorageOpen(true);
    try {
      const res = await studioApi.getLibraryStatus();
      setStorageStatus(res.status);
      setCustomPathInput(res.status.libraryDir);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRelocateLibrary = async (targetDir: string | null) => {
    setStorageBusy(true);
    setError(null);
    try {
      const res = await studioApi.relocateLibraryDir(targetDir);
      setStorageStatus(res.status);
      setCustomPathInput(res.status.libraryDir);
      await loadPersonalLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStorageBusy(false);
    }
  };

  // ── 云端资产操作 ──
  const resolveCloudPreviewUrl = (
    item: CloudAssetLibraryItem,
    preferFullMedia = false,
  ): string | null => {
    if (item.localCasSha256) {
      return buildLocalCasMediaUrl(item.localCasSha256);
    }
    const target = preferFullMedia
      ? (item.cloudMediaUrl ?? item.cloudThumbUrl)
      : (item.cloudThumbUrl ?? item.cloudMediaUrl);
    return target ? buildCloudMediaProxyUrl(target) : null;
  };

  const handleSaveCloudItemToPersonal = async (item: CloudAssetLibraryItem) => {
    if (savingCloudToPersonalId) return;
    setSavingCloudToPersonalId(item.id);
    setError(null);
    try {
      await studioApi.ingestCloudItemToLibrary({
        cloudProjectId: item.cloudProjectId,
        elementId: item.elementId,
        title: item.title,
      });
      setSavedCloudToPersonalIds((prev) => new Set([...prev, item.id]));
      await loadPersonalLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCloudToPersonalId(null);
    }
  };

  const handleImportCloudToProject = async (item: CloudAssetLibraryItem) => {
    if (!props.activeProject || importingCloudId) return;
    if (!props.activeProject.trustedAt) {
      setError(text.untrustedProjectNotice);
      props.onRequestTrustProject?.();
      return;
    }
    setImportingCloudId(item.id);
    setError(null);
    try {
      const res = await studioApi.importCloudAssetItemToProject(props.activeProject.id, {
        cloudProjectId: item.cloudProjectId,
        elementId: item.elementId,
        materializeToAssets: true,
      });
      setImportedCloudIds((prev) => new Set([...prev, item.id]));
      props.onProjectWorkspaceMutated?.();
      if (props.onInsertChatMention && res.workspaceRelativePath) {
        props.onInsertChatMention(
          `@canvas:${res.addedElementId}(${item.title} -> ${res.workspaceRelativePath})`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingCloudId(null);
    }
  };

  const personalCategories: ReadonlyArray<{
    readonly id: PersonalCategoryFilter;
    readonly label: string;
  }> = [
    { id: "all", label: text.catAll },
    { id: "image", label: text.catImage },
    { id: "sprite-frames", label: text.catSpriteFrames },
    { id: "audio", label: text.catAudio },
    { id: "trash", label: text.catTrash },
  ];

  const cloudCategories: ReadonlyArray<{
    readonly id: CloudCategoryFilter;
    readonly label: string;
  }> = [
    { id: "all", label: text.catAll },
    { id: "image", label: text.catImage },
    { id: "animation", label: text.catAnimation },
    { id: "character", label: text.catCharacter },
    { id: "audio", label: text.catAudio },
    { id: "spine", label: text.catSpine },
    { id: "ui-map", label: text.catUiMap },
  ];

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden p-5"
      onDragOver={(e) => {
        if (activeTab !== "personal") return;
        if (Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!fileDropOver) setFileDropOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setFileDropOver(false);
      }}
      onDrop={(e) => {
        setFileDropOver(false);
        if (activeTab !== "personal") return;
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          void handleIngestBrowserFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* 隐藏文件选择器 */}
      <input
        ref={singleOrMultiUploadRef}
        type="file"
        multiple
        accept="image/png,image/webp,image/gif,image/jpeg,audio/wav,audio/ogg,audio/mpeg"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void handleIngestBrowserFiles(e.target.files);
          }
          e.target.value = "";
        }}
      />
      <input
        ref={spriteFramesUploadRef}
        type="file"
        multiple
        accept="image/png,image/webp,image/gif,image/jpeg"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void handleIngestBrowserFiles(e.target.files, { combineAsSpriteFrames: true });
          }
          e.target.value = "";
        }}
      />
      <input
        ref={replaceVersionUploadRef}
        type="file"
        multiple={editingItem?.kind === "sprite-frames"}
        accept={
          editingItem?.kind === "audio"
            ? "audio/wav,audio/ogg,audio/mpeg"
            : "image/png,image/webp,image/gif,image/jpeg"
        }
        className="hidden"
        onChange={(e) => {
          if (e.target.files && editingItem) {
            void handleIngestBrowserFiles(e.target.files, {
              replaceItemId: editingItem.id,
              combineAsSpriteFrames: editingItem.kind === "sprite-frames" && e.target.files.length > 1,
            });
          }
          e.target.value = "";
        }}
      />

      {/* 顶栏：双页签切换（「我的素材」+「云端资产」）与操作按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <div
              className="inline-flex rounded-lg border p-0.5"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                borderColor: "var(--ui-border)",
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab("personal")}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: activeTab === "personal" ? "var(--ui-bg-surface)" : "transparent",
                  color:
                    activeTab === "personal"
                      ? "var(--ui-text-primary)"
                      : "var(--ui-text-secondary)",
                  boxShadow: activeTab === "personal" ? "var(--ui-shadow-sm)" : "none",
                }}
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>{text.tabPersonal}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("cloud")}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: activeTab === "cloud" ? "var(--ui-bg-surface)" : "transparent",
                  color:
                    activeTab === "cloud" ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                  boxShadow: activeTab === "cloud" ? "var(--ui-shadow-sm)" : "none",
                }}
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>{text.tabCloud}</span>
              </button>
            </div>
          </div>
          <p className="text-xs" style={{ color: "var(--ui-text-muted)" }}>
            {activeTab === "personal" ? text.personalSubtitle : text.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="flex h-8 w-60 items-center gap-2 rounded-md border px-2.5"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border)",
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-text-muted)" }} />
            <input
              value={activeTab === "personal" ? personalQuery : cloudQuery}
              onChange={(e) =>
                activeTab === "personal"
                  ? setPersonalQuery(e.target.value)
                  : setCloudQuery(e.target.value)
              }
              placeholder={
                activeTab === "personal"
                  ? text.personalSearchPlaceholder
                  : text.searchPlaceholder
              }
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
              style={{ color: "var(--ui-text-primary)" }}
            />
          </label>

          {activeTab === "personal" ? (
            <>
              <button
                type="button"
                disabled={uploading}
                onClick={() => singleOrMultiUploadRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{text.uploadFilesBtn}</span>
              </button>

              <button
                type="button"
                disabled={uploading}
                onClick={() => spriteFramesUploadRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <Film className="h-3.5 w-3.5" />
                <span>{text.uploadFramesBtn}</span>
              </button>

              <button
                type="button"
                onClick={() => void openStorageModal()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{text.storageSettingsBtn}</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            disabled={activeTab === "personal" ? personalLoading : cloudLoading}
            onClick={() =>
              void (activeTab === "personal"
                ? Promise.all([loadPersonalLibrary(), loadProjectUpdates()])
                : loadCloudLibrary())
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium disabled:opacity-50"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border)",
              color: "var(--ui-text-primary)",
            }}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                (activeTab === "personal" ? personalLoading : cloudLoading) ? "animate-spin" : ""
              }`}
            />
            <span>{text.refreshBtn}</span>
          </button>
        </div>
      </div>

      {/* 只读保护告警 */}
      {activeTab === "personal" && personalUnreadable ? (
        <div
          className="mb-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{ borderColor: "var(--ui-warning)", color: "var(--ui-warning)" }}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{text.unreadableWarning}</span>
        </div>
      ) : null}

      {/* 当前项目内已引用素材的库端新版本提示条 */}
      {activeTab === "personal" && projectUpdates.length > 0 ? (
        <div
          className="mb-3 flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-xs"
          style={{
            backgroundColor: "var(--ui-bg-elevated)",
            borderColor: "var(--ui-accent)",
          }}
        >
          <div className="font-semibold" style={{ color: "var(--ui-accent)" }}>
            {text.updatesBannerPrefix}
          </div>
          <div className="flex flex-wrap gap-2">
            {projectUpdates.map((upd) => (
              <div
                key={`${upd.libraryItemId}:${upd.workspaceRelativePath}`}
                className="inline-flex items-center gap-2 rounded-md border px-2.5 py-1"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border-strong)",
                }}
              >
                <span className="font-medium">{upd.itemTitle}</span>
                <span className="font-mono text-[11px] opacity-75">
                  v{upd.linkedRevision} → v{upd.latestRevision} ({upd.workspaceRelativePath})
                </span>
                <button
                  type="button"
                  disabled={applyingUpdatePath === upd.workspaceRelativePath}
                  onClick={() => void handleApplyProjectUpdate(upd, false)}
                  className="rounded px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  {text.updateInProjectBtn}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          className="mb-3 flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
          style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* ════════════════════ 页签 1：本地个人素材库 ════════════════════ */}
      {activeTab === "personal" ? (
        <>
          <div
            className="flex flex-wrap items-center gap-1.5 border-b pb-3"
            style={{ borderColor: "var(--ui-border)" }}
          >
            {personalCategories.map((cat) => {
              const active = personalCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setPersonalCat(cat.id);
                    setPersonalTag(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active ? "var(--ui-accent)" : "var(--ui-bg-elevated)",
                    color: active ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                  }}
                >
                  {cat.id === "trash" ? <Trash2 className="h-3 w-3" /> : null}
                  <span>{cat.label}</span>
                </button>
              );
            })}

            {allPersonalTags.length > 0 ? (
              <div
                className="ml-2 flex flex-wrap items-center gap-1 border-l pl-2"
                style={{ borderColor: "var(--ui-border)" }}
              >
                {allPersonalTags.map((tag) => {
                  const active = personalTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setPersonalTag((cur) => (cur === tag ? null : tag))}
                      className="rounded-md border px-2 py-0.5 text-[11px] transition-colors"
                      style={{
                        borderColor: active ? "var(--ui-accent)" : "var(--ui-border)",
                        backgroundColor: active ? "var(--ui-accent)" : "transparent",
                        color: active ? "var(--ui-accent-fg)" : "var(--ui-text-muted)",
                      }}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {personalLoading && personalItems.length === 0 ? (
              <div className="py-16 text-center text-xs" style={{ color: "var(--ui-text-muted)" }}>
                {text.loadingLabel}
              </div>
            ) : filteredPersonalItems.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center text-xs"
                style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-muted)" }}
              >
                <p className="max-w-lg leading-relaxed">
                  {personalCat === "trash" ? text.emptyTrashAssets : text.emptyPersonalAssets}
                </p>
                {personalCat !== "trash" ? (
                  <button
                    type="button"
                    onClick={() => singleOrMultiUploadRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{text.uploadFilesBtn}</span>
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(215px,1fr))] gap-3 pb-8">
                {filteredPersonalItems.map((item) => (
                  <PersonalLibraryCard
                    key={item.id}
                    item={item}
                    isTrashView={personalCat === "trash"}
                    isPlaying={playingId === `personal:${item.id}`}
                    isMaterializing={materializingId === item.id}
                    isMaterialized={materializedIds.has(item.id)}
                    hasActiveProject={Boolean(props.activeProject)}
                    canMention={Boolean(props.onInsertChatMention)}
                    onToggleAudio={(url) => togglePlayAudioUrl(`personal:${item.id}`, url)}
                    onMaterialize={() => void handleMaterializePersonalItem(item)}
                    onMention={() => handleMentionPersonalItem(item)}
                    onEdit={() => openEditModal(item)}
                    onSoftDelete={() => {
                      void studioApi
                        .deleteLibraryItem(item.id, false)
                        .then(() => loadPersonalLibrary())
                        .catch((err) =>
                          setError(err instanceof Error ? err.message : String(err)),
                        );
                    }}
                    onRestore={() => {
                      void studioApi
                        .restoreLibraryItem(item.id)
                        .then(() => loadPersonalLibrary())
                        .catch((err) =>
                          setError(err instanceof Error ? err.message : String(err)),
                        );
                    }}
                    onPermanentDelete={() => {
                      void studioApi
                        .deleteLibraryItem(item.id, true)
                        .then(() => loadPersonalLibrary())
                        .catch((err) =>
                          setError(err instanceof Error ? err.message : String(err)),
                        );
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      ) : !props.connected ? (
        /* ════════════════════ 页签 2：云端资产库（未登录态） ════════════════════ */
        <div className="mx-auto flex flex-1 max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
          <div
            className="grid h-14 w-14 place-items-center rounded-2xl border"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border)",
              color: "var(--ui-accent)",
            }}
          >
            <Cloud className="h-7 w-7" />
          </div>
          <h2 className="text-base font-semibold">{text.tabCloud}</h2>
          <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
            {text.signInPrompt}
          </p>
          <button
            type="button"
            disabled={props.signingIn}
            onClick={props.onRequestSignIn}
            className="inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-60"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>
              {props.signingIn ? dict.cloudCanvas.signingInBtn : dict.cloudCanvas.signInBtn}
            </span>
          </button>
        </div>
      ) : (
        /* ════════════════════ 页签 2：云端资产库（已登录态） ════════════════════ */
        <>
          <div
            className="flex flex-wrap items-center gap-1.5 border-b pb-3"
            style={{ borderColor: "var(--ui-border)" }}
          >
            {cloudCategories.map((cat) => {
              const active = cloudCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCloudCategory(cat.id)}
                  className="rounded-full px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active ? "var(--ui-accent)" : "var(--ui-bg-elevated)",
                    color: active ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                  }}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {cloudLoading && cloudItems.length === 0 ? (
              <div className="py-16 text-center text-xs" style={{ color: "var(--ui-text-muted)" }}>
                {text.loadingLabel}
              </div>
            ) : filteredCloudItems.length === 0 ? (
              <div
                className="rounded-xl border border-dashed py-16 text-center text-xs"
                style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-muted)" }}
              >
                {text.emptyAssets}
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(215px,1fr))] gap-3 pb-8">
                {filteredCloudItems.map((item) => {
                  const previewUrl = resolveCloudPreviewUrl(item);
                  const isAudio = item.category === "audio";
                  const isPlaying = playingId === `cloud:${item.id}`;
                  const isImported = importedCloudIds.has(item.id);
                  const isSavedPersonal = savedCloudToPersonalIds.has(item.id);

                  return (
                    <div
                      key={item.id}
                      className="flex flex-col overflow-hidden rounded-xl border transition-colors hover:border-[var(--ui-border-strong)]"
                      style={{
                        backgroundColor: "var(--ui-bg-elevated)",
                        borderColor: "var(--ui-border)",
                      }}
                    >
                      <div
                        className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden border-b"
                        style={{
                          borderColor: "var(--ui-border)",
                          backgroundImage:
                            "repeating-conic-gradient(rgba(128,128,128,0.12) 0% 25%, transparent 0% 50%)",
                          backgroundSize: "14px 14px",
                        }}
                      >
                        {isAudio ? (
                          <button
                            type="button"
                            onClick={() =>
                              togglePlayAudioUrl(
                                `cloud:${item.id}`,
                                resolveCloudPreviewUrl(item, true),
                              )
                            }
                            className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold shadow"
                            style={{
                              backgroundColor: "var(--ui-accent)",
                              color: "var(--ui-accent-fg)",
                            }}
                          >
                            {isPlaying ? (
                              <Pause className="h-3.5 w-3.5" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            <span>{isPlaying ? text.stopAudioBtn : text.playAudioBtn}</span>
                            {item.durationSeconds ? (
                              <span className="font-mono opacity-85">
                                {item.durationSeconds.toFixed(1)}s
                              </span>
                            ) : null}
                          </button>
                        ) : previewUrl ? (
                          <img
                            src={previewUrl}
                            alt={item.title}
                            loading="lazy"
                            className="h-full w-full object-contain p-2"
                            style={{
                              imageRendering: item.sampling === "nearest" ? "pixelated" : "auto",
                            }}
                          />
                        ) : (
                          <CloudCategoryIcon category={item.category} />
                        )}

                        <span
                          className="absolute top-2 left-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px]"
                          style={{ backgroundColor: "rgba(15,23,42,0.72)", color: "#f8fafc" }}
                        >
                          {item.width && item.height ? `${item.width}×${item.height}` : item.nodeType}
                          {item.frameCount ? ` · ${item.frameCount}f` : ""}
                        </span>

                        {item.localCasSha256 ? (
                          <span
                            className="absolute top-2 right-2 rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{ backgroundColor: "rgba(16,185,129,0.85)", color: "#fff" }}
                          >
                            {text.cachedBadge}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5 text-xs">
                        <div>
                          <div className="truncate font-semibold" title={item.title}>
                            {item.title}
                          </div>
                          <div
                            className="mt-0.5 truncate text-[11px]"
                            style={{ color: "var(--ui-text-muted)" }}
                            title={item.cloudProjectTitle}
                          >
                            {item.cloudProjectTitle}
                            {item.groupTitle ? ` / ${item.groupTitle}` : ""}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {props.activeProject ? (
                            <button
                              type="button"
                              disabled={importingCloudId === item.id}
                              onClick={() => void handleImportCloudToProject(item)}
                              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium disabled:opacity-50"
                              style={{
                                backgroundColor: isImported
                                  ? "var(--ui-bg-surface)"
                                  : "var(--ui-accent)",
                                color: isImported ? "var(--ui-success)" : "var(--ui-accent-fg)",
                                border: isImported
                                  ? "1px solid var(--ui-border-strong)"
                                  : undefined,
                              }}
                            >
                              {isImported ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              <span>{isImported ? text.importedBtn : text.importToGameBtn}</span>
                            </button>
                          ) : props.onOpenCloudProject ? (
                            <button
                              type="button"
                              onClick={() => props.onOpenCloudProject?.(item.cloudProjectId)}
                              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                              style={{
                                borderColor: "var(--ui-border-strong)",
                                color: "var(--ui-text-primary)",
                              }}
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>{text.openSourceProjectBtn}</span>
                            </button>
                          ) : null}

                          {/* 一键离线收藏到个人素材库按钮（首期针对图片/序列帧/音频） */}
                          {item.category === "image" ||
                          item.category === "animation" ||
                          item.category === "character" ||
                          item.category === "audio" ? (
                            <button
                              type="button"
                              disabled={savingCloudToPersonalId === item.id}
                              onClick={() => void handleSaveCloudItemToPersonal(item)}
                              title={
                                isSavedPersonal ? text.savedToPersonalBtn : text.saveToPersonalBtn
                              }
                              className="inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] disabled:opacity-50"
                              style={{
                                borderColor: isSavedPersonal
                                  ? "var(--ui-success)"
                                  : "var(--ui-border-strong)",
                                color: isSavedPersonal
                                  ? "var(--ui-success)"
                                  : "var(--ui-text-secondary)",
                              }}
                            >
                              {isSavedPersonal ? (
                                <BookmarkCheck className="h-3 w-3" />
                              ) : (
                                <BookmarkPlus className="h-3 w-3" />
                              )}
                            </button>
                          ) : null}

                          {props.onInsertChatMention ? (
                            <button
                              type="button"
                              onClick={() =>
                                props.onInsertChatMention?.(
                                  `@cloud-asset:${item.cloudProjectId}/${item.elementId}(${item.title} [${item.category}])`,
                                )
                              }
                              title={text.mentionAgentBtn}
                              className="inline-flex items-center justify-center rounded-md border px-2 py-1 text-[11px]"
                              style={{
                                borderColor: "var(--ui-border-strong)",
                                color: "var(--ui-text-secondary)",
                              }}
                            >
                              <AtSign className="h-3 w-3" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* 拖拽本机文件进入面板时的视觉反馈遮罩 */}
      {fileDropOver ? (
        <div
          className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-2xl border-2 border-dashed"
          style={{
            borderColor: "var(--ui-accent)",
            backgroundColor: "rgba(15, 23, 42, 0.45)",
          }}
        >
          <div
            className="rounded-full px-5 py-2 text-xs font-semibold shadow-lg"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            {text.dropUploadHint}
          </div>
        </div>
      ) : null}

      {/* 编辑个人素材元数据 & 发布新版本弹窗 */}
      {editingItem ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-md rounded-xl border p-4 text-xs shadow-xl"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          >
            <div className="flex items-center justify-between pb-3">
              <h3 className="text-sm font-semibold">
                {text.editModalTitle} · v{editingItem.revision}
              </h3>
              <button type="button" onClick={() => setEditingItem(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span style={{ color: "var(--ui-text-secondary)" }}>{text.fieldTitleLabel}</span>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded border px-2.5 py-1.5 outline-none"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                />
              </label>

              <label className="block space-y-1">
                <span style={{ color: "var(--ui-text-secondary)" }}>{text.fieldTagsLabel}</span>
                <input
                  value={editTagsText}
                  onChange={(e) => setEditTagsText(e.target.value)}
                  placeholder="hero, pixel, idle"
                  className="w-full rounded border px-2.5 py-1.5 outline-none"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                />
              </label>

              {editingItem.kind !== "audio" ? (
                <label className="block space-y-1">
                  <span style={{ color: "var(--ui-text-secondary)" }}>
                    {text.fieldSamplingLabel}
                  </span>
                  <select
                    value={editSampling}
                    onChange={(e) => setEditSampling(e.target.value as LibrarySamplingMode)}
                    className="w-full rounded border px-2.5 py-1.5 outline-none"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      borderColor: "var(--ui-border)",
                    }}
                  >
                    <option value="nearest">{text.samplingNearest}</option>
                    <option value="linear">{text.samplingLinear}</option>
                  </select>
                </label>
              ) : null}

              {editingItem.kind === "sprite-frames" ? (
                <label className="block space-y-1">
                  <span style={{ color: "var(--ui-text-secondary)" }}>{text.fieldFpsLabel}</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={editFps}
                    onChange={(e) => setEditFps(Number(e.target.value) || 10)}
                    className="w-full rounded border px-2.5 py-1.5 outline-none"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      borderColor: "var(--ui-border)",
                    }}
                  />
                </label>
              ) : null}

              <div className="pt-1">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => replaceVersionUploadRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-medium"
                  style={{
                    borderColor: "var(--ui-border-strong)",
                    backgroundColor: "var(--ui-bg-elevated)",
                  }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{text.replaceVersionBtn}</span>
                </button>
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded border px-3 py-1.5"
                style={{ borderColor: "var(--ui-border)" }}
              >
                {text.cancelBtn}
              </button>
              <button
                type="button"
                disabled={editBusy}
                onClick={() => void handleSaveMetadataEdit()}
                className="rounded px-3.5 py-1.5 font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                {text.saveChangesBtn}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* 存储位置迁移与空间清理弹窗 */}
      {storageOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-lg rounded-xl border p-4 text-xs shadow-xl"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          >
            <div className="flex items-center justify-between pb-3">
              <h3 className="text-sm font-semibold">{text.storageModalTitle}</h3>
              <button type="button" onClick={() => setStorageOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            {storageStatus ? (
              <div className="space-y-3">
                <div
                  className="rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <div style={{ color: "var(--ui-text-secondary)" }}>
                    {text.storageCurrentPathLabel}
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px]">
                    {storageStatus.libraryDir}
                  </div>
                  <div className="mt-2 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                    {text.storageStatsLabel
                      .replace("{active}", String(storageStatus.activeItemCount))
                      .replace("{trash}", String(storageStatus.trashedItemCount))
                      .replace("{size}", formatByteSize(storageStatus.totalBlobBytes))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={customPathInput}
                    onChange={(e) => setCustomPathInput(e.target.value)}
                    className="min-w-0 flex-1 rounded border px-2.5 py-1.5 font-mono text-[11px] outline-none"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      borderColor: "var(--ui-border)",
                    }}
                  />
                  {typeof window !== "undefined" && window.meowaDesktop?.pickDirectory ? (
                    <button
                      type="button"
                      disabled={storageBusy}
                      onClick={() => {
                        void window.meowaDesktop?.pickDirectory().then((picked) => {
                          if (picked) {
                            setCustomPathInput(picked);
                          }
                        });
                      }}
                      className="rounded border px-2.5 py-1.5"
                      style={{ borderColor: "var(--ui-border-strong)" }}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={storageBusy || !customPathInput.trim()}
                    onClick={() => void handleRelocateLibrary(customPathInput.trim())}
                    className="rounded px-3 py-1.5 font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {text.storageRelocateBtn}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={storageBusy}
                    onClick={() => {
                      setStorageBusy(true);
                      void studioApi
                        .runLibraryGc()
                        .then((res) => setStorageStatus(res.status))
                        .catch((err) =>
                          setError(err instanceof Error ? err.message : String(err)),
                        )
                        .finally(() => setStorageBusy(false));
                    }}
                    className="rounded border px-3 py-1.5"
                    style={{ borderColor: "var(--ui-border-strong)" }}
                  >
                    {text.storageRunGcBtn}
                  </button>

                  {storageStatus.isCustomDir ? (
                    <button
                      type="button"
                      disabled={storageBusy}
                      onClick={() => void handleRelocateLibrary(null)}
                      className="rounded border px-3 py-1.5"
                      style={{ borderColor: "var(--ui-border-strong)" }}
                    >
                      {text.storageResetDefaultBtn}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 显式覆盖更新脏状态二次确认弹窗 */}
      {pendingDirtyUpdate ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-md rounded-xl border p-4 text-xs shadow-xl"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          >
            <h3 className="text-sm font-semibold">{text.dirtyUpdateConfirmTitle}</h3>
            <p className="mt-2 leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
              {text.dirtyUpdateConfirmDesc}
            </p>
            <div className="mt-2 rounded border p-2 font-mono text-[11px]" style={{ borderColor: "var(--ui-border)" }}>
              <div>{pendingDirtyUpdate.candidate.workspaceRelativePath}</div>
              {pendingDirtyUpdate.hazards.map((h, idx) => (
                <div key={idx} className="mt-1" style={{ color: "var(--ui-warning)" }}>
                  • {h.description}
                </div>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDirtyUpdate(null)}
                className="rounded border px-3 py-1.5"
                style={{ borderColor: "var(--ui-border)" }}
              >
                {text.cancelBtn}
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleApplyProjectUpdate(pendingDirtyUpdate.candidate, true)
                }
                className="rounded px-3.5 py-1.5 font-semibold"
                style={{
                  backgroundColor: "var(--ui-danger)",
                  color: "#fff",
                }}
              >
                {text.dirtyUpdateConfirmBtn}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PersonalLibraryCard(props: {
  readonly item: LibraryItem;
  readonly isTrashView: boolean;
  readonly isPlaying: boolean;
  readonly isMaterializing: boolean;
  readonly isMaterialized: boolean;
  readonly hasActiveProject: boolean;
  readonly canMention: boolean;
  readonly onToggleAudio: (url: string | null) => void;
  readonly onMaterialize: () => void;
  readonly onMention: () => void;
  readonly onEdit: () => void;
  readonly onSoftDelete: () => void;
  readonly onRestore: () => void;
  readonly onPermanentDelete: () => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const text = dict.assetLibrary;
  const { item } = props;

  const primaryFile = item.files.find((f) => f.role === "primary") ?? item.files[0];
  const fullMediaUrl = primaryFile ? buildLibraryBlobMediaUrl(primaryFile.sha256) : null;
  const staticPreviewUrl =
    item.kind === "image" && item.thumbSha256
      ? buildLibraryBlobMediaUrl(item.thumbSha256)
      : fullMediaUrl;

  const isAudio = item.kind === "audio";
  const isAnim =
    item.kind === "sprite-frames" &&
    (item.meta.frameCount ?? 1) > 1 &&
    (item.meta.frameColumns ?? 1) >= 1;

  // 序列帧卡片步进预览
  const [frameIdx, setFrameIdx] = useState(0);
  useEffect(() => {
    if (!isAnim) return undefined;
    const count = Math.max(2, item.meta.frameCount ?? 2);
    const fps = Math.max(1, item.meta.fps ?? 10);
    const timer = window.setInterval(() => {
      setFrameIdx((cur) => (cur + 1) % count);
    }, Math.max(50, Math.round(1000 / fps)));
    return () => window.clearInterval(timer);
  }, [isAnim, item.meta.fps, item.meta.frameCount]);

  const originLabel =
    item.provenance.origin === "project"
      ? `${text.originProject}${
          item.provenance.sourceProjectName ? ` · ${item.provenance.sourceProjectName}` : ""
        }`
      : item.provenance.origin === "cloud"
        ? `${text.originCloud}${
            item.provenance.sourceProjectName ? ` · ${item.provenance.sourceProjectName}` : ""
          }`
        : item.provenance.origin === "generated"
          ? text.originGenerated
          : text.originFile;

  const cols = item.meta.frameColumns ?? 1;
  const rows = item.meta.frameRows ?? 1;

  return (
    <div
      draggable={!props.isTrashView}
      onDragStart={(e) => {
        if (props.isTrashView) return;
        const payload: LibraryCanvasDragPayload = {
          itemId: item.id,
          kind: item.kind,
          title: item.title,
        };
        e.dataTransfer.setData(LIBRARY_DRAG_DATA_MIME, JSON.stringify(payload));
        e.dataTransfer.effectAllowed = "copy";
      }}
      title={!props.isTrashView && props.hasActiveProject ? text.dragToCanvasTip : undefined}
      className="flex flex-col overflow-hidden rounded-xl border transition-colors hover:border-[var(--ui-border-strong)]"
      style={{
        backgroundColor: "var(--ui-bg-elevated)",
        borderColor: "var(--ui-border)",
        cursor: !props.isTrashView ? "grab" : undefined,
      }}
    >
      <div
        className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden border-b"
        style={{
          borderColor: "var(--ui-border)",
          backgroundImage:
            "repeating-conic-gradient(rgba(128,128,128,0.12) 0% 25%, transparent 0% 50%)",
          backgroundSize: "14px 14px",
        }}
      >
        {isAudio ? (
          <button
            type="button"
            onClick={() => props.onToggleAudio(fullMediaUrl)}
            className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold shadow"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            {props.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{props.isPlaying ? text.stopAudioBtn : text.playAudioBtn}</span>
            {item.meta.durationSeconds ? (
              <span className="font-mono opacity-85">
                {item.meta.durationSeconds.toFixed(1)}s
              </span>
            ) : null}
          </button>
        ) : isAnim && fullMediaUrl && (cols > 1 || rows > 1) ? (
          <div
            aria-label={item.title}
            className="h-28 w-28 shrink-0"
            style={{
              backgroundImage: `url("${fullMediaUrl}")`,
              backgroundSize: `${cols * 100}% ${rows * 100}%`,
              backgroundPosition: `${
                cols > 1 ? ((frameIdx % cols) / (cols - 1)) * 100 : 0
              }% ${
                rows > 1 ? (Math.floor(frameIdx / cols) / (rows - 1)) * 100 : 0
              }%`,
              imageRendering: item.meta.sampling === "nearest" ? "pixelated" : "auto",
            }}
          />
        ) : staticPreviewUrl ? (
          <img
            src={staticPreviewUrl}
            alt={item.title}
            loading="lazy"
            draggable={false}
            className="h-full w-full object-contain p-2"
            style={{
              imageRendering: item.meta.sampling === "nearest" ? "pixelated" : "auto",
            }}
          />
        ) : (
          <ImageIcon className="h-8 w-8 opacity-45" />
        )}

        <span
          className="absolute top-2 left-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px]"
          style={{ backgroundColor: "rgba(15,23,42,0.72)", color: "#f8fafc" }}
        >
          {item.meta.width && item.meta.height ? `${item.meta.width}×${item.meta.height}` : item.kind}
          {item.meta.frameCount && item.meta.frameCount > 1 ? ` · ${item.meta.frameCount}f` : ""}
        </span>

        <span
          className="absolute top-2 right-2 rounded px-1.5 py-0.5 font-mono text-[10px]"
          style={{ backgroundColor: "rgba(15,23,42,0.68)", color: "#e2e8f0" }}
        >
          v{item.revision}
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5 text-xs">
        <div>
          <div className="truncate font-semibold" title={item.title}>
            {item.title}
          </div>
          <div
            className="mt-0.5 truncate text-[11px]"
            style={{ color: "var(--ui-text-muted)" }}
            title={originLabel}
          >
            {originLabel}
          </div>
          {item.tags.length > 0 ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {item.tags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {props.isTrashView ? (
          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={props.onRestore}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
              style={{
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <RotateCcw className="h-3 w-3" />
              <span>{text.restoreBtn}</span>
            </button>
            <button
              type="button"
              onClick={props.onPermanentDelete}
              className="inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px]"
              style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
            >
              <Trash2 className="h-3 w-3" />
              <span>{text.deletePermanentBtn}</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {props.hasActiveProject ? (
              <button
                type="button"
                disabled={props.isMaterializing}
                onClick={props.onMaterialize}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium disabled:opacity-50"
                style={{
                  backgroundColor: props.isMaterialized
                    ? "var(--ui-bg-surface)"
                    : "var(--ui-accent)",
                  color: props.isMaterialized ? "var(--ui-success)" : "var(--ui-accent-fg)",
                  border: props.isMaterialized
                    ? "1px solid var(--ui-border-strong)"
                    : undefined,
                }}
              >
                {props.isMaterialized ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                <span>{props.isMaterialized ? text.importedBtn : text.importToGameBtn}</span>
              </button>
            ) : null}

            {props.canMention ? (
              <button
                type="button"
                onClick={props.onMention}
                title={text.mentionAgentBtn}
                className="inline-flex items-center justify-center rounded-md border px-2 py-1 text-[11px]"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                <AtSign className="h-3 w-3" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={props.onEdit}
              title={text.editItemBtn}
              className="inline-flex items-center justify-center rounded-md border px-2 py-1 text-[11px]"
              style={{
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-secondary)",
              }}
            >
              <Edit3 className="h-3 w-3" />
            </button>

            <button
              type="button"
              onClick={props.onSoftDelete}
              title={text.moveToTrashBtn}
              className="inline-flex items-center justify-center rounded-md border px-2 py-1 text-[11px]"
              style={{
                borderColor: "var(--ui-border)",
                color: "var(--ui-danger)",
              }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function CloudCategoryIcon(props: { readonly category: CloudAssetLibraryItem["category"] }) {
  switch (props.category) {
    case "image":
      return <ImageIcon className="h-8 w-8 opacity-45" />;
    case "animation":
      return <Film className="h-8 w-8 opacity-45" />;
    case "character":
      return <UserCheck className="h-8 w-8 opacity-45" />;
    case "audio":
      return <Volume2 className="h-8 w-8 opacity-45" />;
    case "spine":
      return <Bone className="h-8 w-8 opacity-45" />;
    case "ui-map":
      return <Grid className="h-8 w-8 opacity-45" />;
    default:
      return <Sparkles className="h-8 w-8 opacity-45" />;
  }
}
