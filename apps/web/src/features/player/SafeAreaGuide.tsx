import { FRAME_HEIGHT, FRAME_WIDTH, type PlatformSpec, safeOutline } from "./platform-specs";

/**
 * The margins outside the safe box shaded, the box outlined in a dashed line, and any crop lines.
 * Drawn in an SVG on the 1080×1920 grid, so it scales with the frame and matches an export.
 */
export function SafeAreaGuide({
  spec,
}: {
  spec: Pick<PlatformSpec, "safe" | "safeNotch" | "crops">;
}) {
  const points = safeOutline(spec);
  const outline = points.map(([x, y]) => `${x},${y}`).join(" ");
  const shade = `M0 0H${FRAME_WIDTH}V${FRAME_HEIGHT}H0Z M${points
    .map(([x, y]) => `${x} ${y}`)
    .join(" L")}Z`;

  return (
    <svg
      data-layer="safe-area"
      aria-hidden="true"
      viewBox={`0 0 ${FRAME_WIDTH} ${FRAME_HEIGHT}`}
      preserveAspectRatio="none"
      className="absolute inset-0 size-full"
    >
      <path d={shade} fillRule="evenodd" fill="rgb(0 0 0 / 0.35)" />
      <polygon
        points={outline}
        fill="none"
        stroke="var(--color-warning)"
        strokeWidth={1.5}
        strokeDasharray="6 4"
        vectorEffect="non-scaling-stroke"
      />
      {spec.crops.map((crop) =>
        [crop.top, crop.bottom].map((y, index) => (
          <g key={`${crop.label}-${y}`}>
            <line
              x1={0}
              x2={FRAME_WIDTH}
              y1={y}
              y2={y}
              stroke="white"
              strokeOpacity={0.8}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            {index === 0 ? (
              <text
                x={FRAME_WIDTH - 16}
                y={y - 10}
                textAnchor="end"
                fill="white"
                fillOpacity={0.85}
                fontSize={24}
                fontWeight={600}
              >
                {crop.label}
              </text>
            ) : null}
          </g>
        )),
      )}
    </svg>
  );
}
