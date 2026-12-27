// M5 官方热门游戏品类模板画廊视图（支持按双引擎筛选、自定义项目名并秒级开局进入工作台）
import React, { useEffect, useState } from "react";
import { Gamepad2, Globe, Rocket, Sparkles } from "lucide-react";
import type { ConversationDetail, ProjectState } from "../../shared/contracts.js";
import type { StarterTemplateDescriptor } from "../../shared/templates.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface TemplateGalleryViewProps {
  readonly onCreatedProject: (
    project: ProjectState,
    initialConversation: ConversationDetail,
  ) => void;
}

export function TemplateGalleryView(props: TemplateGalleryViewProps): React.ReactElement {
  const { dict, locale } = useStudioPreferences();
  const [templates, setTemplates] = useState<readonly StarterTemplateDescriptor[]>([]);
  const [engineFilter, setEngineFilter] = useState<"all" | "godot" | "web">("all");
  const [customName, setCustomName] = useState("");
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void studioApi
      .listTemplates()
      .then((res) => {
        setTemplates(res.templates);
        setErrorMsg(null);
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      });
  }, []);

  const filtered = templates.filter((t) =>
    engineFilter === "all" ? true : t.engineKind === engineFilter,
  );

  const handleInstantiate = async (tpl: StarterTemplateDescriptor) => {
    setCreatingId(tpl.id);
    setErrorMsg(null);
    try {
      const res = await studioApi.createProjectFromTemplate(tpl.id, {
        projectName: customName.trim() || tpl.title[locale],
      });
      props.onCreatedProject(res.project, res.initialConversation);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-bold">{dict.templatesPage.title}</h1>
        <p className="text-sm" style={{ color: "var(--ui-text-secondary)" }}>
          {dict.templatesPage.subtitle}
        </p>
      </div>

      {/* 引擎筛选与自定义工程名称输入栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {(
            [
              ["all", dict.templatesPage.filterAll],
              ["godot", dict.templatesPage.filterGodot],
              ["web", dict.templatesPage.filterWeb],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setEngineFilter(id)}
              className="rounded-md border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: engineFilter === id ? "var(--ui-accent)" : "var(--ui-border)",
                backgroundColor:
                  engineFilter === id ? "var(--ui-accent)" : "var(--ui-bg-surface)",
                color:
                  engineFilter === id ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          placeholder={dict.templatesPage.customNamePlaceholder}
          className="min-w-[260px] rounded-md border px-3 py-1.5 text-xs outline-none"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border-strong)",
            color: "var(--ui-text-primary)",
          }}
        />
      </div>

      {errorMsg ? (
        <div
          className="rounded-lg border px-3.5 py-2.5 text-xs"
          style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 模板卡片网格 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {filtered.map((tpl) => (
          <div
            key={tpl.id}
            className="flex flex-col justify-between rounded-xl border p-5 transition-shadow hover:shadow-lg"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
            }}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    color: tpl.previewAccentHex,
                  }}
                >
                  {tpl.engineKind === "godot" ? (
                    <Gamepad2 className="h-3.5 w-3.5" />
                  ) : (
                    <Globe className="h-3.5 w-3.5" />
                  )}
                  <span>{tpl.engineKind === "godot" ? "Godot 4.6" : "Web HTML5"}</span>
                </span>
                <span className="font-mono text-[11px] opacity-60">{tpl.genre}</span>
              </div>

              <div>
                <h3 className="text-base font-bold">{tpl.title[locale]}</h3>
                <p
                  className="mt-1 text-xs leading-relaxed"
                  style={{ color: "var(--ui-text-secondary)" }}
                >
                  {tpl.summary[locale]}
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {tpl.highlights.map((h, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                    style={{
                      borderColor: "var(--ui-border)",
                      backgroundColor: "var(--ui-bg-muted)",
                    }}
                  >
                    <Sparkles className="h-2.5 w-2.5" style={{ color: tpl.previewAccentHex }} />
                    <span>{h[locale]}</span>
                  </span>
                ))}
              </div>
            </div>

            <div
              className="mt-5 flex items-center justify-between border-t pt-3.5 text-xs"
              style={{ borderColor: "var(--ui-border)" }}
            >
              <div className="truncate font-mono text-[11px] opacity-75">
                {dict.templatesPage.skillsLabel} {tpl.recommendedSkills.join(", ")}
              </div>

              <button
                type="button"
                disabled={creatingId !== null}
                onClick={() => void handleInstantiate(tpl)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <Rocket className="h-3.5 w-3.5" />
                <span>
                  {creatingId === tpl.id
                    ? dict.templatesPage.creatingBtn
                    : dict.templatesPage.useTemplateBtn}
                </span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
