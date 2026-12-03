// 实例级画布工作台 React Context（杜绝模块级全局单例，支持多窗口/多工程隔离挂载）
import React, { createContext, useContext } from "react";
import {
  EN_US_CANVAS_COPY,
  ZH_CN_CANVAS_COPY,
  type CanvasRuntimeAdapter,
  type CanvasWorkbenchCopy,
} from "../types.js";

export interface CanvasWorkbenchContextValue {
  readonly adapter: CanvasRuntimeAdapter;
  readonly copy: CanvasWorkbenchCopy;
  readonly locale: "zh-CN" | "en";
}

const CanvasWorkbenchContext = createContext<CanvasWorkbenchContextValue | null>(null);

export interface CanvasWorkbenchProviderProps {
  readonly adapter: CanvasRuntimeAdapter;
  readonly locale?: "zh-CN" | "en";
  readonly copyOverride?: Partial<CanvasWorkbenchCopy>;
  readonly children: React.ReactNode;
}

export function CanvasWorkbenchProvider(
  props: CanvasWorkbenchProviderProps,
): React.ReactElement {
  const locale = props.locale ?? "zh-CN";
  const baseCopy = locale === "en" ? EN_US_CANVAS_COPY : ZH_CN_CANVAS_COPY;
  const copy: CanvasWorkbenchCopy = props.copyOverride
    ? { ...baseCopy, ...props.copyOverride }
    : baseCopy;

  return (
    <CanvasWorkbenchContext.Provider value={{ adapter: props.adapter, copy, locale }}>
      {props.children}
    </CanvasWorkbenchContext.Provider>
  );
}

export function useCanvasWorkbench(): CanvasWorkbenchContextValue {
  const ctx = useContext(CanvasWorkbenchContext);
  if (!ctx) {
    throw new Error("useCanvasWorkbench 必须在 CanvasWorkbenchProvider 内部调用");
  }
  return ctx;
}
