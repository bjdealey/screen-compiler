/**
 * The packages the preview frame has its own copy of (spec/SPEC-coss-preview.md): what coss ui's
 * files and particles import at the commit ADR-0009 pins. Only these exact specifiers match.
 */
export const PREVIEW_PACKAGES = [
  '@base-ui/react/accordion',
  '@base-ui/react/alert-dialog',
  '@base-ui/react/autocomplete',
  '@base-ui/react/avatar',
  '@base-ui/react/button',
  '@base-ui/react/checkbox',
  '@base-ui/react/checkbox-group',
  '@base-ui/react/collapsible',
  '@base-ui/react/combobox',
  '@base-ui/react/context-menu',
  '@base-ui/react/dialog',
  '@base-ui/react/direction-provider',
  '@base-ui/react/drawer',
  '@base-ui/react/field',
  '@base-ui/react/fieldset',
  '@base-ui/react/form',
  '@base-ui/react/input',
  '@base-ui/react/menu',
  '@base-ui/react/merge-props',
  '@base-ui/react/meter',
  '@base-ui/react/number-field',
  '@base-ui/react/otp-field',
  '@base-ui/react/popover',
  '@base-ui/react/preview-card',
  '@base-ui/react/progress',
  '@base-ui/react/radio',
  '@base-ui/react/radio-group',
  '@base-ui/react/scroll-area',
  '@base-ui/react/select',
  '@base-ui/react/separator',
  '@base-ui/react/slider',
  '@base-ui/react/switch',
  '@base-ui/react/tabs',
  '@base-ui/react/toast',
  '@base-ui/react/toggle',
  '@base-ui/react/toggle-group',
  '@base-ui/react/toolbar',
  '@base-ui/react/tooltip',
  '@base-ui/react/use-render',
  'class-variance-authority',
  'clsx',
  'lucide-react',
  'tailwind-merge',
] as const;

export type PreviewPackage = (typeof PREVIEW_PACKAGES)[number];

const NAMES: ReadonlySet<string> = new Set(PREVIEW_PACKAGES);

export function isPreviewPackage(specifier: string): specifier is PreviewPackage {
  return NAMES.has(specifier);
}
