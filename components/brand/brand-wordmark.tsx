import { DEFAULT_BRAND } from '@/lib/brand/brand-config';
import { cn } from '@/lib/utils';

/**
 * The platform name shown as styled text in place of the logo picture
 * (home hero, slide list header). Swap this for an <img> once a logo exists.
 */
export function BrandWordmark({
  size = 'sm',
  className,
}: {
  size?: 'sm' | 'lg';
  className?: string;
}) {
  return (
    <span
      data-testid="brand-wordmark"
      className={cn(
        'inline-block whitespace-nowrap font-bold tracking-tight leading-none',
        size === 'lg' ? 'text-3xl md:text-5xl' : 'text-sm',
        className,
      )}
      style={{ color: DEFAULT_BRAND.themeColor }}
    >
      {DEFAULT_BRAND.productName}
    </span>
  );
}
