import { useTheme } from "@/lib/theme";

/**
 * Renders subtle translucent decorative artwork in the bottom-left and bottom-right
 * corners for the Sci-Fi (`scifi`) and Cute Cozy (`cozy`) themes.
 * Uses `mix-blend-screen` on dark Sci-Fi art and `mix-blend-multiply` on light Cozy art
 * with radial mask feathering so edges blend invisibly without ever blocking clicks or text.
 */
export function ThemeCornerBackdrops() {
  const { theme } = useTheme();

  if (theme !== "scifi" && theme !== "cozy") {
    return null;
  }

  const isScifi = theme === "scifi";
  const leftSrc = isScifi ? "/themes/scifi-left.jpg" : "/themes/cozy-left.jpg";
  const rightSrc = isScifi ? "/themes/scifi-right.jpg" : "/themes/cozy-right.jpg";
  const blendClass = isScifi ? "mix-blend-screen opacity-[0.42]" : "mix-blend-multiply opacity-[0.36]";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-20 overflow-hidden select-none"
    >
      {/* Bottom-Left Corner Backdrop */}
      <img
        src={leftSrc}
        alt=""
        draggable={false}
        className={`hm-corner-art-left absolute bottom-16 left-0 h-56 w-44 object-cover object-bottom transition-opacity duration-500 md:bottom-0 md:h-[360px] md:w-[270px] ${blendClass}`}
      />
      {/* Bottom-Right Corner Backdrop */}
      <img
        src={rightSrc}
        alt=""
        draggable={false}
        className={`hm-corner-art-right absolute bottom-16 right-0 h-56 w-44 object-cover object-bottom transition-opacity duration-500 md:bottom-0 md:h-[360px] md:w-[270px] ${blendClass}`}
      />
    </div>
  );
}
