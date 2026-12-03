// Electron 桌面应用引导入口：确保单实例运行，防止多开启动多个本地守护进程争抢数据锁
import { app } from "electron";

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void import("./main.js").catch((err) => {
    console.error("[Meowa Desktop] 主进程初始化失败:", err);
    app.exit(1);
  });
}
