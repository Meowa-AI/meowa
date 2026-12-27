// React 顶层错误边界：防止任意子组件运行时异常造成整窗白屏，提供一键重载恢复
import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useStudioPreferences } from "../i18n.js";

interface ErrorBoundaryInnerProps {
  readonly title: string;
  readonly description: string;
  readonly reloadLabel: string;
  readonly children: React.ReactNode;
}

interface ErrorBoundaryState {
  readonly error: Error | null;
}

class StudioErrorBoundaryInner extends React.Component<
  ErrorBoundaryInnerProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("[Meowa Studio] 界面捕获未处理异常:", error, info.componentStack);
  }

  override render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div
        className="flex h-screen w-screen flex-col items-center justify-center gap-4 px-6 text-center"
        style={{
          backgroundColor: "var(--ui-bg-app)",
          color: "var(--ui-text-primary)",
        }}
      >
        <div
          className="grid h-14 w-14 place-items-center rounded-2xl border"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border-strong)",
            color: "var(--ui-danger)",
          }}
        >
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h1 className="text-lg font-semibold">{this.props.title}</h1>
        <p className="max-w-md text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
          {this.props.description}
        </p>
        <pre
          className="max-h-32 max-w-xl overflow-auto rounded-lg border p-3 text-left font-mono text-[11px]"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
            color: "var(--ui-danger)",
          }}
        >
          {this.state.error.message || String(this.state.error)}
        </pre>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold"
          style={{
            backgroundColor: "var(--ui-accent)",
            color: "var(--ui-accent-fg)",
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{this.props.reloadLabel}</span>
        </button>
      </div>
    );
  }
}

/** 挂载于 StudioPreferencesProvider 内的双语错误边界包装器 */
export function StudioErrorBoundary(props: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  return (
    <StudioErrorBoundaryInner
      title={dict.help.crashTitle}
      description={dict.help.crashDesc}
      reloadLabel={dict.help.crashReloadBtn}
    >
      {props.children}
    </StudioErrorBoundaryInner>
  );
}
