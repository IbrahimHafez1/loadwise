// A design-system image whose callers pass alt through props.
export function ProductImage({ src, alt = '' }: { src: string; alt?: string }) {
  return <img src={src} alt={alt} loading="lazy" />; // clean: a11y-img-missing-alt
}
