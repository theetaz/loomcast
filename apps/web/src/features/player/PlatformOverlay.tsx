import {
  ArrowLeftIcon,
  BookmarkIcon,
  CameraIcon,
  CircleUserIcon,
  HeartIcon,
  HomeIcon,
  InboxIcon,
  type LucideIcon,
  MessageCircleIcon,
  MoreHorizontalIcon,
  Music2Icon,
  PlusIcon,
  PlusSquareIcon,
  Repeat2Icon,
  SearchIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { PlatformSpec, PreviewId } from "./platform-specs";
import { SafeAreaGuide } from "./SafeAreaGuide";

/** A design pixel on the 1080-wide frame, as a CSS length that scales with the frame. */
const u = (px: number) => `calc(var(--u) * ${px})`;

const SHADOW = "0 calc(var(--u) * 2) calc(var(--u) * 8) rgb(0 0 0 / 0.45)";
const ICON_SHADOW = `drop-shadow(${SHADOW})`;

/** What differs between the apps' chrome beyond the spec's numbers. */
interface ChromeStyle {
  top: { left?: ReactNode; centre?: ReactNode; right?: Readonly<Record<string, LucideIcon>> };
  /** The fourth rail button: save, or repost. */
  keep: LucideIcon;
  /** A rounded square for the sound at the foot of the rail. */
  audio: boolean;
}

function TopText({ children, size = 44 }: { children: ReactNode; size?: number }) {
  return <span style={{ fontSize: u(size), fontWeight: 700, lineHeight: 1 }}>{children}</span>;
}

const STYLES: Record<Exclude<PreviewId, "all">, ChromeStyle> = {
  instagram: {
    top: { left: <TopText>Reels</TopText>, right: { camera: CameraIcon } },
    keep: BookmarkIcon,
    audio: true,
  },
  facebook: {
    top: { left: <TopText>Reels</TopText>, right: { search: SearchIcon, profile: CircleUserIcon } },
    keep: BookmarkIcon,
    audio: false,
  },
  threads: { top: { left: <Icon icon={XIcon} size={60} /> }, keep: Repeat2Icon, audio: false },
  x: {
    top: { left: <Icon icon={ArrowLeftIcon} size={60} />, right: { more: MoreHorizontalIcon } },
    keep: Repeat2Icon,
    audio: false,
  },
  tiktok: {
    top: {
      centre: (
        <span style={{ display: "flex", gap: u(36), alignItems: "center" }}>
          <span style={{ fontSize: u(38), fontWeight: 600, opacity: 0.7 }}>Following</span>
          <span style={{ fontSize: u(40), fontWeight: 700 }}>For You</span>
        </span>
      ),
      right: { search: SearchIcon },
    },
    keep: BookmarkIcon,
    audio: true,
  },
  youtube: {
    top: { right: { search: SearchIcon, more: MoreHorizontalIcon } },
    keep: BookmarkIcon,
    audio: true,
  },
};

function Icon({ icon: IconComponent, size }: { icon: LucideIcon; size: number }) {
  return (
    <IconComponent
      aria-hidden="true"
      strokeWidth={2}
      style={{ width: u(size), height: u(size), filter: ICON_SHADOW, flexShrink: 0 }}
    />
  );
}

const NAV: Readonly<Record<string, LucideIcon>> = {
  home: HomeIcon,
  search: SearchIcon,
  create: PlusSquareIcon,
  inbox: InboxIcon,
  profile: CircleUserIcon,
};

/** The caption cut to two lines' worth, ending "… more" like the apps. */
export function captionPreview(caption: string, max = 80): string {
  const text = caption.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}… more`;
}

export interface OverlayLayers {
  /** The app's own interface. */
  chrome: boolean;
  /** The shaded margins and the dashed safe box. */
  safe: boolean;
}

/**
 * A platform's look over the picture: its interface, drawn from the spec's `chrome` numbers with
 * generic icons and plain text (no logos), and its safe area. Every size is a design pixel times
 * `--u`, so the drawing scales with the frame and matches a 1080×1920 export. Hidden from speech;
 * the line under the player says the same in words.
 */
export function PlatformOverlay({
  spec,
  layers,
  handle,
  caption,
}: {
  spec: PlatformSpec;
  layers: OverlayLayers;
  handle: string;
  caption: string;
}) {
  const root: CSSProperties & Record<"--u", string> = {
    "--u": "calc(100cqw / 1080)",
    containerType: "inline-size",
  };
  return (
    <div
      data-slot="platform-overlay"
      data-platform={spec.id}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      style={root}
    >
      {layers.chrome && spec.chrome && spec.id !== "all" ? (
        <Chrome
          spec={spec}
          chrome={spec.chrome}
          style={STYLES[spec.id]}
          handle={handle}
          caption={caption}
        />
      ) : null}
      {layers.safe ? <SafeAreaGuide spec={spec} /> : null}
    </div>
  );
}

function Chrome({
  spec,
  chrome,
  style,
  handle,
  caption,
}: {
  spec: PlatformSpec;
  chrome: NonNullable<PlatformSpec["chrome"]>;
  style: ChromeStyle;
  handle: string;
  caption: string;
}) {
  const rail: { name: string; icon: LucideIcon; count?: string }[] = [
    { name: "like", icon: HeartIcon, count: "24.5K" },
    { name: "comment", icon: MessageCircleIcon, count: "312" },
    { name: "share", icon: SendIcon, count: "1,208" },
    { name: "keep", icon: style.keep, count: style.keep === Repeat2Icon ? "86" : undefined },
    { name: "more", icon: MoreHorizontalIcon },
  ];
  return (
    <div
      data-layer="interface"
      className="absolute inset-0 text-white/92"
      style={{ textShadow: SHADOW, fontFamily: "system-ui, sans-serif" }}
    >
      {/* Top bar */}
      <div
        className="absolute inset-x-0 top-0 flex items-center"
        style={{ height: u(chrome.top), paddingInline: u(chrome.left) }}
      >
        <div className="flex flex-1 items-center">{style.top.left}</div>
        {style.top.centre ? <div className="flex items-center">{style.top.centre}</div> : null}
        <div className="flex flex-1 items-center justify-end" style={{ gap: u(40) }}>
          {Object.entries(style.top.right ?? {}).map(([name, icon]) => (
            <Icon key={name} icon={icon} size={60} />
          ))}
        </div>
      </div>

      {/* Right rail, its lowest button on chrome.bottom */}
      <div
        className="absolute right-0 flex flex-col items-center"
        style={{ bottom: u(chrome.bottom), width: u(chrome.right) }}
      >
        <div className="relative" style={{ marginBottom: u(54) }}>
          <span
            className="block rounded-full bg-white/80"
            style={{ width: u(96), height: u(96), border: `${u(4)} solid white` }}
          />
          <span
            className="absolute left-1/2 flex -translate-x-1/2 items-center justify-center rounded-full bg-white text-black"
            style={{ bottom: u(-18), width: u(40), height: u(40) }}
          >
            <PlusIcon aria-hidden="true" style={{ width: u(30), height: u(30) }} />
          </span>
        </div>
        {rail.map(({ name, icon, count }) => (
          <div
            key={name}
            className="flex flex-col items-center justify-start"
            style={{ height: u(150) }}
          >
            <Icon icon={icon} size={72} />
            {count ? (
              <span style={{ fontSize: u(28), fontWeight: 600, marginTop: u(6) }}>{count}</span>
            ) : null}
          </div>
        ))}
        {style.audio ? (
          <span
            className="block bg-white/70"
            style={{
              width: u(72),
              height: u(72),
              borderRadius: u(16),
              border: `${u(4)} solid white`,
            }}
          />
        ) : null}
      </div>

      {/* Caption block */}
      <div
        className="absolute flex flex-col"
        style={{
          left: u(chrome.left),
          right: u(chrome.right + 24),
          bottom: u(chrome.bottom),
          gap: u(18),
        }}
      >
        <div className="flex min-w-0 items-center" style={{ gap: u(20) }}>
          <span
            className="block shrink-0 rounded-full bg-white/80"
            style={{ width: u(64), height: u(64) }}
          />
          <span className="truncate" style={{ fontSize: u(36), fontWeight: 700 }}>
            {handle}
          </span>
          <span
            className="shrink-0 rounded-full"
            style={{
              fontSize: u(28),
              fontWeight: 600,
              border: `${u(3)} solid rgb(255 255 255 / 0.9)`,
              paddingInline: u(22),
              paddingBlock: u(6),
            }}
          >
            Follow
          </span>
        </div>
        <p
          data-caption=""
          className="line-clamp-2"
          style={{ fontSize: u(36), lineHeight: 1.3, margin: 0 }}
        >
          {captionPreview(caption)}
        </p>
        <span className="flex items-center" style={{ gap: u(12), fontSize: u(30) }}>
          <Music2Icon
            aria-hidden="true"
            style={{ width: u(32), height: u(32), filter: ICON_SHADOW }}
          />
          Original audio
        </span>
      </div>

      {/* Progress line, then the bottom navigation */}
      <div className="absolute inset-x-0 bg-white/30" style={{ bottom: u(spec.nav), height: u(4) }}>
        <div className="h-full w-1/3 bg-white" />
      </div>
      {spec.nav > 0 ? (
        <div
          className="absolute inset-x-0 bottom-0 flex items-center justify-around bg-black"
          style={{ height: u(spec.nav) }}
        >
          {Object.entries(NAV).map(([name, icon]) => (
            <Icon key={name} icon={icon} size={60} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
