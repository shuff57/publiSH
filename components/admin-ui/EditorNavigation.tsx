'use client';

import { createContext, type RefObject } from 'react';
import type { TourStep } from '@/lib/make-it-yours';

/** Lets a surrounding guide ask the editor to save its draft before navigating. */
export type EditorNavigate = (href: string) => Promise<void>;
export const EditorNavigation = createContext<RefObject<EditorNavigate | null> | null>(null);
/** The guide asks for words to be changed and none are yet: the editor shows which words on the page can be. */
export const PointAtWords = createContext(false);
/** The step the guide is on. Until its last one, Publish, the editor shows only what the steps need. `null`: no guide. */
export const GuideStep = createContext<TourStep | 'publish' | null>(null);
