/**
 * The phone's clock, battery and system buttons. The app is pale, so they are
 * drawn dark; a dark screen asks for light ones for as long as it is showing.
 */

import { useEffect } from 'react';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { getNativePlatform, isNativeApp } from './platform';

/** The colour of the dark screen showing, if there is one. */
let dark: string | null = null;

export const isDarkScreen = () => dark !== null;

export async function paintSystemBars() {
  try {
    await SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  } catch {
    // An older build of the app without the SystemBars plugin.
  }
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    // Only older Android phones paint a bar of their own behind the clock.
    if (getNativePlatform() === 'android') await StatusBar.setBackgroundColor({ color: dark ?? '#ffffff' });
  } catch {
    // Not fatal: some Android skins reject the colour call.
  }
}

/** Light clock and buttons while the calling screen is up. Does nothing in a browser. */
export function useDarkSystemBars(background: string) {
  useEffect(() => {
    if (!isNativeApp()) return;
    dark = background;
    void paintSystemBars();
    return () => {
      dark = null;
      void paintSystemBars();
    };
  }, [background]);
}
