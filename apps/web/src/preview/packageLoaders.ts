import type { PreviewPackage } from '@screen-compiler/shared';

export type PackageLoaders = Record<PreviewPackage, () => Promise<object>>;

// The preview's own copies of the packages uploaded components may import (ADR-0010). Each is a
// chunk of its own, fetched only when a module imports it, so nothing here may be a static import.
//
// scripts/bundle-size.mjs knows this file by its path: everything reached only through it counts
// towards the budget of the preview's packages.
export const packageLoaders: PackageLoaders = {
  '@base-ui/react/accordion': () => import('@base-ui/react/accordion'),
  '@base-ui/react/alert-dialog': () => import('@base-ui/react/alert-dialog'),
  '@base-ui/react/autocomplete': () => import('@base-ui/react/autocomplete'),
  '@base-ui/react/avatar': () => import('@base-ui/react/avatar'),
  '@base-ui/react/button': () => import('@base-ui/react/button'),
  '@base-ui/react/checkbox': () => import('@base-ui/react/checkbox'),
  '@base-ui/react/checkbox-group': () => import('@base-ui/react/checkbox-group'),
  '@base-ui/react/collapsible': () => import('@base-ui/react/collapsible'),
  '@base-ui/react/combobox': () => import('@base-ui/react/combobox'),
  '@base-ui/react/context-menu': () => import('@base-ui/react/context-menu'),
  '@base-ui/react/dialog': () => import('@base-ui/react/dialog'),
  '@base-ui/react/direction-provider': () => import('@base-ui/react/direction-provider'),
  '@base-ui/react/drawer': () => import('@base-ui/react/drawer'),
  '@base-ui/react/field': () => import('@base-ui/react/field'),
  '@base-ui/react/fieldset': () => import('@base-ui/react/fieldset'),
  '@base-ui/react/form': () => import('@base-ui/react/form'),
  '@base-ui/react/input': () => import('@base-ui/react/input'),
  '@base-ui/react/menu': () => import('@base-ui/react/menu'),
  '@base-ui/react/merge-props': () => import('@base-ui/react/merge-props'),
  '@base-ui/react/meter': () => import('@base-ui/react/meter'),
  '@base-ui/react/number-field': () => import('@base-ui/react/number-field'),
  '@base-ui/react/otp-field': () => import('@base-ui/react/otp-field'),
  '@base-ui/react/popover': () => import('@base-ui/react/popover'),
  '@base-ui/react/preview-card': () => import('@base-ui/react/preview-card'),
  '@base-ui/react/progress': () => import('@base-ui/react/progress'),
  '@base-ui/react/radio': () => import('@base-ui/react/radio'),
  '@base-ui/react/radio-group': () => import('@base-ui/react/radio-group'),
  '@base-ui/react/scroll-area': () => import('@base-ui/react/scroll-area'),
  '@base-ui/react/select': () => import('@base-ui/react/select'),
  '@base-ui/react/separator': () => import('@base-ui/react/separator'),
  '@base-ui/react/slider': () => import('@base-ui/react/slider'),
  '@base-ui/react/switch': () => import('@base-ui/react/switch'),
  '@base-ui/react/tabs': () => import('@base-ui/react/tabs'),
  '@base-ui/react/toast': () => import('@base-ui/react/toast'),
  '@base-ui/react/toggle': () => import('@base-ui/react/toggle'),
  '@base-ui/react/toggle-group': () => import('@base-ui/react/toggle-group'),
  '@base-ui/react/toolbar': () => import('@base-ui/react/toolbar'),
  '@base-ui/react/tooltip': () => import('@base-ui/react/tooltip'),
  '@base-ui/react/use-render': () => import('@base-ui/react/use-render'),
  'class-variance-authority': () => import('class-variance-authority'),
  clsx: () => import('clsx'),
  'lucide-react': () => import('lucide-react'),
  'tailwind-merge': () => import('tailwind-merge'),
};
