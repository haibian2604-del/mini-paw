import type { SVGProps } from "react";
import type { RolePreset } from "./api";

export type RoleIconKey =
  | "sparkles"
  | "checklist"
  | "architecture"
  | "career"
  | "code"
  | "search"
  | "writing"
  | "data"
  | "shield"
  | "bulb";

type IconMeta = {
  key: RoleIconKey;
  label: string;
  render: (props: SVGProps<SVGSVGElement>) => React.ReactNode;
};

const svgBase = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export const ROLE_ICON_OPTIONS: IconMeta[] = [
  {
    key: "sparkles",
    label: "通用助手",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <path d="M12 3l1.9 4.7L18.5 9.5l-4.6 1.8L12 16l-1.9-4.7L5.5 9.5l4.6-1.8L12 3z" fill="currentColor" fillOpacity="0.12" />
        <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
        <path d="M5 16l.6 1.4L7 18l-1.4.6L5 20l-.6-1.4L3 18l1.4-.6L5 16z" />
      </svg>
    ),
  },
  {
    key: "checklist",
    label: "文档验收",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <rect x="4" y="4" width="16" height="17" rx="3" fill="currentColor" fillOpacity="0.1" />
        <path d="M9 4.5h6a1 1 0 0 1 1 1V6a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-.5a1 1 0 0 1 1-1z" fill="currentColor" fillOpacity="0.2" />
        <path d="M8.5 11.5l2 2 5-4.5" />
        <path d="M8.5 16.5h7" />
      </svg>
    ),
  },
  {
    key: "architecture",
    label: "架构分析",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <rect x="9" y="3.5" width="6" height="4.5" rx="1.2" fill="currentColor" fillOpacity="0.16" />
        <rect x="3.5" y="15.5" width="6" height="4.5" rx="1.2" fill="currentColor" fillOpacity="0.1" />
        <rect x="14.5" y="15.5" width="6" height="4.5" rx="1.2" fill="currentColor" fillOpacity="0.1" />
        <path d="M12 8v3.5M6.5 15.5V13a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v2.5" />
      </svg>
    ),
  },
  {
    key: "career",
    label: "求职辅导",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <rect x="3.5" y="7" width="17" height="13" rx="2.5" fill="currentColor" fillOpacity="0.1" />
        <path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7" />
        <path d="M3.5 12h17" />
        <path d="M10.5 12v1.5a1.5 1.5 0 0 0 3 0V12" />
      </svg>
    ),
  },
  {
    key: "code",
    label: "代码开发",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <rect x="3" y="4" width="18" height="16" rx="3" fill="currentColor" fillOpacity="0.08" />
        <path d="M9 9.5L6.5 12 9 14.5" />
        <path d="M15 9.5l2.5 2.5-2.5 2.5" />
        <path d="M13 8.5l-2 7" />
      </svg>
    ),
  },
  {
    key: "search",
    label: "深度调研",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <circle cx="10.5" cy="10.5" r="6.5" fill="currentColor" fillOpacity="0.1" />
        <path d="M15.5 15.5L20 20" />
        <path d="M8.5 10.5h4M10.5 8.5v4" />
      </svg>
    ),
  },
  {
    key: "writing",
    label: "内容写作",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <path d="M14.5 4.5l5 5L9.5 19.5H4.5v-5l10-10z" fill="currentColor" fillOpacity="0.1" />
        <path d="M12.5 6.5l5 5" />
        <path d="M14 19.5h6" />
      </svg>
    ),
  },
  {
    key: "data",
    label: "数据分析",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <rect x="4" y="13" width="3.5" height="7" rx="1" fill="currentColor" fillOpacity="0.14" />
        <rect x="10.25" y="8" width="3.5" height="12" rx="1" fill="currentColor" fillOpacity="0.18" />
        <rect x="16.5" y="4" width="3.5" height="16" rx="1" fill="currentColor" fillOpacity="0.12" />
      </svg>
    ),
  },
  {
    key: "shield",
    label: "安全审查",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <path d="M12 3.5l7 2.8v5.2c0 4.5-3 8.2-7 9.5-4-1.3-7-5-7-9.5V6.3l7-2.8z" fill="currentColor" fillOpacity="0.1" />
        <path d="M9.5 12.2l1.8 1.8 3.7-3.8" />
      </svg>
    ),
  },
  {
    key: "bulb",
    label: "创意策划",
    render: (props) => (
      <svg {...svgBase} {...props}>
        <path d="M9 17.5h6M9.8 20.5h4.4" />
        <path d="M12 3.5a5.8 5.8 0 0 0-3.6 10.3c.7.6 1.1 1.4 1.1 2.2v.5h5V16c0-.8.4-1.6 1.1-2.2A5.8 5.8 0 0 0 12 3.5z" fill="currentColor" fillOpacity="0.12" />
      </svg>
    ),
  },
];

const ICON_MAP = new Map(ROLE_ICON_OPTIONS.map((item) => [item.key, item]));

// 内置角色的生成头像，按稳定内置 ID 匹配；seedIcon 来自历史迁移
// （015_agent_role_icons / 027_knowledge_column_role），用户改过图标时让位给自定义。
const BUILTIN_ROLE_AVATARS: Record<string, { src: string; seedIcon: RoleIconKey }> = {
  "00000000-0000-4000-8000-000000000001": { src: "/avatars/role-001.webp", seedIcon: "checklist" },
  "00000000-0000-4000-8000-000000000002": { src: "/avatars/role-002.webp", seedIcon: "architecture" },
  "00000000-0000-4000-8000-000000000003": { src: "/avatars/role-003.webp", seedIcon: "career" },
  "00000000-0000-4000-8000-000000000004": { src: "/avatars/role-004.webp", seedIcon: "writing" },
};

export function builtinRoleAvatar(role: Pick<RolePreset, "id" | "icon">): string | undefined {
  const avatar = BUILTIN_ROLE_AVATARS[role.id];
  if (!avatar) return undefined;
  return !role.icon || role.icon === avatar.seedIcon ? avatar.src : undefined;
}

export function RoleAvatar({
  role,
  className = "size-4 shrink-0 text-primary",
  imageClassName = "size-full object-cover",
}: {
  role: Pick<RolePreset, "id" | "icon">;
  className?: string;
  imageClassName?: string;
}) {
  const src = builtinRoleAvatar(role);
  if (!src) return <RoleIcon icon={role.icon} className={className} />;
  return <img src={src} alt="" className={imageClassName} loading="lazy" decoding="async" />;
}

export function RoleIcon({
  icon,
  className = "size-4 shrink-0 text-primary",
}: {
  icon?: string;
  className?: string;
}) {
  const entry = (icon && ICON_MAP.get(icon as RoleIconKey)) || ROLE_ICON_OPTIONS[0]!;
  return <>{entry.render({ className, "aria-hidden": true })}</>;
}
