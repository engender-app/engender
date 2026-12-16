/* Every place Settings can take somebody, as one static list, so the search field on
   Settings can find them by name. It reads nothing from the journal and nothing from the
   journal's search registry (`textSearch.ts`): a setting is found by its title and its
   keywords, both written in the catalogues in each language.

   ADDING A DESTINATION. A new Settings row, sheet or sub-page is not finished until it has
   an entry here. Add one object to SETTINGS_DESTINATIONS, in the order the rows read:

   1. `key` is the row's own `key` ("trash", "export"), the same string the row carries on
      the page. For a sub-page with no row of its own, the route's folder name.
   2. `title` is the row's own title accessor, so the result says what the row says.
   3. `where` names the area it sits in (an accessor for the section heading, or the parent
      page's title).
   4. `keywords` is a new `settings_kw_<key with underscores>` message in both catalogues:
      the words somebody would type who has never read the row's name, separated by spaces.
   5. `target` is where it goes: `{ href }` for a page, `{ sheet }` for a sheet the Settings
      page raises (add the name to SettingsSheet and its opener in the page's
      `sheetOpeners`), `{ jump }` for a control that sits on the page itself.
   6. `requires` only where the row is drawn on some platforms.

   registry.test.ts fails when a route under /settings, or a row on the Settings page, has no
   entry, and when an entry has no words in either language. */

import { m } from '#lib/paraglide/messages.js';
import { notificationsTitle } from '#lib/notificationsTitle.ts';
import { foldText } from '#lib/data/fold.ts';

/** The sheets the Settings page raises itself. */
export type SettingsSheet =
  | 'mood'
  | 'accessibility'
  | 'scales'
  | 'tagGroups'
  | 'features'
  | 'modes'
  | 'disguiseApp'
  | 'erase'
  | 'about'
  | 'report'
  | 'whatChanged';

/** Controls that sit on the Settings page and have no sheet or page of their own. */
export type SettingsJump = 'palette' | 'theme' | 'language' | 'appIcon' | 'resetAppearance';

export type SettingsTarget =
  | { href: string; external?: true }
  | { sheet: SettingsSheet }
  | { jump: SettingsJump };

/** Rows that are drawn only where the thing they set exists. */
export type SettingsRequirement = 'native' | 'web' | 'android' | 'notes';

export interface SettingsDestination {
  key: string;
  icon: string;
  title: () => string;
  where: () => string;
  keywords: () => string;
  target: SettingsTarget;
  requires?: SettingsRequirement;
}

export const SETTINGS_DESTINATIONS: readonly SettingsDestination[] = [
  { key: 'palette', icon: 'palette', title: m.colour_palette, where: m.settings_appearance, keywords: m.settings_kw_palette, target: { jump: 'palette' } },
  { key: 'theme', icon: 'sun', title: m.theme, where: m.settings_appearance, keywords: m.settings_kw_theme, target: { jump: 'theme' } },
  { key: 'launcher-icon-shape', icon: 'grid', title: m.settings_app_icon, where: m.settings_appearance, keywords: m.settings_kw_launcher_icon_shape, target: { jump: 'appIcon' }, requires: 'android' },
  { key: 'mood-colours', icon: 'mood', title: m.mood_colours, where: m.settings_appearance, keywords: m.settings_kw_mood_colours, target: { sheet: 'mood' } },
  { key: 'language', icon: 'globe', title: m.language, where: m.settings_appearance, keywords: m.settings_kw_language, target: { jump: 'language' } },
  { key: 'accessibility', icon: 'access', title: m.settings_accessibility_pack, where: m.settings_appearance, keywords: m.settings_kw_accessibility, target: { sheet: 'accessibility' } },
  { key: 'reset-appearance', icon: 'repeat', title: m.settings_reset_appearance, where: m.settings_appearance, keywords: m.settings_kw_reset_appearance, target: { jump: 'resetAppearance' } },

  { key: 'scales', icon: 'scales', title: m.gender_scales, where: m.settings_tracking, keywords: m.settings_kw_scales, target: { sheet: 'scales' } },
  { key: 'dimension', icon: 'ruler', title: m.custom_dimension, where: m.settings_tracking, keywords: m.settings_kw_dimension, target: { href: '/settings/dimension' } },
  { key: 'tag-groups', icon: 'tag', title: m.tag_groups, where: m.settings_tracking, keywords: m.settings_kw_tag_groups, target: { sheet: 'tagGroups' } },
  { key: 'tags', icon: 'tag', title: m.manage_tags, where: m.tag_groups, keywords: m.settings_kw_tags, target: { href: '/settings/tags' } },
  { key: 'features', icon: 'eye', title: m.features_to_show, where: m.settings_tracking, keywords: m.settings_kw_features, target: { sheet: 'features' } },

  { key: 'reminders', icon: 'bell', title: m.reminders, where: m.settings_reminders, keywords: m.settings_kw_reminders, target: { href: '/settings/reminders' }, requires: 'native' },
  { key: 'notifications', icon: 'badge', title: notificationsTitle, where: m.settings_reminders, keywords: m.settings_kw_notifications, target: { href: '/settings/notifications' } },

  { key: 'presentations', icon: 'palette', title: m.presentations_title, where: m.settings_lists, keywords: m.settings_kw_presentations, target: { sheet: 'modes' } },
  { key: 'body-regions', icon: 'figure', title: m.body_regions_group, where: m.settings_lists, keywords: m.settings_kw_body_regions, target: { href: '/settings/body-regions' } },
  { key: 'eras', icon: 'era', title: m.eras_title, where: m.settings_lists, keywords: m.settings_kw_eras, target: { href: '/settings/eras' } },

  { key: 'security', icon: 'lock', title: m.settings_lock_row, where: m.settings_privacy, keywords: m.settings_kw_security, target: { href: '/settings/security' } },
  { key: 'access-mode', icon: 'unlock', title: m.am_change_title, where: m.settings_lock_row, keywords: m.settings_kw_access_mode, target: { href: '/settings/access-mode' } },
  { key: 'passphrase', icon: 'key', title: m.pp_change_title, where: m.settings_lock_row, keywords: m.settings_kw_passphrase, target: { href: '/settings/passphrase' } },
  { key: 'recovery-key', icon: 'key', title: m.rk_title, where: m.settings_lock_row, keywords: m.settings_kw_recovery_key, target: { href: '/settings/recovery-key' } },
  { key: 'disguise', icon: 'eyeOff', title: m.disguise_app_title, where: m.settings_privacy, keywords: m.settings_kw_disguise, target: { sheet: 'disguiseApp' } },
  { key: 'export', icon: 'download', title: m.exp_title, where: m.settings_privacy, keywords: m.settings_kw_export, target: { href: '/settings/export' } },
  { key: 'permissions', icon: 'toggle', title: m.perms_screen_title, where: m.settings_privacy, keywords: m.settings_kw_permissions, target: { href: '/settings/permissions' } },
  { key: 'trash', icon: 'trash', title: m.trash_title, where: m.settings_privacy, keywords: m.settings_kw_trash, target: { href: '/settings/trash' } },
  { key: 'journal-book', icon: 'book', title: m.journal_book_title, where: m.settings_privacy, keywords: m.settings_kw_journal_book, target: { href: '/settings/journal-book' } },
  { key: 'erase', icon: 'alert', title: m.erase_row, where: m.settings_privacy, keywords: m.settings_kw_erase, target: { sheet: 'erase' } },

  { key: 'support', icon: 'heart', title: m.support_row, where: m.about, keywords: m.settings_kw_support, target: { href: 'https://engender.app/support', external: true } },
  { key: 'about', icon: 'info', title: m.about, where: m.about, keywords: m.settings_kw_about, target: { sheet: 'about' } },
  { key: 'about-check-updates', icon: 'download', title: m.settings_check_updates, where: m.about, keywords: m.settings_kw_about_check_updates, target: { sheet: 'about' }, requires: 'web' },
  { key: 'about-licences', icon: 'note', title: m.licences_title, where: m.about, keywords: m.settings_kw_about_licences, target: { href: '/settings/licences' } },
  { key: 'about-report', icon: 'envelope', title: m.problem_report, where: m.about, keywords: m.settings_kw_about_report, target: { sheet: 'report' } },
  { key: 'about-what-changed', icon: 'sparkle', title: m.what_changed, where: m.about, keywords: m.settings_kw_about_what_changed, target: { sheet: 'whatChanged' }, requires: 'notes' }
];

/** What the running app has, for the rows that are drawn only where it does. */
export interface SettingsEnvironment {
  native: boolean;
  android: boolean;
  notes: boolean;
}

export function settingsAvailable(destination: SettingsDestination, env: SettingsEnvironment): boolean {
  if (!destination.requires) return true;
  return destination.requires === 'web' ? !env.native : env[destination.requires];
}

/** The destinations whose title, area or keywords contain every word typed, in the current
    language, folded the way the rest of the app folds text so "blokada" finds "Blokada" and
    "haslo" finds "hasło". Ones named by title come first, then the ones found by keyword; each
    group keeps the order the rows read in. */
export function findSettings(query: string, env: SettingsEnvironment): SettingsDestination[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const named: SettingsDestination[] = [];
  const keyed: SettingsDestination[] = [];
  for (const destination of SETTINGS_DESTINATIONS) {
    if (!settingsAvailable(destination, env)) continue;
    const title = foldText(destination.title());
    const rest = foldText(`${destination.where()} ${destination.keywords()}`);
    if (words.every((word) => title.includes(word))) named.push(destination);
    else if (words.every((word) => title.includes(word) || rest.includes(word))) keyed.push(destination);
  }
  return [...named, ...keyed];
}
