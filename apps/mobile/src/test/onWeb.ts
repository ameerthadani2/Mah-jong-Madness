/**
 * Import first in a render test of the web build: Platform.OS is 'web' before any module reads it as it loads (HomeScreen
 * pads its text links for the web then). jest-expo runs as iOS otherwise.
 */
import { Platform } from 'react-native';

(Platform as { OS: typeof Platform.OS }).OS = 'web';
export {};
