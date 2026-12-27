// React 19 前端渲染入口：加载三套配色样式表、顶层错误边界与主工作台组件
import React from "react";
import { createRoot } from "react-dom/client";
import { StudioApp } from "./app.js";
import { StudioErrorBoundary } from "./components/ErrorBoundary.js";
import { StudioPreferencesProvider } from "./i18n.js";
import "./themes/ui-themes.css";

// 全局兜底捕获未处理同步与异步异常，便于线上定位问题且防止静默吞错
window.addEventListener("error", (evt) => {
  console.error("[Meowa Studio] 未捕获全局错误:", evt.error ?? evt.message);
});
window.addEventListener("unhandledrejection", (evt) => {
  console.error("[Meowa Studio] 未处理的 Promise 拒绝:", evt.reason);
});

const container = document.getElementById("root");
if (!container) {
  throw new Error("未找到 #root 挂载节点");
}

createRoot(container).render(
  <React.StrictMode>
    <StudioPreferencesProvider>
      <StudioErrorBoundary>
        <StudioApp />
      </StudioErrorBoundary>
    </StudioPreferencesProvider>
  </React.StrictMode>,
);
