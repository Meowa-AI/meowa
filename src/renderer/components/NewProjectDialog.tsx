// 新建项目向导弹窗：连接本地工程 / 立项（策划 Agent）/ 美术原型 / 玩法原型 / 选择模板
// 后三项暂未开放，以「开发中」徽标展示且不可点击
import React, { useEffect } from "react";
import { ClipboardList, FolderPlus, Gamepad2, LayoutTemplate, Palette, X } from "lucide-react";
import { useStudioPreferences } from "../i18n.js";

interface NewProjectDialogProps {
  readonly open: boolean;
  /** 创建进行中时禁用全部入口，避免重复提交 */
  readonly busy?: boolean;
  readonly onClose: () => void;
  /** 连接本地工程：弹出系统目录选择并导入 */
  readonly onConnectLocal: () => void;
  /** 立项：新建项目并打开策划 Agent */
  readonly onStartPlanning: () => void;
}

/** 单个入口卡片的展示描述 */
interface OptionCard {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly icon: React.ReactNode;
  /** 未提供回调表示功能开发中，卡片置灰不可点 */
  readonly onSelect?: () => void;
}

export function NewProjectDialog(props: NewProjectDialogProps): React.ReactElement | null {
  const { open, busy = false, onClose, onConnectLocal, onStartPlanning } = props;
  const { dict, theme } = useStudioPreferences();
  const t = dict.newProjectDialog;

  // Esc 关闭弹窗
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const iconCls = "h-[22px] w-[22px]";
  const cards: readonly OptionCard[] = [
    {
      key: "local",
      label: t.connectLocal,
      description: t.connectLocalDesc,
      icon: <FolderPlus className={iconCls} strokeWidth={1.6} />,
      onSelect: onConnectLocal,
    },
    {
      key: "planning",
      label: t.planning,
      description: t.planningDesc,
      icon: <ClipboardList className={iconCls} strokeWidth={1.6} />,
      onSelect: onStartPlanning,
    },
    {
      key: "art",
      label: t.artPrototype,
      description: t.artPrototypeDesc,
      icon: <Palette className={iconCls} strokeWidth={1.6} />,
    },
    {
      key: "gameplay",
      label: t.gameplayPrototype,
      description: t.gameplayPrototypeDesc,
      icon: <Gamepad2 className={iconCls} strokeWidth={1.6} />,
    },
    {
      key: "template",
      label: t.chooseTemplate,
      description: t.chooseTemplateDesc,
      icon: <LayoutTemplate className={iconCls} strokeWidth={1.6} />,
    },
  ];

  return (
    <div
      data-ui-theme={theme}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={t.title}
      onMouseDown={(e) => {
        // 仅点击遮罩本身时关闭，避免卡片内拖选误关
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="ui-hero-card relative w-full max-w-[920px] rounded-[16px] border px-8 pb-9 pt-7"
        style={{
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
          boxShadow: "var(--ui-shadow-pop)",
        }}
      >
        <button
          type="button"
          onClick={onClose}
          title={dict.help.close}
          className="absolute right-4 top-4 inline-grid h-8 w-8 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
          style={{ color: "var(--ui-text-secondary)" }}
        >
          <X className="h-4 w-4" strokeWidth={1.7} />
        </button>

        <div className="text-center">
          <h2 className="text-[18px] font-semibold">{t.title}</h2>
          <p className="mt-1.5 text-[13px]" style={{ color: "var(--ui-text-muted)" }}>
            {t.subtitle}
          </p>
        </div>

        <div className="mt-7 grid grid-cols-5 gap-3">
          {cards.map((card) => {
            const disabled = !card.onSelect || busy;
            const comingSoon = !card.onSelect;
            return (
              <button
                key={card.key}
                type="button"
                disabled={disabled}
                onClick={card.onSelect}
                title={comingSoon ? t.comingSoon : card.description}
                className="group relative flex h-[132px] flex-col items-center justify-center gap-3 rounded-[12px] border px-3 text-center transition-colors enabled:hover:border-[var(--ui-accent)] enabled:hover:bg-[var(--ui-bg-hover)] disabled:cursor-not-allowed"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                  opacity: comingSoon ? 0.5 : busy ? 0.7 : 1,
                }}
              >
                {comingSoon ? (
                  <span
                    className="absolute right-2 top-2 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      color: "var(--ui-text-muted)",
                    }}
                  >
                    {t.comingSoon}
                  </span>
                ) : null}
                <span
                  className="transition-transform group-enabled:group-hover:scale-110"
                  style={{ color: "var(--ui-text-secondary)" }}
                >
                  {card.icon}
                </span>
                <span className="text-[14px] font-semibold">{card.label}</span>
                <span
                  className="line-clamp-2 text-[11px] leading-snug"
                  style={{ color: "var(--ui-text-muted)" }}
                >
                  {card.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
