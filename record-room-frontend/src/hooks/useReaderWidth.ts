import { useEffect, useState, type RefObject } from 'react';

export function useReaderWidth(canvasRef: RefObject<HTMLDivElement | null>, visible = true) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !visible) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(0, Math.min(960, Math.floor(entry.contentRect.width))));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvasRef, visible]);
  return width;
}
