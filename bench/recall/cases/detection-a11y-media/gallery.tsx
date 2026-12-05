// Product gallery. Positives render images and embeds with no text alternative; negatives describe the image, mark
// decoration with alt="" or a presentational role, hide it from assistive technology, or title the frame.
import { ProductImage } from './product-image';

interface Product {
  name: string;
  images: string[];
  thumbnails: { src: string; caption: string }[];
  videoUrl: string;
  mapUrl: string;
}

export function ProductGallery({ product }: { product: Product }) {
  return (
    <section>
      <img src={product.images[0]} className="hero" /> {/* expect: a11y-img-missing-alt */}
      <img src={product.images[0]} alt={product.name} /> {/* clean: a11y-img-missing-alt */}
      <img src="/badges/sale.svg" alt="On sale" /> {/* clean: a11y-img-missing-alt */}
      <img src="/decor/divider.png" alt="" /> {/* clean: a11y-img-missing-alt */}
      <img src="/decor/sparkle.png" role="presentation" /> {/* clean: a11y-img-missing-alt */}
      <img src="/decor/wave.png" aria-hidden="true" /> {/* clean: a11y-img-missing-alt */}
      <img src="/brand/logo.svg" aria-label="Acme store" /> {/* clean: a11y-img-missing-alt */}
      <img src={product.images[1]} alt={undefined} /> {/* expect: a11y-img-missing-alt */}
      <ul>
        {product.thumbnails.map((thumbnail) => (
          <li key={thumbnail.src}>
            <img src={thumbnail.src} width={64} height={64} /> {/* expect: a11y-img-missing-alt */}
            <img src={thumbnail.src} alt={thumbnail.caption} width={64} /> {/* clean: a11y-img-missing-alt */}
          </li>
        ))}
      </ul>
      <ProductImage src={product.images[2]} /> {/* clean: a11y-img-missing-alt */}
    </section>
  );
}

export function ProductAvatar({ imageProps }: { imageProps: Record<string, string> }) {
  return <img {...imageProps} />; // clean: a11y-img-missing-alt
}

export function SearchForm() {
  return (
    <form action="/search">
      <input name="q" aria-label="Search products" />
      <input type="image" src="/icons/search.png" /> {/* expect: a11y-img-missing-alt */}
      <input type="image" src="/icons/go.png" alt="Search" /> {/* clean: a11y-img-missing-alt */}
    </form>
  );
}

export function ProductEmbeds({ product }: { product: Product }) {
  return (
    <div>
      <iframe src={product.videoUrl} allowFullScreen /> {/* expect: a11y-iframe-missing-title */}
      <iframe src={product.mapUrl} title="" /> {/* expect: a11y-iframe-missing-title */}
      <iframe src={product.videoUrl} title={`${product.name} video`} /> {/* clean: a11y-iframe-missing-title */}
      <iframe src={product.mapUrl} title="Store location map" /> {/* clean: a11y-iframe-missing-title */}
      <iframe src="/pixel.html" aria-hidden="true" tabIndex={-1} /> {/* clean: a11y-iframe-missing-title */}
      <iframe src={product.mapUrl} aria-label="Store location map" /> {/* clean: a11y-iframe-missing-title */}
    </div>
  );
}
