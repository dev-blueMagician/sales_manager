/** The version of this build. The packaging script sets it; run from the repository, it is "development". */
declare const __SM_VERSION__: string | undefined;

export const APP_VERSION: string = typeof __SM_VERSION__ === 'string' ? __SM_VERSION__ : 'development';
