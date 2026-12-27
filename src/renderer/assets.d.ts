// 渲染层静态资源模块声明：由 Vite 在构建时解析为带哈希的资源 URL
declare module "*.png" {
  const url: string;
  export default url;
}

/** 由 vite.config.ts `define` 注入的应用版本号 */
declare const __APP_VERSION__: string;

/** Vite 客户端环境变量类型声明（供开发/生产条件分支裁剪） */
interface ImportMeta {
  readonly env?: {
    readonly DEV?: boolean;
    readonly PROD?: boolean;
  };
}
