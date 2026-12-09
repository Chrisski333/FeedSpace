import { memo } from 'react';
import { ICONS } from './iconset';

export interface IconProps {
  name: string;
  size?: number;
  className?: string;
  title?: string;
  strokeWidth?: number;
  style?: React.CSSProperties;
}

/** Icon aus dem FeedSpace-Iconset */
export const Icon = memo(function Icon({ name, size = 22, className, title, strokeWidth = 1.9, style }: IconProps) {
  const inner = ICONS[name] ?? ICONS.info;
  return (
    <svg
      className={`icon${className ? ' ' + className : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      style={style}
      dangerouslySetInnerHTML={{ __html: (title ? `<title>${title}</title>` : '') + inner }}
    />
  );
});
