import React from "react";

export interface DesktopLinkProps extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string | { pathname?: string | null };
  prefetch?: boolean;
  replace?: boolean;
  scroll?: boolean;
  shallow?: boolean;
  locale?: string | false;
}

const DesktopLink = React.forwardRef<HTMLAnchorElement, DesktopLinkProps>(function DesktopLink(
  { href, prefetch: _prefetch, replace: _replace, scroll: _scroll, shallow: _shallow, locale: _locale, ...rest },
  ref,
) {
  const resolvedHref = typeof href === "string" ? href : (href?.pathname ?? "#");
  return <a ref={ref} href={resolvedHref} {...rest} />;
});

export default DesktopLink;
