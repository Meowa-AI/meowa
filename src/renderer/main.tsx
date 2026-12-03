// React 19 前端渲染入口：加载三套配色样式表并挂载国际化与主工作台组件
import React from "react";
import { createRoot } from "react-dom/client";
import { StudioApp } from "./app.js";
import { StudioPreferencesProvider } from "./i18n.js";
import "./themes/ui-themes.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("未找到 #root 挂载节点");
}

createRoot(container).render(
  <React.StrictMode>
    <StudioPreferencesProvider>
      <StudioApp />
    </StudioPreferencesProvider>
  </React.StrictMode>,
);
