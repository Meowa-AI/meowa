// 共享渲染上下文与只读素材 URL 解析器（零全局单例，仅消费冻结 RenderManifest 内的本地只读资产）
import React, { createContext, useContext } from "react";
import type { FrozenRenderAsset, RenderManifest } from "@meowa/video-core";

export interface CompositionRuntimeContextValue {
  readonly manifest: RenderManifest;
  /** 指向隔离本地只读输入包的回环基址（不含 Daemon 主 Token，仅含本任务短效只读 Token） */
  readonly assetBaseUrl: string;
}

const CompositionRuntimeContext = createContext<CompositionRuntimeContextValue | null>(null);

export const CompositionRuntimeProvider: React.FC<{
  readonly value: CompositionRuntimeContextValue;
  readonly children: React.ReactNode;
}> = ({ value, children }) => (
  <CompositionRuntimeContext.Provider value={value}>
    {children}
  </CompositionRuntimeContext.Provider>
);

export function useCompositionRuntime(): CompositionRuntimeContextValue {
  const ctx = useContext(CompositionRuntimeContext);
  if (!ctx) {
    throw new Error("CompositionRuntimeProvider 未挂载");
  }
  return ctx;
}

/** 将 RenderManifest 中的 assetKey / sourceUri 解析为隔离媒体 URL 与采样属性 */
export function resolveFrozenAsset(
  ctx: CompositionRuntimeContextValue,
  refOrKey: unknown,
): { readonly url: string; readonly asset: FrozenRenderAsset } | null {
  if (typeof refOrKey !== "string" || !refOrKey.trim()) return null;
  const key = refOrKey.trim();
  const direct = ctx.manifest.assets[key];
  const matched =
    direct ??
    Object.values(ctx.manifest.assets).find(
      (a) => a.sourceUri === key || a.key === key || a.bundleRelativePath === key,
    );
  if (!matched) return null;
  const base = ctx.assetBaseUrl.replace(/\/+$/u, "");
  const cleanRel = matched.bundleRelativePath.replace(/^\/+/u, "");
  return {
    url: `${base}/${cleanRel}`,
    asset: matched,
  };
}

/** 根据采样模式返回像素锐利 CSS（严禁在 pixelated 后追加 crisp-edges 以免 Chrome 覆盖变糊） */
export function samplingStyle(sampling: "nearest" | "linear" | undefined): React.CSSProperties {
  if (sampling === "nearest") {
    return { imageRendering: "pixelated" };
  }
  return {};
}
