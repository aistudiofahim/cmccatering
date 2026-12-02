import { useState } from 'react';
import { Utensils } from 'lucide-react';
import { isSafeImageUrl } from '../utils/imageCompress';

interface DishImageProps {
  src?: string;
  alt: string;
  className?: string;
}

export function DishImage({ src, alt, className = '' }: DishImageProps) {
  const [failed, setFailed] = useState(false);
  const valid = Boolean(src && isSafeImageUrl(src) && !failed);

  if (!valid) {
    return (
      <div
        className={`bg-gradient-to-br from-slate-100 to-emerald-50/70 flex flex-col items-center justify-center text-slate-400 p-4 ${className}`}
        aria-label={alt}
      >
        <Utensils className="w-7 h-7 text-emerald-700/40 mb-1.5" />
        <span className="text-xs font-medium text-slate-500 text-center line-clamp-2 max-w-[180px]">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
