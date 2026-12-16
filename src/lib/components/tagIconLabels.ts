/* Each tag icon's spoken name, for the icon picker. One message per icon,
   so translators see each name as its own string. A stored name that is no
   longer an icon reads as unavailable. */
import { m } from '#lib/paraglide/messages.js';
import type { TagIconName } from './tagIcons';

const NAMES: Record<TagIconName, () => string> = {
  'face-slightly-smiling': m.tag_icon_face_slightly_smiling, leaf: m.tag_icon_leaf, tornado: m.tag_icon_tornado,
  'cloud-rain': m.tag_icon_cloud_rain, flame: m.tag_icon_flame, bed: m.tag_icon_bed, sunrise: m.tag_icon_sunrise,
  award: m.tag_icon_award, 'hand-heart': m.tag_icon_hand_heart, 'party-popper': m.tag_icon_party_popper,
  heart: m.tag_icon_heart, coffee: m.tag_icon_coffee, wind: m.tag_icon_wind, 'shield-check': m.tag_icon_shield_check,
  mountain: m.tag_icon_mountain, 'circle-question-mark': m.tag_icon_circle_question_mark, layers: m.tag_icon_layers,
  activity: m.tag_icon_activity, siren: m.tag_icon_siren, 'user-round': m.tag_icon_user_round,
  'face-slightly-frowning': m.tag_icon_face_slightly_frowning, 'heart-crack': m.tag_icon_heart_crack,
  'eye-closed': m.tag_icon_eye_closed, 'circle-dashed': m.tag_icon_circle_dashed, 'brick-wall': m.tag_icon_brick_wall,
  'user-round-check': m.tag_icon_user_round_check, balloon: m.tag_icon_balloon, feather: m.tag_icon_feather,
  ghost: m.tag_icon_ghost, 'scan-eye': m.tag_icon_scan_eye, 'shield-off': m.tag_icon_shield_off,
  'flower-2': m.tag_icon_flower_2, 'cloud-off': m.tag_icon_cloud_off, 'battery-warning': m.tag_icon_battery_warning,
  shuffle: m.tag_icon_shuffle, signpost: m.tag_icon_signpost, split: m.tag_icon_split, compass: m.tag_icon_compass,
  zap: m.tag_icon_zap, 'cloud-lightning': m.tag_icon_cloud_lightning, 'flame-kindling': m.tag_icon_flame_kindling,
  'battery-low': m.tag_icon_battery_low, snowflake: m.tag_icon_snowflake, hourglass: m.tag_icon_hourglass,
  'circle-slash': m.tag_icon_circle_slash, 'message-circle-heart': m.tag_icon_message_circle_heart,
  sparkle: m.tag_icon_sparkle, sparkles: m.tag_icon_sparkles, 'shield-alert': m.tag_icon_shield_alert,
  'badge-check': m.tag_icon_badge_check, 'message-circle-x': m.tag_icon_message_circle_x, 'user-x': m.tag_icon_user_x,
  'scan-face': m.tag_icon_scan_face, briefcase: m.tag_icon_briefcase, users: m.tag_icon_users,
  'house-heart': m.tag_icon_house_heart, dumbbell: m.tag_icon_dumbbell, sofa: m.tag_icon_sofa,
  'shopping-bag': m.tag_icon_shopping_bag, bath: m.tag_icon_bath, 'person-standing': m.tag_icon_person_standing,
  'flask-conical': m.tag_icon_flask_conical, 'users-round': m.tag_icon_users_round, landmark: m.tag_icon_landmark,
  'heart-pulse': m.tag_icon_heart_pulse, shirt: m.tag_icon_shirt, orbit: m.tag_icon_orbit,
  'book-open': m.tag_icon_book_open, 'notebook-pen': m.tag_icon_notebook_pen, music: m.tag_icon_music,
  headphones: m.tag_icon_headphones, guitar: m.tag_icon_guitar, mic: m.tag_icon_mic,
  'gamepad-2': m.tag_icon_gamepad_2, puzzle: m.tag_icon_puzzle, palette: m.tag_icon_palette,
  paintbrush: m.tag_icon_paintbrush, 'pen-line': m.tag_icon_pen_line, camera: m.tag_icon_camera,
  film: m.tag_icon_film, smartphone: m.tag_icon_smartphone, laptop: m.tag_icon_laptop, utensils: m.tag_icon_utensils,
  apple: m.tag_icon_apple, wine: m.tag_icon_wine, cake: m.tag_icon_cake, gift: m.tag_icon_gift, pill: m.tag_icon_pill,
  syringe: m.tag_icon_syringe, stethoscope: m.tag_icon_stethoscope, bandage: m.tag_icon_bandage,
  thermometer: m.tag_icon_thermometer, hospital: m.tag_icon_hospital, scale: m.tag_icon_scale, bike: m.tag_icon_bike,
  footprints: m.tag_icon_footprints, 'waves-horizontal': m.tag_icon_waves_horizontal,
  'tree-pine': m.tag_icon_tree_pine, flower: m.tag_icon_flower, sprout: m.tag_icon_sprout, sun: m.tag_icon_sun,
  moon: m.tag_icon_moon, umbrella: m.tag_icon_umbrella, plane: m.tag_icon_plane, car: m.tag_icon_car,
  'map-pin': m.tag_icon_map_pin, house: m.tag_icon_house, school: m.tag_icon_school,
  'graduation-cap': m.tag_icon_graduation_cap, languages: m.tag_icon_languages, calendar: m.tag_icon_calendar,
  clock: m.tag_icon_clock, mail: m.tag_icon_mail, phone: m.tag_icon_phone,
  'message-circle': m.tag_icon_message_circle, handshake: m.tag_icon_handshake,
  'heart-handshake': m.tag_icon_heart_handshake, dog: m.tag_icon_dog, cat: m.tag_icon_cat,
  'paw-print': m.tag_icon_paw_print, baby: m.tag_icon_baby, transgender: m.tag_icon_transgender,
  'non-binary': m.tag_icon_non_binary, venus: m.tag_icon_venus, mars: m.tag_icon_mars, rainbow: m.tag_icon_rainbow,
  star: m.tag_icon_star, flag: m.tag_icon_flag, scissors: m.tag_icon_scissors, glasses: m.tag_icon_glasses,
  brain: m.tag_icon_brain, lightbulb: m.tag_icon_lightbulb, trophy: m.tag_icon_trophy
};

export const tagIconLabel = (icon: string): string =>
  ((Object.hasOwn(NAMES, icon) && NAMES[icon as TagIconName]) || m.tag_icon_unavailable)();
