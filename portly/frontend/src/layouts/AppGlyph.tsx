import React, { useState } from 'react';

const GLYPH_PALETTE: ReadonlyArray<[string, string]> = [
  ['#6B5CE7', '#00A4DC'],
  ['#F43F5E', '#FB923C'],
  ['#2563EB', '#38BDF8'],
  ['#16A34A', '#84CC16'],
  ['#EA580C', '#FACC15'],
  ['#7C3AED', '#EC4899'],
  ['#0D9488', '#34D399'],
  ['#336791', '#6FA8D6'],
  ['#DC2626', '#F87171'],
  ['#0EA5E9', '#6366F1'],
  ['#DB2777', '#F472B6'],
  ['#059669', '#2DD4BF'],
];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function glyphFor(name: string): { gradient: [string, string]; initial: string } {
  const clean = (name || '').trim();
  const match = clean.match(/[a-zA-Z0-9]/);
  const initial = match ? match[0].toUpperCase() : 'A';
  const idx = hashString(clean.toLowerCase()) % GLYPH_PALETTE.length;
  return { gradient: GLYPH_PALETTE[idx], initial };
}

export interface AppGlyphProps {
  name: string;
  icon?: string;
  appId?: string;
  tryFavicon?: boolean;
  size?: number;
  radius?: number;
  className?: string;
}

export const AppGlyph: React.FC<AppGlyphProps> = ({
  name,
  icon,
  appId,
  tryFavicon = false,
  size = 48,
  radius = 12,
  className = '',
}) => {
  const [imgErr, setImgErr] = useState(false);
  const { gradient, initial } = glyphFor(name);

  const safeIconUrl =
    icon && (/^https?:\/\//i.test(icon) || icon.startsWith('/')) ? icon : '';
  const src =
    safeIconUrl || (tryFavicon && appId ? `/api/apps/${encodeURIComponent(appId)}/favicon` : '');

  if (src && !imgErr) {
    return (
      <div
        className={`app-glyph ${className}`.trim()}
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})`,
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          flexShrink: 0,
        }}
      >
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          onError={() => setImgErr(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`app-glyph ${className}`.trim()}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})`,
        color: '#FFFFFF',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 700,
        fontSize: Math.max(12, Math.round(size * 0.44)),
        lineHeight: 1,
        flexShrink: 0,
        userSelect: 'none',
      }}
    >
      {initial}
    </div>
  );
};
