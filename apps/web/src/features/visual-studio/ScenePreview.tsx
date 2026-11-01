import { cn } from "@loomcast/ui/lib/cn";
import { type CSSProperties, type ReactNode, useId } from "react";
import type { SceneNumber } from "./scenes";
import "./visual-studio.css";

/** Loomcast's brand colours and the neutral grounds of the style. */
const C = {
  thread: "#4a52d1",
  threadLight: "#7d84ea",
  ember: "#c2552a",
  ink: "#141414",
  paper: "#dcd8cf",
  paperShade: "#c9c4b8",
  white: "#f4f2ec",
  grey: "#8d8a83",
};

/** A word that blurs in `delay` seconds into the loop. */
function delay(seconds: number): CSSProperties {
  return { "--d": `${seconds}s` } as CSSProperties;
}

interface ArtProps {
  /** Prefix for this preview's SVG ids, unique on the page. */
  uid: string;
}

/** Static grain and vignette, shared by every scene. */
function Grain({ uid, opacity = 0.35 }: ArtProps & { opacity?: number }) {
  return (
    <>
      <filter id={`${uid}-grain`} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="4" />
        <feColorMatrix type="saturate" values="0" />
        <feComponentTransfer>
          <feFuncA type="table" tableValues="0 0.55" />
        </feComponentTransfer>
      </filter>
      <rect width="90" height="160" filter={`url(#${uid}-grain)`} opacity={opacity} />
    </>
  );
}

function Vignette({ uid, strength = 0.75 }: ArtProps & { strength?: number }) {
  return (
    <>
      <radialGradient id={`${uid}-vig`} cx="50%" cy="46%" r="72%">
        <stop offset="45%" stopColor="#000" stopOpacity="0" />
        <stop offset="100%" stopColor="#000" stopOpacity={strength} />
      </radialGradient>
      <rect width="90" height="160" fill={`url(#${uid}-vig)`} />
    </>
  );
}

/** A rough, sprayed edge for painted figures. */
function RoughFilter({ uid }: ArtProps) {
  return (
    <filter id={`${uid}-rough`} x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.35" numOctaves="2" seed="9" />
      <feDisplacementMap in="SourceGraphic" scale="3.2" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  );
}

function Captions({ uid }: ArtProps) {
  return (
    <>
      <linearGradient id={`${uid}-room`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3b3833" />
        <stop offset="1" stopColor="#15130f" />
      </linearGradient>
      <rect width="90" height="160" fill={`url(#${uid}-room)`} />
      <circle cx="47" cy="58" r="15" fill="#6d6257" />
      <path d="M14 160 C16 106 78 104 80 160 Z" fill="#2a2724" />
      <Vignette uid={uid} strength={0.6} />
      <g textAnchor="middle" fill={C.white}>
        <text className="vs-word vs-sans" style={delay(0.1)} x="45" y="96" fontSize="5.2">
          There's
        </text>
        <text
          className="vs-word vs-sans"
          style={delay(0.35)}
          x="45"
          y="113"
          fontSize="19"
          fontWeight="900"
          letterSpacing="-0.6"
        >
          four
        </text>
        <text className="vs-word vs-sans" style={delay(0.6)} x="45" y="121" fontSize="5.2">
          career patterns,
        </text>
        <text className="vs-word vs-serif" style={delay(0.95)} x="45" y="133" fontSize="10">
          psychologically
        </text>
      </g>
    </>
  );
}

function BRoll({ uid }: ArtProps) {
  return (
    <>
      <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#4b4e52" />
        <stop offset="1" stopColor="#1b1a18" />
      </linearGradient>
      <g className="vs-push vs-origin">
        <rect width="90" height="160" fill={`url(#${uid}-sky)`} />
        <path d="M0 118 L90 108 L90 160 L0 160 Z" fill="#141311" />
        <path
          d="M40 70 l6 -2 l3 12 l7 -6 l3 3 l-8 9 l2 22 l-4 0 l-3 -14 l-4 14 l-4 0 l3 -22 l-5 -6 Z"
          fill="#0d0c0b"
        />
        <circle cx="44" cy="64" r="4.4" fill="#0d0c0b" />
      </g>
      <Grain uid={uid} opacity={0.4} />
      <Vignette uid={uid} strength={0.85} />
      <g textAnchor="middle" fill={C.white}>
        <text className="vs-word vs-sans" style={delay(0.2)} x="45" y="128" fontSize="5.2">
          you keep
        </text>
        <text
          className="vs-word vs-sans"
          style={delay(0.45)}
          x="45"
          y="143"
          fontSize="15"
          fontWeight="900"
          letterSpacing="-0.5"
        >
          fighting
        </text>
      </g>
    </>
  );
}

function Painting({ uid }: ArtProps) {
  return (
    <>
      <rect width="90" height="160" fill={C.ink} />
      <g className="vs-slide">
        <linearGradient id={`${uid}-oil`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6e5f40" />
          <stop offset="0.6" stopColor="#3d3322" />
          <stop offset="1" stopColor="#1e170e" />
        </linearGradient>
        <rect width="90" height="160" fill={`url(#${uid}-oil)`} />
        <g filter={`url(#${uid}-rough)`}>
          <ellipse cx="30" cy="104" rx="17" ry="40" fill="#5a1f17" />
          <ellipse cx="36" cy="102" rx="11" ry="34" fill="#8796a8" />
          <circle cx="27" cy="64" r="8" fill="#b08a64" />
          <circle cx="38" cy="66" r="7" fill="#9c7552" />
        </g>
        <Grain uid={uid} opacity={0.5} />
        <Vignette uid={uid} strength={0.9} />
        <g fill={C.white}>
          <text className="vs-word vs-sans" style={delay(0.45)} x="45" y="48" fontSize="4.6">
            And I fell in love
          </text>
          <text className="vs-word vs-sans" style={delay(0.7)} x="50" y="54" fontSize="4.6">
            with a girl in
          </text>
          <text
            className="vs-word vs-serif"
            style={delay(1)}
            x="45"
            y="69"
            fontSize="11.5"
            fontWeight="900"
          >
            San
          </text>
          <text
            className="vs-word vs-serif"
            style={delay(1.2)}
            x="47"
            y="81"
            fontSize="11.5"
            fontWeight="900"
          >
            Diego.
          </text>
        </g>
      </g>
    </>
  );
}

function LineText({ uid }: ArtProps) {
  return (
    <>
      <rect width="90" height="160" fill={C.ink} />
      <Grain uid={uid} opacity={0.25} />
      <g className="vs-pan">
        <path
          className="vs-draw"
          pathLength={1}
          d="M-4 30 C 30 26, 60 40, 70 62 L 70 64"
          fill="none"
          stroke={C.thread}
          strokeWidth="1.8"
          strokeLinecap="round"
          style={delay(0)}
        />
        <g textAnchor="middle" fill={C.white}>
          <text className="vs-word vs-sans" style={delay(0.9)} x="52" y="77" fontSize="5.2">
            The work of art
          </text>
          <text className="vs-word vs-serif" style={delay(1.15)} x="48" y="90" fontSize="9.5">
            already exists
          </text>
        </g>
        <path
          className="vs-draw"
          pathLength={1}
          d="M52 96 C 50 120, 18 122, 22 150 L 24 176"
          fill="none"
          stroke={C.thread}
          strokeWidth="1.8"
          strokeLinecap="round"
          style={delay(1.4)}
        />
        <g textAnchor="middle" fill={C.white}>
          <text className="vs-word vs-sans" style={delay(2.3)} x="36" y="190" fontSize="5.2">
            you just have to
          </text>
          <text
            className="vs-word vs-sans"
            style={delay(2.5)}
            x="36"
            y="204"
            fontSize="13"
            fontWeight="900"
          >
            find it
          </text>
        </g>
      </g>
    </>
  );
}

function LineIllustrations({ uid }: ArtProps) {
  const nodes = [
    { x: 64, y: 44, d: 0.55 },
    { x: 26, y: 74, d: 1.1 },
    { x: 64, y: 104, d: 1.65 },
    { x: 26, y: 134, d: 2.2 },
  ];
  return (
    <>
      <rect width="90" height="160" fill={C.ink} />
      <Grain uid={uid} opacity={0.25} />
      <text
        className="vs-word vs-sans"
        style={delay(0)}
        x="45"
        y="22"
        fontSize="6"
        textAnchor="middle"
        fill={C.white}
      >
        Four stages
      </text>
      <path
        className="vs-draw"
        pathLength={1}
        d="M45 28 L64 44 L26 74 L64 104 L26 134 L45 152"
        fill="none"
        stroke={C.thread}
        strokeWidth="1.6"
        strokeLinejoin="round"
        style={delay(0.2)}
      />
      {nodes.map((node, index) => (
        <g key={node.x + node.y} className="vs-pop vs-origin" style={delay(node.d)}>
          <circle cx={node.x} cy={node.y} r="2" fill={C.white} />
          <circle
            cx={node.x < 45 ? node.x + 14 : node.x - 14}
            cy={node.y}
            r="6"
            fill="none"
            stroke={C.grey}
            strokeWidth="0.6"
          />
          <text
            x={node.x < 45 ? node.x + 14 : node.x - 14}
            y={node.y + 1.6}
            fontSize="4.4"
            textAnchor="middle"
            fill={C.white}
            className="vs-sans"
          >
            {index + 1}
          </text>
        </g>
      ))}
    </>
  );
}

function TextCentric({ uid }: ArtProps) {
  return (
    <>
      <rect width="90" height="160" fill={C.thread} />
      <Grain uid={uid} opacity={0.45} />
      <Vignette uid={uid} strength={0.55} />
      <g fill={C.white}>
        <text className="vs-serif" x="8" y="58" fontSize="24" opacity="0.9">
          “
        </text>
        <text className="vs-serif" x="66" y="128" fontSize="24" opacity="0.9">
          ”
        </text>
      </g>
      <g textAnchor="middle" fill={C.white}>
        <text className="vs-word vs-sans" style={delay(0.3)} x="45" y="74" fontSize="5.2">
          what is this
        </text>
        <text
          className="vs-word vs-sans"
          style={delay(0.6)}
          x="45"
          y="89"
          fontSize="12.5"
          fontWeight="900"
          letterSpacing="-0.4"
        >
          trying to
        </text>
        <text
          className="vs-word vs-sans"
          style={delay(0.9)}
          x="45"
          y="102"
          fontSize="12.5"
          fontWeight="900"
          letterSpacing="-0.4"
        >
          teach me?
        </text>
      </g>
    </>
  );
}

function CentreIllustration({ uid }: ArtProps) {
  return (
    <>
      <rect width="90" height="160" fill={C.paper} />
      <Grain uid={uid} opacity={0.35} />
      <text
        className="vs-word vs-sans"
        style={delay(0.2)}
        x="45"
        y="30"
        fontSize="5.2"
        textAnchor="middle"
        fill={C.ink}
      >
        it was
      </text>
      <text
        className="vs-word vs-serif"
        style={delay(0.5)}
        x="45"
        y="46"
        fontSize="14"
        fontWeight="700"
        textAnchor="middle"
        fill={C.thread}
      >
        secure
      </text>
      <g className="vs-push vs-origin" filter={`url(#${uid}-rough)`}>
        <circle cx="45" cy="92" r="15" fill={C.thread} />
        <path d="M12 162 C 12 92, 78 88, 78 162 Z" fill={C.thread} />
        <circle cx="40" cy="87" r="3.4" fill={C.threadLight} opacity="0.7" />
      </g>
    </>
  );
}

function SideIllustration({ uid }: ArtProps) {
  return (
    <>
      <rect width="90" height="160" fill={C.paper} />
      <Grain uid={uid} opacity={0.35} />
      <g filter={`url(#${uid}-rough)`}>
        <path d="M0 52 A 30 30 0 0 1 0 112 Z" fill={C.thread} />
      </g>
      <path
        className="vs-draw"
        pathLength={1}
        d="M0 42 A 40 40 0 0 1 0 122"
        fill="none"
        stroke={C.ink}
        strokeWidth="0.6"
        style={delay(0)}
      />
      <g className="vs-orbit" style={{ transformOrigin: "0px 82px" }}>
        <circle cx="40" cy="82" r="2.2" fill={C.ink} />
        <text x="44" y="83.6" fontSize="4.4" fill={C.ink} className="vs-sans">
          No.1
        </text>
      </g>
      <g fill={C.ink}>
        <text className="vs-word vs-sans" style={delay(0.7)} x="52" y="74" fontSize="5">
          expect
        </text>
        <text
          className="vs-word vs-serif"
          style={delay(0.95)}
          x="52"
          y="89"
          fontSize="10"
          fontWeight="700"
          fill={C.thread}
        >
          nerves.
        </text>
      </g>
    </>
  );
}

function ObjectText({ uid }: ArtProps) {
  return (
    <>
      <rect width="90" height="160" fill={C.paper} />
      <Grain uid={uid} opacity={0.35} />
      <g className="vs-slam vs-origin" style={delay(0.15)}>
        <rect x="20" y="40" width="50" height="62" fill={C.white} />
        <rect x="22.5" y="42.5" width="45" height="57" fill="#5b5650" />
        <circle cx="45" cy="62" r="8" fill="#8b847a" />
        <path d="M30 100 C 32 80, 58 80, 60 100 Z" fill="#7a736a" />
      </g>
      <g fill={C.ink}>
        <text className="vs-word vs-sans" style={delay(0.7)} x="20" y="114" fontSize="5">
          leaving the
        </text>
        <text
          className="vs-word vs-serif"
          style={delay(0.9)}
          x="20"
          y="128"
          fontSize="10"
          fontWeight="700"
          fill={C.thread}
        >
          French horn
        </text>
      </g>
      <ellipse
        className="vs-draw"
        pathLength={1}
        cx="52"
        cy="124.5"
        rx="35"
        ry="9"
        fill="none"
        stroke={C.thread}
        strokeWidth="0.9"
        transform="rotate(-3 52 124.5)"
        style={delay(1.3)}
      />
    </>
  );
}

function Graph({ uid }: ArtProps) {
  const line = "M10 132 L26 132 L26 116 L42 116 L42 98 L58 98 L58 78 L76 78 L76 56";
  const grid = [40, 56, 72, 88, 104, 120, 136];
  return (
    <>
      <rect width="90" height="160" fill={C.ink} />
      <Grain uid={uid} opacity={0.3} />
      <filter id={`${uid}-glow`} x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="1.2" result="b" />
        <feMerge>
          <feMergeNode in="b" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      {grid.map((y) => (
        <line
          key={y}
          x1="0"
          x2="90"
          y1={y}
          y2={y}
          stroke={C.white}
          strokeWidth="0.25"
          opacity="0.35"
        />
      ))}
      <path
        className="vs-draw"
        pathLength={1}
        d={line}
        fill="none"
        stroke={C.white}
        strokeWidth="1.1"
        filter={`url(#${uid}-glow)`}
        style={{ ...delay(0), animationTimingFunction: "cubic-bezier(0.77, 0, 0.175, 1)" }}
      />
      <circle
        className="vs-ride"
        r="2.6"
        fill={C.thread}
        filter={`url(#${uid}-glow)`}
        style={{ offsetPath: `path("${line}")`, offsetDistance: "100%" } as CSSProperties}
      />
      <g fill={C.white}>
        <text className="vs-word vs-sans" style={delay(0.2)} x="10" y="26" fontSize="5">
          they go
        </text>
        <text
          className="vs-word vs-sans"
          style={delay(0.5)}
          x="10"
          y="40"
          fontSize="13"
          fontWeight="900"
          letterSpacing="-0.4"
        >
          up and up
        </text>
      </g>
    </>
  );
}

const ART: Record<SceneNumber, (props: ArtProps) => ReactNode> = {
  1: Captions,
  2: BRoll,
  3: Painting,
  4: LineText,
  5: LineIllustrations,
  6: TextCentric,
  7: CentreIllustration,
  8: SideIllustration,
  9: ObjectText,
  10: Graph,
};

export interface ScenePreviewProps {
  scene: SceneNumber;
  /** Runs the scene's motion; otherwise the preview shows its finished frame. */
  playing?: boolean;
  className?: string;
  label: string;
}

/**
 * A 9:16 diagram of one scene type, drawn in Loomcast's colours: the layout, type hierarchy and
 * motion of the scene, not a copy of any frame.
 */
export function ScenePreview({ scene, playing = false, className, label }: ScenePreviewProps) {
  const uid = useId().replace(/:/g, "");
  const Art = ART[scene];
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 90 160"
      className={cn("vs-preview block aspect-[9/16] w-full overflow-hidden rounded-md", className)}
      data-playing={playing ? "" : undefined}
    >
      <defs>
        <RoughFilter uid={uid} />
      </defs>
      <Art uid={uid} />
    </svg>
  );
}
