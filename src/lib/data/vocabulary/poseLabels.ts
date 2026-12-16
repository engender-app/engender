/* What a progress pose is called: the person's own name for it, or the built-in word for
   Front, Side, Back and Hair while they have not renamed it. Shared by the pose timeline
   and the export that opens on one pose. */

import { m } from '#lib/paraglide/messages.js';
import type { BuiltInProgressPose, ProgressPoseRow } from '#lib/data/journal/progressPhotos.ts';

const BUILT_IN_LABEL: Record<BuiltInProgressPose, () => string> = {
  front: m.pph_pose_front,
  side: m.pph_pose_side,
  back: m.pph_pose_back,
  hair: m.pph_pose_hair
};

/** The built-in word for a pose id, or '' for the person's own poses. */
export const builtInPoseLabel = (id: string): string => BUILT_IN_LABEL[id as BuiltInProgressPose]?.() ?? '';

export const poseLabel = (pose: ProgressPoseRow): string => pose.name || builtInPoseLabel(pose.id) || pose.name;
