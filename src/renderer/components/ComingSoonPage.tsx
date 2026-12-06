// 工作台页面 Tab 的「即将上线」占位页：用于资产库、素材广场、功能导航等尚未接入后端的入口
import React from "react";
import { useStudioPreferences } from "../i18n.js";

export function ComingSoonPage(props: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly description: string;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  return (
    <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 px-8 text-center">
      <span
        className="inline-grid h-12 w-12 place-items-center rounded-xl"
        style={{ backgroundColor: "var(--ui-bg-hover)", color: "var(--ui-text-secondary)" }}
      >
        {props.icon}
      </span>
      <div className="text-[15px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>
        {props.title}
      </div>
      <span
        className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
        style={{ backgroundColor: "var(--ui-accent-soft)", color: "var(--ui-accent)" }}
      >
        {dict.projectRail.comingSoonTitle}
      </span>
      <p className="max-w-[360px] text-[13px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
        {props.description}
      </p>
    </div>
  );
}
