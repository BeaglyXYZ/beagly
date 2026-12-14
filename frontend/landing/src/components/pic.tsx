import type { ImgHTMLAttributes } from "react";

/** The AVIF twin of a WebP path (every WebP here has one next to it, see public/). */
const avif = (s: string) => s.replace(/\.webp(?=\s|$)/g, ".avif");

/**
 * An <img> of a WebP that browsers with AVIF support fetch as AVIF instead (30 to 50% smaller at
 * the same look). Takes the img's own props; `src` and `srcSet` are the WebP ones.
 */
export function Pic({
  src,
  srcSet,
  sizes,
  alt = "",
  ...img
}: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  return (
    <picture>
      <source type="image/avif" srcSet={avif(srcSet ?? src)} sizes={sizes} />
      <img src={src} srcSet={srcSet} sizes={sizes} alt={alt} {...img} />
    </picture>
  );
}
