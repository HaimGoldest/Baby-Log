import { Gender } from '../enums/gender.enum';

export interface Baby {
  uid: string;
  name: string;
  gender: Gender;
  birthDate: Date;
  eventsData: BabyEvent[];
  measurementsData: BabyMeasurement[];
  /**
   * Absent on babies created before milestones existed, so read it with
   * `?? []`. The first add creates it, and `mutateArray` already treats a
   * missing field as empty.
   */
  milestonesData?: BabyMilestone[];
  imageUrl?: string;
  usersUids: string[];
  /**
   * Who last edited or deleted an item, so the push-notification function can
   * skip them. Written only by `mutateArray`, in the same transaction as the
   * change, with `BabiesService.mutationStamp`. Absent until the first one.
   */
  lastMutation?: BabyMutation;
}

export interface BabyMutation {
  /** The user who made the change; the rules accept only the writer's own uid. */
  byUid: string;
  /** The server's time of the write, which tells a new stamp from an old one. */
  at: Date;
}

/** A dated developmental milestone, such as a first step. */
export interface BabyMilestone {
  uid: string;
  date: Date;
  description: string;
  /** See `BabyEvent.createdByUid`. */
  createdByUid?: string;
}

/**
 * Each measurement is optional and stored as null when not taken, but the
 * form only saves a record that has at least one of them.
 */
export interface BabyMeasurement {
  uid: string;
  date: Date;
  height: number | null;
  weight: number | null;
  headMeasure: number | null;
  /** See `BabyEvent.createdByUid`. */
  createdByUid?: string;
}

export interface BabyEvent {
  uid: string;
  category: BabyEventCategory;
  comment: string;
  time: Date;
  /** The author's display name, as shown on the card. */
  createdBy: string;
  lastEditedBy?: string;
  /**
   * The uid of the user who added the item, stamped by the feature service on
   * add and kept by edits. The push-notification function skips the author.
   * Absent on items added before it existed.
   */
  createdByUid?: string;
}

export interface BabyEventCategory {
  id: string;
  value: string;
  imagePath: string;
}
