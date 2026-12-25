// Plain module (not 'use client') so the root layout, a server component, can read the string.
import { COLOR_OPTIONS, DEFAULT_COLOR } from '@workforce/tokens';

const LOOK_KEY = 'workforce.look';
const THEME_KEY = 'workforce.theme';
const COLOR_KEY = 'workforce.color';
const COLORS = JSON.stringify(COLOR_OPTIONS.map((o) => o.value));

/** Runs in <head> before the page paints, so a dark page never flashes white. Keep in step with applyAppearance. */
export const APPEARANCE_SCRIPT = `(function(){try{var r=document.documentElement,l=localStorage.getItem('${LOOK_KEY}'),t=localStorage.getItem('${THEME_KEY}'),c=localStorage.getItem('${COLOR_KEY}');
if(l!=='top'&&l!=='workspace')l='side';if(${COLORS}.indexOf(c)<0)c='${DEFAULT_COLOR}';var d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);
r.dataset.look=l;r.dataset.color=c;r.dataset.theme=d?'dark':'light';r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;

