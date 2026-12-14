import { createContext } from 'react';

export const PointInspection = createContext<{
  preview: (id: number) => string[];
  open: (id: number) => void;
  clear: () => void;
} | null>(null);
