import { createContext, type Dispatch, type SetStateAction } from 'react';

// A page can temporarily occupy the guide slot without changing the saved preference.
export const DetailDrawer = createContext<Dispatch<SetStateAction<(() => void) | null>> | null>(null);
